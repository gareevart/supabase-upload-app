import {NextResponse, type NextRequest} from 'next/server';
import {withApiAuth} from '@/app/auth/withApiAuth';
import {MAX_CODE_BYTES, readBoundedJson} from '@/lib/playground/input';
import {parseLinuxChanges, type LinuxChange} from '@/lib/playground/linux-workspace-sync';
import {spritesTerminalEnabled, workspacePilot} from '@/lib/workspace-runtime/registry';
import {isSyncPath, isSyncText} from '@/lib/workspace-runtime/sync';
import {RuntimeError} from '@/lib/workspace-runtime/types';

export const runtime = 'nodejs';
export const maxDuration = 60;

const json = (data: object, status = 200) => NextResponse.json(data, {
  status, headers: {'Cache-Control': 'private, no-store'},
});
const missing = () => json({error: 'disabled'}, 404);
const invalid = () => json({error: 'invalid_changes'}, 400);
const errors = {
  configuration: 409, budget: 429, busy: 429, timeout: 504, upstream: 502,
  conflict: 409, offline: 409, unsupported: 422,
};

function parseChanges(body: unknown): LinuxChange[] | null {
  if (!body || typeof body !== 'object' || !('changes' in body) || Object.keys(body).length !== 1) return null;
  const raw = body.changes;
  if (!Array.isArray(raw)) return null;
  if (!raw.length) return []; // Read the snapshot without writing files.
  const changes = parseLinuxChanges(raw);
  if (!changes) return null;
  let before = 0;
  let after = 0;
  for (const [index, change] of changes.entries()) {
    // The shared parser drops unknown fields. Reject them at this boundary.
    if (Object.keys(raw[index]).length !== Object.keys(change).length || !isSyncPath(change.path)) return null;
    if (change.kind === 'file') {
      if (!isSyncText(change.before ?? '') || !isSyncText(change.after ?? '')) return null;
      before += Buffer.byteLength(change.before ?? '');
      after += Buffer.byteLength(change.after ?? '');
      if (before > MAX_CODE_BYTES || after > MAX_CODE_BYTES) return null;
    }
  }
  return changes;
}

const authenticated = withApiAuth(async (req, user) => {
  const signal = AbortSignal.any([req.signal, AbortSignal.timeout(54_000)]);
  const provider = workspacePilot(user.id, signal);
  if (!provider) return missing();
  const changes = parseChanges(await readBoundedJson(req).catch(() => null));
  if (!changes) return invalid();
  try {
    return json({workspace: await provider.syncFiles(changes)});
  } catch (error) {
    const code = error instanceof RuntimeError ? error.code : 'upstream';
    return json({error: code}, errors[code]);
  }
});

export function POST(req: NextRequest) {
  if (!spritesTerminalEnabled()) return missing();
  if (req.nextUrl.search) return invalid();
  const site = req.headers.get('sec-fetch-site');
  if (req.headers.has('authorization') || (site && site !== 'same-origin') ||
      req.headers.get('origin') !== req.nextUrl.origin) return json({error: 'forbidden'}, 403);
  return authenticated(req);
}
