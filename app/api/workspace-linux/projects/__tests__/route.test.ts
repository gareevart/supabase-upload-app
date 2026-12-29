/** @jest-environment node */
import {NextRequest} from 'next/server';
import {createServerClient} from '@supabase/ssr';
import {GET, POST, PATCH, DELETE} from '../route';
import {GET as read, PUT as save} from '../../project/route';
import {POST as collaborate} from '../../collaboration/route';

jest.mock('@supabase/ssr', () => ({createServerClient: jest.fn()}));
const owner = crypto.randomUUID();
const id = crypto.randomUUID();
const revision = crypto.randomUUID();
const next = crypto.randomUUID();
const updatedAt = '2026-12-29T20:30:40.123456+00:00';
const metadata = {owner, id, revision, updatedAt};
const workspace = {folders: ['empty'], files: [{name: 'index.html', content: 'v1'}], entry: 'index.html'};
const backup = {workspace, archive: null, limited: false};
const write = {...backup, owner, base: revision, revision: next};
const origin = 'https://gareev.work';
function req(method = 'GET', payload?: object, path = 'projects', from = origin) {
  return new NextRequest(origin + '/api/workspace-linux/' + path, {
    method, headers: {origin: from, 'content-type': 'application/json'}, body: JSON.stringify(payload),
  });
}

// Keep Supabase's real HTTP builder, including its escaping of filters.
// Only the network boundary and Supabase Auth are simulated.
const calls: {method: string; table: string; filters: Record<string, string>; body?: Record<string, unknown>}[] = [];
const respond: Response[] = [];
const rows = (...records: object[]) => Response.json(records);
const catalog = 'workspace_projects';
const legacy = 'workspace_project_backups';
const scope = {user_id: 'eq.' + owner, environment: 'eq.preview', deleted_at: 'is.null'};
const current = {...scope, id: 'eq.' + id};
const getUser = jest.fn();
const env = process.env;

beforeEach(() => {
  process.env = {...env, NEXT_PUBLIC_SUPABASE_URL: 'https://test.invalid', SUPABASE_SERVICE_ROLE_KEY: 'fake',
    VERCEL_ENV: 'preview'};
  calls.length = 0;
  respond.length = 0;
  (createServerClient as jest.Mock).mockReturnValue({auth: {getUser}});
  getUser.mockResolvedValue({data: {user: {id: owner}}});
  jest.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    calls.push({
      method: init?.method ?? 'GET', table: url.pathname.split('/').at(-1)!,
      filters: Object.fromEntries(url.searchParams), body: init?.body ? JSON.parse(String(init.body)) : undefined,
    });
    return respond.shift() ?? Response.json({code: 'UNEXPECTED_QUERY'}, {status: 400});
  });
});

afterEach(() => {
  jest.restoreAllMocks();
  process.env = env;
});

it('lists only metadata for the current account and environment with a localized first name placeholder', async () => {
  respond.push(rows({id: 'default', name: null, kind: 'html', revision, updated_at: updatedAt, backup, collaboration: {}}));
  const res = await GET(req());
  expect(res.headers.get('cache-control')).toBe('private, no-store');
  expect(await res.json()).toEqual({owner, projects: [{id: 'default', name: '', type: 'html', revision, updatedAt}]});
  expect(calls[0]).toMatchObject({method: 'GET', table: catalog, filters: {
    ...scope, select: 'id,name,kind,revision,updated_at', order: 'updated_at.desc,id.asc',
  }});
  process.env.VERCEL_ENV = 'production';
  respond.push(rows());
  expect(await (await GET(req())).json()).toEqual({owner, projects: []});
  expect(calls[1].filters.environment).toBe('eq.production');
});

it('checks origin, sign-in and account changes before a database request', async () => {
  const body = {owner, name: 'Demo', backup};
  expect((await GET(req('GET', undefined, 'projects', 'https://outside.test'))).status).toBe(403);
  expect((await POST(req('POST', body, 'projects', 'https://outside.test'))).status).toBe(403);
  expect((await POST(req('POST', {...body, owner: 'untrusted'}))).status).toBe(403);
  expect((await PATCH(req('PATCH', {...metadata, name: 'Test', owner: 'other'}))).status).toBe(403);
  expect((await DELETE(req('DELETE', {...metadata, owner: 'other'}))).status).toBe(403);
  getUser.mockResolvedValue({data: {user: null}});
  expect((await GET(req())).status).toBe(401);
  expect((await POST(req('POST', body))).status).toBe(401);
  expect(calls).toHaveLength(0);
});

it('creates a new project with server-chosen identity, environment, type and revision', async () => {
  respond.push(new Response(null, {status: 201}));
  const res = await POST(req('POST', {owner, id, revision, name: 'Demo', backup, kind: 'react', environment: 'production'}));
  const created = await res.json();
  expect(res.status).toBe(200);
  expect(created.id).not.toBe(id);
  expect(calls[0]).toMatchObject({method: 'POST', table: catalog, body: {
    user_id: owner, environment: 'preview', id: created.id, kind: 'html', name: 'Demo', backup,
  }});
  expect(calls[0].body?.revision).toEqual(expect.any(String));
  expect(calls[0].body?.revision).not.toEqual(revision);
});

it('rejects forged archives, malformed imports and invalid identifiers', async () => {
  for (const input of [
    {name: 'Bad/name', backup}, {name: ' '.repeat(80), backup}, {name: 'A'.repeat(81), backup},
    {name: 'Bad', backup: {...backup, archive: 'H4sIAAAA'}}, {name: 'Bad', backup: {...backup, workspace: {entry: ''}}},
    {name: 'Bad', copyFrom: {id, revision}, backup}, {name: 'Bad', copyFrom: {id: 'bad', revision}},
  ]) expect((await POST(req('POST', {owner, ...input}))).status).toBe(400);
  for (const query of ['?id=', '?id=../x', '?projectId=' + id, '?id=default&id=' + id]) {
    expect((await read(req('GET', undefined, 'project' + query))).status).toBe(400);
    expect((await save(req('PUT', write, 'project' + query))).status).toBe(400);
  }
  expect((await DELETE(req('DELETE', {...metadata, updatedAt: 'now()'}))).status).toBe(400);
  expect((await PATCH(req('PATCH', {...metadata, revision: null, name: 'X'}))).status).toBe(400);
  expect(calls).toHaveLength(0);
});

it('maps a unique name violation to a duplicate name response on both create and rename', async () => {
  const error = () => Response.json({code: '23505'}, {status: 409});
  respond.push(error(), error());
  const results = [
    await POST(req('POST', {owner, name: 'Test', backup})),
    await PATCH(req('PATCH', {...metadata, name: 'Test'})),
  ];
  for (const result of results) {
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({error: 'duplicateName'});
  }
});

it('copies the approved revision, including the archive, without reusing the source ID, revision or live session', async () => {
  const source = {revision, backup: {...backup, archive: 'H4sIAAAA'}, collaboration: {id}};
  const copy = {owner, name: 'Demo copy', copyFrom: {id, revision}};
  respond.push(rows(source), new Response(null, {status: 201}));
  const res = await POST(req('POST', copy));
  expect(res.status).toBe(200);
  expect(calls[0]).toMatchObject({method: 'GET', table: catalog, filters: {...current, select: 'revision,backup'}});
  expect(calls[1].body).toMatchObject({backup: source.backup, name: copy.name, user_id: owner});
  expect(calls[1].body).not.toHaveProperty('collaboration');
  expect(calls[1].body?.id).not.toBe(id);
  expect(calls[1].body?.revision).not.toBe(revision);
  respond.push(rows({...source, revision: next}), rows());
  expect((await POST(req('POST', copy))).status).toBe(409);
  expect((await POST(req('POST', copy))).status).toBe(404);
  expect(calls.filter(call => call.method === 'POST')).toHaveLength(1);
});

it('renames and soft-deletes only the project matching both supplied versions', async () => {
  respond.push(rows({id}), rows({id}), rows(), rows());
  const change = () => PATCH(req('PATCH', {...metadata, name: 'Blue'}));
  const remove = () => DELETE(req('DELETE', metadata));
  expect((await change()).status).toBe(200);
  expect((await remove()).status).toBe(200);
  expect((await change()).status).toBe(409);
  expect((await remove()).status).toBe(409);
  for (const call of calls) expect(call).toMatchObject({
    table: catalog, method: 'PATCH', filters: {...current, updated_at: 'eq.' + updatedAt, revision: 'eq.' + revision},
  });
  expect(calls[0].body).toEqual({name: 'Blue', updated_at: expect.any(String)});
  expect(calls[1].body).toEqual({deleted_at: expect.any(String), updated_at: expect.any(String)});
});

it('keeps the first project on the legacy row and respects its tombstone', async () => {
  const route = 'project?id=default';
  respond.push(rows({deleted_at: null}), rows({backup, revision}), rows({deleted_at: null}), rows({revision: next}));
  expect(await (await read(req('GET', undefined, route))).json()).toEqual({owner, project: {revision, backup}});
  expect((await save(req('PUT', write, route))).status).toBe(200);
  expect(calls.map(item => item.table)).toEqual([catalog, legacy, catalog, legacy]);
  expect(calls[0].filters).toMatchObject({
    user_id: 'eq.' + owner, environment: 'eq.preview', id: 'eq.default', select: 'deleted_at',
  });
  expect(calls[3].filters).toMatchObject({revision: 'eq.' + revision, user_id: 'eq.' + owner, environment: 'eq.preview'});
  expect(calls[3].body).not.toHaveProperty('kind');
  const deleted = {deleted_at: updatedAt};
  respond.push(rows(deleted), rows(deleted), rows(deleted));
  expect((await read(req('GET', undefined, route))).status).toBe(404);
  expect((await save(req('PUT', write, route))).status).toBe(404);
  expect((await POST(req('POST', {owner, name: 'Copy', copyFrom: {id: 'default', revision}}))).status).toBe(404);
  expect(calls.slice(4).every(call => call.table === catalog)).toBe(true);
});

it('recovers an unsent first save only when no catalog row exists', async () => {
  const route = 'project?id=default';
  respond.push(rows(), rows(), rows(), rows({revision: next}), rows({deleted_at: updatedAt}));
  expect(await (await read(req('GET', undefined, route))).json()).toEqual({owner, project: null});
  const recover = () => save(req('PUT', {...write, base: null}, route));
  expect((await recover()).status).toBe(200);
  expect(calls[3]).toMatchObject({table: legacy, method: 'POST', body: {backup, revision: next}});
  expect((await recover()).status).toBe(404);
  expect(calls).toHaveLength(5);
});

it('never falls back to a first project or creates a new one on a stale save, even on replay', async () => {
  const route = 'project?id=' + id;
  const put = () => save(req('PUT', write, route));
  expect((await save(req('PUT', {...write, base: null}, route))).status).toBe(409);
  respond.push(rows({revision, backup}), rows({revision: next}), rows(), rows({revision: next}),
    rows(), rows({revision}), rows(), rows(), rows());
  expect(await (await read(req('GET', undefined, route))).json()).toEqual({owner, project: {revision, backup}});
  expect((await put()).status).toBe(200);
  expect((await put()).status).toBe(200);
  expect((await put()).status).toBe(409);
  expect((await put()).status).toBe(404);
  expect((await read(req('GET', undefined, route))).status).toBe(404);
  for (const call of calls) {
    expect(call).toMatchObject({table: catalog, filters: current});
    expect(call.method).not.toBe('POST');
    if (call.method === 'PATCH') {
      expect(call.filters.revision).toBe('eq.' + revision);
      expect(call.body).toMatchObject({kind: 'html', backup, revision: next});
    }
  }
});

it('binds collaborative reads and commits to one live project even for identical filenames', async () => {
  const join = (projectId: string) => collaborate(req('POST', {
    owner, projectId, path: 'index.html', expected: 'v1', session: null,
  }, 'collaboration'));
  expect((await join('invalid')).status).toBe(400);
  respond.push(rows({revision, backup, collaboration: null}), rows({revision: next}), rows());
  const res = await join(id);
  expect(res.status).toBe(200);
  expect(calls[0]).toMatchObject({table: catalog, method: 'GET', filters: {...current, select: 'revision,backup,collaboration'}});
  expect(calls[1]).toMatchObject({table: catalog, method: 'PATCH', filters: {...current, revision: 'eq.' + revision}});
  expect(calls[1].body?.collaboration).toMatchObject({path: 'index.html'});
  expect((await join(id)).status).toBe(404);
});
