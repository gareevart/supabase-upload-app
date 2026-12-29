import 'server-only';
import WebSocket from 'ws';
import {z} from 'zod';
import {RuntimeError, type TerminalProvider} from './types';

const size = z.int().min(1).max(1000);
const resize = z.strictObject({type: z.literal('resize'), cols: size, rows: size});
const hello = z.object({type: z.literal('session_info'), tty: z.literal(true), session_id: z.string().min(1)});
const exit = z.object({type: z.literal('exit'), exit_code: z.int()});
const MAX_QUEUE = 512 * 1024;
type Failure = RuntimeError['code'] | 'limit' | 'idle';
type Event = {type: 'exit'; exitCode: number} | {type: 'error'; code: Failure};

function control(data: Buffer): unknown {
  if (data.length > 1024) return null;
  try { return JSON.parse(data.toString('utf8')); } catch { return null; }
}

// Each browser connection owns exactly one PTY. Do not expose its id,
// forward arbitrary control messages or replay input after a disconnect.
export function bridgeTerminal(client: WebSocket, provider: Pick<TerminalProvider, 'openTerminal'>, controller: AbortController) {
  let guest: WebSocket | undefined;
  let ready = false;
  let closed = false;
  let inputBytes = 0;
  let outputBytes = 0;
  const lifetime = setTimeout(() => fail('timeout'), 240_000);
  let idle = setTimeout(() => fail('timeout'), 45_000);

  function finish(event?: Event) {
    if (closed) return;
    closed = true;
    clearTimeout(lifetime);
    clearTimeout(idle);
    controller.abort();
    guest?.terminate();
    if (client.readyState === WebSocket.OPEN) {
      if (event) client.send(JSON.stringify(event));
      client.close(event?.type === 'error' ? 4001 : 1000);
    }
  }
  function fail(code: Failure) {
    finish({type: 'error', code});
  }
  function resetIdle() {
    clearTimeout(idle);
    idle = setTimeout(() => fail('idle'), 60_000);
  }

  client.on('close', () => finish());
  client.on('error', () => finish());
  client.on('message', (data, binary) => {
    if (closed) return;
    if (!ready || guest?.readyState !== WebSocket.OPEN || !Buffer.isBuffer(data)) return fail('upstream');
    inputBytes += data.length;
    if (inputBytes > 1024 * 1024 || guest.bufferedAmount > MAX_QUEUE) return fail('limit');
    if (!binary) {
      const geometry = resize.safeParse(control(data));
      if (!geometry.success) return fail('upstream');
      guest.send(JSON.stringify(geometry.data));
    } else if (data.length) {
      resetIdle();
      guest.send(data);
    }
  });

  void provider.openTerminal().then(socket => {
    guest = socket;
    socket.on('error', () => fail('upstream'));
    socket.on('close', () => fail('upstream'));
    if (closed || client.readyState !== WebSocket.OPEN) {
      socket.terminate();
      return finish();
    }
    socket.on('message', (data, binary) => {
      if (closed) return;
      if (client.readyState !== WebSocket.OPEN) return finish();
      if (!Buffer.isBuffer(data)) return fail('upstream');
      if (!ready) {
        if (binary || !hello.safeParse(control(data)).success) return fail('upstream');
        ready = true;
        resetIdle();
        client.send(JSON.stringify({type: 'ready'}));
      } else if (binary) {
        outputBytes += data.length;
        if (outputBytes > 8 * 1024 * 1024 || client.bufferedAmount > MAX_QUEUE) return fail('limit');
        client.send(data);
      } else {
        const result = exit.safeParse(control(data));
        if (!result.success) return fail('upstream');
        finish({type: 'exit', exitCode: result.data.exit_code});
      }
    });
  }).catch(error => fail(error instanceof RuntimeError ? error.code : 'upstream'));
}
