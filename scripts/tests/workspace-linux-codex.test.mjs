import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {codexGuestLauncher, codexVersion} from '../../public/workspace-linux/codex-guest.mjs';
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

test('Codex launcher uses the relay model and rejects missing or unsafe model IDs before starting', () => {
  const root = mkdtempSync(join(tmpdir(), 'codex-launcher-'));
  try {
    const bin = join(root, '.local', 'share', 'gareev-workspace-codex', codexVersion, 'bin');
    mkdirSync(bin, {recursive: true});
    writeFileSync(join(bin, 'codex'), `#!/bin/bash
printf '%s\\n' "$@" > "$HOME/args"
for arg; do
  if [[ $arg == model_catalog_json=* ]]; then
    conf=$(printf '%s' "$arg" | sed 's/^model_catalog_json=.//;s/.$//')
    cp -- "$conf" "$HOME/model-catalog.json"
  fi
done
`, {mode: 0o700});
    writeFileSync(join(root, 'kwbox'), '#!/bin/bash\nread -r msg\n' +
      'if [[ $msg == *\'"/status"\'* ]]; then printf \'%s\\n\' \'{"status":200,"type":"application/json"}\' "$STATUS_BODY"; ' +
      'else printf \'%s\\n\' \'{"status":200,"type":"application/json"}\' \'{}\'; fi\n', {mode: 0o700});
    writeFileSync(join(root, 'bridge'), '#!/bin/bash\nprintf "12345" > "$1"\n', {mode: 0o700});
    const launcher = codexGuestLauncher
      .replaceAll('/usr/bin/kwbox', '"' + join(root, 'kwbox') + '"')
      .replace('/usr/local/bin/node /run/gareev-workspace-codex-bridge.cjs', 'bash "' + join(root, 'bridge') + '"')
      .replace('if [ ! -x /usr/local/bin/node ]; then', 'if false; then')
      .replace('cd /workspace', 'cd "$HOME"');
    const run = STATUS_BODY => spawnSync('bash', ['-c', launcher], {
      env: {...process.env, HOME: root, STATUS_BODY}, encoding: 'utf8', timeout: 5000,
    });
    for (const invalid of ['{}', '{"model":"$(echo injected)"}']) {
      const failed = run(invalid);
      assert.equal(failed.status, 1, failed.stderr);
      assert.match(failed.stderr, /did not return a Codex model/);
    }
    const result = run('{"model":"gpt-6-luna"}');
    assert.equal(result.status, 0, result.stderr);
    const args = readFileSync(join(root, 'args'), 'utf8').trim().split('\n');
    assert(args.includes('model="gpt-6-luna"'));
    assert(args.includes('model_providers.workspace.base_url="http://127.0.0.1:12345/v1"'));
    assert(args.includes('workspace-write'));
    assert(args.includes('on-request'));
    assert(args.includes('features.incremental_tools=false'));
    assert(args.includes('features.incremental_tools_legacy=false'));
    const {models} = JSON.parse(readFileSync(join(root, 'model-catalog.json'), 'utf8'));
    assert.equal(models.length, 1);
    assert.equal(models[0].slug, 'gpt-6-luna');
    assert.equal(models[0].tool_mode, 'direct');
    assert.equal(models[0].use_responses_lite, false);
    assert.deepEqual(models[0].input_modalities, ['text']);
  } finally {
    rmSync(root, {recursive: true, force: true});
  }
});
