import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { mcpHandler } from '../lib/gareev-mcp/http';
import { authorizeMcp, buildGareevMcp } from '../lib/gareev-mcp/db';

const VALID = 'sk_' + '1'.repeat(64);
const FAKE = 'sk_' + '0'.repeat(64);
const owner = { userId: '00000000-0000-4000-8000-000000000042' };
const authHeader = { authorization: 'Bearer ' + VALID };
const handle = mcpHandler(async (key) =>
  key === VALID ? { identity: owner } : { status: 401 }, buildGareevMcp);
const request = (body: unknown, headers: HeadersInit = authHeader, method = 'POST') =>
  new Request('https://gareev.work/mcp', {
    method, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
    ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
  });

before(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test-project.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture-do-not-use';
});

test('anonymous and incorrect API keys cannot initialize, including website cookies alone', async () => {
  const probes: HeadersInit[] = [{}, { authorization: 'Bearer ' + FAKE }, { cookie: 'sb-fake=fixture' }];
  for (const headers of probes) {
    const r = await handle(request({}, headers));
    assert.equal(r.status, 401);
    assert.ok(r.headers.get('www-authenticate')?.startsWith('Bearer '));
    assert.equal(r.headers.get('cache-control'), 'no-store');
  }
});

test('calls with an untrusted browser Origin are rejected', async () => {
  const r = await handle(request({}, { ...authHeader, origin: 'https://example.org' }));
  assert.equal(r.status, 403);
});

test('an approved client can initialize over stateless Streamable HTTP and list the original tools', async () => {
  const init = await handle(request({ jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'smoke-test', version: '1' } } }));
  assert.equal(init.status, 200);
  assert.equal(init.headers.get('mcp-session-id'), null);
  const initialized = await init.json();
  assert.equal(initialized.result.serverInfo.name, 'gareev-app-mcp');
  const tools = await handle(request({ jsonrpc: '2.0', id: 2, method: 'tools/list' },
    { ...authHeader, 'mcp-protocol-version': initialized.result.protocolVersion }));
  assert.equal(tools.status, 200);
  const list = await tools.json();
  assert.equal(list.result.tools.length, 8);
  assert.equal(list.result.tools.filter((x: { annotations?: { readOnlyHint?: boolean } }) =>
    !x.annotations?.readOnlyHint).length, 1);
  assert.ok(list.result.tools.some((x: { name: string }) => x.name === 'create_blog_post'));
});

test('GET cannot open SSE and validated clients cannot publish or access another account images', async () => {
  assert.equal((await handle(request(undefined, authHeader, 'GET'))).status, 405);
  const p = (name: string, args: object) => request({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name, arguments: args } });
  const create = await (await handle(p('create_blog_post', {title: 'Draft', content: 'text', published: true}))).json();
  assert.ok(create.error || create.result.isError);
  const images = await (await handle(p('get_images', {user_id: '00000000-0000-4000-8000-000000000001'}))).json();
  assert.equal(images.result.isError, true);
});

test('malformed and oversized bodies and a denied role do not reach the tool handler', async () => {
  const bad = new Request('https://gareev.work/mcp', { method: 'POST', headers: { ...authHeader, 'content-type':'application/json' }, body: '[' });
  assert.equal((await handle(bad)).status, 400);
  assert.equal((await handle(request({ text: 'x'.repeat(512_001) }))).status, 413);
  const deny = mcpHandler(async () => ({ status: 403 }), () => { throw new Error('not reached'); });
  assert.equal((await deny(request({}))).status, 403);
});

test('database role and dedicated key name must be checked before granting access', async () => {
  const oldFetch = globalThis.fetch;
  let roleAllowed = false;
  let keyAllowed = true;
  const responses: string[] = [];
  globalThis.fetch = async (input) => {
    const u = new URL(input instanceof Request ? input.url : input);
    responses.push(u.pathname);
    if (u.pathname.endsWith('/rpc/validate_api_key')) return Response.json([{ is_valid: true, user_id: owner.userId, key_id: 'fixture' }]);
    if (u.pathname.endsWith('/api_keys')) {
      assert.equal(u.searchParams.get('name'), 'eq.Gareev MCP');
      assert.equal(u.searchParams.get('user_id'), 'eq.' + owner.userId);
      return Response.json(keyAllowed ? [{id:'fixture'}] : []);
    }
    if (u.pathname.endsWith('/user_roles')) {
      assert.equal(u.searchParams.get('role'), 'eq.admin');
      assert.equal(u.searchParams.get('user_id'), 'eq.' + owner.userId);
      return Response.json(roleAllowed ? [{user_id:owner.userId}] : []);
    }
    throw Error('Unexpected database request');
  };
  try {
    assert.deepEqual(await authorizeMcp(VALID), { status: 403 });
    roleAllowed = true;
    keyAllowed = false;
    assert.deepEqual(await authorizeMcp(VALID), { status: 403 });
    keyAllowed = true;
    assert.deepEqual(await authorizeMcp(VALID), { identity: owner });
    assert.equal(responses.length, 9);
  } finally { globalThis.fetch = oldFetch; }
});

test('Claude x-api-key uses the same credential validation and can list tools', async () => {
  const good = await handle(request({ jsonrpc: '2.0', id: 4, method: 'tools/list' }, { 'x-api-key': VALID }));
  assert.equal(good.status, 200);
  assert.equal((await good.json()).result.tools.length, 8);
  for (const key of [FAKE, 'Bearer ' + VALID, VALID + ', ' + FAKE]) {
    const bad = await handle(request({}, { 'x-api-key': key }));
    assert.equal(bad.status, 401);
  }
  const both = await handle(request({}, { ...authHeader, 'x-api-key': VALID }));
  assert.equal(both.status, 400);
});
