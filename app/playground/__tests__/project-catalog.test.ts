/** @jest-environment node */
import {addProject, changeProject, draftKey, loadCatalog, localWorkspace, readWorkspace} from '../project-catalog';
import {FIRST_PROJECT, isProjectId, projectKey} from '@/lib/playground/projects';
import {journal} from '../workspaceBackupJournal';

jest.mock('../workspaceBackupJournal', () => ({journal: jest.fn()}));
const local = new Map<string, string>();
const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
const data = {files: [{name: 'index.html', content: 'Проверка'}], folders: ['empty'], entry: 'index.html'};
const localKey = 'gareev-playground-files-v2';
const fetchMock = jest.fn();
const originalFetch = globalThis.fetch;

beforeEach(() => {
  jest.clearAllMocks();
  local.clear();
  Object.defineProperty(globalThis, 'sessionStorage', {configurable: true, value: {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => local.set(key, value),
    removeItem: (key: string) => local.delete(key),
  }});
  globalThis.fetch = fetchMock.mockImplementation(async () => new Response(null, {status: 401}));
});

afterAll(() => {
  globalThis.fetch = originalFetch;
  if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
  else Reflect.deleteProperty(globalThis, 'sessionStorage');
});

test('a legacy guest draft appears once, keeps its old key and survives rename, copying and deleting its copy', async () => {
  local.set(localKey, JSON.stringify(data));
  const catalog = await loadCatalog();
  expect(await loadCatalog()).toEqual(catalog);
  expect(catalog.projects).toHaveLength(1);
  const first = catalog.projects[0];
  expect(first).toMatchObject({id: FIRST_PROJECT, type: 'html'});
  expect(draftKey(first.id)).toBe(localKey);
  await changeProject(null, first, 'Original');
  const copy = await addProject(null, 'Copy', first);
  expect(isProjectId(copy)).toBe(true);
  expect(localWorkspace(copy)).toEqual(data);
  local.set(draftKey(copy), JSON.stringify({...data, files: [{name: 'index.html', content: 'edited'}]}));
  expect(localWorkspace(first.id)).toEqual(data);
  const info = (await loadCatalog()).projects.find(project => project.id === copy)!;
  await changeProject(null, info);
  expect((await loadCatalog()).projects.map(p => p.name)).toEqual(['Original']);
  expect(local.get(localKey)).toBe(JSON.stringify(data));
  await changeProject(null, first);
  expect((await loadCatalog()).projects).toEqual([]);
});

test('an expired draft never appears and a new empty project has its own tab state and journal', async () => {
  local.set(localKey, JSON.stringify({...data, expires: 1}));
  const id = await addProject(null, 'Empty', {files: [], folders: [], entry: ''});
  const {projects} = await loadCatalog();
  expect(projects.map(item => item.id)).toEqual([id]);
  for (const key of ['owner', 'gareev-workspace-tabs-v1:local', 'gareev-playground-run-v1']) {
    expect(projectKey(key, FIRST_PROJECT)).toEqual(key);
    expect(projectKey(key, id)).not.toEqual(key);
  }
});

test('a failed cloud request cannot silently expose the local draft as a cloud project', async () => {
  local.set(localKey, JSON.stringify(data));
  fetchMock.mockResolvedValueOnce(new Response(null, {status: 503}));
  await expect(loadCatalog()).rejects.toThrow('catalogError');
  const list = {owner: 'signed-in', projects: []};
  fetchMock.mockResolvedValueOnce(Response.json(list));
  expect(await loadCatalog()).toEqual(list);
  expect(local.get(localKey)).toBe(JSON.stringify(data));
});

test('pending first save is recoverable under the original account only', async () => {
  const pending = {owner: 'account', base: null, workspace: data};
  (journal as jest.Mock).mockResolvedValue(pending);
  fetchMock.mockResolvedValueOnce(Response.json({owner: 'account', projects: []}));
  expect((await loadCatalog()).projects[0].id).toBe(FIRST_PROJECT);
  fetchMock.mockResolvedValueOnce(Response.json({owner: 'other', projects: []}));
  expect((await loadCatalog()).projects).toEqual([]);
});

test('download refuses changes in ownership, and duplication copies a specific server revision', async () => {
  const id = crypto.randomUUID();
  const old = {id, revision: crypto.randomUUID(), name: 'Me', type: 'other' as const, updatedAt: null};
  fetchMock.mockResolvedValueOnce(Response.json({owner: 'other', project: {backup: {workspace: data, limited: false, archive: null}}}));
  await expect(readWorkspace('owner', old)).rejects.toThrow('catalogChanged');
  const newId = crypto.randomUUID();
  fetchMock.mockResolvedValueOnce(Response.json({id: newId}));
  expect(await addProject('owner', 'Copy', old)).toBe(newId);
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({owner: 'owner', name: 'Copy', copyFrom: {id, revision: old.revision}});
  fetchMock.mockResolvedValueOnce(Response.json({error: 'conflict'}, {status: 409}));
  await expect(changeProject('owner', old)).rejects.toThrow('catalogChanged');
});

test('promotes an unexpired draft once without losing empty directories or a saved tab selection', async () => {
  const tabs = 'gareev-workspace-tabs-v1:local';
  local.set(tabs, '{"paths":[],"active":""}');
  local.set(localKey, JSON.stringify({...data, expires: Date.now() + 9000}));
  await loadCatalog();
  const restored = local.get(localKey)!;
  expect(JSON.parse(restored)).toEqual(data);
  await loadCatalog();
  expect(local.get(localKey)).toBe(restored);
  expect(local.get(tabs)).toBe('{"paths":[],"active":""}');
});
