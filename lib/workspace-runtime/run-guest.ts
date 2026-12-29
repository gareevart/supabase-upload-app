import {VITE_RENDERER} from './preview-guest';
import {SYNC_ROOT} from './sync-guest';

// Only the isolated owner machine executes project code. Build a fresh
// source tree for every run so edits/deletions never race the terminal's
// synchronized files. No server listens after the command completes.
export const RUN_GUEST = String.raw`
${VITE_RENDERER}
import {closeSync, constants, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync,
  readSync, renameSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createHash} from 'node:crypto';

const source = process.argv[1] ?? '${SYNC_ROOT}';
const cache = process.argv[2] ?? '/home/sprite/.workspace-vite';
const save = (path, contents) => writeFileSync(path, contents, {flag: 'wx', mode: 0o600});

// Only borrow binary images and fonts omitted by text sync, from the
// chosen project's own directories. Never follow links or read devices.
function copyMedia(from, to) {
  if (!existsSync(from) || realpathSync(from) !== from || !statSync(from).isDirectory()) return;
  for (const entry of readdirSync(from, {withFileTypes: true})) {
    if (!entry.isFile() || entry.name.startsWith('.') || !/\.(?:png|jpe?g|webp|gif|avif|ico|woff2?|ttf)$/i.test(entry.name)) continue;
    const path = join(from, entry.name);
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (readlinkSync('/proc/self/fd/' + fd) !== path || !stat.isFile() || stat.nlink !== 1) continue;
      mediaBytes += stat.size;
      if (mediaBytes > 16 * 1024 * 1024 || ++mediaFiles > 128) process.exit(71);
      const bytes = Buffer.alloc(stat.size);
      if (readSync(fd, bytes, 0, stat.size, 0) !== stat.size) process.exit(72);
      save(join(to, entry.name), bytes);
    } finally { closeSync(fd); }
  }
}
let mediaBytes = 0, mediaFiles = 0;

async function install(dir) {
  const manifests = ['package.json', 'package-lock.json', 'npm-shrinkwrap.json']
    .filter(name => existsSync(join(dir, name))).map(name => [name, text(join(dir, name))]);
  const id = createHash('sha256').update(JSON.stringify([process.versions.node, manifests])).digest('hex');
  const depot = join(cache, 'deps-' + id);
  const modules = join(depot, 'node_modules');
  if (existsSync(modules) && realpathSync(modules) === modules &&
      existsSync(join(modules, 'vite/package.json')) && existsSync(join(modules, 'react/package.json'))) {
    symlinkSync(modules, join(dir, 'node_modules'), 'dir');
    return;
  }
  const npm = spawn('npm', [
    'install', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline',
    '--fetch-retries=1', '--fetch-timeout=30000', '--registry=https://registry.npmjs.org/',
  ], {cwd: dir, stdio: 'ignore', timeout: 90000, killSignal: 'SIGKILL'});
  const [status, signal] = await once(npm, 'close').catch(() => [1, null]);
  if (signal === 'SIGKILL') process.exit(124);
  if (status !== 0 || !existsSync(join(dir, 'node_modules/vite/package.json'))) process.exit(75);
  // Install only inside this scratch copy. Publish the completed directory
  // atomically under the exclusive run lock, and bound cache growth.
  if (existsSync(depot)) rmSync(depot, {recursive: true, force: true});
  mkdirSync(depot, {mode: 0o700});
  renameSync(join(dir, 'node_modules'), modules);
  symlinkSync(modules, join(dir, 'node_modules'), 'dir');
  const previous = readdirSync(cache).filter(n => /^deps-[a-f0-9]{64}$/.test(n) && join(cache, n) !== depot);
  previous.sort((a,b) => statSync(join(cache, b)).mtimeMs - statSync(join(cache, a)).mtimeMs);
  for (const old of previous.slice(1)) rmSync(join(cache, old), {recursive: true, force: true});
}

try {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const {workspace, root} = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (root && (root.startsWith('/') || root.split('/').some(part => !part || part === '.' || part === '..'))) process.exit(72);
  mkdirSync(cache, {recursive: true, mode: 0o700});
  if (realpathSync(cache) !== cache) process.exit(72);
  // A VM stop or timeout can leave an unfinished staging directory.
  for (const name of readdirSync(cache)) {
    if (/^run-[a-zA-Z0-9]{6}$/.test(name)) rmSync(join(cache, name), {recursive: true, force: true});
  }
  const dir = mkdtempSync(join(cache, 'run-'));
  process.on('exit', () => rmSync(dir, {recursive: true, force: true}));
  const prefix = root ? root + '/' : '';
  function target(path) {
    if (!path.startsWith(prefix)) process.exit(72);
    const relative = path.slice(prefix.length);
    if (relative.split('/').some(part => !part || part === '.' || part === '..' || part === 'node_modules')) process.exit(72);
    return join(dir, relative);
  }
  copyMedia(join(source, root), dir);
  for (const folder of workspace.folders) {
    if (root && !folder.startsWith(prefix)) continue;
    const to = target(folder);
    mkdirSync(to, {recursive: true, mode: 0o700});
    copyMedia(join(source, folder), to);
  }
  for (const {name, content} of workspace.files) save(target(name), content);
  // A quiet install can outlast auto-idle. Send only a status byte on
  // stderr, discarded by the host, while this bounded process is working.
  const progress = process.stderr.write.bind(process.stderr);
  setInterval(() => progress('.'), 8000).unref();
  await install(dir);
  await outputPreview(dir);
} catch { process.exit(72); }
`;
