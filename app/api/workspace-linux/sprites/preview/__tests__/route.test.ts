/** @jest-environment node */
import {NextRequest, NextResponse} from 'next/server';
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
const mockPreview = jest.fn();
jest.mock('@/lib/workspace-runtime/providers/sprites', () => ({
  spritesProvider: () => ({preview: mockPreview}),
}));

const origin = 'https://workspace.fixture';
const request = (body = '{}', headers: Record<string, string> = {}, query = '') =>
  new NextRequest(origin + '/api/workspace-linux/sprites/preview' + query, {
    method: 'POST', body, headers: {origin, cookie: 'fixture=owner', 'content-type': 'application/json', ...headers},
  });
const env = process.env;
beforeEach(() => {
  process.env = {
    ...env, VERCEL_ENV: 'preview', WORKSPACE_SPRITES: '1', WORKSPACE_SPRITES_TERMINAL: '1',
    WORKSPACE_SPRITES_OWNER_ID: 'owner', WORKSPACE_SPRITE_NAME: 'pilot',
    WORKSPACE_SPRITE_ID: 'sprite-test', WORKSPACE_SPRITES_TOKEN: 'test-secret',
  };
  mockPreview.mockReset();
});
afterEach(() => { process.env = env; });

test('only the configured owner on the enabled preview can request a snapshot', async () => {
  expect((await POST(request('{}', {cookie: ''}))).status).toBe(401);
  expect((await POST(request('{}', {cookie: 'fixture=other'}))).status).toBe(404);
  process.env.WORKSPACE_SPRITES_TERMINAL = '0';
  expect((await POST(request())).status).toBe(404);
  process.env.WORKSPACE_SPRITES_TERMINAL = '1';
  process.env.VERCEL_ENV = 'production';
  expect((await POST(request())).status).toBe(404);
  expect(mockPreview).not.toHaveBeenCalled();
});

test('rejects cross-origin, non-cookie and client-directed builds', async () => {
  const invalidHeaders: Record<string, string>[] = [
    {origin: 'https://other.fixture'}, {'sec-fetch-site': 'same-site'}, {authorization: 'Bearer other'},
  ];
  for (const headers of invalidHeaders) {
    expect((await POST(request('{}', headers))).status).toBe(403);
  }
  const missing = request();
  missing.headers.delete('origin');
  expect((await POST(missing)).status).toBe(403);
  for (const body of ['null', '[]', '{', '{"port":80}', '{"cmd":"build"}', '{"url":"https://example.org"}']) {
    expect((await POST(request(body))).status).toBe(400);
  }
  expect((await POST(request('{}', {}, '?path=other'))).status).toBe(400);
  expect((await POST(request('{}', {'content-type': 'text/plain'}))).status).toBe(400);
  expect(mockPreview).not.toHaveBeenCalled();
});

test('delivers uncached JSON and never serves HTML on the owner origin', async () => {
  const html = '<script>test()</script>';
  mockPreview.mockResolvedValueOnce(html);
  const res = await POST(request());
  expect(mockPreview).toHaveBeenCalledWith();
  expect(res.headers.get('cache-control')).toBe('private, no-store');
  expect(res.headers.get('content-type')).toContain('application/json');
  expect(res.headers.get('content-security-policy')).toContain('sandbox');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(await res.json()).toEqual({html});
});

test('bounds escaped JSON and hides provider logs and credentials', async () => {
  mockPreview.mockResolvedValueOnce('\0'.repeat(1024 ** 2));
  expect((await POST(request())).status).toBe(413);
  for (const code of ['not_running', 'access', 'too_large', 'build_failed', 'timeout'] as const) {
    mockPreview.mockRejectedValueOnce(new RuntimeError(code));
    expect(await (await POST(request())).json()).toEqual({error: code});
  }
  mockPreview.mockRejectedValueOnce(new Error('test-secret'));
  expect(await (await POST(request())).json()).toEqual({error: 'upstream'});
});
