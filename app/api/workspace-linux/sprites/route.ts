import {NextResponse, type NextRequest} from 'next/server';
import {z} from 'zod';
import {withApiAuth} from '@/app/auth/withApiAuth';
import {readBoundedJson} from '@/lib/playground/input';
import {spritesPreviewEnabled, workspacePilot} from '@/lib/workspace-runtime/registry';
import {RuntimeError, type ComputeProvider} from '@/lib/workspace-runtime/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

const input = z.strictObject({action: z.enum(['start', 'probe', 'stop'])});
const json = (data: object, status = 200) => NextResponse.json(data, {
  status, headers: {'Cache-Control': 'private, no-store'},
});
const missing = () => json({error: 'disabled'}, 404);
const errors = {configuration: 409, budget: 429, busy: 429, timeout: 504, upstream: 502, conflict: 409, unsupported: 422, offline: 409};

// Only these fixed diagnostics cross the HTTP boundary. Never echo guest logs.
async function version(provider: ComputeProvider, binary: 'node' | 'npm') {
  const {exitCode, stdout} = await provider.exec([binary, '--version']);
  const value = stdout.trim();
  if (exitCode !== 0 || !/^v?\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value)) throw new RuntimeError('upstream');
  return value;
}

const authenticated = withApiAuth(async (req, user) => {
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(54_000)]);
  const provider = workspacePilot(user.id, signal);
  if (!provider) return missing();
  try {
    if (req.method === 'GET') return json({status: await provider.getStatus()});
    const body = input.safeParse(await readBoundedJson(req).catch(() => null));
    if (!body.success) return json({error: 'invalid_action'}, 400);
    switch (body.data.action) {
      case 'start':
        await provider.start();
        return json({status: 'running'});
      case 'stop':
        await provider.stop();
        return json({status: await provider.getStatus()});
      case 'probe':
        return json({node: await version(provider, 'node'), npm: await version(provider, 'npm')});
    }
  } catch (error) {
    const code = error instanceof RuntimeError ? error.code : 'upstream';
    return json({error: code}, errors[code]);
  }
});

function handle(req: NextRequest) {
  if (!spritesPreviewEnabled()) return missing();
  const origin = req.headers.get('origin');
  if (req.headers.has('authorization') || req.headers.get('sec-fetch-site') === 'cross-site' ||
      ((req.method === 'POST' || origin !== null) && origin !== req.nextUrl.origin)) {
    return json({error: 'forbidden'}, 403);
  }
  return authenticated(req);
}

export {handle as GET, handle as POST};
