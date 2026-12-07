import {createHash} from 'node:crypto';
import {copyFile, cp, mkdir, readFile, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';

if (process.env.VERCEL_ENV === 'production' && process.env.WORKSPACE_BROWSER_LINUX !== '1') process.exit(0);

const require = createRequire(import.meta.url);
const version = '0.3.0-261202-b033dc7';
const out = new URL('../public/workspace-linux/runtime/', import.meta.url);
const installed = require('unkernel/package.json');
if (installed.version !== version) throw new Error('Update the pinned Alpine image when upgrading unkernel.');
const dist = join(dirname(require.resolve('unkernel/package.json')), 'dist');
await mkdir(out, {recursive: true});
for (const name of ['web.mjs', 'unkernel.wasm']) await copyFile(join(dist, name), new URL(name, out));
await cp(join(dist, '_chunks'), new URL('_chunks/', out), {recursive: true, filter: path => !path.endsWith('.d.mts')});
for (const name of ['LICENSE', 'LICENSE-MIT', 'THIRD-PARTY.md']) await copyFile(join(dist, '..', name), new URL(name, out));
const image = new URL('alpine.erofs', out);
const hash = data => createHash('sha256').update(data).digest('hex');
const expected = '2826402c876e22d1ac0fa07d9324eb66273234aaaf8e81b8b8521db517e3c395';
const cached = await readFile(image).catch(error => {
  if (error.code !== 'ENOENT') throw error;
});
if (!cached || hash(cached) !== expected) {
  const response = await fetch('https://github.com/pithings/unkernel/releases/download/v' + version + '/alpine.erofs',
    {signal: AbortSignal.timeout(60_000)});
  if (!response.ok) throw new Error('Cannot fetch the pinned Alpine image: ' + response.status);
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.length !== 4046848 || hash(data) !== expected) throw new Error('Alpine image checksum mismatch.');
  await writeFile(image, data);
}
