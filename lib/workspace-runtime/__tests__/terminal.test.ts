/** @jest-environment node */
import {EventEmitter, once} from 'node:events';
import WebSocket, {WebSocketServer} from 'ws';
import {bridgeTerminal} from '../terminal';
import {terminalTickets} from '../terminal-ticket';
import {RuntimeError} from '../types';

jest.mock('server-only', () => ({}), {virtual: true});

const tickets = terminalTickets('test-secret', ['owner', 'workspace', 'machine', 'preview', 'deploy-1']);
const fresh = {tickets, resume: false};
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
    bridgeTerminal(client, {openTerminal: async () => new WebSocket(url)}, controller, fresh);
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
async function connect(error?: Error, handoff = fresh) {
  const client = socket();
  const guest = socket();
  const controller = new AbortController();
  const openTerminal = jest.fn(async () => {
    if (error) throw error;
    return guest as unknown as WebSocket;
  });
  bridgeTerminal(client as unknown as WebSocket, {openTerminal}, controller, handoff);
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

test.each(['{"type":"rotate"}', '{"type":"signal","signal":"KILL"}', '{"type":"resize","rows":0,"cols":10}', '{}'])(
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

const ack = Buffer.from('{"type":"rotate"}');
function latestTicket(client: ReturnType<typeof socket>) {
  const event = JSON.parse(client.send.mock.calls.at(-1)![0]);
  expect(event.type).toBe('resume');
  expect(event.ticket).not.toMatch(/private-id|test-secret/);
  return event.ticket as string;
}
async function reattach(ticket: string, keys = tickets, error?: Error) {
  const next = await connect(error, {resume: true, tickets: keys});
  expect(next.openTerminal).not.toHaveBeenCalled();
  next.client.emit('message', Buffer.from(JSON.stringify({type: 'resume', ticket})), false);
  await Promise.resolve();
  await Promise.resolve();
  return next;
}
async function rotateSession() {
  const {client, guest, controller} = await connect();
  guest.emit('message', Buffer.from(hello), false);
  jest.advanceTimersByTime(260_000);
  expect(client.send).toHaveBeenLastCalledWith('{"type":"rotate"}');
  const output = Buffer.from('Привет!');
  guest.emit('message', output, true);
  client.emit('message', ack, false);
  expect(guest.send).not.toHaveBeenCalled();
  expect(guest.close).toHaveBeenCalledTimes(1);
  expect(client.close).toHaveBeenCalledWith(1000);
  expect(controller.signal.aborted).toBe(true);
  expect(jest.getTimerCount()).toBe(0);
  return latestTicket(client);
}

test('only input extends idle time across a transport rotation, not output or resize', async () => {
  jest.useFakeTimers();
  const ticket = await rotateSession();
  const {client, guest, openTerminal} = await reattach(ticket);
  expect(openTerminal).toHaveBeenCalledTimes(1);
  expect(openTerminal).toHaveBeenCalledWith({id: 'private-id', offset: Buffer.byteLength('Привет!')});
  guest.emit('message', Buffer.from(hello), false);
  expect(client.send).toHaveBeenCalledWith('{"type":"ready"}');
  expect(guest.send).not.toHaveBeenCalled();
  jest.advanceTimersByTime(39_999);
  expect(client.close).not.toHaveBeenCalled();
  guest.emit('message', Buffer.from('logs'), true);
  client.emit('message', Buffer.from('{"type":"resize","cols":80,"rows":24}'), false);
  jest.advanceTimersByTime(1);
  expect(client.send).toHaveBeenLastCalledWith('{"type":"error","code":"idle"}');
  expect(guest.terminate).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

test('ends after one hour across renewals and never replays input', async () => {
  jest.useFakeTimers();
  const started = Date.now();
  let connection = await connect();
  for (let i = 0; i < 13; i++) {
    const {client, guest} = connection;
    guest.emit('message', Buffer.from(hello), false);
    jest.advanceTimersByTime(260_000);
    expect(client.send).toHaveBeenLastCalledWith('{"type":"rotate"}');
    client.emit('message', Buffer.from('x'), true);
    client.emit('message', ack, false);
    expect(guest.send).toHaveBeenCalledTimes(1);
    expect(guest.send).toHaveBeenCalledWith(Buffer.from('x'));
    connection = await reattach(latestTicket(client));
  }
  const {client, guest, openTerminal} = connection;
  guest.emit('message', Buffer.from(hello), false);
  jest.advanceTimersByTime(started + 3_600_000 - Date.now());
  expect(client.send).toHaveBeenLastCalledWith('{"type":"error","code":"timeout"}');
  expect(guest.send).not.toHaveBeenCalled();
  expect(openTerminal).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

test('no fallback on failed resume, malformed requests or mismatched upstream session', async () => {
  jest.useFakeTimers();
  const ticket = await rotateSession();
  const failed = await reattach(ticket, tickets, new RuntimeError('budget'));
  expect(failed.client.send).toHaveBeenCalledWith('{"type":"error","code":"budget"}');
  expect(failed.openTerminal).toHaveBeenCalledTimes(1);
  const wrong = await reattach(ticket);
  wrong.guest.emit('message', Buffer.from(hello.replace('private-id', 'different')), false);
  expect(wrong.client.send).toHaveBeenCalledWith('{"type":"error","code":"upstream"}');
  expect(wrong.guest.terminate).toHaveBeenCalledTimes(1);
  for (const data of [ack, Buffer.from('{}'), Buffer.from('{"type":"resume","ticket":"fake","id":"other"}')]) {
    const paused = await connect(undefined, {tickets, resume: true});
    paused.client.emit('message', data, false);
    expect(paused.client.close).toHaveBeenCalledWith(4001);
    expect(paused.openTerminal).not.toHaveBeenCalled();
  }
  expect(jest.getTimerCount()).toBe(0);
});

test('rejects a damaged, wrong-scope or expired handoff before contacting the VM', async () => {
  jest.useFakeTimers();
  const ticket = await rotateSession();
  const damaged = (ticket[0] === 'z' ? 'x' : 'z') + ticket.slice(1);
  expect((await reattach(damaged)).openTerminal).not.toHaveBeenCalled();
  const scope = ['owner', 'workspace', 'machine', 'preview', 'deploy-1'];
  const others = [terminalTickets('another-secret', scope), ...scope.map((_, index) =>
    terminalTickets('test-secret', scope.map((value, i) => i === index ? 'different' : value)))];
  for (const keys of others) {
    expect((await reattach(ticket, keys)).openTerminal).not.toHaveBeenCalled();
  }
  jest.advanceTimersByTime(20_000);
  expect((await reattach(ticket)).openTerminal).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
  expect(() => terminalTickets('', scope)).toThrow('Missing terminal configuration');
});

test('the byte budget carries across connections', async () => {
  jest.useFakeTimers();
  const {client, guest} = await connect();
  guest.emit('message', Buffer.from(hello), false);
  for (let n = 0; n < 32; n++) guest.emit('message', Buffer.alloc(256 * 1024), true);
  jest.advanceTimersByTime(260_000);
  client.emit('message', ack, false);
  const next = await reattach(latestTicket(client));
  next.guest.emit('message', Buffer.from(hello), false);
  next.guest.emit('message', Buffer.from('x'), true);
  expect(next.client.send).toHaveBeenLastCalledWith('{"type":"error","code":"limit"}');
  expect(jest.getTimerCount()).toBe(0);
});

test('limits the handshake time on both sides of a handoff', async () => {
  jest.useFakeTimers();
  const {client, guest} = await connect();
  guest.emit('message', Buffer.from(hello), false);
  jest.advanceTimersByTime(270_000);
  expect(client.send).toHaveBeenLastCalledWith('{"type":"error","code":"timeout"}');
  const next = await connect(undefined, {tickets, resume: true});
  jest.advanceTimersByTime(10_000);
  expect(next.client.close).toHaveBeenCalledWith(4001);
  expect(next.openTerminal).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});

test('cancels pending setup and disposes a late upstream socket after disconnect', async () => {
  const client = socket();
  const guest = socket();
  const controller = new AbortController();
  bridgeTerminal(client as unknown as WebSocket, {openTerminal: async () => guest as unknown as WebSocket}, controller, fresh);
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
