import 'server-only';
import type WebSocket from 'ws';
import {z} from 'zod';
import {MAX_PREVIEW_BYTES, PREVIEW_PREFIX} from '../preview-document';
import {PREVIEW_GUEST} from '../preview-guest';
import {RuntimeError} from '../types';

// The guest also has a deadline so a disconnected client cannot leave a
// runaway build behind. The fixed script is the only input to this session.
export const previewCommand = ['/usr/bin/timeout', '-k', '2s', '24s', 'node', '--input-type=module', '-'];
const hello = z.object({type: z.literal('session_info'), tty: z.literal(false), session_id: z.string().min(1)});
const program = Buffer.from(PREVIEW_GUEST);

export function capturePreview(socket: WebSocket, signal: AbortSignal): Promise<string> {
  return captureBuild(socket, signal, program, 30_000);
}

export function captureBuild(socket: WebSocket, signal: AbortSignal, input: Buffer, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let started = false;
    let done = false;
    let bytes = Buffer.byteLength(PREVIEW_PREFIX);
    let errors = 0;
    const output: Buffer[] = [];
    const timeout = () => fail('timeout');
    const timer = setTimeout(timeout, timeoutMs);
    function close() {
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', timeout);
      socket.terminate();
    }
    function fail(code: RuntimeError['code'] = 'upstream') {
      if (done) return;
      close();
      reject(new RuntimeError(code));
    }
    socket.on('error', () => fail());
    socket.on('close', () => fail());
    if (signal.aborted) return timeout();
    signal.addEventListener('abort', timeout, {once: true});
    socket.on('message', (data, binary) => {
      if (done) return;
      if (!Buffer.isBuffer(data)) return fail();
      try {
        if (!started) {
          if (binary || data.length > 1024 || !hello.safeParse(JSON.parse(data.toString())).success) return fail();
          started = true;
          for (let i = 0; i < input.length; i += 32768) {
            socket.send(Buffer.concat([Buffer.of(0), input.subarray(i, i + 32768)]));
          }
          socket.send(Buffer.of(4));
          return;
        }
        if (!binary || data.length < 1) return fail();
        if (data[0] === 2) {
          // Build errors can contain source, environment data or local paths.
          errors += data.length;
          if (errors > 64 * 1024) return fail('build_failed');
          return;
        }
        if (data[0] === 1) {
          bytes += data.length - 1;
          if (bytes > MAX_PREVIEW_BYTES || output.length >= 8192) return fail('too_large');
          if (data.length > 1) output.push(data.subarray(1));
          return;
        }
        if (data[0] !== 3 || data.length !== 2) return fail();
        if (data[1] === 70) return fail('not_running');
        if (data[1] === 71) return fail('too_large');
        if (data[1] === 75) return fail('install_failed');
        if (data[1] === 76) return fail('busy');
        if (data[1] === 124 || data[1] === 137) return fail('timeout');
        if (data[1] !== 0) return fail('build_failed');
        const html = new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(output));
        if (!html.trim()) return fail('build_failed');
        close();
        resolve(PREVIEW_PREFIX + html);
      } catch { fail(); }
    });
  });
}
