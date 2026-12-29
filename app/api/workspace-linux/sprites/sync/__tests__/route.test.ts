/** @jest-environment node */
import {NextRequest, NextResponse} from 'next/server';
import {MAX_CODE_BYTES, MAX_REQUEST_BYTES} from '@/lib/playground/input';
import {RuntimeError} from '@/lib/workspace-runtime/types';
import {POST} from '../route';

jest.mock('server-only', () => ({}), {virtual: true});
jest.mock('@/app/auth/withApiAuth', () => ({
  withApiAuth: (handle: (request: NextRequest, user: {id: string}) => Promise<NextResponse>) =>
    (request: NextRequest) => {
      const id = request.cookies.get('fixture')?.value;
      return id ? handle(request, {id}) : Promise.resolve(new NextResponse(null, {status: 401}));
    },
}));
const mockSync = jest.fn();
jest.mock('@/lib/workspace-runtime/providers/sprites', () => ({
  spritesProvider: () => ({syncFiles: mockSync}),
}));

const origin = 'https://workspace.fixture';
const request = (body: unknown = {changes: []}, headers: Record<string, string> = {}, query = '') =>
  new NextRequest(origin + '/api/workspace-linux/sprites/sync' + query, {
    method: 'POST',
    headers: {origin, cookie: 'fixture=owner', 'content-type': 'application/json', ...headers},
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const file = {kind: 'file', path: 'src/main.ts', before: null, after: 'Привет'};
const folder = {kind: 'folder', path: 'src', create: true};
const workspace = {files: [{name: file.path, content: file.after}], folders: ['src'], entry: file.path};
const env = process.env;
beforeEach(() => {
  process.env = {
    ...env, VERCEL_ENV: 'preview', WORKSPACE_SPRITES: '1', WORKSPACE_SPRITES_TERMINAL: '1',
    WORKSPACE_SPRITES_OWNER_ID: 'owner', WORKSPACE_SPRITE_NAME: 'pilot',
    WORKSPACE_SPRITE_ID: 'sprite-test', WORKSPACE_SPRITES_TOKEN: 'test-secret',
  };
  mockSync.mockReset().mockResolvedValue(workspace);
});
afterEach(() => { process.env = env; });

test.each([
  {VERCEL_ENV: 'production'}, {WORKSPACE_SPRITES: '0'}, {WORKSPACE_SPRITES_TERMINAL: '0'},
  {WORKSPACE_SPRITES_OWNER_ID: ''}, {WORKSPACE_SPRITE_ID: ''}, {WORKSPACE_SPRITES_TOKEN: ''},
])('requires a complete terminal Preview binding %j', async overrides => {
  Object.assign(process.env, overrides);
  expect((await POST(request())).status).toBe(404);
  expect(mockSync).not.toHaveBeenCalled();
});

test('rejects other users, bearer tokens, sibling origins and client-selected targets', async () => {
  for (const [headers, status] of [
    [{cookie: ''}, 401], [{cookie: 'fixture=other'}, 404], [{authorization: 'Bearer unrelated'}, 403],
    [{origin: 'https://other.fixture'}, 403], [{'sec-fetch-site': 'same-site'}, 403],
    [{'sec-fetch-site': 'cross-site'}, 403],
  ] as const) {
    expect((await POST(request(undefined, headers))).status).toBe(status);
  }
  const missing = request();
  missing.headers.delete('origin');
  expect((await POST(missing)).status).toBe(403);
  expect((await POST(request(undefined, {}, '?sprite=other'))).status).toBe(400);
  expect(mockSync).not.toHaveBeenCalled();
});

test('rejects malformed edits, ambiguous paths and excluded files before contacting the provider', async () => {
  for (const body of [
    '{', 'null', [], {}, {changes: null}, {changes: {}, cmd: 'sh'}, {changes: [], id: 'other'},
    {changes: [null]}, {changes: [file, file]}, {changes: [{...file, exec: 'pwd'}]},
    {changes: [{...folder, content: ''}]}, {changes: [{...file, after: null}]},
    {changes: [{...file, before: '\0'}]}, {changes: [{...file, after: '\ud800'}]},
    ...['../app', '/etc/passwd', 'src/.env.local', 'node_modules/a', 'private.key', '.GIT/config']
      .map(path => ({changes: [{...file, path}]})),
  ]) {
    const response = await POST(request(body));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({error: 'invalid_changes'});
  }
  expect(mockSync).not.toHaveBeenCalled();
});

test('bounds the JSON stream and the total UTF-8 size of both versions independently', async () => {
  expect((await POST(request(undefined, {'content-type': 'text/plain'}))).status).toBe(400);
  expect((await POST(request(' '.repeat(MAX_REQUEST_BYTES) + '{"changes":[]}'))).status).toBe(400);
  const content = 'я'.repeat(MAX_CODE_BYTES / 2);
  for (const key of ['before', 'after']) {
    const changes = [{...file, [key]: content}, {...file, path: 'other', [key]: 'x'}];
    expect((await POST(request({changes}))).status).toBe(400);
  }
  expect(mockSync).not.toHaveBeenCalled();
  const changes = [{...file, before: content, after: 'z'.repeat(MAX_CODE_BYTES)}];
  expect((await POST(request({changes}))).status).toBe(200);
});

test.each([{changes: []}, {changes: [folder, file]}])('returns an uncached snapshot for %j', async body => {
  const response = await POST(request(body, {'sec-fetch-site': 'same-origin'}));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual({workspace});
  expect(mockSync).toHaveBeenCalledTimes(1);
  expect(mockSync).toHaveBeenCalledWith(body.changes);
});

test('distinguishes conflicts, unavailable machines and unsupported files without disclosing diagnostics', async () => {
  for (const [code, status] of [
    ['conflict', 409], ['offline', 409], ['unsupported', 422], ['budget', 429], ['timeout', 504], ['upstream', 502],
  ] as const) {
    mockSync.mockRejectedValueOnce(code === 'upstream' ? new Error('private-diagnostic test-secret') : new RuntimeError(code));
    const response = await POST(request());
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({error: code});
  }
});
