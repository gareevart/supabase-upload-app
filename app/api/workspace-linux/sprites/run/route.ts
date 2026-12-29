import {NextResponse, type NextRequest} from 'next/server';
import {runtimeProject} from '@/lib/workspace-runtime/project-query';
import {withApiAuth} from '@/app/auth/withApiAuth';
import {MAX_CODE_BYTES, readBoundedJson} from '@/lib/playground/input';
import {parseWorkspaceDraft} from '@/lib/playground/workspace';
import {workspacePilot, spritesTerminalEnabled} from '@/lib/workspace-runtime/registry';
import {buildSnapshot, isReactProject} from '@/lib/workspace-runtime/run-project';
import {RuntimeError, runtimeErrorStatus} from '@/lib/workspace-runtime/types';

export const runtime = 'nodejs';
export const maxDuration = 160;

const json = (data: object, status = 200) => NextResponse.json(data, {
  status, headers: {
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox; frame-ancestors 'none'",
    'Cross-Origin-Resource-Policy': 'same-origin',
  },
});
const missing = () => json({error: 'disabled'}, 404);
const invalid = () => json({error: 'invalid_request'}, 400);

const authenticated = withApiAuth(async (req, user) => {
  const projectId = runtimeProject(req.nextUrl);
  if (!projectId) return invalid();
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(145_000)]);
  const provider = workspacePilot(user.id, signal, projectId);
  if (!provider) return missing();
  const body = await readBoundedJson(req).catch(() => null);
  if (!body || typeof body !== 'object' || !('root' in body) || typeof body.root !== 'string' ||
    !('workspace' in body) || Object.keys(body).length !== 2) return invalid();
  const workspace = parseWorkspaceDraft(body.workspace, MAX_CODE_BYTES);
  if (!workspace) return invalid();
  // Filter on both sides of the HTTP boundary. A user selects a project,
  // never a command, a server path, a port or a Vite URL.
  const project = buildSnapshot(workspace, body.root);
  if (!isReactProject(project, body.root)) return json({error: 'unsupported'}, 422);
  try {
    const html = await provider.runProject(project, body.root);
    if (Buffer.byteLength(JSON.stringify({html})) > 4 * 1024 ** 2) throw new RuntimeError('too_large');
    return json({html});
  } catch (error) {
    const code = error instanceof RuntimeError ? error.code : 'upstream';
    return json({error: code}, runtimeErrorStatus[code]);
  }
});

export function POST(req: NextRequest) {
  if (!spritesTerminalEnabled()) return missing();
  const site = req.headers.get('sec-fetch-site');
  if (req.headers.has('authorization') || (site && site !== 'same-origin') ||
      req.headers.get('origin') !== req.nextUrl.origin) return json({error: 'forbidden'}, 403);
  return authenticated(req);
}
