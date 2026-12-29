import {MAX_CODE_BYTES} from '../playground/input';
import {isWorkspacePath, parentPath, parseWorkspaceDraft, type Workspace} from '../playground/workspace';

// Also embedded in the guest script. Check each component, including nested projects.
export const SYNC_EXCLUDED_NAMES = [
  'node_modules', '.git', '.next', 'dist', 'build', '.cache', 'coverage', '__pycache__', '.venv', 'venv',
  '.pnpm-store', '.turbo', '.yarn', '.ssh', '.aws', '.gnupg', '.config', '.git-credentials', '.npmrc',
  '.netrc', '.pypirc', '.yarnrc.yml', '.env', '.envrc', '.docker', '.kube',
  'id_rsa', 'id_ed25519', 'id_ecdsa', 'id_dsa',
] as const;
// Common Vite assets stay on the durable disk and are bundled into the
// preview. Exclude by path on both sides so absence never signals deletion.
export const SYNC_EXCLUDED_SUFFIXES = [
  '.key', '.pem', '.p12', '.pfx', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.ico', '.woff', '.woff2', '.ttf',
] as const;
const excluded = new Set<string>(SYNC_EXCLUDED_NAMES);

export function isSyncPath(path: string): boolean {
  return isWorkspacePath(path) && path.normalize('NFC').toLowerCase().split('/').every(part =>
    !excluded.has(part) && !part.startsWith('.env.') && !SYNC_EXCLUDED_SUFFIXES.some(ext => part.endsWith(ext)));
}

export function isSyncText(value: string): boolean {
  // A lone surrogate would silently turn into a replacement character on UTF-8 encoding.
  return typeof value === 'string' && !value.includes('\0') && !/\p{Cs}/u.test(value);
}

function withEntry(files: Workspace['files'], folders: string[], selected: string): Workspace {
  const entry = files.some(file => file.name === selected) ? selected : files[0]?.name ?? '';
  return {files, folders, entry};
}

export function filterSyncWorkspace(workspace: Workspace): Workspace {
  const files = workspace.files.filter(file => isSyncPath(file.name) && isSyncText(file.content));
  return withEntry(files, workspace.folders.filter(isSyncPath), workspace.entry);
}

// An absent key means deletion. A folder is null, distinct from an empty file.
function index(workspace: Workspace | null) {
  const entries = new Map<string, string | null>();
  if (workspace) {
    for (const folder of workspace.folders) entries.set(folder, null);
    for (const file of workspace.files) entries.set(file.name, file.content);
  }
  return entries;
}

export function mergeSyncWorkspaces(base: Workspace | null, local: Workspace, remote: Workspace):
  {workspace: Workspace} | {conflicts: string[]} {
  // Without a common snapshot, absence is never evidence of deletion.
  const before = index(base && filterSyncWorkspace(base));
  const here = index(local);
  const there = index(filterSyncWorkspace(remote));
  const merged = new Map<string, string | null>();
  const conflicts = new Set<string>();
  // Filtering a binary replacement must not look like a deletion to the editor.
  for (const {name} of remote.files) {
    if (!there.has(name) && (before.has(name) || here.has(name)) && isSyncPath(name)) conflicts.add(name);
  }
  const paths = new Set([...here.keys(), ...there.keys(), ...before.keys()]);
  for (const path of paths) {
    const original = before.get(path);
    const left = here.get(path);
    const right = there.get(path);
    // A local text file becoming binary must not turn into a deletion on the server.
    if (typeof left === 'string' && !isSyncText(left) && (before.has(path) || there.has(path))) {
      conflicts.add(path);
    } else if (left !== right && left !== original && right !== original) {
      conflicts.add(path);
    } else {
      const value = left === original ? right : left;
      // The guest accepts a single change per path, so a delete + create is not atomic.
      if (value !== undefined && right !== undefined && typeof value !== typeof right) {
        conflicts.add(path);
      } else if (value !== undefined) merged.set(path, value);
    }
  }
  if (conflicts.size) return {conflicts: [...conflicts]};

  const files: Workspace['files'] = [];
  const folders: string[] = [];
  const names = new Map<string, string>();
  for (const [path, content] of merged) {
    // Independently valid edits can collide or leave a child under a removed parent.
    const key = path.normalize('NFC').toLowerCase();
    const duplicate = names.get(key);
    if (duplicate) conflicts.add(duplicate).add(path);
    names.set(key, path);
    const parent = parentPath(path);
    if (parent && merged.get(parent) !== null) conflicts.add(parent);
    if (content === null) folders.push(path);
    else files.push({name: path, content});
  }
  if (conflicts.size) return {conflicts: [...conflicts]};
  const workspace = parseWorkspaceDraft(withEntry(files, folders, local.entry), MAX_CODE_BYTES);
  return workspace ? {workspace} : {conflicts: ['.']};
}
