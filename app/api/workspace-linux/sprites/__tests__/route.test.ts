/** @jest-environment node */
import {NextRequest, NextResponse} from 'next/server';
import {GET, POST} from '../route';

jest.mock('server-only', () => ({}), {virtual: true});
jest.mock('@/app/auth/withApiAuth', () => ({
  withApiAuth: (handle: (request: NextRequest, user: {id: string}) => Promise<NextResponse>) =>
    (request: NextRequest) => {
      const id = request.cookies.get('fixture')?.value;
      return id ? handle(request, {id}) : Promise.resolve(new NextResponse(null, {status: 401}));
    },
}));

const origin = 'https://workspace.fixture';
const request = (method: 'GET' | 'POST', headers: Record<string, string> = {}, body = '{"action":"start"}') =>
  new NextRequest(origin + '/api/workspace-linux/sprites', {
    method, headers: {origin, cookie: 'fixture=owner-fixture', 'content-type': 'application/json', ...headers},
    body: method === 'GET' ? undefined : body,
  });
const env = process.env;
const fetcher = jest.fn();
const originalFetch = global.fetch;
beforeEach(() => {
  process.env = {
    ...env, VERCEL_ENV: 'preview', WORKSPACE_SPRITES: '1', WORKSPACE_SPRITES_OWNER_ID: 'owner-fixture',
    WORKSPACE_SPRITE_NAME: 'pilot', WORKSPACE_SPRITE_ID: 'sprite-test', WORKSPACE_SPRITES_TOKEN: 'test-secret',
  };
  global.fetch = fetcher.mockReset();
});
afterEach(() => { process.env = env; global.fetch = originalFetch; });

test.each([
  {VERCEL_ENV: 'production'}, {VERCEL_ENV: 'development'}, {WORKSPACE_SPRITES: 'true'},
  {WORKSPACE_SPRITES_OWNER_ID: ''}, {WORKSPACE_SPRITE_NAME: '../other'}, {WORKSPACE_SPRITE_ID: ''},
  {WORKSPACE_SPRITES_TOKEN: ''},
])('hides the pilot without a complete private preview configuration %j', async (overrides) => {
  Object.assign(process.env, overrides);
  expect((await GET(request('GET'))).status).toBe(404);
  expect((await POST(request('POST'))).status).toBe(404);
  expect(fetcher).not.toHaveBeenCalled();
});

test('only accepts a same-origin owner session', async () => {
  for (const [headers, status] of [
    [{cookie: ''}, 401], [{cookie: 'fixture=other'}, 404], [{authorization: 'Bearer unrelated'}, 403],
    [{origin: 'https://other.fixture'}, 403], [{'sec-fetch-site': 'cross-site'}, 403],
  ] as const) {
    expect((await GET(request('GET', headers))).status).toBe(status);
    expect((await POST(request('POST', headers))).status).toBe(status);
  }
  const missingOrigin = request('POST');
  missingOrigin.headers.delete('origin');
  expect((await POST(missingOrigin)).status).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
});

test.each(['{', 'null', '[]', '{}', '{"action":"destroy"}', '{"action":"start","name":"other"}',
  '{"action":"probe","command":"pwd"}', '{"action":"stop","id":"another"}',
])('rejects invalid action payload %s before calling Fly', async (body) => {
  expect((await POST(request('POST', {}, body))).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});

test('requires JSON for actions', async () => {
  expect((await POST(request('POST', {'content-type': 'text/plain'}))).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});

test('reads only status and machine budget without waking the Sprite or disclosing its private configuration', async () => {
  fetcher.mockResolvedValueOnce(Response.json(configured('running')));
  const response = await GET(request('GET'));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({status: 'running', budget: {limitCents: 400, spentCents: 0, reached: false}});
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0];
  expect(String(url)).toBe('https://api.sprites.dev/v1/sprites/pilot');
  expect(init.method ?? 'GET').toBe('GET');
  expect(new Headers(init.headers).get('authorization')).toBe('Bearer test-secret');
  expect(new Headers(init.headers).has('cookie')).toBe(false);
});

test('sanitizes upstream errors', async () => {
  fetcher.mockResolvedValueOnce(Response.json({error: 'private-diagnostic test-secret'}, {status: 500}));
  const response = await GET(request('GET'));
  expect(response.status).toBe(502);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.text()).not.toMatch(/test-secret|private-diagnostic/);
});

function configured(status = 'cold') {
  return {
    id: 'sprite-test', name: 'pilot', backend: 'sprites_2', status, url_settings: {auth: 'sprite'},
    services: {}, config: {auto_idle: true, ephemeral_disk: false, idle_timeout_ms: 30000},
    spend_limit: {amount_cents: 400, month_spend_cents: 0, reached: false},
  };
}

function ready() {
  fetcher.mockResolvedValueOnce(Response.json(configured()))
    .mockResolvedValueOnce(Response.json({rules: [{domain: '*', action: 'deny'}]}));
}

test('start, inspect and stop operate on the configured Sprite only', async () => {
  ready();
  fetcher.mockResolvedValueOnce(new Response('{"type":"sprite_status"}\n{"type":"vm"}\n'));
  expect(await (await POST(request('POST'))).json()).toEqual({status: 'running'});
  fetcher.mockResolvedValueOnce(Response.json(configured('running')))
    .mockResolvedValueOnce(new Response('{"type":"sprite_stopped"}'))
    .mockResolvedValueOnce(Response.json(configured('warm')));
  expect(await (await POST(request('POST', {}, '{"action":"stop"}'))).json()).toEqual({status: 'stopped'});
  const writes = fetcher.mock.calls.filter(([, init]) => init.method === 'POST');
  expect(writes.map(([url]) => url)).toEqual(['start', 'stop'].map(op => 'https://api.sprites.dev/v1/sprites/pilot/' + op));
  for (const [, init] of fetcher.mock.calls) {
    expect(init).toMatchObject({redirect: 'error', cache: 'no-store'});
    expect(init.headers['Sprites-Api-Version']).toBe('2026-12-01');
  }
});

test('probe returns only versions and never forwards server credentials into the guest', async () => {
  for (const version of ['v24.22.3', '11.19.1']) {
    ready();
    fetcher.mockResolvedValueOnce(Response.json({type: 'exec', stdout: version + '\n', exit_status: 0, stderr: 'private'}));
  }
  const response = await POST(request('POST', {}, '{"action":"probe"}'));
  expect(await response.json()).toEqual({node: 'v24.22.3', npm: '11.19.1'});
  const commands = fetcher.mock.calls.filter(([url]) => url.endsWith('/exec')).map(([, init]) => JSON.parse(init.body));
  expect(commands).toEqual(['node', 'npm'].map(binary => ({
    argv: [binary, '--version'], stream: false, timeout_ms: 8000, max_output_bytes: 4096,
  })));
});

test('discard unexpected output from a guest', async () => {
  ready();
  fetcher.mockResolvedValueOnce(Response.json({type: 'exec', exit_status: 0, stdout: 'v24.22.3\nprivate output'}));
  const response = await POST(request('POST', {}, '{"action":"probe"}'));
  expect(response.status).toBe(502);
  expect(await response.json()).toEqual({error: 'upstream'});
});

test('production requires its explicit flag and the same signed-in owner', async () => {
  process.env.VERCEL_ENV = 'production';
  process.env.WORKSPACE_SPRITES = 'owner';
  expect((await GET(request('GET', {cookie: 'fixture=other'}))).status).toBe(404);
  expect((await POST(request('POST', {cookie: 'fixture=other'}))).status).toBe(404);
  expect(fetcher).not.toHaveBeenCalled();
  const machine = configured('warm');
  fetcher.mockResolvedValueOnce(Response.json({...machine, spend_limit: {...machine.spend_limit, month_spend_cents: null}}));
  const response = await GET(request('GET'));
  expect(await response.json()).toEqual({status: 'stopped', budget: {limitCents: 400, spentCents: null, reached: false}});
  expect(fetcher).toHaveBeenCalledTimes(1);
  process.env.VERCEL_ENV = 'preview';
  expect((await GET(request('GET'))).status).toBe(404);
});

test('an invalid spending cap is never presented as available credit', async () => {
  fetcher.mockResolvedValueOnce(Response.json({...configured(), spend_limit: null}));
  expect(await (await GET(request('GET'))).json()).toEqual({status: 'stopped', budget: null});
});
