/** @jest-environment node */
import {EventEmitter} from 'node:events';
import WebSocket from 'ws';
import {spritesProvider} from '../providers/sprites';

jest.mock('server-only', () => ({}), {virtual: true});
jest.mock('ws', () => jest.fn());

const binding = {name: 'pilot', id: 'sprite-test', token: 'mock-token'};
const provider = spritesProvider(binding, new AbortController().signal);
const config = {auto_idle: true, ephemeral_disk: false, idle_timeout_ms: 30_000};
const spend = {amount_cents: 400, month_spend_cents: 100, reached: false};
const info = {
  name: binding.name, id: binding.id, backend: 'sprites_2', status: 'cold',
  services: {}, url_settings: {auth: 'sprite'}, config, spend_limit: spend,
};
const policy = {rules: [{action: 'deny', domain: '*'}]};
const downloads = ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org'].map(domain => ({
  domain, action: 'allow', methods: ['GET', 'HEAD'],
}));
const packagePolicy = {rules: [...downloads, ...policy.rules]};
const http = {
  desired_state: 'running', endpoint: {port: 8080, protocol: 'http'},
  exposure: 'authenticated', grants: [], restart: 'always',
  internal_url: 'http://private.test', public_url: 'https://private.test',
};
const fetcher = jest.fn();
const originalFetch = global.fetch;
beforeEach(() => { global.fetch = fetcher.mockReset(); });
afterEach(() => { global.fetch = originalFetch; });

function preflight(overrides = {}, network: unknown = policy) {
  fetcher.mockResolvedValueOnce(Response.json({...info, ...overrides}))
    .mockResolvedValueOnce(Response.json(network));
}

test('accepts a default authenticated endpoint and omitted idle overrides', async () => {
  preflight({services: {http}, config: {ephemeral_disk: false}, status: 'suspended'});
  fetcher.mockResolvedValueOnce(Response.json({type: 'sprite_resumed'}));
  await expect(provider.start()).resolves.toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test.each([
  {services: {http, web: {}}}, {services: {http: {...http, exposure: 'public'}}},
  {services: {http: {...http, cmd: 'worker'}}}, {services: {http: {...http, grants: ['other']}}},
  {services: {http: {...http, endpoint: {port: 3000, protocol: 'http'}}}},
  {services: {http: {...http, exposure: undefined}}}, {config: {}},
  {config: {auto_idle: false, ephemeral_disk: false}}, {config: {ephemeral_disk: false, idle_timeout_ms: 0}},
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
  'refuses unrestricted or preset outbound access (%#)', async (...rules) => {
    preflight({}, {rules});
    await expect(provider.exec(['node', '--version'])).rejects.toMatchObject({code: 'configuration'});
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);

test('allows only read access to package registries regardless of rule and method order', async () => {
  preflight({}, {rules: [...policy.rules, ...downloads.map(rule => ({...rule, methods: ['HEAD', 'GET']}))]});
  fetcher.mockResolvedValueOnce(Response.json({type: 'vm'}));
  await expect(provider.start()).resolves.toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(3);
});

test.each([
  {domain: '*.npmjs.org'}, {domain: 'registry.npmjs.org.example.com'}, {domain: 'pypi.org'},
  {methods: undefined}, {methods: []}, {methods: ['GET', 'GET']}, {methods: ['GET', 'POST']},
  {methods: ['GET', 'HEAD', 'PUT']}, {include: 'defaults'}, {paths: ['/']},
  {address: 'registry.npmjs.org', protocol: 'tcp', port: 443},
])('rejects a changed registry rule before opening a shell %j', async changes => {
  jest.mocked(WebSocket).mockClear();
  preflight({}, {rules: [{...downloads[0], ...changes}, ...packagePolicy.rules.slice(1)]});
  await expect(provider.openTerminal()).rejects.toMatchObject({code: 'configuration'});
  expect(WebSocket).not.toHaveBeenCalled();
});

test.each([
  {rules: downloads}, {rules: packagePolicy.rules.slice(1)},
  {rules: [...packagePolicy.rules, {domain: 'example.com', action: 'allow'}]},
  {rules: [...downloads, {...policy.rules[0], methods: ['POST']}]},
])('refuses partial, additional or conditional rules before a preview (%#)', async network => {
  jest.mocked(WebSocket).mockClear();
  preflight({status: 'running'}, network);
  await expect(provider.preview()).rejects.toMatchObject({code: 'configuration'});
  expect(WebSocket).not.toHaveBeenCalled();
});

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

test.each([401, 403])('reports credential errors (%i) without exposing provider details', async status => {
  fetcher.mockResolvedValueOnce(new Response('private', {status}));
  await expect(provider.getStatus()).rejects.toMatchObject({code: 'access', message: 'access'});
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('preserves the spend-limit error even on HTTP 403', async () => {
  fetcher.mockResolvedValueOnce(Response.json({error: {code: 'sprite_spend_limit_reached'}}, {status: 403}));
  await expect(provider.getStatus()).rejects.toMatchObject({code: 'budget'});
});

test('opens a fixed PTY with server credentials only after the same spend and egress checks as exec', async () => {
  const socket = jest.mocked(WebSocket);
  socket.mockClear();
  preflight({}, {rules: []});
  await expect(provider.openTerminal()).rejects.toMatchObject({code: 'configuration'});
  fetcher.mockResolvedValueOnce(Response.json({...info, spend_limit: {...spend, reached: true}}));
  await expect(provider.openTerminal()).rejects.toMatchObject({code: 'budget'});
  expect(socket).not.toHaveBeenCalled();

  preflight();
  await provider.openTerminal();
  expect(socket).toHaveBeenCalledTimes(1);
  const [target, options] = socket.mock.calls[0];
  const url = new URL(String(target));
  expect(url.origin + url.pathname).toBe('wss://api.sprites.dev/v1/sprites/pilot/exec');
  expect(url.searchParams.getAll('cmd')).toEqual(['/bin/bash', '-c',
    expect.stringContaining('cd -- /home/sprite/workspace && exec /bin/bash -i')]);
  url.searchParams.delete('cmd');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    tty: 'true', stdin: 'true', env: 'TERM=xterm-256color', cols: '80', rows: '24',
  });
  expect(options).toMatchObject({
    headers: {Authorization: 'Bearer mock-token', 'Sprites-Api-Version': '2026-12-01'},
    followRedirects: false, perMessageDeflate: false,
  });
});

test('uses HTTPS registries and keeps the Python environment off the synced mount', async () => {
  const socket = jest.mocked(WebSocket);
  socket.mockClear();
  preflight({}, packagePolicy);
  await provider.openTerminal();
  const shell = new URL(String(socket.mock.calls[0][0])).searchParams.getAll('cmd')[2];
  expect(shell).toContain('npm_config_registry=https://registry.npmjs.org/ npm_config_audit=false');
  expect(shell).toContain('PIP_INDEX_URL=https://pypi.org/simple');
  expect(shell).toContain('venv=/home/sprite/.workspace-python');
  expect(shell).toContain('export VIRTUAL_ENV="$venv" PATH="$venv/bin:$PATH"');
  expect(shell).not.toMatch(/strict.ssl=false|trusted.host|NODE_TLS_REJECT_UNAUTHORIZED|sudo/i);
});

test('an abandoned browser handshake cannot wake the Sprite after the policy checks', async () => {
  const socket = jest.mocked(WebSocket);
  socket.mockClear();
  const controller = new AbortController();
  preflight();
  const pending = spritesProvider(binding, controller.signal).openTerminal();
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(socket).not.toHaveBeenCalled();
});

test('file requests never wake a cold, warm or suspended server', async () => {
  jest.mocked(WebSocket).mockClear();
  for (const status of ['cold', 'warm', 'suspended']) {
    preflight({status});
    await expect(provider.syncFiles([])).rejects.toMatchObject({code: 'offline'});
  }
  expect(WebSocket).not.toHaveBeenCalled();
});

test.each(['cold', 'warm', 'suspended'])('preview never wakes a %s server', async status => {
  jest.mocked(WebSocket).mockClear();
  preflight({status}, packagePolicy);
  await expect(provider.preview()).rejects.toMatchObject({code: 'offline'});
  expect(WebSocket).not.toHaveBeenCalled();
});

test('identifies failing guard fields in logs without printing provider data', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    preflight({config: {auto_idle: 'private-value', ephemeral_disk: false, idle_timeout_ms: 0}, services: {'secret-name': {}}});
    await expect(provider.openTerminal()).rejects.toMatchObject({code: 'configuration'});
    const logs = JSON.stringify(warn.mock.calls);
    expect(logs).toContain('config.auto_idle=string');
    expect(logs).toContain('config.idle_timeout_ms=0');
    expect(logs).not.toMatch(/private-value|secret-name|mock-token/);
  } finally { warn.mockRestore(); }
});

test('reattaches only to a running, authorized PTY with no new command', async () => {
  const socket = jest.mocked(WebSocket);
  socket.mockClear();
  const resume = {id: 'pty-1234', offset: 53};
  for (const status of ['warm', 'cold', 'suspended']) {
    preflight({status});
    await expect(provider.openTerminal(resume)).rejects.toMatchObject({code: 'offline'});
  }
  preflight({status: 'running'}, {rules: []});
  await expect(provider.openTerminal(resume)).rejects.toMatchObject({code: 'configuration'});
  fetcher.mockResolvedValueOnce(Response.json({...info, status: 'running', spend_limit: {...spend, reached: true}}));
  await expect(provider.openTerminal(resume)).rejects.toMatchObject({code: 'budget'});
  expect(socket).not.toHaveBeenCalled();
  preflight({status: 'running'});
  await provider.openTerminal(resume);
  expect(socket).toHaveBeenCalledTimes(1);
  const [address] = socket.mock.calls[0];
  const url = new URL(String(address));
  expect(url.origin + url.pathname).toBe('wss://api.sprites.dev/v1/sprites/pilot/exec');
  expect(Object.fromEntries(url.searchParams)).toEqual({id: resume.id, output_offset: '53'});
});

test('the terminal uses a sibling project folder and isolated dependencies without accepting paths', async () => {
  const id = 'b4d99cd6-713f-4bb3-9914-f2935d1d9f4d';
  const signal = new AbortController().signal;
  expect(() => spritesProvider(binding, signal, '../other')).toThrow('configuration');
  const socket = jest.mocked(WebSocket);
  socket.mockClear();
  preflight();
  await spritesProvider(binding, signal, id).openTerminal();
  const shell = new URL(String(socket.mock.calls[0][0])).searchParams.getAll('cmd')[2];
  expect(shell).toContain('cd -- /home/sprite/workspace-' + id + ' && exec /bin/bash -i');
  expect(shell).toContain('venv=/home/sprite/.workspace-python-' + id);
  expect(shell).toContain('HISTFILE=/home/sprite/.workspace-history-' + id);
});

test('the owner’s file sync, live preview and editor build use the same project directory', async () => {
  const id = 'b4d99cd6-713f-4bb3-9914-f2935d1d9f4d';
  const directory = '/home/sprite/workspace-' + id;
  const project = spritesProvider(binding, new AbortController().signal, id);
  const socket = jest.mocked(WebSocket);
  const workspace = {entry: '', files: [], folders: []};
  for (const [operation, targets] of [
    [() => project.syncFiles([]), [directory]],
    [() => project.preview(), [directory]],
    [() => project.runProject(workspace, ''), [directory, '/home/sprite/.workspace-vite-' + id]],
  ] as const) {
    socket.mockClear().mockImplementationOnce(() => {
      const connection = Object.assign(new EventEmitter(), {terminate: jest.fn()});
      // No network or project data is needed to inspect the helper command.
      queueMicrotask(() => connection.emit('close'));
      return connection as unknown as WebSocket;
    });
    preflight({status: 'running'});
    await expect(operation()).rejects.toMatchObject({code: 'upstream'});
    const target = new URL(String(socket.mock.calls[0][0]));
    expect(target.searchParams.getAll('cmd').slice(-targets.length)).toEqual(targets);
    expect(target.href.length).toBeLessThan(8000);
  }
});
