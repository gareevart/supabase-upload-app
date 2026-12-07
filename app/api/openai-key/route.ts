import {NextResponse, type NextRequest} from 'next/server';
import {withApiAuth} from '@/app/auth/withApiAuth';
import {encryptOpenAiKey, normalizeOpenAiKey, openAiKeyConfig} from '@/lib/openai-key-encryption';

import {OPENAI_CREDENTIAL_TABLE as TABLE, openAiCredentialDatabase as database, openAiModelConfig} from '@/lib/openai-chat';

export const runtime = 'nodejs';
const FIELDS = 'key_suffix, updated_at, verified';

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {status, headers: {'Cache-Control': 'private, no-store'}});
}

async function verifyOpenAiKey(key: string): Promise<'verified' | 'rejected' | 'unverified'> {
  try {
    const response = await fetch('https://api.openai.com/v1/models', {
      method: 'GET',
      headers: {Authorization: 'Bearer ' + key},
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    void response.body?.cancel().catch(() => {});
    if (response.status === 401) return 'rejected';
    // Restricted keys can deny listing models. Do not treat that or transient
    // provider failures as evidence that the key is invalid.
    return response.ok ? 'verified' : 'unverified';
  } catch {
    return 'unverified';
  }
}

function sameOrigin(req: NextRequest) {
  const origin = req.headers.get('origin');
  return req.headers.get('sec-fetch-site') !== 'cross-site' && (!origin || origin === req.nextUrl.origin);
}

export const GET = withApiAuth(async (_req, user) => {
  try {
    const db = database();
    if (!db || !openAiKeyConfig()) return json({code: 'unavailable'}, 503);
    const {data, error} = await db.from(TABLE).select(FIELDS).eq('user_id', user.id).maybeSingle();
    if (error) return json({code: 'unavailable'}, 503);
    return json({credential: data ? {suffix: data.key_suffix, updatedAt: data.updated_at, verified: data.verified === true, ...openAiModelConfig()} : null});
  } catch {
    return json({code: 'unavailable'}, 503);
  }
});

export const POST = withApiAuth(async (req, user) => {
  if (!sameOrigin(req)) return json({code: 'forbidden'}, 403);
  if (req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
    return json({code: 'invalid'}, 400);
  }
  try {
    // Refuse oversized requests without buffering a guest-controlled body.
    const reader = req.body?.getReader();
    if (!reader) return json({code: 'invalid'}, 400);
    const decoder = new TextDecoder();
    let body = '';
    let size = 0;
    try {
      for (;;) {
        const {value, done} = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 2048) {
          await reader.cancel();
          return json({code: 'invalid'}, 400);
        }
        body += decoder.decode(value, {stream: true});
      }
      body += decoder.decode();
    } finally {
      reader.releaseLock();
    }
    let input: unknown;
    try { input = JSON.parse(body); } catch { return json({code: 'invalid'}, 400); }
    const key = normalizeOpenAiKey(input && typeof input === 'object' && 'key' in input ? input.key : null);
    if (!key) return json({code: 'invalid'}, 400);
    const secret = openAiKeyConfig();
    const db = database();
    if (!secret || !db) return json({code: 'unavailable'}, 503);
    const verification = await verifyOpenAiKey(key);
    if (verification === 'rejected') return json({code: 'rejected'}, 422);
    const verified = verification === 'verified';
    const updatedAt = new Date().toISOString();
    const suffix = key.slice(-4);
    const {error} = await db.from(TABLE).upsert({
      user_id: user.id,
      encrypted_key: encryptOpenAiKey(key, user.id, secret),
      key_suffix: suffix,
      updated_at: updatedAt,
      verified,
    }, {onConflict: 'user_id'});
    if (error) return json({code: 'unavailable'}, 503);
    return json({credential: {suffix, updatedAt, verified, ...openAiModelConfig()}});
  } catch {
    return json({code: 'unavailable'}, 503);
  }
});

export const DELETE = withApiAuth(async (req, user) => {
  if (!sameOrigin(req)) return json({code: 'forbidden'}, 403);
  try {
    const db = database();
    if (!db) return json({code: 'unavailable'}, 503);
    const {error} = await db.from(TABLE).delete().eq('user_id', user.id);
    return error ? json({code: 'unavailable'}, 503) : json({credential: null});
  } catch {
    return json({code: 'unavailable'}, 503);
  }
});
