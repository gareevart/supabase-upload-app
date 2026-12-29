import 'server-only';
import WebSocket from 'ws';
import {z} from 'zod';
import type {TerminalSession, terminalTickets} from './terminal-ticket';
import {RuntimeError, type TerminalProvider} from './types';

const size = z.int().min(1).max(1000);
const resize = z.strictObject({type: z.literal('resize'), cols: size, rows: size});
const rotate = z.strictObject({type: z.literal('rotate')});
const resume = z.strictObject({type: z.literal('resume'), ticket: z.string().regex(/^[A-Za-z0-9_-]{40,950}$/)});
const hello = z.object({type: z.literal('session_info'), tty: z.literal(true), session_id: z.string().min(1).max(128)});
const exit = z.object({type: z.literal('exit'), exit_code: z.int()});
const MAX_QUEUE = 512 * 1024;
const IDLE_MS = 5 * 60_000;
const SESSION_MS = 60 * 60_000;
type Failure = RuntimeError['code'] | 'limit' | 'idle';
type Event = {type: 'exit'; exitCode: number} | {type: 'error'; code: Failure} | {type: 'resume'; ticket: string};
type Handoff = {tickets: ReturnType<typeof terminalTickets>; resume: boolean};

function control(data: Buffer): unknown {
  if (data.length > 1024) return null;
  try { return JSON.parse(data.toString('utf8')); } catch { return null; }
}

// A session owns exactly one PTY. Rotate the transport before Vercel's
// 300-second deadline. Never replay input or start a new shell on renewal.
export function bridgeTerminal(
  client: WebSocket, provider: Pick<TerminalProvider, 'openTerminal'>, controller: AbortController, handoff: Handoff,
) {
  let guest: WebSocket | undefined;
  let session: TerminalSession | undefined;
  let awaitingTicket = handoff.resume;
  let rotating = false;
  let closed = false;
  let idle: NodeJS.Timeout;
  let lifetime: NodeJS.Timeout;
  let handshake = setTimeout(() => fail('timeout'), awaitingTicket ? 10_000 : 45_000);
  const transport = setTimeout(() => {
    if (!session || client.readyState !== WebSocket.OPEN) return finish();
    // The browser pauses stdin and acknowledges after flushing all prior
    // keystrokes. Output keeps flowing up to that acknowledgement.
    rotating = true;
    client.send(JSON.stringify({type: 'rotate'}));
    handshake = setTimeout(() => fail('timeout'), 10_000);
  }, 260_000);

  function finish(event?: Event) {
    if (closed) return;
    closed = true;
    clearTimeout(handshake);
    clearTimeout(transport);
    clearTimeout(lifetime);
    clearTimeout(idle);
    controller.abort();
    if (event?.type === 'resume') guest?.close();
    else guest?.terminate();
    if (client.readyState === WebSocket.OPEN) {
      if (event) client.send(JSON.stringify(event));
      client.close(event?.type === 'error' ? 4001 : 1000);
    }
  }
  function fail(code: Failure) {
    finish({type: 'error', code});
  }
  function watchIdle(until: number) {
    clearTimeout(idle);
    idle = setTimeout(() => fail('idle'), until - Date.now());
  }

  client.on('close', () => finish());
  client.on('error', () => finish());
  client.on('message', (data, binary) => {
    if (closed) return;
    if (!Buffer.isBuffer(data)) return fail('upstream');
    if (awaitingTicket) {
      awaitingTicket = false;
      const message = !binary && resume.safeParse(control(data));
      if (!message || !message.success) return fail('upstream');
      const saved = handoff.tickets.read(message.data.ticket);
      if (!saved || saved.endAt <= Date.now()) return fail('timeout');
      if (saved.idleAt <= Date.now()) return fail('idle');
      clearTimeout(handshake);
      handshake = setTimeout(() => fail('timeout'), 20_000);
      return attach(saved);
    }
    if (!session || guest?.readyState !== WebSocket.OPEN) return fail('upstream');
    session.input += data.length;
    if (session.input > 1024 * 1024 || guest.bufferedAmount > MAX_QUEUE) return fail('limit');
    if (!binary) {
      const message = control(data);
      if (rotating && rotate.safeParse(message).success) {
        return finish({type: 'resume', ticket: handoff.tickets.issue(session)});
      }
      const geometry = resize.safeParse(message);
      if (!geometry.success) return fail('upstream');
      guest.send(JSON.stringify(geometry.data));
    } else if (data.length) {
      session.idleAt = Date.now() + IDLE_MS;
      watchIdle(session.idleAt);
      guest.send(data);
    }
  });

  function attach(saved?: TerminalSession) {
    const endAt = saved?.endAt ?? Date.now() + SESSION_MS;
    lifetime = setTimeout(() => fail('timeout'), endAt - Date.now());
    if (saved) watchIdle(saved.idleAt);
    const target = saved && {id: saved.id, offset: saved.output};
    void provider.openTerminal(target).then(socket => {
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
        if (!session) {
          const info = !binary && hello.safeParse(control(data));
          if (!info || !info.success || (saved && saved.id !== info.data.session_id)) return fail('upstream');
          clearTimeout(handshake);
          session = saved ?? {id: info.data.session_id, input: 0, output: 0, idleAt: Date.now() + IDLE_MS, endAt};
          watchIdle(session.idleAt);
          client.send(JSON.stringify({type: 'ready'}));
        } else if (binary) {
          session.output += data.length;
          if (session.output > 8 * 1024 * 1024 || client.bufferedAmount > MAX_QUEUE) return fail('limit');
          client.send(data);
        } else {
          const result = exit.safeParse(control(data));
          if (!result.success) return fail('upstream');
          finish({type: 'exit', exitCode: result.data.exit_code});
        }
      });
    }).catch(error => fail(error instanceof RuntimeError ? error.code : 'upstream'));
  }
  if (!awaitingTicket) attach();
}
