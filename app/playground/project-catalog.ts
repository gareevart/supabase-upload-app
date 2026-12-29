import {parseWorkspaceDraft, type Workspace} from '@/lib/playground/workspace';
import {parseRunInput} from '@/lib/playground/input';
import {parseProjectBackup, type ProjectBackup} from '@/lib/playground/project-storage';
import {FIRST_PROJECT, isProjectId, projectKey, projectType, type ProjectInfo} from '@/lib/playground/projects';
import {journal} from './workspaceBackupJournal';

const index = 'gareev-workspace-projects-v1';
const legacyDraft = 'gareev-playground-draft-v1';
export const draftKey = (id: string) => projectKey('gareev-playground-files-v2', id);
export const projectEndpoint = (id: string) => '/api/workspace-linux/project?id=' + encodeURIComponent(id);
const endpoint = '/api/workspace-linux/projects';
export type Catalog = {owner: string | null; projects: ProjectInfo[]};
type Metadata = Pick<ProjectInfo, 'id' | 'name' | 'updatedAt'>;
const fail = (code: string): never => { throw new Error(code); };

function localIndex(): Metadata[] {
  const items = JSON.parse(sessionStorage.getItem(index) ?? '[]');
  if (!Array.isArray(items) || items.some(item => !isProjectId(item?.id) || typeof item.name !== 'string')) {
    return fail('catalogError');
  }
  return items;
}

export function localWorkspace(id: string): Workspace | null {
  const draft = JSON.parse(sessionStorage.getItem(draftKey(id)) ?? 'null');
  if (draft && (draft.expires === undefined || draft.expires > Date.now())) {
    return parseWorkspaceDraft(draft) ?? fail('catalogError');
  }
  if (id !== FIRST_PROJECT) return null;
  const old = JSON.parse(sessionStorage.getItem(legacyDraft) ?? 'null');
  if (!old || old.expires <= Date.now()) return null;
  const parsed = parseRunInput({mode: 'javascript', code: old.code});
  return parsed?.mode === 'files' ? {entry: parsed.entry, files: parsed.files, folders: []} : null;
}

function localProjects(): ProjectInfo[] {
  const entries = localIndex();
  const first = localWorkspace(FIRST_PROJECT);
  if (first) {
    const key = draftKey(FIRST_PROJECT);
    const previous = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    // Upgrade an unexpired guest draft once, keeping the old tab and draft keys.
    if (!previous || previous.expires !== undefined) {
      sessionStorage.setItem(key, JSON.stringify(first));
    }
  }
  if (!entries.some(item => item.id === FIRST_PROJECT) && first) {
    entries.unshift({id: FIRST_PROJECT, name: '', updatedAt: null});
  }
  return entries.flatMap(item => {
    const workspace = localWorkspace(item.id);
    if (!workspace) return [];
    const updatedAt = JSON.parse(sessionStorage.getItem(draftKey(item.id)) ?? 'null')?.modified;
    return [{...item, type: projectType(workspace), revision: null,
      updatedAt: updatedAt && updatedAt > (item.updatedAt ?? '') ? updatedAt : item.updatedAt}];
  });
}

async function request(url: string, method: string, body?: object, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(22000);
  const response = await fetch(url, {method, cache: 'no-store', credentials: 'same-origin',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(body && {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})});
  if (response.status === 401 && method === 'GET' && url === endpoint) return null;
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    return fail(data.error === 'duplicateName' ? 'catalogUsed' : response.status === 409 || response.status === 404
      ? 'catalogChanged' : response.status === 413 ? 'projectTooLarge' : 'catalogError');
  }
  return response.json();
}

export async function loadCatalog(signal?: AbortSignal): Promise<Catalog> {
  const list = await request(endpoint, 'GET', undefined, signal);
  if (!list) return {projects: localProjects(), owner: null};
  if (!list.owner || !Array.isArray(list.projects) || list.projects.some((item: ProjectInfo) => !isProjectId(item.id))) {
    return fail('catalogError');
  }
  // An interrupted first save predating the catalog may live only in IndexedDB.
  if (!list.projects.some((item: ProjectInfo) => item.id === FIRST_PROJECT)) {
    const pending = await journal(list.owner);
    if (pending && pending.base === null && pending.owner === list.owner) {
      list.projects.push({id: FIRST_PROJECT, name: '', updatedAt: null, type: projectType(pending.workspace), revision: null});
    }
  }
  return list;
}

export async function readWorkspace(owner: string | null, project: ProjectInfo): Promise<Workspace> {
  if (!owner) return localWorkspace(project.id) ?? fail('catalogChanged');
  const data = await request(projectEndpoint(project.id), 'GET');
  const backup = parseProjectBackup(data?.project?.backup);
  if (data?.owner !== owner || !backup) return fail('catalogChanged');
  return backup.workspace;
}

export async function addProject(owner: string | null, name: string, source: Workspace | ProjectInfo) {
  const copy = 'id' in source;
  if (owner) {
    const backup: ProjectBackup | undefined = copy ? undefined : {workspace: source, archive: null, limited: false};
    const data = await request(endpoint, 'POST', {owner, name, backup,
      copyFrom: copy ? {id: source.id, revision: source.revision} : undefined});
    return isProjectId(data?.id) ? data.id as string : fail('catalogError');
  }
  const id = crypto.randomUUID();
  const workspace = copy ? await readWorkspace(null, source) : source;
  const entries = localIndex();
  const item = {id, name, updatedAt: new Date().toISOString()};
  try {
    sessionStorage.setItem(draftKey(id), JSON.stringify(workspace));
    sessionStorage.setItem(index, JSON.stringify([...entries, item]));
  } catch {
    sessionStorage.removeItem(draftKey(id));
    return fail('catalogStorageFull');
  }
  return id;
}

export async function changeProject(owner: string | null, project: ProjectInfo, name?: string) {
  const {id, revision, updatedAt} = project;
  if (owner) {
    await request(endpoint, name ? 'PATCH' : 'DELETE', {owner, id, name, revision, updatedAt});
    return;
  }
  const entries = localIndex().filter(item => item.id !== id);
  if (name) entries.push({id, name, updatedAt: new Date().toISOString()});
  sessionStorage.setItem(index, JSON.stringify(entries));
  if (!name) {
    sessionStorage.removeItem(draftKey(id));
    if (id === FIRST_PROJECT) sessionStorage.removeItem(legacyDraft);
    sessionStorage.removeItem(projectKey('gareev-workspace-tabs-v1:local', id));
  }
}
