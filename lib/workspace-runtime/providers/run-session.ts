import 'server-only';
import {deflateSync} from 'node:zlib';
import type WebSocket from 'ws';
import type {Workspace} from '../../playground/workspace';
import {RUN_GUEST} from '../run-guest';
import {captureBuild} from './preview-session';

// The upgrade URL contains only the compressed fixed helper. The project
// travels on stdin, never in argv, in logs or as part of executable JS.
const program = deflateSync(RUN_GUEST).toString('base64');
export const runCommand = [
  '/usr/bin/flock', '-n', '-E', '76', '-o', '/home/sprite/.workspace-vite.lock',
  // Kill the entire process group, including a stalled npm/Vite child,
  // even if the session disappeared before the host's request deadline.
  '/usr/bin/timeout', '-s', 'KILL', '120s', 'node', '--input-type=module', '-e',
  "import {inflateSync} from 'node:zlib';" +
    "await import('data:text/javascript;base64,'+inflateSync(Buffer.from('" + program + "','base64')).toString('base64'))",
];

export function captureRun(socket: WebSocket, workspace: Workspace, root: string, signal: AbortSignal) {
  return captureBuild(socket, signal, Buffer.from(JSON.stringify({workspace, root})), 140_000);
}
