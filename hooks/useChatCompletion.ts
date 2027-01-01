import type { ChatContextMessage } from "@/lib/chat-attachments";
import type {ArtifactType, ChatArtifact} from '@/lib/artifacts/model';
import { useState } from 'react';
import { supabase } from "@/lib/client-supabase";
import { useI18n } from "@/app/contexts/I18nContext";
import { isOpenAiChatErrorCode, type OpenAiChatErrorCode } from "@/lib/openai-chat-config";
import { useModelSelection } from "@/app/contexts/ModelSelectionContext";

type AttachmentErrorCode = 'attachmentUnreadable' | 'attachmentTooLarge' | 'attachmentNeedsVision';

export class OpenAiChatClientError extends Error {
  constructor(readonly code: OpenAiChatErrorCode | AttachmentErrorCode, message: string) {
    super(message);
    this.name = 'OpenAiChatClientError';
  }
}

export type GenerationMode = 'widget' | ArtifactType;
export interface ChatCompletionResponse {
  text: string;
  retryMode?: GenerationMode;
  usage?: {
    inputTextTokens: string;
    completionTokens: string;
    totalTokens: string;
  };
  metadata?: {
    artifacts?: ChatArtifact[];
    sources?: {
      title: string;
      slug?: string;
      url?: string;
      snippet?: string;
      type?: "blog" | "web";
    }[];
  };
  error?: string;
  errorCode?: OpenAiChatErrorCode | AttachmentErrorCode;
}

export type MessageContext = ChatContextMessage;

const DEFAULT_SYSTEM_PROMPT = 'Ты профессиональный ассистент. Отвечай понятно и по делу.';
const IMPROVE_TEXT_PROMPT = 'Ты профессиональный редактор текста. Твоя задача - улучшить следующий текст, сделав его более интересным, информативным и привлекательным для читателя. Исправь грамматические и стилистические ошибки. Сохрани исходный смысл и основные идеи текста.';

export const useChatCompletion = () => {
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { selectedModel } = useModelSelection();
  const { t } = useI18n();

  const generateText = async (
    prompt: string,
    systemPrompt?: string,
    messageContext?: MessageContext[],
    mode?: GenerationMode | 'title',
    openAiModel?: string,
  ): Promise<ChatCompletionResponse> => {
    setIsGenerating(true);
    setError(null);

    try {
      // Get the current session
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        throw new Error('Пользователь не авторизован');
      }

      const response = await fetch('/api/generate-text', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          prompt,
          systemPrompt: systemPrompt || DEFAULT_SYSTEM_PROMPT,
          messageContext: messageContext || [],
          model: selectedModel,
          openAiModel,
          widgetMode: mode === 'widget',
          intent: mode === 'widget' ? undefined : mode,
        })
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        if (errorData.errorCode === 'widgetIncomplete' || errorData.errorCode === 'widgetInvalidOutput') {
          return {text: '', error: t('chatView.' + errorData.errorCode), retryMode: 'widget'};
        }
        if (errorData.errorCode === 'artifactIncomplete' || errorData.errorCode === 'artifactInvalidOutput') {
          return {text: '', error: t('chatView.' + errorData.errorCode), retryMode: errorData.artifactType};
        }
        if (isOpenAiChatErrorCode(errorData.errorCode) || errorData.errorCode === 'attachmentUnreadable' ||
          errorData.errorCode === 'attachmentTooLarge' || errorData.errorCode === 'attachmentNeedsVision') {
          throw new OpenAiChatClientError(errorData.errorCode, t('chatView.' + errorData.errorCode));
        }
        throw new Error(errorData.error || `HTTP error! status: ${response.status}`);
      }

      const data = await response.json();

      if (!data || !data.text) {
        throw new Error('Не удалось получить текст из ответа API');
      }

      return {
        text: data.text,
        usage: data.usage,
        metadata: data.metadata
      };
    } catch (err) {
      if (!(err instanceof OpenAiChatClientError)) console.error('Ошибка при генерации текста:', err);
      const errorMessage = err instanceof Error ? err.message : 'Произошла ошибка при генерации текста';
      setError(errorMessage);
      return {
        text: '',
        error: errorMessage,
        errorCode: err instanceof OpenAiChatClientError ? err.code : undefined
      };
    } finally {
      setIsGenerating(false);
    }
  };

  const improveText = async (text: string): Promise<ChatCompletionResponse> => {
    return generateText(text, IMPROVE_TEXT_PROMPT);
  };

  const generateChatTitle = async (messages: MessageContext[], openAiModel?: string): Promise<string> => {
    if (messages.length === 0) return "Новый чат";

    try {
      const { text } = await generateText(
        "Сгенерируй короткий и информативный заголовок для чата на основе этих сообщений.",
        "Ты эксперт по классификации и маркировке текстов. Твоя задача - создать краткий и точный заголовок до 5 слов для диалога на основе его содержания. Не используй кавычки в заголовке.",
        messages.filter(message => message.role === 'user').slice(0, 3)
          .map(message => ({role: message.role, text: message.text.slice(0, 300)})),
        'title',
        openAiModel,
      );

      return text.trim().replace(/^["']|["']$/g, ''); // Удаляем кавычки в начале и конце, если они есть
    } catch (err) {
      console.error('Ошибка при генерации заголовка чата:', err);
      return "Новый чат";
    }
  };

  return {
    generateText,
    improveText,
    generateChatTitle,
    isGenerating,
    error
  };
};
