import 'server-only';
import {NextResponse, type NextRequest} from 'next/server';
import {withApiAuth} from '@/app/auth/withApiAuth';
import {readPersonalOpenAiKey} from '@/lib/openai-chat';
import {readCodexRequest, workspaceCodexPayload, WORKSPACE_CODEX_MODEL} from './codex-request';

const headers = {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'};
const error = (status: number, code: string, message: string) =>
  NextResponse.json({error: {code, type: 'workspace_codex', message}}, {status, headers});

// A burst guard per warm deployment instance, not a spending limit. Requests
// always bill the signed-in person's imported OpenAI key, never a site key.
const bursts = new Map<string, {count: number; until: number}>();
function withinBurst(user: string, now = Date.now()): boolean {
  const active = bursts.get(user);
  if (active && active.until > now) {
    if (active.count >= 12) return false;
    active.count++;
    return true;
  }
  if (bursts.size >= 2048) {
    for (const [id, window] of bursts) if (window.until <= now) bursts.delete(id);
    if (bursts.size >= 2048) return false;
  }
  bursts.set(user, {count: 1, until: now + 60_000});
  return true;
}

// Check the configured model without generating tokens. The guest uses this
// exact ID; it must not substitute a more expensive model or a site key.
async function workspaceCodexStatus(key: string, requestSignal: AbortSignal) {
  try {
    const check = await fetch('https://api.openai.com/v1/models/' + WORKSPACE_CODEX_MODEL, {
      redirect: 'error', cache: 'no-store', headers: {Authorization: 'Bearer ' + key},
      signal: AbortSignal.any([requestSignal, AbortSignal.timeout(8_000)]),
    });
    void check.body?.cancel().catch(() => {});
    if (check.ok) return NextResponse.json({model: WORKSPACE_CODEX_MODEL}, {headers});
    if (check.status === 401) return error(403, 'invalid_key', 'OpenAI rejected the API key in your profile.');
    if ([403, 404].includes(check.status)) return error(403, 'model_access', 'Your OpenAI key cannot check access to GPT-6 Luna. Check the project model and Models API permissions.');
    if (check.status === 429) return error(429, 'model_quota', 'Your OpenAI project hit its quota or rate limit.');
  } catch { /* Return a sanitized diagnostic below. */ }
  return error(502, 'model_unavailable', 'Could not check access to GPT-6 Luna. Try again.');
}

export function workspaceCodexRoute(kind: 'status' | 'responses') {
  const authenticated = withApiAuth(async (request, user) => {
    let payload: ReturnType<typeof workspaceCodexPayload> = null;
    if (kind === 'responses') {
      try {
        const body = await readCodexRequest(request);
        if (body && typeof body === 'object' && 'model' in body && body.model === 'gpt-5-mini') {
          return error(400, 'workspace_refresh_required', 'GPT-5 mini was retired. Reload Workspace and run codex again.');
        }
        payload = workspaceCodexPayload(body);
      } catch { /* reject below */ }
      if (!payload) return error(400, 'unsupported_request', 'Only bounded, streaming Codex text requests are supported.');
    }

    let key: string | null;
    try { key = await readPersonalOpenAiKey(user.id); }
    catch { return error(503, 'key_unavailable', 'Could not read the key in your Workspace profile.'); }
    if (!key) return error(403, 'key_required', 'Import your OpenAI API key in Profile → API Keys before running Codex.');
    if (kind === 'status') return workspaceCodexStatus(key, request.signal);
    if (!withinBurst(user.id)) return error(429, 'workspace_rate_limit', 'Too many Codex requests. Try again in a minute.');

    try {
      const upstream = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST', redirect: 'error', cache: 'no-store',
        headers: {Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'text/event-stream'},
        body: JSON.stringify(payload),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]),
      });
      if (!upstream.ok || !upstream.body || !upstream.headers.get('content-type')?.startsWith('text/event-stream')) {
        void upstream.body?.cancel().catch(() => {});
        if (upstream.status === 401) return error(403, 'invalid_key', 'OpenAI rejected the API key in your profile.');
        if ([403, 404].includes(upstream.status)) return error(403, 'model_access', 'Your OpenAI project does not have access to the Workspace Codex model.');
        if (upstream.status === 429) return error(429, 'model_quota', 'Your OpenAI project hit its quota or rate limit.');
        return error(502, 'model_unavailable', 'The model did not return a usable response stream.');
      }
      return new NextResponse(upstream.body, {headers: {...headers, 'Content-Type': 'text/event-stream; charset=utf-8'}});
    } catch {
      return error(502, 'model_unavailable', 'Could not connect to the model or the request timed out.');
    }
  });

  return (request: NextRequest) => {
    if (process.env.VERCEL_ENV === 'production' && process.env.WORKSPACE_CODEX !== '1') {
      return error(404, 'disabled', 'Workspace Codex is disabled on this deployment.');
    }
    const origin = request.headers.get('origin');
    if (request.headers.get('x-gareev-workspace-codex') !== '1' ||
      request.headers.get('sec-fetch-site') === 'cross-site' ||
      (origin !== null && origin !== request.nextUrl.origin) ||
      (kind === 'responses' && origin !== request.nextUrl.origin) ||
      request.headers.has('authorization')) {
      return error(403, 'forbidden', 'Use the signed-in Workspace terminal to make this request.');
    }
    if (kind === 'responses' && request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json') {
      return error(415, 'content_type', 'Expected application/json.');
    }
    return authenticated(request);
  };
}
