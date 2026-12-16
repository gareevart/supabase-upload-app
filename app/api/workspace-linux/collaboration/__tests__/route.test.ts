/** @jest-environment node */
import {NextRequest} from 'next/server';
import {createClient} from '@supabase/supabase-js';
import {createServerClient} from '@supabase/ssr';
import * as Y from 'yjs';
import {POST} from '../route';
import {encodeUpdate, openSharedFile, sharedText} from '@/lib/playground/collaboration';

jest.mock('@supabase/supabase-js', () => ({createClient: jest.fn()}));
jest.mock('@supabase/ssr', () => ({createServerClient: jest.fn()}));
const owner = '18102d22-9c4d-4eef-b25e-3a3561d6dd02';
const firstRevision = '23302d22-9c4d-4eef-b25e-3a3561d6dd02';
const url = 'https://gareev.work/api/workspace-linux/collaboration';
const body = {owner, path: 'main.js', session: null, expected: 'start\n'};
const request = (data: object, origin = 'https://gareev.work') => POST(new NextRequest(url, {
  method: 'POST', headers: {'content-type': 'application/json', origin}, body: JSON.stringify(data),
}));

type Row = {
  revision: string;
  backup: {workspace: {entry: string; folders: string[]; files: {name: string; content: string}[]}; archive: null; limited: false};
  collaboration: {id: string; path: string; state: string} | null;
};
let row: Row;
let lastWrite = '';
const oldEnv = process.env.VERCEL_ENV;

beforeEach(() => {
  jest.clearAllMocks();
  delete process.env.VERCEL_ENV;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
  row = {revision: firstRevision, backup: {
    workspace: {files: [{name: 'main.js', content: 'start\n'}], entry: 'main.js', folders: []},
    archive: null, limited: false,
  }, collaboration: null};
  (createServerClient as jest.Mock).mockReturnValue({auth: {getUser: async () => ({data: {user: {id: owner}}})}});
  (createClient as jest.Mock).mockReturnValue({from() {
    const clauses = new Map();
    let patch: Partial<Row> | null = null;
    return {
      select() { return this; },
      update(value: Partial<Row>) { patch = value; return this; },
      eq(key: string, value: string) { clauses.set(key, value); return this; },
      abortSignal() { return this; },
      async maybeSingle() {
        expect(clauses.get('user_id')).toBe(owner);
        expect(clauses.get('environment')).toBe('preview');
        if (!patch) return {data: structuredClone(row)};
        if (clauses.get('revision') !== row.revision) return {data: null};
        row = {...row, ...patch};
        lastWrite = row.revision;
        return {data: {revision: row.revision}};
      },
    };
  }});
});
afterAll(() => { if (oldEnv === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = oldEnv; });

it('merges stale and simultaneous edits into one canonical workspace copy', async () => {
  const initial = await (await request(body)).json();
  const second = await (await request(body)).json();
  expect(initial.room.id).toBe(second.room.id);
  const a = openSharedFile(initial.room.state);
  const b = openSharedFile(second.room.state);
  const vector = Y.encodeStateVector(a);
  sharedText(a).insert(0, 'first\n');
  sharedText(b).insert(sharedText(b).length, 'second\n');
  const aPatch = encodeUpdate(Y.encodeStateAsUpdate(a, vector));
  const bPatch = encodeUpdate(Y.encodeStateAsUpdate(b, vector));
  const args = {...body, session: initial.room.id};
  const accepted = await Promise.all([request({...args, update: aPatch}), request({...args, update: bPatch})]);
  expect(accepted.map(res => res.status)).toEqual([200, 200]);
  expect(row.backup.workspace.files[0].content).toBe('first\nstart\nsecond\n');
  const revision = lastWrite;
  expect((await request({...args, update: bPatch})).status).toBe(200);
  expect(lastWrite).toBe(revision);
  a.destroy();
  b.destroy();
});

it('never overwrites a file changed outside the collaborative session', async () => {
  const {room} = await (await request(body)).json();
  row.backup.workspace.files[0].content = 'terminal changed it';
  expect((await request({...body, session: room.id})).status).toBe(409);
  expect(row.backup.workspace.files[0].content).toBe('terminal changed it');
});

it('rejects another account, cross-origin access and production without its feature flag', async () => {
  expect((await request({...body, owner: 'other'})).status).toBe(403);
  expect((await request(body, 'https://other.example')).status).toBe(403);
  process.env.VERCEL_ENV = 'production';
  delete process.env.WORKSPACE_COLLABORATION;
  expect((await request(body)).status).toBe(404);
  expect(createClient).not.toHaveBeenCalled();
});
