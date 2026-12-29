import 'server-only';
import {deflateSync} from 'node:zlib';
import type WebSocket from 'ws';
import {z} from 'zod';
import {MAX_CODE_BYTES, MAX_REQUEST_BYTES} from '../../playground/input';
import type {LinuxChange} from '../../playground/linux-workspace-sync';
import {parseWorkspaceDraft, type Workspace} from '../../playground/workspace';
import {isSyncPath, isSyncText} from '../sync';
import {SYNC_GUEST} from '../sync-guest';
import {RuntimeError} from '../types';

// The upgrade URL only contains the fixed helper. Keep it short enough for
// proxies. File paths and contents travel only on the separate stdin stream.
const program = deflateSync(SYNC_GUEST).toString('base64');
export const syncCommand = ['python3', '-I', '-c',
  `import base64,zlib; exec(zlib.decompress(base64.b64decode('${program}')))`];
const hello = z.object({type: z.literal('session_info'), tty: z.literal(false), session_id: z.string().min(1)});

export function exchangeFiles(socket: WebSocket, changes: LinuxChange[], signal: AbortSignal): Promise<Workspace> {
  return new Promise((resolve, reject) => {
    let started = false;
    let done = false;
    let bytes = 0;
    const output: Buffer[] = [];
    const timeout = () => fail('timeout');
    const timer = setTimeout(timeout, 15_000);
    function close() {
      done = true;
      signal.removeEventListener('abort', timeout);
      clearTimeout(timer);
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
          const input = Buffer.from(JSON.stringify({changes}));
          if (input.length > MAX_REQUEST_BYTES) return fail('unsupported');
          started = true;
          for (let i = 0; i < input.length; i += 32768) {
            socket.send(Buffer.concat([Buffer.of(0), input.subarray(i, i + 32768)]));
          }
          socket.send(Buffer.of(4));
          return;
        }
        if (!binary || !data.length) return fail();
        bytes += data.length;
        if (bytes > MAX_REQUEST_BYTES) return fail('unsupported');
        if (data[0] === 2) return; // Never forward stderr.
        if (data[0] === 1) {
          if (data.length > 1) output.push(data.subarray(1));
          return;
        }
        if (data[0] !== 3 || data.length !== 2) return fail();
        if (data[1] === 73) return fail('conflict');
        if (data[1] === 74) return fail('unsupported');
        if (data[1] !== 0) return fail();
        const raw = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(output)));
        const project = parseWorkspaceDraft(raw, MAX_CODE_BYTES);
        if (!project || !Array.isArray(raw.folders) || !project.folders.every(isSyncPath) ||
            !project.files.every(file => isSyncPath(file.name) && isSyncText(file.content))) return fail();
        close();
        resolve(project);
      } catch { fail(); }
    });
  });
}
