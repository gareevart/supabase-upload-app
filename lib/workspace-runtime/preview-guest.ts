import {MAX_PREVIEW_BYTES} from './preview-document';
import {SYNC_ROOT} from './sync-guest';

// This program and the renderer are executed only in the owner’s machine.
// PREVIEW_GUEST looks up a running Vite process. RUN_GUEST instead supplies
// an isolated directory built from an editor snapshot.
export const VITE_RENDERER = String.raw`
import {readFileSync, readdirSync, readlinkSync, realpathSync, statSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

const limit = ${MAX_PREVIEW_BYTES};
const text = path => readFileSync(path, 'utf8');

function check(size) {
  if (size > limit) process.exit(71);
}

// Vite inlines imported assets. References to public files, e.g. /vite.svg,
// bypass its asset pipeline and must be made local to the document as well.
const media = {
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
};
function inlinePublic(html, root) {
  const cache = new Map();
  let symbols = '';
  let bytes = Buffer.byteLength(html);
  // Rolldown can emit template strings (backticks) for static React props.
  const rendered = html.replace(/(["'(\x60])\/([^"'()?#\s<>\\\x60]+)\.(svg|png|jpe?g|webp|gif|avif|ico|woff2?|ttf)(?=["')?#\x60])/gi,
    (whole, prefix, name, ext) => {
      const key = name + '.' + ext;
      const type = ext.toLowerCase();
      if (!cache.has(key)) {
        let path;
        try { path = realpathSync(join(root, decodeURIComponent(key))); }
        catch { return whole; }
        if (!path.startsWith(root + '/')) return whole;
        const file = statSync(path);
        if (!file.isFile() || file.nlink !== 1) return whole;
        check(file.size);
        const asset = readFileSync(path);
        // Browsers do not reliably support data: sources for SVG use elements.
        if (type === 'svg' && /<symbol\b/i.test(asset.toString())) {
          symbols += asset.toString().replace(/<\?xml[^>]*>/gi, '');
          cache.set(key, '');
        } else cache.set(key, 'data:' + media[type] + ';base64,' + asset.toString('base64'));
      }
      const value = prefix + cache.get(key);
      bytes += Buffer.byteLength(value) - Buffer.byteLength(whole);
      check(bytes + Buffer.byteLength(symbols));
      return value;
    });
  return symbols ? rendered + '<div style="display:none">' + symbols + '</div>' : rendered;
}

async function render(root) {
  process.chdir(root);
  const local = createRequire(join(root, 'package.json'));
  const manifest = local.resolve('vite/package.json');
  // Vite 6 publishes separate ESM and CommonJS entries. Vite 8 uses a
  // single exports target and no longer declares a legacy main field.
  const entry = JSON.parse(text(manifest)).exports['.'];
  const vite = await import(pathToFileURL(resolve(dirname(manifest), typeof entry === 'string' ? entry : entry.import)));
  const modern = Number(vite.version.split('.')[0]) >= 8;
  const built = await vite.build({
    root, base: '/', logLevel: 'silent', envFile: false,
    build: {
      write: false, emptyOutDir: false, copyPublicDir: false, watch: null, sourcemap: false,
      assetsInlineLimit: limit, cssCodeSplit: false, modulePreload: false,
      ...(modern ? {rolldownOptions: {output: {codeSplitting: false}}}
        : {rollupOptions: {output: {inlineDynamicImports: true}}}),
    },
  });
  const files = new Map();
  let bytes = 0;
  for (const result of [built].flat()) {
    for (const item of result.output) {
      const value = item.type === 'chunk' ? item.code : item.source;
      bytes += Buffer.byteLength(value);
      check(bytes);
      files.set('/' + item.fileName, Buffer.from(value).toString());
    }
  }
  let html = files.get('/index.html');
  if (!html) process.exit(72);
  files.delete('/index.html');
  function take(path) {
    const value = files.get(path);
    if (value === undefined) process.exit(72);
    files.delete(path);
    return value;
  }
  html = html.replace(/<link\b[^>]*\bhref=["']([^"']+\.css)["'][^>]*>/gi, (_, path) =>
    '<style>' + take(path).replace(/<\/style/gi, '<\\/style') + '</style>');
  html = html.replace(/<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>/gi, (_, path) =>
    '<script type="module">' + take(path).replace(/<\/script/gi, '<\\/script') + '</script>');
  if (files.size) process.exit(72);
  return inlinePublic(html, join(root, 'public'));
}

async function outputPreview(root) {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = () => true;
  // Rollup still logs a warning per "use client" component in large UI
  // libraries even at the silent log level. Never send warnings or source.
  process.stderr.write = () => true;
  const html = Buffer.from(await render(root));
  check(html.length);
  for (let offset = 0; offset < html.length; offset += 32768) {
    await new Promise(done => write(html.subarray(offset, offset + 32768), done));
  }
  process.exit(0);
}
`;

export const PREVIEW_GUEST = String.raw`
${VITE_RENDERER}
const workspace = process.argv[2] ?? '${SYNC_ROOT}';
const port = 5173;
// Match the listener to its actual process, rather than guessing from
// package.json files. A different process on the port is not a Vite project.
function runningRoot() {
  const sockets = new Set();
  const suffix = ':' + port.toString(16).toUpperCase().padStart(4, '0');
  for (const path of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let table;
    try { table = text(path); } catch { continue; }
    for (const row of table.trim().split('\n')) {
      const fields = row.trim().split(/\s+/);
      if (fields[3] === '0A' && fields[1].endsWith(suffix)) sockets.add('socket:[' + fields[9] + ']');
    }
  }
  if (!sockets.size || realpathSync(workspace) !== workspace) return;
  for (const pid of readdirSync('/proc')) {
    if (!/^\d+$/.test(pid)) continue;
    const proc = '/proc/' + pid;
    try {
      const cwd = realpathSync(proc + '/cwd');
      if (cwd !== workspace && !cwd.startsWith(workspace + '/')) continue;
      const args = text(proc + '/cmdline').split('\0');
      if (!args.some(arg => /(?:^|\/)vite(?:\.m?js)?$/.test(arg))) continue;
      for (const fd of readdirSync(proc + '/fd')) {
        try { if (sockets.has(readlinkSync(proc + '/fd/' + fd))) return cwd; }
        catch { /* descriptor closed */ }
      }
    } catch { /* a different user or an exited process */ }
  }
}

try {
  const root = runningRoot();
  if (!root) process.exit(70);
  await outputPreview(root);
} catch { process.exit(72); }
`;
