/** @jest-environment node */
import {spritesProvider} from '../providers/sprites';

jest.mock('server-only', () => ({}), {virtual: true});

const binding = {name: 'pilot', id: 'sprite-test', token: 'mock-token'};
const provider = spritesProvider(binding, new AbortController().signal);
const config = {auto_idle: true, ephemeral_disk: false, idle_timeout_ms: 30_000};
const spend = {amount_cents: 400, month_spend_cents: 100, reached: false};
const info = {
  name: binding.name, id: binding.id, backend: 'sprites_2', status: 'cold',
  services: {}, url_settings: {auth: 'sprite'}, config, spend_limit: spend,
};
const policy = {rules: [{action: 'deny', domain: '*'}]};
const fetcher = jest.fn();
const originalFetch = global.fetch;
beforeEach(() => { global.fetch = fetcher.mockReset(); });
afterEach(() => { global.fetch = originalFetch; });

function preflight(overrides = {}, network: unknown = policy) {
  fetcher.mockResolvedValueOnce(Response.json({...info, ...overrides}))
    .mockResolvedValueOnce(Response.json(network));
}

test.each([
  {id: 'another'}, {name: 'another'}, {backend: 'sprites_1'}, {status: 'deleting'}, {status: 'error'},
  {services: {web: {}}}, {url_settings: {auth: 'public'}}, {spend_limit: null},
  {spend_limit: {...spend, amount_cents: 401}}, {spend_limit: {...spend, amount_cents: null}},
  {config: {...config, auto_idle: false}}, {config: {...config, ephemeral_disk: true}},
  {config: {...config, idle_timeout_ms: 86_400_000}},
])('refuses an unsafe or stale binding %j before wake', async overrides => {
  preflight(overrides);
  await expect(provider.start()).rejects.toMatchObject({code: 'configuration'});
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test.each([[], [{domain: '*', action: 'allow'}], [...policy.rules, {include: 'defaults'}]])(
  'refuses command execution unless outbound access is blocked (%#)', async (...rules) => {
    preflight({}, {rules});
    await expect(provider.exec(['node', '--version'])).rejects.toMatchObject({code: 'configuration'});
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);

test.each([{...spend, reached: true}, {...spend, month_spend_cents: 400}])('enforces spend limit before exec', async limit => {
  preflight({spend_limit: limit});
  await expect(provider.exec(['npm', '--version'])).rejects.toMatchObject({code: 'budget'});
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('can still stop the bound VM after the budget or policy changed', async () => {
  fetcher.mockResolvedValueOnce(Response.json({...info, status: 'running', spend_limit: null}))
    .mockResolvedValueOnce(Response.json({type: 'sprite_stopped'}));
  await provider.stop();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1][0]).toMatch(/\/stop$/);
});

test.each(['warm', 'suspend'])('resumes with auto_idle=%s before the first usage estimate', async auto_idle => {
  preflight({config: {...config, auto_idle, idle_timeout_ms: null}, spend_limit: {...spend, month_spend_cents: null}});
  fetcher.mockResolvedValueOnce(Response.json({type: 'sprite_resumed'}));
  await expect(provider.start()).resolves.toBeUndefined();
});

test.each([
  ['{"type":"sprite_status"}\n', 'upstream'],
  ['{"type":"sprite_status"}\n{"type":"error","error":{"code":"operation_timeout"}}', 'timeout'],
  ['{"type":"vm"}\n{"type":"error","error":{"code":"sprite_spend_limit_reached"}}', 'budget'],
  ['{"type":"sprite_stopped"}', 'upstream'],
  [' '.repeat(65536) + '{"type":"vm"}', 'upstream'],
  ['{"type":"vm"', 'upstream'],
])('rejects an incomplete or failed start without retry (%#)', async (body, code) => {
  preflight();
  fetcher.mockResolvedValueOnce(new Response(body));
  await expect(provider.start()).rejects.toMatchObject({code});
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test('decodes split UTF-8, skips progress, and preserves nonzero command exits', async () => {
  preflight();
  const data = new TextEncoder().encode('{"type":"exec_status"}\r\n{"type":"exec","exit_status":2,"stderr":"ошибка"}');
  const split = data.indexOf(0xd0) + 1;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(data.slice(0, split));
      controller.enqueue(data.slice(split));
      controller.close();
    },
  });
  fetcher.mockResolvedValueOnce(new Response(body));
  await expect(provider.exec(['node', '--version'])).resolves.toEqual({stdout: '', stderr: 'ошибка', exitCode: 2});
});

test.each([{truncated: true}, {lossy: true}, {exit_status: undefined}])('rejects incomplete output %j', async flags => {
  preflight();
  fetcher.mockResolvedValueOnce(Response.json({type: 'exec', exit_status: 0, ...flags}));
  await expect(provider.exec(['node', '--version'])).rejects.toMatchObject({code: 'upstream'});
});

test('preserves the provider rate-limit signal without replaying or exposing response text', async () => {
  fetcher.mockResolvedValueOnce(new Response('private', {status: 429}));
  await expect(provider.getStatus()).rejects.toMatchObject({code: 'busy', message: 'busy'});
  expect(fetcher).toHaveBeenCalledTimes(1);
});
