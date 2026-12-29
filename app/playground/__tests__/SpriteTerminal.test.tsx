import '@testing-library/jest-dom';
import {ThemeProvider} from '@gravity-ui/uikit';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {TextEncoder} from 'node:util';
import {MAX_PREVIEW_BYTES, PREVIEW_PREFIX} from '@/lib/workspace-runtime/preview-document';
import SpriteTerminal from '../SpriteTerminal';

const mockTerm = {
  cols: 80, rows: 24, options: {disableStdin: true},
  open: jest.fn(), loadAddon: jest.fn(), reset: jest.fn(), focus: jest.fn(), write: jest.fn(), dispose: jest.fn(),
  onData: jest.fn(), onBinary: jest.fn(), onResize: jest.fn(),
};
const mockFit = jest.fn();
jest.mock('@xterm/xterm', () => ({Terminal: jest.fn(() => mockTerm)}));
jest.mock('@xterm/addon-fit', () => ({FitAddon: jest.fn(() => ({fit: mockFit}))}));

class Socket {
  static OPEN = 1;
  static connections: Socket[] = [];
  constructor(readonly url: string) { Socket.connections.push(this); }
  binaryType = '';
  readyState = Socket.OPEN;
  bufferedAmount = 0;
  send = jest.fn();
  close = jest.fn();
  onmessage!: (message: {data: unknown}) => void;
  onopen!: () => void;
  onclose!: () => void;
  receive(data: unknown) { act(() => this.onmessage({data})); }
}

let resizeViewport: () => void;
const observe = jest.fn();
const disconnect = jest.fn();
const request = jest.fn();
const original = {WebSocket, ResizeObserver: globalThis.ResizeObserver, fetch: globalThis.fetch, TextEncoder: globalThis.TextEncoder};
beforeEach(() => {
  jest.clearAllMocks();
  Socket.connections.length = 0;
  request.mockReset().mockImplementation(() => new Promise(() => {}));
  Object.assign(globalThis, {
    TextEncoder, WebSocket: Socket, fetch: request,
    ResizeObserver: jest.fn(callback => {
      resizeViewport = callback;
      return {observe, disconnect};
    }),
  });
  Object.defineProperty(window, 'matchMedia', {configurable: true, value: (media: string) => ({
    media, matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn(),
    addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })});
});
afterEach(() => { Object.assign(globalThis, original); });

const view = (visible = true) => <ThemeProvider theme="light">
  <SpriteTerminal visible={visible} msg={(key, params) => key === 'spriteExit' ? key + params?.code : key} />
</ThemeProvider>;
const button = (name: string) => screen.getByRole('button', {name});
async function setup() {
  request.mockResolvedValueOnce({ok: true, json: async () => ({status: 'stopped'})});
  const page = render(view());
  await waitFor(() => expect(button('spriteConnect')).toBeEnabled());
  expect(screen.getByText('spriteHint')).toBeInTheDocument();
  expect(screen.getByText('spriteCost')).toBeVisible();
  expect(Socket.connections).toHaveLength(0);
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith('/api/workspace-linux/sprites', expect.not.objectContaining({method: 'POST'}));
  expect(screen.queryByRole('button', {name: 'spriteStop'})).toBeNull();
  fireEvent.click(button('spriteConnect'));
  return {...page, ws: Socket.connections[0]};
}

test('only sends a resize and raw PTY input after ready, and writes binary output', async () => {
  const {ws, rerender, unmount} = await setup();
  expect(ws.url).toBe('ws://' + window.location.host + '/api/workspace-linux/sprites/terminal');
  expect(ws.binaryType).toBe('arraybuffer');
  expect(screen.queryByRole('button', {name: 'spriteStop'})).toBeNull();
  expect(button('cancel')).toBeEnabled();
  const viewport = screen.getByLabelText('serverTerminal');
  resizeViewport();
  expect(mockFit).not.toHaveBeenCalled();
  Object.defineProperties(viewport, {clientWidth: {value: 640}, clientHeight: {value: 360}});
  resizeViewport();
  expect(mockFit).toHaveBeenCalledTimes(1);
  const input = mockTerm.onData.mock.calls[0][0];
  const resize = mockTerm.onResize.mock.calls[0][0];
  input('ignored');
  resize({cols: 10, rows: 10});
  expect(ws.send).not.toHaveBeenCalled();
  ws.receive('{"type":"ready"}');
  expect(ws.send).toHaveBeenCalledWith('{"type":"resize","cols":80,"rows":24}');
  expect(button('terminalPaste')).toBeEnabled();
  expect(button('terminalCopy')).toBeEnabled();
  input('я\x03');
  expect(ws.send).toHaveBeenLastCalledWith(new TextEncoder().encode('я\x03'));
  mockTerm.onBinary.mock.calls[0][0]('\xff');
  expect(ws.send).toHaveBeenLastCalledWith(Uint8Array.of(255));
  resize({cols: 104, rows: 40});
  expect(ws.send).toHaveBeenLastCalledWith('{"type":"resize","cols":104,"rows":40}');
  ws.receive(Uint8Array.of(65, 10).buffer);
  expect(mockTerm.write).toHaveBeenCalledWith(Uint8Array.of(65, 10));
  rerender(view(false));
  expect(ws.close).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', {name: 'terminalPaste'})).toBeNull();
  rerender(view());
  expect(Socket.connections).toHaveLength(1);
  expect(mockTerm.focus).toHaveBeenCalledTimes(2);
  unmount();
  expect(ws.close).toHaveBeenCalledTimes(1);
  expect(disconnect).toHaveBeenCalled();
  expect(mockTerm.dispose).toHaveBeenCalled();
});

test('interrupt sends Ctrl+C only to the visible connected shell without stopping the machine', async () => {
  const {ws, rerender} = await setup();
  const interrupt = () => screen.queryByRole('button', {name: 'spriteInterrupt'});
  expect(interrupt()).toBeNull();
  ws.receive('{"type":"ready"}');
  ws.send.mockClear();
  mockTerm.focus.mockClear();
  fireEvent.click(button('spriteInterrupt'));
  expect(ws.send).toHaveBeenCalledTimes(1);
  expect(ws.send).toHaveBeenCalledWith(Uint8Array.of(3));
  expect(mockTerm.focus).toHaveBeenCalledTimes(1);
  expect(ws.close).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
  rerender(view(false));
  expect(interrupt()).toBeNull();
});

test('times out before ready and ignores any late handshake', async () => {
  const page = render(view());
  await waitFor(() => expect(button('spriteConnect')).toBeEnabled());
  jest.useFakeTimers();
  try {
    fireEvent.click(button('spriteConnect'));
    const ws = Socket.connections[0];
    act(() => jest.advanceTimersByTime(50_000));
    ws.receive('{"type":"ready"}');
    expect(ws.close).toHaveBeenCalledTimes(1);
    expect(ws.send).not.toHaveBeenCalled();
    expect(screen.getByText('spriteTimeout')).toBeInTheDocument();
    expect(Socket.connections).toHaveLength(1);
  } finally { page.unmount(); jest.useRealTimers(); }
});

test('disconnect does not stop the VM or reconnect, and old messages cannot affect a new shell', async () => {
  const {ws} = await setup();
  ws.receive('{"type":"ready"}');
  fireEvent.click(button('spriteDisconnect'));
  expect(ws.close).toHaveBeenCalledTimes(1);
  expect(screen.getByText('spriteDisconnected')).toBeInTheDocument();
  expect(Socket.connections).toHaveLength(1);
  expect(request).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({method: "POST"}));
  fireEvent.click(button('spriteConnect'));
  const next = Socket.connections[1];
  next.receive('{"type":"ready"}');
  ws.receive('{"type":"exit","exitCode":0}');
  act(() => ws.onclose());
  expect(next.close).not.toHaveBeenCalled();
  next.receive('{"type":"exit","exitCode":17}');
  expect(screen.getByText('spriteExit17')).toBeInTheDocument();
  expect(next.close).toHaveBeenCalledTimes(1);
  expect(Socket.connections).toHaveLength(2);
});

test.each([
  ['{"type":"error","code":"budget"}', 'spriteBudget'],
  ['{"type":"error","code":"access"}', 'spriteAccess'],
  ['{"type":"error","code":"idle"}', 'spriteIdle'],
  ['{"type":"error","code":"unknown","detail":"private details"}', 'spriteFailed'],
  ['private details', 'spriteFailed'],
])('shows a local message for %s without relaying control data', async (frame, key) => {
  const {ws} = await setup();
  ws.receive(frame);
  expect(screen.getByText(key)).toBeInTheDocument();
  expect(screen.queryByText(/private details/)).toBeNull();
  expect(mockTerm.write).not.toHaveBeenCalled();
  expect(ws.close).toHaveBeenCalled();
  expect(button('spriteConnect')).toBeEnabled();
  expect(Socket.connections).toHaveLength(1);
});

test.each([
  [true, 'stopped', 'spriteStopped'], [true, 'suspended', 'spriteStopped'],
  [true, 'running', 'spriteStopFailed'], [false, 'stopped', 'spriteStopFailed'],
] as const)('Stop VM closes the socket first and checks the response (%s, %s)', async (ok, status, label) => {
  const {ws} = await setup();
  ws.receive('{"type":"ready"}');
  request.mockResolvedValueOnce({ok, json: async () => ({status})});
  await act(async () => { fireEvent.click(button('spriteStop')); });
  const stop = request.mock.calls.findIndex(([, init]) => init.method === 'POST');
  expect(ws.close.mock.invocationCallOrder[0]).toBeLessThan(request.mock.invocationCallOrder[stop]);
  expect(request).toHaveBeenCalledWith('/api/workspace-linux/sprites', expect.objectContaining({
    method: 'POST', credentials: 'same-origin', body: '{"action":"stop"}',
  }));
  expect(await screen.findByText(label)).toBeInTheDocument();
  expect(Socket.connections).toHaveLength(1);
});

test('reports a terminal loading failure separately from a connection error', async () => {
  mockTerm.open.mockImplementationOnce(() => {throw new Error('cannot load');});
  render(view());
  expect(await screen.findByText('spriteLoadFailed')).toBeVisible();
  expect(button('spriteConnect')).toBeDisabled();
  expect(Socket.connections).toHaveLength(0);
});

test('can cancel before the server is ready without claiming a confirmed stop', async () => {
  const {ws} = await setup();
  fireEvent.click(button('cancel'));
  expect(ws.close).toHaveBeenCalledTimes(1);
  ws.receive('{"type":"ready"}');
  expect(screen.getByText('spriteDisconnected')).toBeVisible();
  expect(button('spriteConnect')).toBeEnabled();
  expect(request).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({method: 'POST'}));
});

test('offers to stop an already running server without opening another session', async () => {
  request.mockResolvedValueOnce({ok: true, json: async () => ({status: 'running'})});
  render(view());
  expect(await screen.findByText('spriteRunning')).toBeVisible();
  expect(button('spriteStop')).toBeEnabled();
  expect(Socket.connections).toHaveLength(0);
  expect(request).toHaveBeenCalledTimes(1);
});

const respond = (body: unknown, ok = true) => ({ok, json: async () => body});

test('builds and refreshes only on request, isolates the app and returns to the same terminal', async () => {
  const {ws} = await setup();
  expect(screen.queryByRole('button', {name: 'spritePreview'})).toBeNull();
  ws.receive('{"type":"ready"}');
  expect(request).toHaveBeenCalledTimes(1);
  const html = PREVIEW_PREFIX + '<div title="&quot;">First app</div><script>window.counter = 1</script>';
  request.mockResolvedValueOnce(respond({html}));
  fireEvent.click(button('spritePreview'));
  expect(screen.getByText('spritePreviewLoading')).toBeVisible();
  const frame = await screen.findByTitle('preview');
  expect(request).toHaveBeenLastCalledWith('/api/workspace-linux/sprites/preview', expect.objectContaining({
    method: 'POST', body: '{}', mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: {'Content-Type': 'application/json'},
  }));
  expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
  const child = (element: HTMLElement) => {
    const wrapper = element.getAttribute('srcdoc')!;
    expect(wrapper.startsWith(PREVIEW_PREFIX)).toBe(true);
    const doc = new DOMParser().parseFromString(wrapper, 'text/html');
    expect(doc.querySelector('script')).toBeNull();
    expect(doc.querySelectorAll('iframe')).toHaveLength(1);
    return doc.querySelector('iframe')!;
  };
  const embedded = child(frame);
  expect(embedded.getAttribute('sandbox')).toBe('allow-scripts');
  expect(embedded.getAttribute('srcdoc')).toBe(html);
  expect(frame).not.toHaveAttribute('src');
  expect(screen.getByLabelText('serverTerminal')).not.toBeVisible();
  expect(screen.getByText('spritePreviewNotice')).toBeVisible();
  expect(screen.queryByRole('button', {name: 'spriteInterrupt'})).toBeNull();
  request.mockResolvedValueOnce(respond({html: PREVIEW_PREFIX + '<p>Updated</p>'}));
  fireEvent.click(button('spritePreviewRefresh'));
  expect(child(await screen.findByTitle('preview')).getAttribute('srcdoc')).toBe(PREVIEW_PREFIX + '<p>Updated</p>');
  fireEvent.click(button('spriteBackToTerminal'));
  expect(screen.queryByTitle('preview')).toBeNull();
  expect(screen.getByLabelText('serverTerminal')).toBeVisible();
  expect(mockTerm.focus).toHaveBeenCalledTimes(2);
  expect(ws.close).not.toHaveBeenCalled();
  expect(Socket.connections).toHaveLength(1);
  expect(request).toHaveBeenCalledTimes(3);
});

test.each([
  ['not_running', 'spritePreviewStart'], ['build_failed', 'spritePreviewBuild'],
  ['too_large', 'spritePreviewSize'], ['access', 'spriteAccess'], ['busy', 'spriteBusy'],
  ['budget', 'spriteBudget'], ['timeout', 'spritePreviewTimeout'], ['configuration', 'spriteConfiguration'],
  ['offline', 'spritePreviewOffline'], ['upstream', 'previewUnavailable'],
])('shows a local preview message for %s and leaves the terminal connected', async (error, label) => {
  const {ws} = await setup();
  ws.receive('{"type":"ready"}');
  request.mockResolvedValueOnce(respond({error, message: 'private details'}, false));
  fireEvent.click(button('spritePreview'));
  expect(await screen.findByText(label)).toBeVisible();
  expect(screen.queryByText(/private details/)).toBeNull();
  expect(screen.queryByTitle('preview')).toBeNull();
  fireEvent.click(button('spriteBackToTerminal'));
  expect(button('spritePreview')).toBeEnabled();
  expect(ws.close).not.toHaveBeenCalled();
});

test('rejects unguarded, malformed and over-budget preview documents', async () => {
  const {ws} = await setup();
  ws.receive('{"type":"ready"}');
  for (const html of ['<script>bad()</script>', PREVIEW_PREFIX, undefined,
    PREVIEW_PREFIX + 'ё'.repeat(MAX_PREVIEW_BYTES / 2)]) {
    request.mockResolvedValueOnce(respond({html}));
    fireEvent.click(button('spritePreview'));
    expect(await screen.findByText(html && html.length > 1024 ? 'spritePreviewSize' : 'previewUnavailable')).toBeVisible();
    expect(screen.queryByTitle('preview')).toBeNull();
    fireEvent.click(button('spriteBackToTerminal'));
  }
});

test.each(['disconnect', 'hide', 'idle', 'back', 'unmount'])('aborts a pending preview on %s and ignores a late response', async action => {
  const {ws, rerender, unmount} = await setup();
  ws.receive('{"type":"ready"}');
  let finish!: () => void;
  request.mockReturnValueOnce(new Promise(resolve => {
    finish = () => resolve(respond({html: PREVIEW_PREFIX + 'stale'}));
  }));
  fireEvent.click(button('spritePreview'));
  const {signal} = request.mock.calls[1][1];
  expect(signal.aborted).toBe(false);
  if (action === 'hide') { rerender(view(false)); rerender(view()); }
  else if (action === 'idle') ws.receive('{"type":"error","code":"idle"}');
  else if (action === 'unmount') unmount();
  else fireEvent.click(button(action === 'back' ? 'spriteBackToTerminal' : 'spriteDisconnect'));
  expect(signal.aborted).toBe(true);
  await act(async () => { finish(); });
  expect(screen.queryByTitle('preview')).toBeNull();
  expect(screen.queryByText('spritePreviewLoading')).toBeNull();
});

test('expires a slow build without retry or closing the terminal', async () => {
  const {ws} = await setup();
  ws.receive('{"type":"ready"}');
  jest.useFakeTimers();
  try {
    fireEvent.click(button('spritePreview'));
    act(() => jest.advanceTimersByTime(55_000));
    expect(screen.getByText('spritePreviewTimeout')).toBeVisible();
    expect(request.mock.calls[1][1].signal.aborted).toBe(true);
    expect(ws.close).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(2);
  } finally { jest.useRealTimers(); }
});

test.each(['disconnect', 'stop', 'idle', 'hide'])('keeps the same offline document after %s', async action => {
  const {ws, rerender} = await setup();
  ws.receive('{"type":"ready"}');
  request.mockResolvedValueOnce(respond({html: PREVIEW_PREFIX + '<main>App</main>'}));
  fireEvent.click(button('spritePreview'));
  const frame = await screen.findByTitle('preview');
  if (action === 'hide') { rerender(view(false)); rerender(view()); }
  else if (action === 'idle') ws.receive('{"type":"error","code":"idle"}');
  else if (action === 'stop') {
    request.mockResolvedValueOnce(respond({status: 'stopped'}));
    await act(async () => {fireEvent.click(button('spriteStop'));});
  } else fireEvent.click(button('spriteDisconnect'));
  expect(screen.getByTitle('preview')).toBe(frame);
  if (action !== 'hide') {
    expect(screen.queryByRole('button', {name: 'spritePreviewRefresh'})).toBeNull();
    expect(screen.getByText('spritePreviewSaved')).toBeVisible();
  }
  fireEvent.click(button('spriteBackToTerminal'));
  expect(screen.queryByTitle('preview')).toBeNull();
});

test('switches transport on request without resetting the terminal or replaying keys', async () => {
  const {ws} = await setup();
  ws.receive('{"type":"ready"}');
  const input = mockTerm.onData.mock.calls[0][0];
  input('foo');
  ws.receive('{"type":"rotate"}');
  expect(mockTerm.options.disableStdin).toBe(true);
  input('bar');
  expect(ws.send).toHaveBeenLastCalledWith('{"type":"rotate"}');
  ws.receive(Uint8Array.of(123).buffer);
  expect(mockTerm.write).toHaveBeenLastCalledWith(Uint8Array.of(123));
  const ticket = 'a'.repeat(80);
  ws.receive(JSON.stringify({type: 'resume', ticket}));
  const next = Socket.connections[1];
  expect(next.url).toBe('ws://' + window.location.host + '/api/workspace-linux/sprites/terminal?resume=1');
  act(() => {ws.onclose(); next.onopen();});
  expect(next.send).toHaveBeenCalledWith(JSON.stringify({type: 'resume', ticket}));
  next.receive('{"type":"ready"}');
  expect(mockTerm.options.disableStdin).toBe(false);
  expect(mockTerm.reset).toHaveBeenCalledTimes(1);
  expect(next.send).toHaveBeenCalledTimes(2);
  input('baz');
  expect(next.send).toHaveBeenLastCalledWith(new TextEncoder().encode('baz'));
  act(() => next.onclose());
  expect(screen.getByText('spriteReconnectFailed')).toBeVisible();
  expect(Socket.connections).toHaveLength(2);
});

test.each([
  [2, false, 'serverBudgetLeft'], [320, false, 'serverBudgetLow'],
  [410, false, 'serverBudgetEmpty'], [null, true, 'serverBudgetEmpty'],
  [null, false, 'serverBudgetUnknown'],
])('renders server limits without connecting: %s, %s', async (spentCents, reached, expected) => {
  request.mockResolvedValueOnce(respond({status: 'cold', budget: {limitCents: 400, spentCents, reached}}));
  render(view());
  expect(await screen.findByText(String(expected))).toBeVisible();
  expect(Socket.connections).toHaveLength(0);
  expect(request).toHaveBeenCalledTimes(1);
});

test('uses the same project for the PTY, preview and connection renewal', async () => {
  const projectId = 'b4d99cd6-713f-4bb3-9914-f2935d1d9f4d';
  request.mockResolvedValueOnce(respond({status: 'running'}));
  render(<ThemeProvider theme="light">
    <SpriteTerminal visible projectId={projectId} msg={key => key} />
  </ThemeProvider>);
  await waitFor(() => expect(button('spriteConnect')).toBeEnabled());
  fireEvent.click(button('spriteConnect'));
  const ws = Socket.connections[0];
  const uri = 'ws://' + window.location.host + '/api/workspace-linux/sprites/terminal?projectId=' + projectId;
  expect(ws.url).toBe(uri);
  ws.receive('{"type":"ready"}');
  request.mockResolvedValueOnce(respond({html: PREVIEW_PREFIX + '<p>Project</p>'}));
  fireEvent.click(button('spritePreview'));
  await screen.findByTitle('preview');
  expect(request).toHaveBeenLastCalledWith('/api/workspace-linux/sprites/preview?projectId=' + projectId,
    expect.objectContaining({method: 'POST'}));
  ws.receive('{"type":"rotate"}');
  ws.receive(JSON.stringify({type: 'resume', ticket: 'x'.repeat(80)}));
  expect(Socket.connections[1].url).toBe(uri + '&resume=1');
});
