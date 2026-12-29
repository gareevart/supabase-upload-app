/** @jest-environment node */
import {NextRequest, NextResponse} from 'next/server';
import {upgradeWebSocket} from '@vercel/functions';
import {GET} from '../route';

jest.mock('server-only', () => ({}), {virtual: true});
jest.mock('@vercel/functions', () => ({upgradeWebSocket: jest.fn()}));
jest.mock('@/app/auth/withApiAuth', () => ({
  withApiAuth: (handle: (request: NextRequest, user: {id: string}) => Promise<NextResponse>) =>
    (request: NextRequest) => {
      const id = request.cookies.get('fixture')?.value;
      return id ? handle(request, {id}) : Promise.resolve(new NextResponse(null, {status: 401}));
    },
}));

const origin = 'https://workspace.fixture';
const upgrade = {origin, upgrade: 'websocket'};
const request = (headers: Record<string, string> = {}, query = '') =>
  new NextRequest(origin + '/api/workspace-linux/sprites/terminal' + query, {
    headers: {cookie: 'fixture=owner', ...headers},
  });
const env = process.env;
const originalFetch = global.fetch;
const socket = jest.mocked(upgradeWebSocket);
beforeEach(() => {
  process.env = {
    ...env, VERCEL_ENV: 'preview', WORKSPACE_SPRITES: '1', WORKSPACE_SPRITES_TERMINAL: '1',
    WORKSPACE_SPRITES_OWNER_ID: 'owner', WORKSPACE_SPRITE_NAME: 'pilot',
    WORKSPACE_SPRITE_ID: 'sprite-test', WORKSPACE_SPRITES_TOKEN: 'test-secret',
  };
  global.fetch = jest.fn().mockRejectedValue(new Error('Unexpected Fly request'));
  socket.mockReset().mockResolvedValue(new Response(null, {status: 204}));
});
afterEach(() => {
  const fetcher = global.fetch;
  global.fetch = originalFetch;
  process.env = env;
  expect(fetcher).not.toHaveBeenCalled();
});

test('discovery exposes only the capability without upgrading or waking the VM', async () => {
  const response = await GET(request());
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toMatch(/no-store/);
  expect(await response.json()).toEqual({enabled: true});
  expect(socket).not.toHaveBeenCalled();
});

test.each([
  {VERCEL_ENV: 'production'}, {VERCEL_ENV: 'development'}, {WORKSPACE_SPRITES: '0'},
  {WORKSPACE_SPRITES_TERMINAL: '0'}, {WORKSPACE_SPRITES_TERMINAL: 'true'},
  {WORKSPACE_SPRITES_OWNER_ID: ''}, {WORKSPACE_SPRITE_ID: ''}, {WORKSPACE_SPRITE_NAME: '../other'},
  {WORKSPACE_SPRITES_TOKEN: ''},
])('hides discovery and upgrades without the complete Preview binding %j', async overrides => {
  Object.assign(process.env, overrides);
  expect((await GET(request())).status).toBe(404);
  expect((await GET(request(upgrade))).status).toBe(404);
  expect(socket).not.toHaveBeenCalled();
});

test('requires an owner session for both paths and rejects client-selected targets', async () => {
  for (const headers of [{}, upgrade]) {
    for (const [extra, status] of [
      [{cookie: ''}, 401], [{cookie: 'fixture=other'}, 404], [{authorization: 'Bearer unrelated'}, 403],
      [{origin: 'https://other.fixture'}, 403], [{'sec-fetch-site': 'cross-site'}, 403],
    ] as const) {
      expect((await GET(request({...headers, ...extra}))).status).toBe(status);
    }
    expect((await GET(request(headers, '?cmd=other'))).status).toBe(400);
  }
  expect(socket).not.toHaveBeenCalled();
});

test('upgrades require an exact origin even for sibling hosts', async () => {
  const blocked: Record<string, string>[] = [
    {upgrade: 'websocket'}, {'sec-websocket-key': 'fixture'}, {...upgrade, origin: 'null'},
    {...upgrade, 'sec-fetch-site': 'same-site'},
    {...upgrade, origin: 'https://other.workspace.fixture', 'sec-fetch-site': 'same-site'},
  ];
  for (const headers of blocked) {
    expect((await GET(request(headers))).status).toBe(403);
  }
  expect(socket).not.toHaveBeenCalled();
});

test.each([upgrade, {origin, 'sec-websocket-key': 'fixture'}])('accepts the owner WebSocket upgrade %j', async headers => {
  expect((await GET(request(headers))).status).toBe(204);
  expect(socket).toHaveBeenCalledTimes(1);
});

test('does not return runtime diagnostics when WebSocket upgrades are unavailable', async () => {
  socket.mockRejectedValueOnce(new Error('private-diagnostic test-secret'));
  const response = await GET(request(upgrade));
  expect(response.status).toBe(503);
  expect(await response.text()).not.toMatch(/private-diagnostic|test-secret/);
  expect(socket).toHaveBeenCalledTimes(1);
});
