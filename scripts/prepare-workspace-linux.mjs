import {createHash} from 'node:crypto';
import {copyFile, cp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dirname, join} from 'node:path';

if (process.env.VERCEL_ENV === 'production' && process.env.WORKSPACE_BROWSER_LINUX !== '1') process.exit(0);

const require = createRequire(import.meta.url);
const version = '0.3.0-261211-8c60aa6';
const out = new URL('../public/workspace-linux/runtime/', import.meta.url);
if (Number(process.versions.node.split('.')[0]) === 24 && Number(process.versions.node.split('.')[1]) < 20) {
  throw new Error('Workspace Linux requires Node.js 24.20 or later.');
}
const installed = require('unkernel/package.json');
if (installed.version !== version) throw new Error('Unexpected Workspace Unkernel version.');
const dist = join(dirname(require.resolve('unkernel/package.json')), 'dist');
await mkdir(out, {recursive: true});
for (const name of ['web.mjs', 'unkernel.wasm']) await copyFile(join(dist, name), new URL(name, out));
await cp(join(dist, '_chunks'), new URL('_chunks/', out), {recursive: true, filter: path => !path.endsWith('.d.mts')});
for (const name of ['LICENSE', 'LICENSE-MIT', 'THIRD-PARTY.md']) await copyFile(join(dist, '..', name), new URL(name, out));
execFileSync(process.execPath, [fileURLToPath(new URL('./build-workspace-ubuntu.mjs', import.meta.url))], {stdio: 'inherit'});
const nodeArchive = new URL('node-v24.22.3-linux-arm64.tar.gz', out);
const hash = data => createHash('sha256').update(data).digest('hex');
const expected = '261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8';
const cached = await readFile(nodeArchive).catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
if (!cached || hash(cached) !== expected) {
  const response = await fetch('https://nodejs.org/dist/v24.22.3/node-v24.22.3-linux-arm64.tar.gz',
    {signal: AbortSignal.timeout(90_000)});
  if (!response.ok) throw new Error('Cannot fetch pinned Node.js: ' + response.status);
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.length !== 58051304 || hash(data) !== expected) throw new Error('Node.js archive checksum mismatch.');
  await writeFile(nodeArchive, data);
}
