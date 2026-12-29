import {NextResponse, type NextRequest} from 'next/server';
import {runtimeProject} from '@/lib/workspace-runtime/project-query';
import {withApiAuth} from '@/app/auth/withApiAuth';
import {readBoundedJson} from '@/lib/playground/input';
import {workspacePilot, spritesTerminalEnabled} from '@/lib/workspace-runtime/registry';
import {RuntimeError, runtimeErrorStatus} from '@/lib/workspace-runtime/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

// Return data only. Project code must never run in the application origin.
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
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(53_000)]);
  const provider = workspacePilot(user.id, signal, projectId);
  if (!provider) return missing();
  // No request-controlled URL, command, port, path or server identifier.
  const body = await readBoundedJson(req).catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length) return invalid();
  try {
    const html = await provider.preview();
    if (Buffer.byteLength(JSON.stringify({html})) > 4 * 1024 ** 2) throw new RuntimeError('too_large');
    return json({html});
  } catch (error) {
    const code = error instanceof RuntimeError ? error.code : 'upstream';
    return json({error: code}, runtimeErrorStatus[code]);
  }
});

export function POST(req: NextRequest) {
  if (!spritesTerminalEnabled()) return missing();
  if (Number(req.headers.get('content-length')) > 256) return invalid();
  const site = req.headers.get('sec-fetch-site');
  if (req.headers.has('authorization') || (site && site !== 'same-origin') ||
      req.headers.get('origin') !== req.nextUrl.origin) return json({error: 'forbidden'}, 403);
  return authenticated(req);
}
