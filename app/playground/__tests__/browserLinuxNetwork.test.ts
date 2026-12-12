/** @jest-environment node */

import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const codexArchivePath = '/@openai/codex/-/codex-0.177.4-linux-arm64.tgz';

const workerSource = readFileSync('public/workspace-linux/worker.mjs', 'utf8')
  .replace(/^import .*?;\r?\n/gm, '')
  .replaceAll('import.meta.url', '"https://preview.example/workspace-linux/worker.mjs"');

function openWorker() {
  const request = jest.fn(async (_url: string, init: RequestInit) => {
    // Model an authenticated Preview: anonymous requests get a login redirect,
    // which fetch rejects because redirects are deliberately disabled.
    if (_url.startsWith('https://preview.example/') && init.credentials !== 'same-origin') {
      throw new TypeError('Preview login redirect');
    }
    return new Response('fixture', {status: 200});
  });
  const packageFetch = vm.runInNewContext(workerSource + '\npackageFetch', {
    self: {location: {origin: 'https://preview.example'}}, URL, Response, Headers, AbortSignal, Blob, fetch: request, codexArchivePath,
  }) as (input: Request, kind: 'ubuntu' | 'node' | 'npm') => Promise<Response> | Response;
  return {packageFetch, request};
}

test('a distro request uses the same-origin Preview session but does not forward guest headers', async () => {
  const {packageFetch, request} = openWorker();
  const response = await packageFetch(new Request('http://ubuntu.workspace.test/ubuntu-ports/dists/noble/InRelease', {
    headers: {Authorization: 'fixture', Cookie: 'guest=fixture'},
  }), 'ubuntu');
  expect(response.status).toBe(200);
  expect(request).toHaveBeenCalledWith(
    'https://preview.example/api/workspace-linux/ubuntu/dists/noble/InRelease',
    expect.objectContaining({credentials: 'same-origin', redirect: 'error', headers: undefined}),
  );
});

test('npm registry access never uses the Preview session', async () => {
  const {packageFetch, request} = openWorker();
  await packageFetch(new Request('http://npm.workspace.test/@gravity-ui%2fcreate', {
    headers: {Authorization: 'fixture'},
  }), 'npm');
  expect(request).toHaveBeenCalledWith('https://registry.npmjs.org/@gravity-ui%2fcreate',
    expect.objectContaining({credentials: 'omit', redirect: 'error', headers: {Accept: '*/*'}}));
});

test('the Ubuntu bridge rejects paths outside the fixed mirror', async () => {
  const {packageFetch, request} = openWorker();
  expect((await packageFetch(new Request('http://ubuntu.workspace.test/ubuntu-ports/dists/%2Fother'), 'ubuntu')).status).toBe(404);
  expect(request).not.toHaveBeenCalled();
});


test('the Codex archive is streamed from the anonymous registry', async () => {
  const {packageFetch, request} = openWorker();
  const response = await packageFetch(new Request('http://npm.workspace.test' + codexArchivePath), 'npm');
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('fixture');
  expect(request).toHaveBeenCalledWith('https://registry.npmjs.org' + codexArchivePath,
    expect.objectContaining({credentials: 'omit', redirect: 'error'}));
});
