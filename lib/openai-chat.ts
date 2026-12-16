import {createClient} from '@supabase/supabase-js';
import type {DeepSeekMessage, DeepSeekUsage} from './deepseek';
import {decryptOpenAiKey, openAiKeyConfig} from './openai-key-encryption';
import {DEFAULT_OPENAI_CHAT_CONTEXT, DEFAULT_OPENAI_CHAT_MODEL, OPENAI_CHAT_MODELS, isSelectableOpenAiChatModel, type OpenAiChatErrorCode} from './openai-chat-config';

export const OPENAI_CREDENTIAL_TABLE = 'user_openai_keys';

export function openAiCredentialDatabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const token = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return url && token ? createClient(url, token, {auth: {persistSession: false, autoRefreshToken: false}}) : null;
}

export function openAiModelConfig() {
  const envModel = process.env.OPENAI_BYOK_MODEL;
  const model = isSelectableOpenAiChatModel(envModel) ? envModel : DEFAULT_OPENAI_CHAT_MODEL;
  const envLimit = Number(process.env.OPENAI_BYOK_CONTEXT_TOKENS);
  return {model, contextTokens: Number.isSafeInteger(envLimit) && envLimit > 0 ? envLimit :
    model === DEFAULT_OPENAI_CHAT_MODEL ? DEFAULT_OPENAI_CHAT_CONTEXT : null};
}

export class OpenAiChatError extends Error {
  constructor(readonly code: OpenAiChatErrorCode, readonly status: number) {
    super(code);
    this.name = 'OpenAiChatError';
  }
}

export async function readPersonalOpenAiKey(owner: string): Promise<string | null> {
  // Without explicit provisioning, do not query a table that may not exist yet.
  if (!process.env.OPENAI_KEY_ENCRYPTION_SECRET) return null;
  let step: 'configuration' | 'database_read' | 'decrypt' = 'configuration';
  try {
    const secret = openAiKeyConfig();
    const db = openAiCredentialDatabase();
    if (!secret || !db) throw new Error('not provisioned');
    step = 'database_read';
    const {data, error} = await db.from(OPENAI_CREDENTIAL_TABLE).select('encrypted_key').eq('user_id', owner).maybeSingle();
    if (error) throw new Error('credential read failed');
    step = 'decrypt';
    return data ? decryptOpenAiKey(data.encrypted_key, owner, secret) : null;
  } catch {
    // Never log ciphertext, credentials, or SQL/provider response bodies.
    console.warn('[openai-key:read]', {step});
    throw new OpenAiChatError('openaiCredentialUnavailable', 503);
  }
}

// /v1/models gives availability for this key, not endpoint capabilities.
export async function listPersonalOpenAiChatModels(key: string, signal: AbortSignal) {
  try {
    const response = await fetch('https://api.openai.com/v1/models', {
      headers: {Authorization: 'Bearer ' + key},
      redirect: 'error', cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (response.status === 401) throw new OpenAiChatError('openaiInvalidKey', 422);
      throw new OpenAiChatError('openaiModelCatalogUnavailable', 503);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Empty model catalog');
    let size = 0, body = '';
    const decoder = new TextDecoder();
    try {
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 512 * 1024) throw new Error('Model catalog too large');
        body += decoder.decode(value, {stream: true});
      }
    } finally {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    const {data} = JSON.parse(body + decoder.decode());
    if (!Array.isArray(data)) throw new Error('Invalid model catalog');
    const available = new Set(data.map((entry) => entry?.id));
    const models = OPENAI_CHAT_MODELS.filter((model) => available.has(model));
    const configured = openAiModelConfig().model;
    // Never silently pick a more expensive model when the default is missing.
    const defaultModel = models.find((model) => model === configured)
      ?? models.find((model) => model === DEFAULT_OPENAI_CHAT_MODEL) ?? null;
    return {models, defaultModel};
  } catch (error) {
    if (error instanceof OpenAiChatError) throw error;
    throw new OpenAiChatError('openaiModelCatalogUnavailable', 503);
  }
}

const SAFE_OPENAI_ACCESS_CODES = new Set([
  'model_not_found', 'invalid_model', 'insufficient_permissions', 'missing_scope',
  'unsupported_country_region_territory', 'organization_not_verified', 'project_not_found',
  'ip_not_authorized', 'ip_address_not_authorized',
]);

async function readOpenAiAccessCode(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return 'unknown';
  const decoder = new TextDecoder();
  let text = '', bytes = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 8192) return 'unknown';
      text += decoder.decode(value, {stream: true});
    }
    const code: unknown = JSON.parse(text + decoder.decode())?.error?.code;
    return typeof code === 'string' && SAFE_OPENAI_ACCESS_CODES.has(code) ? code : 'unknown';
  } catch {
    return 'unknown';
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function createPersonalOpenAiCompletion(key: string, messages: DeepSeekMessage[], requestSignal: AbortSignal, selectedModel: string, maxCompletionTokens = 4096):
  Promise<{text: string; usage?: DeepSeekUsage; model: string; finishReason?: string}> {
  const model = selectedModel;
  try {
    const response = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.any([AbortSignal.timeout(60_000), requestSignal]),
      headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + key},
      body: JSON.stringify({model, messages, stream: false, store: false, max_completion_tokens: maxCompletionTokens}),
    });
    if (!response.ok) {
      if (response.status === 403 || response.status === 404) {
        const providerCode = await readOpenAiAccessCode(response);
        console.warn('[openai-chat:access]', {status: response.status, providerCode});
        throw new OpenAiChatError('openaiModelAccess', 422);
      }
      void response.body?.cancel().catch(() => {});
      if (response.status === 401) throw new OpenAiChatError('openaiInvalidKey', 422);
      if (response.status === 429) throw new OpenAiChatError('openaiQuota', 429);
      throw new OpenAiChatError('openaiUnavailable', 502);
    }
    const result = await response.json();
    const text = result?.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new OpenAiChatError('openaiEmptyResponse', 502);
    const usage = result.usage;
    return {text, model, finishReason: result?.choices?.[0]?.finish_reason, usage: usage ? {
      inputTextTokens: Number(usage.prompt_tokens) || 0,
      completionTokens: Number(usage.completion_tokens) || 0,
      totalTokens: Number(usage.total_tokens) || 0,
    } : undefined};
  } catch (error) {
    if (error instanceof OpenAiChatError) throw error;
    throw new OpenAiChatError('openaiUnavailable', 502);
  }
}
