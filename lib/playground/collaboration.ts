import * as Y from 'yjs';

export const COLLAB_MAX_TEXT = 64 * 1024;
export const COLLAB_MAX_UPDATE = 256 * 1024;
export type SharedFileState = {id: string; path: string; state: string};

export function encodeUpdate(value: Uint8Array) {
  let binary = '';
  for (let i = 0; i < value.length; i += 8192) binary += String.fromCharCode(...value.subarray(i, i + 8192));
  return btoa(binary);
}
export function decodeUpdate(value: unknown, limit = COLLAB_MAX_UPDATE) {
  if (typeof value !== 'string' || value.length > Math.ceil(limit / 3) * 4 || value.length % 4 !== 0 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw new Error('Invalid collaboration update');
  const binary = atob(value);
  if (binary.length > limit) throw new Error('Collaboration update exceeds limit');
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

export const sharedText = (doc: Y.Doc) => doc.getText('file');

export const collaborationTextFits = (value: string) =>
  new TextEncoder().encode(value).length <= COLLAB_MAX_TEXT && !value.includes('\0') && !/\p{Cs}/u.test(value);

export function serializeSharedFile(doc: Y.Doc) {
  const state = Y.encodeStateAsUpdate(doc);
  if (state.length > COLLAB_MAX_UPDATE || !collaborationTextFits(sharedText(doc).toString())) {
    throw new RangeError('Collaboration limit reached');
  }
  return encodeUpdate(state);
}

export function openSharedFile(state: string | null, initial = '') {
  const doc = new Y.Doc();
  try {
    if (state) Y.applyUpdate(doc, decodeUpdate(state));
    else if (initial) sharedText(doc).insert(0, initial);
    return doc;
  } catch (error) {
    doc.destroy();
    throw error;
  }
}

export function collaborationTopic(owner: string, environment: string) {
  return 'workspace-file:' + owner + ':' + environment;
}

// Revisions from the shared-file route must not authorize overwriting changes
// to other paths or hidden/binary files. Exchange a digest, not their content.
export async function fingerprintOutsideFile(backup: import('./project-storage').ProjectBackup, path: string) {
  const {workspace, archive, limited} = backup;
  const view = JSON.stringify({
    files: workspace.files.filter(file => file.name !== path).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    folders: [...workspace.folders].sort(), archive, limited,
  });
  return encodeUpdate(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(view))));
}
