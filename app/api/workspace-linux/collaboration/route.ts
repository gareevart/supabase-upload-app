import {NextResponse, type NextRequest} from 'next/server';
import * as Y from 'yjs';
import {withApiAuth} from '@/app/auth/withApiAuth';
import {readBoundedJson, validRunId} from '@/lib/playground/input';
import {isWorkspacePath} from '@/lib/playground/workspace';
import {parseProjectBackup} from '@/lib/playground/project-storage';
import {FIRST_PROJECT, isProjectId} from '@/lib/playground/projects';
import {projectDatabase, projectStore} from '@/lib/playground/project-api';
import {
  collaborationTextFits, decodeUpdate, encodeUpdate, fingerprintOutsideFile, openSharedFile, serializeSharedFile, sharedText,
  type SharedFileState,
} from '@/lib/playground/collaboration';

export const runtime = 'nodejs';
const json = (body: object, status = 200) => NextResponse.json(body, {
  status, headers: {'Cache-Control': 'private, no-store'},
});
const problem = (error: string, status: number) => json({error}, status);

const syncFile = withApiAuth(async (req, user) => {
  const value = await readBoundedJson(req).catch(() => null);
  if (!value || typeof value !== 'object') return problem('Invalid request', 400);
  const {path, session, update, vector, expected, owner, projectId = FIRST_PROJECT} = value as Record<string, unknown>;
  if (!isProjectId(projectId)) return problem('Invalid project', 400);
  if (owner !== user.id) return problem('Workspace account changed', 403);
  if (!isWorkspacePath(path) || !(session === null || validRunId(session)) ||
      (session === null && (typeof expected !== 'string' || !collaborationTextFits(expected))) ||
      (update !== undefined && session === null)) return problem('Invalid file/session', 400);
  let patch: Uint8Array | undefined;
  let stateVector: Uint8Array | undefined;
  try {
    if (update !== undefined) patch = decodeUpdate(update);
    if (vector !== undefined) stateVector = decodeUpdate(vector, 16384);
  } catch { return problem('Invalid edit', 400); }

  const db = projectDatabase();
  if (!db) return problem('Workspace unavailable', 503);
  const store = projectStore(db, user.id, projectId);
  if (projectId === FIRST_PROJECT && 'projectId' in value) {
    const error = await store.checkFirst();
    if (error) return error;
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const {data, error} = await store.read(true);
    if (error) return error;
    if (!data && projectId !== FIRST_PROJECT) return problem('notFound', 404);
    const backup = data?.backup;
    const file = backup?.workspace.files.find(file => file.name === path);
    if (!data || !backup || !file || !validRunId(data.revision) || !collaborationTextFits(file.content)) {
      return problem('Save a supported text file first', 409);
    }
    const previous = data.collaboration as SharedFileState | null;
    let doc: Y.Doc | undefined;
    try {
      if (previous?.path === path) doc = openSharedFile(previous.state);
      if (doc && sharedText(doc).toString() !== file.content) {
        doc.destroy(); doc = undefined; // ordinary editor or terminal changed the file
      }
      if (session === null && !doc && file.content !== expected) return problem('Reload the saved file before joining', 409);
      if (session !== null && (!doc || previous?.id !== session)) return problem('File changed outside this session', 409);
      const newRoom = !doc;
      doc ??= openSharedFile(null, file.content);
      if (patch) {
        try { Y.applyUpdate(doc, patch); }
        catch { return problem('Invalid edit', 400); }
      }
      const state = serializeSharedFile(doc);
      const content = sharedText(doc).toString();
      const room = {id: newRoom ? crypto.randomUUID() : previous!.id, path, state};
      const changed = newRoom || state !== previous?.state;
      const revision = changed ? crypto.randomUUID() : data.revision;
      if (content !== file.content) backup.workspace.files = backup.workspace.files.map(item =>
        item.name === path ? {...item, content} : item);
      if (!parseProjectBackup(backup)) return problem('Workspace storage limit reached', 413);
      if (changed) {
        const write = await store.write(data.revision, revision, backup, room);
        if (write.error) return problem('Workspace unavailable', 503);
        if (!write.data) continue; // another tab committed; apply the same incremental update again
      }
      let delta = state;
      if (stateVector) {
        try { delta = encodeUpdate(Y.encodeStateAsUpdate(doc, stateVector)); }
        catch { /* a full state also integrates safely */ }
      }
      return json({room: {...room, state: delta}, revision, content, outsideHash: await fingerprintOutsideFile(backup, path)});
    } catch (error) {
      return problem('Collaboration file budget exceeded', error instanceof RangeError ? 413 : 503);
    } finally {
      doc?.destroy();
    }
  }
  return problem('Busy synchronizing. Retry shortly.', 503);
});

export function POST(req: NextRequest) {
  if (process.env.VERCEL_ENV === 'production' && process.env.WORKSPACE_COLLABORATION !== '1') {
    return problem('Collaboration preview is disabled', 404);
  }
  const origin = req.headers.get('origin');
  if (req.headers.get('sec-fetch-site') === 'cross-site' || (origin && origin !== req.nextUrl.origin)) {
    return problem('Forbidden origin', 403);
  }
  return syncFile(req);
}
