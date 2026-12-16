/** @jest-environment node */
import {NextRequest, NextResponse} from 'next/server';
import {GET} from '../status/route';
import {POST} from '../responses/route';
import {readPersonalOpenAiKey} from '@/lib/openai-chat';

jest.mock('server-only', () => ({}), {virtual: true});
jest.mock('@/app/auth/withApiAuth', () => ({
  withApiAuth: (handle: (request: NextRequest, user: {id: string}) => Promise<NextResponse>) =>
    (request: NextRequest) => request.headers.get('cookie') === 'fixture=known'
      ? handle(request, {id: 'workspace-owner'})
      : Promise.resolve(new NextResponse(null, {status: 401})),
}));
jest.mock('@/lib/openai-chat', () => ({readPersonalOpenAiKey: jest.fn()}));

const origin = 'https://workspace.fixture';
const input = [{type: 'message', role: 'user', content: [{type: 'input_text', text: 'Read the project'}]}];
const valid = {model: 'gpt-6-luna', input, stream: true, tools: [{type: 'function', name: 'exec_command'}]};
const prepare = (body: unknown = valid, headers: Record<string, string> = {}) => new NextRequest(origin + '/api/workspace-linux/codex/responses', {
  method: 'POST',
  headers: {origin, cookie: 'fixture=known', 'x-gareev-workspace-codex': '1', 'content-type': 'application/json', ...headers},
  body: JSON.stringify(body),
});
const fetcher = jest.fn();
const originalFetch = global.fetch;
beforeEach(() => {
  global.fetch = fetcher;
  fetcher.mockReset();
  (readPersonalOpenAiKey as jest.Mock).mockReset().mockResolvedValue('owner-secret-fixture');
});
afterAll(() => { global.fetch = originalFetch; });

test('does not call an upstream or read a key with a missing session or wrong origin', async () => {
  expect((await POST(prepare(valid, {cookie: ''}))).status).toBe(401);
  expect((await POST(prepare(valid, {origin: 'https://external.fixture'}))).status).toBe(403);
  expect((await POST(prepare(valid, {authorization: 'Bearer guest-supplied'}))).status).toBe(403);
  expect(readPersonalOpenAiKey).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});

test('does not fall back to site keys', async () => {
  (readPersonalOpenAiKey as jest.Mock).mockResolvedValue(null);
  const response = await GET(new NextRequest(origin + '/api/workspace-linux/codex/status', {
    headers: {cookie: 'fixture=known', 'x-gareev-workspace-codex': '1'},
  }));
  expect(response.status).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
});

test('uses only the current owner key and streams from the fixed OpenAI endpoint', async () => {
  fetcher.mockResolvedValue(new Response('event: response.completed\ndata: {}\n\n', {
    headers: {'Content-Type': 'text/event-stream'},
  }));
  const response = await POST(prepare({
    ...valid, store: true, max_output_tokens: 9000000, base_url: 'https://external.fixture', background: true,
  }));
  expect(readPersonalOpenAiKey).toHaveBeenCalledWith('workspace-owner');
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe('https://api.openai.com/v1/responses');
  expect(init.headers.Authorization).toBe('Bearer owner-secret-fixture');
  expect(init.headers.Cookie).toBeUndefined();
  expect(JSON.parse(init.body)).toMatchObject({stream: true, store: false, model: 'gpt-6-luna', max_output_tokens: 8192});
  expect(JSON.parse(init.body).base_url).toBeUndefined();
  expect(JSON.parse(init.body).background).toBeUndefined();
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.text()).toBe('event: response.completed\ndata: {}\n\n');
});

test.each([
  {...valid, model: 'different-model'},
  {...valid, previous_response_id: 'resp_user_supplied'},
  {...valid, tools: [{type: 'mcp', server_url: 'https://external.fixture'}]},
  {...valid, tools: [{type: 'web_search'}]},
  {...valid, input: [{type:'message', role:'user', content:[{type:'input_image', image_url:'https://external.fixture/image'}]}]},
  {...valid, instructions: 'x'.repeat(530000)},
])('refuses unapproved models, hosted tools, remote media, state and oversized inputs', async body => {
  expect((await POST(prepare(body))).status).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});

test('never reflects upstream error bodies that could contain sensitive details', async () => {
  fetcher.mockResolvedValue(new Response('secret upstream payload', {status: 401}));
  const response = await POST(prepare());
  expect(response.status).toBe(403);
  expect(await response.text()).not.toContain('secret upstream payload');
});

const statusRequest = () => new NextRequest(origin + '/api/workspace-linux/codex/status', {
  headers: {cookie: 'fixture=known', 'x-gareev-workspace-codex': '1'},
});

test('returns the pinned Luna ID only after a non-generating check with the owner key', async () => {
  fetcher.mockResolvedValue(new Response('{}'));
  const response = await GET(statusRequest());
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(await response.json()).toEqual({model: 'gpt-6-luna'});
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith('https://api.openai.com/v1/models/gpt-6-luna', expect.objectContaining({
    headers: {Authorization: 'Bearer owner-secret-fixture'}, redirect: 'error', cache: 'no-store',
  }));
});

test.each([[401, 403, 'invalid_key'], [403, 403, 'model_access'], [404, 403, 'model_access'],
  [429, 429, 'model_quota'], [500, 502, 'model_unavailable']])(
  'reports upstream status %d without leaking data or trying another model',
  async (upstreamStatus, expectedStatus, code) => {
    fetcher.mockResolvedValue(new Response('private upstream details', {status: upstreamStatus}));
    const response = await GET(statusRequest());
    expect(response.status).toBe(expectedStatus);
    expect(await response.json()).toEqual({error: {code, type: 'workspace_codex', message: expect.any(String)}});
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

test('asks older Workspace tabs to reload rather than silently changing their model', async () => {
  const response = await POST(prepare({...valid, model: 'gpt-5-mini'}));
  expect(response.status).toBe(400);
  expect((await response.json()).error.code).toBe('workspace_refresh_required');
  expect(fetcher).not.toHaveBeenCalled();
});
