/** @jest-environment node */
import {NextRequest, NextResponse} from 'next/server';
import {MAX_CODE_BYTES} from '@/lib/playground/input';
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
const mockRun = jest.fn();
jest.mock('@/lib/workspace-runtime/providers/sprites', () => ({
  spritesProvider: () => ({runProject: mockRun}),
}));

const origin = 'https://workspace.fixture';
const project = {
  root: 'demo',
  workspace: {
    folders: ['demo'], entry: 'demo/index.html',
    files: [
      {name: 'demo/package.json', content: '{"dependencies":{"react":"^19"},"devDependencies":{"vite":"8"}}'},
      {name: 'demo/index.html', content: '<div id="root"></div>'},
    ],
  },
};
const request = (input: unknown = project, headers: Record<string, string> = {}, query = '') =>
  new NextRequest(origin + '/api/workspace-linux/sprites/run' + query, {
    method: 'POST', body: JSON.stringify(input), headers: {origin, cookie: 'fixture=owner', 'content-type': 'application/json', ...headers},
  });
const env = process.env;
beforeEach(() => {
  process.env = {
    ...env, VERCEL_ENV: 'preview', WORKSPACE_SPRITES: '1', WORKSPACE_SPRITES_TERMINAL: '1',
    WORKSPACE_SPRITES_OWNER_ID: 'owner', WORKSPACE_SPRITE_NAME: 'pilot',
    WORKSPACE_SPRITE_ID: 'sprite-test', WORKSPACE_SPRITES_TOKEN: 'test-secret',
  };
  mockRun.mockReset();
});
afterEach(() => { process.env = env; });

test('checks same origin, enabled pilot, cookie and ownership before a metered build', async () => {
  expect((await POST(request(project, {cookie: ''}))).status).toBe(401);
  expect((await POST(request(project, {cookie: 'fixture=other'}))).status).toBe(404);
  expect((await POST(request(project, {origin: 'https://elsewhere.fixture'}))).status).toBe(403);
  expect((await POST(request(project, {'sec-fetch-site': 'same-site'}))).status).toBe(403);
  expect((await POST(request(project, {authorization: 'Bearer fake'}))).status).toBe(403);
  const missing = request();
  missing.headers.delete('origin');
  expect((await POST(missing)).status).toBe(403);
  process.env.WORKSPACE_SPRITES_TERMINAL = '0';
  expect((await POST(request())).status).toBe(404);
  expect(mockRun).not.toHaveBeenCalled();
});

test('never accepts commands, arbitrary targets, malformed trees or oversized source', async () => {
  for (const input of [null, false, [], {}, {...project, command: 'command'}, {...project, root: 1},
    {...project, workspace: {...project.workspace, folders: ['demo', '../oops']}},
    {...project, workspace: {...project.workspace, files: [
      ...project.workspace.files, {name: 'demo/main.js', content: 'a'.repeat(MAX_CODE_BYTES)},
    ]}},
  ]) expect((await POST(request(input))).status).toBe(400);
  expect((await POST(request(project, {}, '?target=x'))).status).toBe(400);
  for (const root of ['.', '../demo', '/demo', 'demo/', 'demo/missing']) {
    expect((await POST(request({...project, root}))).status).toBe(422);
  }
  expect(mockRun).not.toHaveBeenCalled();
});

test('isolates the selected project, omits credentials and returns sandboxed uncached JSON', async () => {
  const html = '<script>test()</script>';
  mockRun.mockResolvedValueOnce(html);
  const workspace = {
    ...project.workspace,
    files: [
      ...project.workspace.files,
      {name: 'demo/.env.local', content: 'private'},
      {name: 'demo/.npmrc', content: 'private'},
      {name: 'other.js', content: 'unrelated'},
    ],
  };
  const res = await POST(request({...project, workspace}));
  expect(mockRun).toHaveBeenCalledWith(project.workspace, 'demo');
  expect(res.headers.get('cache-control')).toBe('private, no-store');
  expect(res.headers.get('content-type')).toContain('application/json');
  expect(res.headers.get('content-security-policy')).toContain('sandbox');
  expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  expect(await res.json()).toEqual({html});
});

test('bounds escaped JSON, returns actionable codes and hides provider logs', async () => {
  mockRun.mockResolvedValueOnce('\0'.repeat(1024 ** 2));
  expect((await POST(request())).status).toBe(413);
  for (const code of ['access', 'unsupported', 'install_failed', 'build_failed', 'too_large', 'timeout', 'budget', 'busy'] as const) {
    mockRun.mockRejectedValueOnce(new RuntimeError(code));
    const res = await POST(request());
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await res.json()).toEqual({error: code});
  }
  mockRun.mockRejectedValueOnce(new Error('test-secret'));
  expect(await (await POST(request())).json()).toEqual({error: 'upstream'});
});
