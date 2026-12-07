export const DEFAULT_OPENAI_CHAT_MODEL = 'gpt-5-mini';
export const DEFAULT_OPENAI_CHAT_CONTEXT = 400_000;

export type OpenAiChatErrorCode =
  | 'openaiCredentialUnavailable' | 'openaiInvalidKey' | 'openaiModelAccess'
  | 'openaiQuota' | 'openaiUnavailable' | 'openaiEmptyResponse';

export function isOpenAiChatErrorCode(value: unknown): value is OpenAiChatErrorCode {
  return value === 'openaiCredentialUnavailable' || value === 'openaiInvalidKey' ||
    value === 'openaiModelAccess' || value === 'openaiQuota' ||
    value === 'openaiUnavailable' || value === 'openaiEmptyResponse';
}
