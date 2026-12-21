import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {appendFile, chmod, copyFile, mkdir, mkdtemp, open, readFile, rename, rm, stat, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const inputs = {
  'ubuntu.tar.gz': [
    'https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/ubuntu-base-24.04.5-base-arm64.tar.gz',
    'a91d5a93010193712d346d761372b7c9db6dfcf093893161c64ca107f05914f2',
  ],
  'mkfs.deb': [
    'https://deb.debian.org/debian/pool/main/e/erofs-utils/erofs-utils_1.5-1_amd64.deb',
    '902aa0a3791f4dc86f223359141b0b39991e432b95687873502587329b8e843d',
  ],
};
const sha256 = data => createHash('sha256').update(data).digest('hex');
const init = new URL('./workspace-ubuntu/kw-init', import.meta.url);
const signature = sha256(Buffer.concat([await readFile(new URL(import.meta.url)), await readFile(init)]));
const image = fileURLToPath(new URL('../public/workspace-linux/runtime/ubuntu.erofs', import.meta.url));
const stamp = image + '.stamp';
if ((await readFile(stamp, 'utf8').catch(() => '')) === signature && (await stat(image).catch(() => null))?.size > 0) {
  process.exit(0);
}

const temp = await mkdtemp(join(tmpdir(), 'gareev-ubuntu-'));
const root = join(temp, 'root');
const run = (command, args) => execFileSync(command, args, {stdio: ['ignore', 'ignore', 'inherit']});
async function artifact(name) {
  const [url, expected] = inputs[name];
  const sourceCache = process.env.WORKSPACE_LINUX_SOURCE_CACHE;
  const cached = sourceCache && await readFile(join(sourceCache, name)).catch(() => undefined);
  const data = cached ?? await (async () => {
    const response = await fetch(url, {signal: AbortSignal.timeout(90_000)});
    if (!response.ok) throw new Error(name + ' download returned ' + response.status);
    return Buffer.from(await response.arrayBuffer());
  })();
  if (sha256(data) !== expected) throw new Error(name + ' checksum mismatch');
  const path = join(temp, name);
  await writeFile(path, data);
  return path;
}

// EROFS v1.5 does not expose -L. Set its standard volume_name field,
// then recalculate the CRC32C over the superblock block as mkfs does.
async function labelImage(path) {
  const file = await open(path, 'r+');
  try {
    const bytes = Buffer.alloc(4096);
    const {bytesRead} = await file.read(bytes, 0, bytes.length, 0);
    const offset = 1024;
    if (bytesRead !== 4096 || bytes.readUInt32LE(offset) !== 0xe0f5e1e2 ||
        bytes[offset + 12] !== 12 || !(bytes.readUInt32LE(offset + 8) & 1)) {
      throw new Error('Unexpected EROFS superblock layout.');
    }
    function checksum() {
      let crc = 0xffffffff;
      for (const byte of bytes.subarray(offset)) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0x82f63b78 : 0);
      }
      return crc >>> 0;
    }
    const old = bytes.readUInt32LE(offset + 4);
    bytes.writeUInt32LE(0, offset + 4);
    if (checksum() !== old) throw new Error('Generated EROFS superblock checksum failed.');
    bytes.fill(0, offset + 64, offset + 80);
    bytes.write('kwroot', offset + 64, 'ascii');
    bytes.writeUInt32LE(checksum(), offset + 4);
    await file.write(bytes, 0, bytes.length, 0);
  } finally { await file.close(); }
}

try {
  await mkdir(root, {recursive: true});
  const ubuntu = await artifact('ubuntu.tar.gz');
  let mkfs = 'mkfs.erofs';
  try { execFileSync(mkfs, ['--help'], {stdio: 'ignore'}); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (process.platform !== 'linux' || process.arch !== 'x64') {
      throw new Error('Install erofs-utils (mkfs.erofs) to build Ubuntu on this host.');
    }
    const deb = await artifact('mkfs.deb');
    const tool = join(temp, 'tool');
    await mkdir(tool);
    const archive = execFileSync('ar', ['p', deb, 'data.tar.xz'], {maxBuffer: 4 * 1024 * 1024});
    const archivePath = join(temp, 'tool.tar.xz');
    await writeFile(archivePath, archive);
    run('tar', ['-xJf', archivePath, '-C', tool]);
    mkfs = join(tool, 'usr/bin/mkfs.erofs');
  }
  run('tar', ['-xzf', ubuntu, '--no-same-owner', '-C', root]);
  const install = join(root, 'usr/local');
  await mkdir(join(install, 'sbin'), {recursive: true});
  await copyFile(init, join(install, 'sbin/kw-init'));
  await chmod(join(install, 'sbin/kw-init'), 0o755);
  await appendFile(join(root, 'etc/passwd'), 'user:x:1000:1000:Workspace:/home/user:/bin/bash\n');
  await appendFile(join(root, 'etc/group'), 'user:x:1000:\n');
  await appendFile(join(root, 'etc/shadow'), 'user:!:20000:0:99999:7:::\n');
  await mkdir(join(root, 'home/user'), {recursive: true});
  await writeFile(join(root, 'usr/lib/kw-distro'), 'ubuntu\n');
  await writeFile(join(root, 'etc/hostname'), 'workspace\n');
  await writeFile(join(root, 'etc/apt/sources.list'), '');
  await writeFile(join(root, 'etc/apt/sources.list.d/ubuntu.sources'), [
    'Types: deb', 'URIs: http://ubuntu.workspace.test/ubuntu-ports',
    'Suites: noble noble-updates noble-security', 'Components: main universe',
    'Architectures: arm64', 'Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg', '',
  ].join('\n'));
  await writeFile(join(root, 'etc/apt/apt.conf.d/90-workspace'), [
    'Acquire::Languages "none";', 'Acquire::PDiffs "false";',
    'Acquire::IndexTargets::deb::DEP-11::DefaultEnabled "false";',
    'Acquire::http::Pipeline-Depth "0";', '',
  ].join('\n'));
  const output = join(temp, 'ubuntu.erofs');
  // Uncompressed EROFS avoids the kernel's LZ4/vmap limitation. Browser boot reads ranges.
  // The pinned erofs-utils 1.5 uses 4 KiB blocks and does not accept -b.
  // labelImage verifies the block size before publishing the image.
  run(mkfs, ['--all-root', '-T1788827040', '-U861272b7-8838-44ca-b135-2bc337b683e3', output, root]);
  await labelImage(output);
  await mkdir(dirname(image), {recursive: true});
  await copyFile(output, image + '.new');
  await rename(image + '.new', image);
  await writeFile(stamp, signature);
  console.log('Ubuntu EROFS: ' + (await stat(image)).size + ' bytes');
} finally { await rm(temp, {recursive: true, force: true}); }
