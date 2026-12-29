/** @jest-environment node */
import {EventEmitter, once} from 'node:events';
import WebSocket, {WebSocketServer} from 'ws';
import {bridgeTerminal} from '../terminal';
import {RuntimeError} from '../types';

jest.mock('server-only', () => ({}), {virtual: true});

const hello = JSON.stringify({type: 'session_info', session_id: 'private-id', tty: true});

test('bridges two real local WebSockets, preserving PTY bytes and keeping provider metadata private', async () => {
  const server = new WebSocketServer({host: '127.0.0.1', port: 0});
  await once(server, 'listening');
  const address = server.address();
  if (typeof address !== 'object' || !address) throw new Error('Missing port');
  const url = 'ws://127.0.0.1:' + address.port;
  const browser = new WebSocket(url);
  try {
    const [client] = await once(server, 'connection');
    const incoming = once(server, 'connection');
    const controller = new AbortController();
    bridgeTerminal(client, {openTerminal: async () => new WebSocket(url)}, controller);
    const [guest] = await incoming;
    const ready = once(browser, 'message');
    guest.send(hello);
    expect(await ready).toEqual([Buffer.from('{"type":"ready"}'), false]);

    const geometry = JSON.stringify({type: 'resize', cols: 120, rows: 33});
    const resize = once(guest, 'message');
    browser.send(geometry);
    expect(await resize).toEqual([Buffer.from(geometry), false]);

    const input = once(guest, 'message');
    browser.send(Buffer.from([3]));
    expect(await input).toEqual([Buffer.from([3]), true]);
    const output = once(browser, 'message');
    const bytes = Buffer.from('Привет\r\n');
    guest.send(bytes);
    expect(await output).toEqual([bytes, true]);

    const done = once(browser, 'message');
    const closed = once(browser, 'close');
    const detached = once(guest, 'close');
    guest.send(JSON.stringify({type: 'exit', exit_code: 7, detail: 'private'}));
    expect(await done).toEqual([Buffer.from('{"type":"exit","exitCode":7}'), false]);
    expect((await closed)[0]).toBe(1000);
    await detached;
    expect(controller.signal.aborted).toBe(true);
  } finally {
    browser.terminate();
    for (const connection of server.clients) connection.terminate();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

const socket = () => Object.assign(new EventEmitter(), {
  readyState: WebSocket.OPEN, bufferedAmount: 0, send: jest.fn(), close: jest.fn(), terminate: jest.fn(),
});
async function connect(error?: Error) {
  const client = socket();
  const guest = socket();
  const controller = new AbortController();
  const openTerminal = jest.fn(async () => {
    if (error) throw error;
    return guest as unknown as WebSocket;
  });
  bridgeTerminal(client as unknown as WebSocket, {openTerminal}, controller);
  await Promise.resolve();
  await Promise.resolve();
  return {client, guest, controller, openTerminal};
}

afterEach(() => { jest.useRealTimers(); });

test.each([['budget', new RuntimeError('budget')], ['upstream', new Error('server secret')]] as const)(
  'reports only a public %s code on a failed preflight', async (code, issue) => {
    const {client, openTerminal} = await connect(issue);
    expect(client.send).toHaveBeenCalledWith(JSON.stringify({type: 'error', code}));
    expect(openTerminal).toHaveBeenCalledTimes(1);
    expect(client.close).toHaveBeenCalledTimes(1);
  },
);

test.each(['{"type":"signal","signal":"KILL"}', '{"type":"resize","rows":0,"cols":10}', '{}'])(
  'rejects unknown or out-of-range browser control %s', async data => {
    const {client, guest} = await connect();
    guest.emit('message', Buffer.from(hello), false);
    client.emit('message', Buffer.from(data), false);
    expect(guest.send).not.toHaveBeenCalled();
    expect(guest.terminate).toHaveBeenCalledTimes(1);
  },
);

test('refuses early input and does not forward a session without a TTY', async () => {
  const {client, guest} = await connect();
  client.emit('message', Buffer.from('pwd'), true);
  expect(guest.send).not.toHaveBeenCalled();
  expect(guest.terminate).toHaveBeenCalledTimes(1);
  const second = await connect();
  second.guest.emit('message', Buffer.from(hello.replace('true', 'false')), false);
  expect(second.client.send).toHaveBeenCalledWith('{"type":"error","code":"upstream"}');
  expect(second.client.close).toHaveBeenCalledTimes(1);
});

test('only input extends idle time and output or resize cannot keep a VM awake', async () => {
  jest.useFakeTimers();
  const {client, guest} = await connect();
  guest.emit('message', Buffer.from(hello), false);
  jest.advanceTimersByTime(50_000);
  client.emit('message', Buffer.from('x'), true);
  jest.advanceTimersByTime(50_000);
  expect(client.close).not.toHaveBeenCalled();
  guest.emit('message', Buffer.from('logs'), true);
  client.emit('message', Buffer.from('{"type":"resize","cols":80,"rows":24}'), false);
  jest.advanceTimersByTime(10_000);
  expect(client.send).toHaveBeenLastCalledWith('{"type":"error","code":"idle"}');
  expect(guest.terminate).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

test('ends an active shell before the server deadline and never replays input', async () => {
  jest.useFakeTimers();
  const {client, guest, openTerminal} = await connect();
  guest.emit('message', Buffer.from(hello), false);
  for (let i = 0; i < 5; i++) {
    jest.advanceTimersByTime(50_000);
    client.emit('message', Buffer.from('x'), true);
  }
  expect(client.send).toHaveBeenLastCalledWith('{"type":"error","code":"timeout"}');
  expect(guest.send).toHaveBeenCalledTimes(4);
  expect(openTerminal).toHaveBeenCalledTimes(1);
});

test('cancels pending setup and disposes a late upstream socket after disconnect', async () => {
  const client = socket();
  const guest = socket();
  const controller = new AbortController();
  bridgeTerminal(client as unknown as WebSocket, {openTerminal: async () => guest as unknown as WebSocket}, controller);
  client.emit('close');
  await Promise.resolve();
  expect(controller.signal.aborted).toBe(true);
  expect(guest.terminate).toHaveBeenCalledTimes(1);
  expect(client.send).not.toHaveBeenCalled();
});

test('stops forwarding when the client cannot keep up', async () => {
  const {client, guest} = await connect();
  guest.emit('message', Buffer.from(hello), false);
  client.bufferedAmount = 600_000;
  guest.emit('message', Buffer.from('large output'), true);
  expect(client.send).toHaveBeenLastCalledWith('{"type":"error","code":"limit"}');
  expect(guest.terminate).toHaveBeenCalledTimes(1);
});
