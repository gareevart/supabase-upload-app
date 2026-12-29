/** @jest-environment node */
import {EventEmitter} from 'node:events';
import type WebSocket from 'ws';
import {MAX_PREVIEW_BYTES, PREVIEW_PREFIX} from '../preview-document';
import {PREVIEW_GUEST} from '../preview-guest';
import {capturePreview, previewCommand} from '../providers/preview-session';

jest.mock('server-only', () => ({}), {virtual: true});
const hello = Buffer.from(JSON.stringify({type: 'session_info', session_id: 'private', tty: false}));

function session() {
  const socket = Object.assign(new EventEmitter(), {send: jest.fn(), terminate: jest.fn()});
  const controller = new AbortController();
  const task = capturePreview(socket as unknown as WebSocket, controller.signal);
  const frame = (data: Buffer) => socket.emit('message', data, true);
  const start = () => socket.emit('message', hello, false);
  return {socket, controller, task, frame, start};
}

test('sends only the fixed program to a non-TTY, caps execution and places policy before any guest markup', async () => {
  const {socket, task, start, frame} = session();
  expect(previewCommand).toContain('24s');
  expect(socket.send).not.toHaveBeenCalled();
  start();
  expect(socket.send.mock.calls.map(([data]) => data)).toEqual([
    Buffer.concat([Buffer.of(0), Buffer.from(PREVIEW_GUEST)]), Buffer.of(4),
  ]);
  expect(Buffer.byteLength(PREVIEW_GUEST)).toBeLessThan(32768);
  const body = '<script>document.title = "Привет"</script>';
  const bytes = Buffer.from(body);
  const split = bytes.indexOf(0xd0) + 1;
  frame(Buffer.concat([Buffer.of(1), bytes.subarray(0, split)]));
  frame(Buffer.concat([Buffer.of(2), Buffer.from('do not expose stderr')]));
  frame(Buffer.concat([Buffer.of(1), bytes.subarray(split)]));
  frame(Buffer.of(3, 0));
  await expect(task).resolves.toBe(PREVIEW_PREFIX + body);
  expect(PREVIEW_PREFIX).toContain('Content-Security-Policy');
  for (const item of ['default-src', 'connect-src', 'form-action', 'base-uri', 'frame-src']) {
    expect(PREVIEW_PREFIX).toContain(item + " 'none'");
  }
  expect(socket.terminate).toHaveBeenCalledTimes(1);
});

test.each([[70, 'not_running'], [71, 'too_large'], [72, 'build_failed'], [124, 'timeout'], [1, 'build_failed']] as const)(
  'rejects partial HTML and hides private build output when exit code is %i', async (exit, code) => {
    const {task, frame, start} = session();
    start();
    frame(Buffer.concat([Buffer.of(1), Buffer.from('private')]));
    frame(Buffer.of(3, exit));
    await expect(task).rejects.toMatchObject({code, message: code});
  },
);

test('bounds cumulative output including host markup before decoding, and rejects invalid UTF-8', async () => {
  const oversized = session();
  oversized.start();
  for (let i = 0; i < MAX_PREVIEW_BYTES / 65536; i++) {
    oversized.frame(Buffer.concat([Buffer.of(1), Buffer.alloc(65536, 97)]));
  }
  await expect(oversized.task).rejects.toMatchObject({code: 'too_large'});
  const invalid = session();
  invalid.start();
  invalid.frame(Buffer.of(1, 0xff));
  invalid.frame(Buffer.of(3, 0));
  await expect(invalid.task).rejects.toMatchObject({code: 'upstream'});
});

test('never runs the helper on a TTY and closes on client cancellation or missing exit', async () => {
  const first = session();
  first.socket.emit('message', Buffer.from(hello.toString().replace('false', 'true')), false);
  await expect(first.task).rejects.toMatchObject({code: 'upstream'});
  expect(first.socket.send).not.toHaveBeenCalled();
  const second = session();
  second.start();
  second.socket.emit('close');
  await expect(second.task).rejects.toMatchObject({code: 'upstream'});
  const third = session();
  third.start();
  third.controller.abort();
  await expect(third.task).rejects.toMatchObject({code: 'timeout'});
  expect(third.socket.terminate).toHaveBeenCalledTimes(1);
});
