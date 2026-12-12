import assert from 'node:assert/strict';
import test from 'node:test';
import {MemoryFs} from 'unkernel';
import {codexSandboxRoots, projectSnapshot} from '../../public/workspace-linux/project-fs.mjs';
import {relayCodexConnection} from '../../public/workspace-linux/codex-bridge.mjs';

test('temporary sandbox mountpoints do not appear in the project or remove user files', () => {
  const fs = new MemoryFs({'.agents': {'instructions.md': 'keep'}, 'index.js': 'example'});
  const roots = codexSandboxRoots(fs);
  assert.equal(roots.acquire(), true);
  assert.equal(roots.acquire(), false);
  assert(fs.stat('/.aws'));
  assert(!projectSnapshot(fs, undefined, roots.owned).folders.includes('.aws'));
  fs.writeFile('/.aws/user-file', 'new user file');
  roots.release();
  assert.equal(fs.readText('/.agents/instructions.md'), 'keep');
  assert.equal(fs.readText('/.aws/user-file'), 'new user file');
  assert.equal(fs.stat('/.git'), undefined);
});

function connectionFor(payload) {
  const chunks = [];
  const socket = {
    readable: new ReadableStream({start(controller) {
      controller.enqueue(new TextEncoder().encode(JSON.stringify(payload) + '\n'));
      controller.close();
    }}),
    writable: new WritableStream({write(chunk) {
      chunks.push(typeof chunk === 'string' ? chunk : new TextDecoder().decode(chunk));
    }}),
    closed: new Promise(() => {}), close() {}, reset() {},
  };
  return {socket, chunks};
}

test('the relay forwards only fixed same-origin endpoints and passes event streams through', async () => {
  const conn = connectionFor({method: 'POST', path: '/v1/responses', body: '{}', url: 'https://external.fixture'});
  await relayCodexConnection(conn.socket, 'https://workspace.fixture', async (url, options) => {
    assert.equal(url, 'https://workspace.fixture/api/workspace-linux/codex/responses');
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, '{}');
    return new Response('event: response.completed\ndata: {}\n\n', {headers: {'Content-Type': 'text/event-stream'}});
  });
  assert.deepEqual(JSON.parse(conn.chunks[0]), {status: 200, type: 'text/event-stream'});
  assert.match(conn.chunks.slice(1).join(''), /response.completed/);

  const outside = connectionFor({method: 'POST', path: 'https://external.fixture/v1/responses', body: '{}'});
  let forwarded = false;
  await relayCodexConnection(outside.socket, 'https://workspace.fixture', () => {forwarded = true;});
  assert(!forwarded);
});
