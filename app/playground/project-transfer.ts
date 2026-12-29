import {parseRunInput} from '@/lib/playground/input';
import {projectZip, zipItems, type TransferItem} from '@/lib/playground/project-transfer-zip';
import {MAX_FILES, MAX_FOLDERS, isWorkspacePath, parentPath, parseWorkspaceDraft, type Workspace} from '@/lib/playground/workspace';
import {isSyncText, SYNC_EXCLUDED_NAMES} from '@/lib/workspace-runtime/sync';

const MAX_TEXT = 1024 ** 2;
const excluded = new Set<string>([...SYNC_EXCLUDED_NAMES, '__macosx', '.ds_store', '.vercel', '.turbo', '.parcel-cache']);
const skip = (path: string) => path.toLowerCase().split('/').some(part =>
  excluded.has(part) || part.startsWith('.env.') || /\.(?:pem|key|p12|pfx)$/.test(part));
const tooLarge = (): never => { throw new Error('projectTooLarge'); };
const unsupported = (): never => { throw new Error('unsupportedFiles'); };

async function fetchBytes(url: string, limit: number, signal: AbortSignal) {
  const response = await fetch(url, {
    signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
  });
  if (!response.ok || !response.body) throw new Error('githubUnavailable');
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) return new Uint8Array(await new Blob(chunks).arrayBuffer());
      size += value.length;
      if (size > limit) return tooLarge();
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// Resolve the default branch once. Fetch only the allowed text files from
// that immutable revision, without a token or a user-controlled request host.
async function githubItems(source: string, signal: AbortSignal): Promise<TransferItem[]> {
  const parsed = parseRunInput({mode: 'github', repo: source});
  if (parsed?.mode !== 'github') throw new Error('githubUnavailable');
  const slug = parsed.repo.slice('https://github.com/'.length, -4);
  const api = 'https://api.github.com/repos/' + slug;
  const json = async (path: string) =>
    JSON.parse(new TextDecoder().decode(await fetchBytes(api + path, 2 * MAX_TEXT, signal)));
  const [commit] = await json('/commits?per_page=1');
  const sha = commit?.sha;
  const tree = commit?.commit?.tree?.sha;
  if (![sha, tree].every(id => typeof id === 'string' && /^[0-9a-f]{40}$/.test(id))) throw new Error('githubUnavailable');
  const listing = await json('/git/trees/' + tree + '?recursive=1');
  if (listing.truncated) return tooLarge();
  if (!Array.isArray(listing.tree)) throw new Error('githubUnavailable');
  const items: TransferItem[] = [];
  for (const {path, type, mode, size} of listing.tree) {
    if (typeof path !== 'string') throw new Error('githubUnavailable');
    if (skip(path)) continue;
    if (type === 'tree') items.push({path, size: 0});
    else {
      if (type !== 'blob' || !['100644', '100755'].includes(mode) || !Number.isSafeInteger(size) || size < 0) return unsupported();
      items.push({path, size, read: () => fetchBytes(
        'https://raw.githubusercontent.com/' + slug + '/' + sha + '/' + path.split('/').map(encodeURIComponent).join('/'),
        size, signal,
      )});
    }
  }
  if (!items.length && listing.tree.length) return unsupported();
  return items;
}

async function assemble(items: TransferItem[]): Promise<Workspace> {
  const folders = new Set<string>();
  const seen = new Set<string>();
  const sources: TransferItem[] = [];
  let size = 0;
  for (const item of items) {
    const {path} = item;
    if (path.includes('\\') || path.split('/').some(part => !part || part === '.' || part === '..')) return unsupported();
    if (skip(path)) continue;
    if (!isWorkspacePath(path) || seen.has(path)) return unsupported();
    seen.add(path);
    if (item.read) {
      if (/\.(?:png|jpe?g|gif|webp|avif|ico|woff2?|ttf|wasm|zip|pdf|mp3|mp4)$/i.test(path)) return unsupported();
      size += item.size;
      sources.push(item);
    }
    for (let dir = item.read ? parentPath(path) : path; dir; dir = parentPath(dir)) folders.add(dir);
    if (size > MAX_TEXT || sources.length > MAX_FILES || folders.size > MAX_FOLDERS) return tooLarge();
  }
  if (!seen.size && items.length) return unsupported();

  const files: Workspace['files'] = [];
  for (let i = 0; i < sources.length; i += 5) {
    const batch = await Promise.all(sources.slice(i, i + 5).map(async ({path, size, read}) => {
      const data = await read!();
      if (data.length !== size) return unsupported();
      let content: string;
      try { content = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(data); }
      catch { return unsupported(); }
      if (!isSyncText(content) || content.startsWith('version https://git-lfs.github.com/spec/v1')) return unsupported();
      return {name: path, content};
    }));
    files.push(...batch);
  }
  const entry = ['src/App.tsx', 'src/App.jsx', 'src/main.tsx', 'src/main.jsx', 'index.html', 'main.js']
    .find(name => files.some(file => file.name === name)) ?? files[0]?.name ?? '';
  return parseWorkspaceDraft({files, folders: [...folders], entry}, MAX_TEXT) ?? unsupported();
}

export async function importWorkspace(source: File | string): Promise<Workspace> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const items = typeof source === 'string' ? await githubItems(source, controller.signal) : await zipItems(source);
    return await assemble(items);
  } catch (error) {
    if (error instanceof Error && ['unsupportedFiles', 'projectTooLarge'].includes(error.message)) throw error;
    throw new Error(typeof source === 'string' ? 'githubUnavailable' : 'invalidArchive');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export async function downloadWorkspace(name: string, workspace: Workspace): Promise<void> {
  const draft = parseWorkspaceDraft(workspace);
  if (!draft) return unsupported();
  const files = draft.files.filter(file => !skip(file.name));
  const folders = draft.folders.filter(path => !skip(path));
  if (files.some(file => !isSyncText(file.content))) return unsupported();
  const encoder = new TextEncoder();
  if (files.reduce((total, file) => total + encoder.encode(file.content).length, 0) > MAX_TEXT) return tooLarge();
  const zip = projectZip([
    ...folders.map(path => ({path})),
    ...files.map(({name: path, content}) => ({path, content})),
  ]);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(zip);
  link.download = (name.replace(/[\\/:"*?<>|\p{Cc}]/gu, '_').trim() || 'workspace') + '.zip';
  try {
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  }
}
