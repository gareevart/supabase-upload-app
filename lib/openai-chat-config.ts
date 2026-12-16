export const DEFAULT_OPENAI_CHAT_MODEL = 'gpt-6-luna';
export const DEFAULT_OPENAI_CHAT_CONTEXT = 1_050_000;

export const OPENAI_CHAT_MODELS = [
  'gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.2-astra',
  'gpt-5.6-luna', 'gpt-5.6-terra', 'gpt-5.6-sol', 'gpt-5.4-mini', 'gpt-4.1', 'gpt-4.1-mini',
] as const;

export function isSelectableOpenAiChatModel(value: unknown): value is string {
  return typeof value === 'string' && (OPENAI_CHAT_MODELS as readonly string[]).includes(value);
}

export type OpenAiChatErrorCode =
  | 'openaiCredentialUnavailable' | 'openaiInvalidKey' | 'openaiModelAccess'
  | 'openaiModelCatalogUnavailable' | 'openaiModelSelectionRequired'
  | 'openaiQuota' | 'openaiUnavailable' | 'openaiEmptyResponse';

export function isOpenAiChatErrorCode(value: unknown): value is OpenAiChatErrorCode {
  return value === 'openaiCredentialUnavailable' || value === 'openaiInvalidKey' ||
    value === 'openaiModelAccess' || value === 'openaiModelCatalogUnavailable' || value === 'openaiModelSelectionRequired' ||
    value === 'openaiQuota' ||
    value === 'openaiUnavailable' || value === 'openaiEmptyResponse';
}
