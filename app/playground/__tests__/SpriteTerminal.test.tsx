import '@testing-library/jest-dom';
import {ThemeProvider} from '@gravity-ui/uikit';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react';
import {TextEncoder} from 'node:util';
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
