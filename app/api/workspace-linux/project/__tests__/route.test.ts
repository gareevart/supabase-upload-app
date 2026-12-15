/** @jest-environment node */
import {NextRequest} from 'next/server';
import {createClient} from '@supabase/supabase-js';
import {createServerClient} from '@supabase/ssr';
import {GET, PUT} from '../route';

jest.mock('@supabase/supabase-js', () => ({createClient: jest.fn()}));
jest.mock('@supabase/ssr', () => ({createServerClient: jest.fn()}));
const user = '18102d22-9c4d-4eef-b25e-3a3561d6dd02';
const revision = '23302d22-9c4d-4eef-b25e-3a3561d6dd02';
const newer = '33302d22-9c4d-4eef-b25e-3a3561d6dd02';
const data = {owner: user, base: null, revision, workspace: {files: [], folders: ['empty'], entry: ''}, archive: null, limited: false};
const url = 'https://gareev.work/api/workspace-linux/project';
const put = (body: object, origin = 'https://gareev.work') =>
  PUT(new NextRequest(url, {method: 'PUT', headers: {'content-type': 'application/json', origin}, body: JSON.stringify(body)}));

const getUser = jest.fn();
const maybeSingle = jest.fn();
const query = {
  eq: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(), insert: jest.fn().mockReturnThis(),
  update: jest.fn().mockReturnThis(), abortSignal: jest.fn().mockReturnThis(), maybeSingle,
};

beforeEach(() => {
  jest.clearAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only';
  (createServerClient as jest.Mock).mockReturnValue({auth: {getUser}});
  (createClient as jest.Mock).mockReturnValue({from: () => query});
  getUser.mockResolvedValue({data: {user: {id: user}}});
  maybeSingle.mockResolvedValue({data: {revision}});
});

it('reads only the verified account and disables caching', async () => {
  const backup = {workspace: data.workspace, archive: null, limited: false};
  maybeSingle.mockResolvedValue({data: {revision, backup}});
  const response = await GET(new NextRequest(url));
  expect(await response.json()).toEqual({owner: user, project: {revision, backup}});
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(query.eq).toHaveBeenCalledWith('user_id', user);
});

it('rejects signed-out, cross-origin and different-account writes before touching the database', async () => {
  expect((await put(data, 'https://another.example')).status).toBe(403);
  expect((await put({...data, owner: 'other'})).status).toBe(403);
  getUser.mockResolvedValue({data: {user: null}});
  expect((await put(data)).status).toBe(401);
  expect(createClient).not.toHaveBeenCalled();
});

it('saves the new copy exactly once and requires its previous revision on updates', async () => {
  expect((await put(data)).status).toBe(200);
  expect(query.insert).toHaveBeenCalledWith(expect.objectContaining({user_id: user, revision}));
  maybeSingle.mockResolvedValueOnce({data: null}).mockResolvedValueOnce({data: {revision: newer}});
  expect((await put({...data, revision: newer, base: revision})).status).toBe(200);
  expect(query.eq).toHaveBeenCalledWith('revision', revision);
  maybeSingle.mockResolvedValueOnce({data: null}).mockResolvedValueOnce({data: {revision}});
  expect((await put({...data, revision: newer, base: revision})).status).toBe(409);
});

it('rejects malformed file trees and invalid archive headers', async () => {
  expect((await put({...data, archive: 'bad!'})).status).toBe(400);
  expect((await put({...data, workspace: {...data.workspace, folders: ['../escape']}})).status).toBe(400);
  expect(createClient).not.toHaveBeenCalled();
});
