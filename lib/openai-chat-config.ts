export const DEFAULT_OPENAI_CHAT_MODEL = 'gpt-5-mini';
export const DEFAULT_OPENAI_CHAT_CONTEXT = 400_000;

export const OPENAI_CHAT_MODELS = ['gpt-5', 'gpt-5-mini', 'gpt-4.1', 'gpt-4.1-mini'] as const;

export function isSelectableOpenAiChatModel(value: unknown): value is string {
  return typeof value === 'string' && (OPENAI_CHAT_MODELS as readonly string[]).includes(value);
}

export type OpenAiChatErrorCode =
  | 'openaiCredentialUnavailable' | 'openaiInvalidKey' | 'openaiModelAccess'
  | 'openaiQuota' | 'openaiUnavailable' | 'openaiEmptyResponse';

export function isOpenAiChatErrorCode(value: unknown): value is OpenAiChatErrorCode {
  return value === 'openaiCredentialUnavailable' || value === 'openaiInvalidKey' ||
    value === 'openaiModelAccess' || value === 'openaiQuota' ||
    value === 'openaiUnavailable' || value === 'openaiEmptyResponse';
}
