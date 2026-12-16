/** @jest-environment node */
import {NextRequest} from 'next/server';
import {createServerClient} from '@supabase/ssr';
import {createClient} from '@supabase/supabase-js';
import {decryptOpenAiKey, openAiKeyConfig} from '@/lib/openai-key-encryption';
import {DELETE, GET, POST} from '../route';

jest.mock('@supabase/ssr', () => ({createServerClient: jest.fn()}));
jest.mock('@supabase/supabase-js', () => ({createClient: jest.fn()}));

const key = 'sk-proj-test-only-not-a-real-key-1234';
const owner = 'profile-owner';
const select = jest.fn(), upsert = jest.fn(), remove = jest.fn(), eq = jest.fn(), from = jest.fn();
const signedIn = () => (createServerClient as jest.Mock).mockReturnValue({
  auth: {getUser: async () => ({data: {user: {id: owner}}, error: null})},
});
let verify: jest.SpyInstance;
const env = {...process.env};

function request(method: 'GET' | 'POST' | 'DELETE', body?: unknown, origin = 'https://gareev.work') {
  return new NextRequest('https://gareev.work/api/openai-key', {
    method, headers: {origin, 'content-type': 'application/json'},
    ...(body === undefined ? {} : {body: JSON.stringify(body)}),
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-only';
  process.env.OPENAI_KEY_ENCRYPTION_SECRET = 'f0'.repeat(32);
  signedIn();
  verify = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, {status: 200}));
  eq.mockImplementation(() => ({maybeSingle: async () => ({
    data: {key_suffix: '1234', verified: false, updated_at: '2026-12-07T12:00:00Z'}, error: null,
  })}));
  select.mockReturnValue({eq});
  upsert.mockResolvedValue({error: null});
  remove.mockReturnValue({eq: jest.fn().mockResolvedValue({error: null})});
  from.mockReturnValue({select, upsert, delete: remove});
  (createClient as jest.Mock).mockReturnValue({from});
});

afterEach(() => {
  verify.mockRestore();
  process.env = {...env};
});

it('authenticates before reading, verifying, or persisting a key', async () => {
  (createServerClient as jest.Mock).mockReturnValue({
    auth: {getUser: async () => ({data: {user: null}, error: null})},
  });
  expect((await POST(request('POST', {key}))).status).toBe(401);
  expect(verify).not.toHaveBeenCalled();
  expect(from).not.toHaveBeenCalled();
});

it('rejects cross-origin writes and invalid Gareev keys without forwarding credentials', async () => {
  expect((await POST(request('POST', {key}, 'https://other.test'))).status).toBe(403);
  expect((await DELETE(request('DELETE', undefined, 'https://other.test'))).status).toBe(403);
  expect((await POST(request('POST', {key: 'sk_gareev_key_should_not_go_to_OpenAI'}))).status).toBe(400);
  expect((await POST(request('POST', {key: 'x'.repeat(2200)}))).status).toBe(400);
  expect(verify).not.toHaveBeenCalled();
  expect(upsert).not.toHaveBeenCalled();
});

it('checks only the official models URL and stores owner-bound ciphertext, never plaintext', async () => {
  const result = await POST(request('POST', {key: ' ' + key + ' ', user_id: 'another-user'}));
  expect(result.status).toBe(200);
  expect(result.headers.get('cache-control')).toContain('no-store');
  expect(verify).toHaveBeenCalledWith('https://api.openai.com/v1/models', expect.objectContaining({
    method: 'GET', redirect: 'error', headers: {Authorization: 'Bearer ' + key},
  }));
  const saved = upsert.mock.calls[0][0];
  expect(saved).toMatchObject({user_id: owner, key_suffix: '1234', verified: true});
  expect(JSON.stringify(saved)).not.toContain(key);
  const config = openAiKeyConfig()!;
  expect(decryptOpenAiKey(saved.encrypted_key, owner, config)).toBe(key);
  expect(() => decryptOpenAiKey(saved.encrypted_key, 'another-user', config)).toThrow();
  expect(await result.json()).toEqual({credential: {suffix: '1234', verified: true, updatedAt: saved.updated_at, model: 'gpt-6-luna', contextTokens: 1050000}});
});

it('does not replace a key explicitly rejected by OpenAI', async () => {
  verify.mockResolvedValue(new Response(null, {status: 401}));
  expect((await POST(request('POST', {key}))).status).toBe(422);
  expect(upsert).not.toHaveBeenCalled();
});

it('can store a restricted key without claiming that it has verified access', async () => {
  verify.mockResolvedValue(new Response(null, {status: 403}));
  const result = await POST(request('POST', {key}));
  expect(result.status).toBe(200);
  expect(upsert.mock.calls[0][0]).toMatchObject({verified: false});
  expect((await result.json()).credential.verified).toBe(false);
});

it('returns only masked metadata and binds deletion to the signed-in user', async () => {
  const result = await GET(request('GET'));
  expect(await result.json()).toEqual({credential: {suffix: '1234', verified: false, updatedAt: '2026-12-07T12:00:00Z', model: 'gpt-6-luna', contextTokens: 1050000}});
  expect(select).toHaveBeenCalledWith('key_suffix, updated_at, verified');
  expect(eq).toHaveBeenCalledWith('user_id', owner);
  expect((await DELETE(request('DELETE'))).status).toBe(200);
  expect(remove.mock.results[0].value.eq).toHaveBeenCalledWith('user_id', owner);
});

it('fails closed if encryption config is absent', async () => {
  delete process.env.OPENAI_KEY_ENCRYPTION_SECRET;
  expect((await POST(request('POST', {key}))).status).toBe(503);
  expect(verify).not.toHaveBeenCalled();
  expect(upsert).not.toHaveBeenCalled();
});

it('logs a malformed production encryption setting without exposing its value', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    process.env.OPENAI_KEY_ENCRYPTION_SECRET = 'test-only-invalid-encryption-value';
    const result = await POST(request('POST', {key}));
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({code: 'unavailable'});
    expect(warn).toHaveBeenCalledWith('[openai-key:import]', {step: 'encryption_secret_invalid'});
    expect(verify).not.toHaveBeenCalled();
  } finally { warn.mockRestore(); }
});

it('logs the write stage and a known database code without logging the database error or key', async () => {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    upsert.mockResolvedValue({error: {code: '42501', message: key, details: owner}});
    expect((await POST(request('POST', {key}))).status).toBe(503);
    expect(warn.mock.calls).toEqual([['[openai-key:import]', {step: 'database_write_failed', databaseCode: '42501'}]]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(key);
  } finally { warn.mockRestore(); }
});
