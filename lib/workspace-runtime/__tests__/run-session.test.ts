/** @jest-environment node */
import {EventEmitter} from 'node:events';
import type WebSocket from 'ws';
import {PREVIEW_PREFIX} from '../preview-document';
import {captureRun, runCommand} from '../providers/run-session';

jest.mock('server-only', () => ({}), {virtual: true});

function connect() {
  const signal = new AbortController().signal;
  const socket = Object.assign(new EventEmitter(), {send: jest.fn(), terminate: jest.fn()});
  const root = 'demo';
  const workspace = {files: [{name: 'demo/main.jsx', content: '😃'.repeat(20000)}], folders: [root], entry: 'demo/main.jsx'};
  const task = captureRun(socket as unknown as WebSocket, workspace, root, signal);
  const hello = Buffer.from(JSON.stringify({type: 'session_info', session_id: 'test', tty: false}));
  socket.emit('message', hello, false);
  return {socket, task, workspace, root};
}

test('uses fixed bounded commands, separate streamed project data and host-controlled CSP', async () => {
  const {socket, task, workspace, root} = connect();
  const query = new URLSearchParams(runCommand.map(arg => ['cmd', arg]));
  expect(query.toString().length).toBeLessThan(7400);
  expect(runCommand).toContain('120s');
  expect(runCommand).toContain('/usr/bin/flock');
  expect(query.toString()).not.toContain('main.jsx');
  const frames = socket.send.mock.calls.map(([data]) => data as Buffer);
  expect(frames.pop()).toEqual(Buffer.of(4));
  expect(frames.every(frame => frame[0] === 0 && frame.length <= 32769)).toBe(true);
  expect(JSON.parse(Buffer.concat(frames.map(frame => frame.subarray(1))).toString())).toEqual({workspace, root});
  socket.emit('message', Buffer.concat([Buffer.of(1), Buffer.from('<p>App</p>')]), true);
  socket.emit('message', Buffer.of(3, 0), true);
  await expect(task).resolves.toBe(PREVIEW_PREFIX + '<p>App</p>');
});

test.each([[75, 'install_failed'], [76, 'busy'], [124, 'timeout'], [137, 'timeout']] as const)(
  'interprets exit status %i without propagating process output', async (exit, code) => {
    const {socket, task} = connect();
    socket.emit('message', Buffer.concat([Buffer.of(2), Buffer.from('private')]), true);
    socket.emit('message', Buffer.of(3, exit), true);
    await expect(task).rejects.toMatchObject({code, message: code});
  },
);
