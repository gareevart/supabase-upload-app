/** @jest-environment node */
import {EventEmitter} from 'node:events';
import type WebSocket from 'ws';
import {exchangeFiles, syncCommand} from '../providers/sync-session';

jest.mock('server-only', () => ({}), {virtual: true});
const hello = Buffer.from(JSON.stringify({type: 'session_info', session_id: 'internal', tty: false}));
const changes = [{kind: 'file' as const, path: 'check.js', before: null, after: 'x'.repeat(75000)}];
const project = {files: [{name: 'check.js', content: 'Привет'}], entry: 'check.js', folders: []};

function session() {
  const socket = Object.assign(new EventEmitter(), {send: jest.fn(), terminate: jest.fn()});
  const controller = new AbortController();
  const task = exchangeFiles(socket as unknown as WebSocket, changes, controller.signal);
  const send = (data: Buffer) => socket.emit('message', data, true);
  return {socket, controller, task, send};
}

test('sends JSON only on bounded stdin frames, closes stdin and waits for the exit code', async () => {
  const {socket, task, send} = session();
  expect(socket.send).not.toHaveBeenCalled();
  socket.emit('message', hello, false);
  const packets = socket.send.mock.calls.map(([data]) => data as Buffer);
  expect(packets.pop()).toEqual(Buffer.of(4));
  expect(packets.every(frame => frame[0] === 0 && frame.length <= 32769)).toBe(true);
  expect(JSON.parse(Buffer.concat(packets.map(chunk => chunk.subarray(1))).toString())).toEqual({changes});
  const args = new URLSearchParams();
  for (const arg of syncCommand) args.append('cmd', arg);
  expect(args.toString().length).toBeLessThan(7000);
  expect(args.toString()).not.toContain('check.js');
  const raw = Buffer.from(JSON.stringify(project));
  const split = raw.indexOf(0xd0) + 1;
  send(Buffer.concat([Buffer.of(1), raw.subarray(0, split)]));
  send(Buffer.concat([Buffer.of(2), Buffer.from('do not forward')]));
  send(Buffer.concat([Buffer.of(1), raw.subarray(split)]));
  send(Buffer.of(3, 0));
  await expect(task).resolves.toEqual(project);
  expect(socket.terminate).toHaveBeenCalledTimes(1);
});

test.each([[73, 'conflict'], [74, 'unsupported'], [0, 'upstream'], [1, 'upstream']] as const)(
  'rejects invalid output or exit status %i', async (code, error) => {
    const {socket, task, send} = session();
    socket.emit('message', hello, false);
    const invalid = {files: [{name: '.env', content: 'private'}], entry: '.env', folders: []};
    send(Buffer.concat([Buffer.of(1), Buffer.from(JSON.stringify(invalid))]));
    send(Buffer.of(3, code));
    await expect(task).rejects.toMatchObject({code: error, message: error});
  },
);

test('rejects a TTY, disconnect or cancellation without retrying', async () => {
  const first = session();
  first.socket.emit('message', Buffer.from(hello.toString().replace('false','true')), false);
  await expect(first.task).rejects.toMatchObject({code: 'upstream'});
  expect(first.socket.send).not.toHaveBeenCalled();
  const second = session();
  second.socket.emit('close');
  await expect(second.task).rejects.toMatchObject({code: 'upstream'});
  const third = session();
  third.controller.abort();
  await expect(third.task).rejects.toMatchObject({code: 'timeout'});
  expect(third.socket.terminate).toHaveBeenCalledTimes(1);
});
