import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/client-supabase";
import { OpenAiChatClientError, useChatCompletion, type GenerationMode } from "@/hooks/useChatCompletion";
import { useToast } from "@/hooks/use-toast";
import { useState } from "react";
import { parseMessageSegments } from "@/features/widget-runtime/lib/parseWidgetBlock";
import { parseChatHistory, type FileAttachment, type Message } from "@/lib/chat-message";
import { buildChatContext } from "@/lib/chat-attachments";
import type { Database } from "@/lib/types";

export type { FileAttachment, Message } from "@/lib/chat-message";

export class GenerationRetry extends Error {
  constructor(message: string, readonly userMessage: Message, readonly mode: GenerationMode) {
    super(message);
    this.name = 'GenerationRetry';
  }
}

export type ChatSession = Database["public"]["Tables"]["chat_sessions"]["Row"];

export const useChat = (chatId: string) => {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [isMessageSending, setIsMessageSending] = useState(false);
  const { generateText, isGenerating: isAssistantTyping, generateChatTitle } = useChatCompletion();

  const {
    data: chat,
    isLoading: isChatLoading,
    error: chatError,
  } = useQuery({
    queryKey: ["chat", chatId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("chat_sessions")
        .select("*")
        .eq("id", chatId)
        .maybeSingle();

      if (error) throw error;
      return data;
    },
    enabled: !!chatId,
  });

  const {
    data: messages = [],
    isLoading: isMessagesLoading,
    error: messagesError,
  } = useQuery({
    queryKey: ["messages", chatId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("chat_messages")
        .select("*")
        .eq("chat_id", chatId)
        .order("created_at", { ascending: true });

      if (error) throw error;
      return parseChatHistory(data);
    },
    enabled: !!chatId,
  });

  const updateSystemPrompt = useMutation({
    mutationFn: async (systemPrompt: string) => {
      const { error } = await supabase
        .from("chat_sessions")
        .update({ system_prompt: systemPrompt })
        .eq("id", chatId);

      if (error) throw error;
      return { success: true };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chat", chatId] });
      toast({
        title: "Настройки сохранены",
        description: "Системная роль чата обновлена",
      });
    },
    onError: (error) => {
      console.error("Error updating system prompt:", error);
      toast({
        title: "Ошибка",
        description: "Не удалось обновить системную роль",
        variant: "destructive",
      });
    },
  });

  const updateChatTitle = useMutation({
    mutationFn: async (title: string) => {
      const { error } = await supabase
        .from("chat_sessions")
        .update({ title })
        .eq("id", chatId);

      if (error) throw error;
      return { success: true };
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["chat", chatId] });
      queryClient.invalidateQueries({ queryKey: ["chats"] });
    },
    onError: (error) => {
      console.error("Error updating chat title:", error);
      toast({
        title: "Ошибка",
        description: "Не удалось обновить заголовок чата",
        variant: "destructive",
      });
    },
  });

  const sendMessage = useMutation({
    mutationFn: async ({
      content,
      attachments,
      useWidgetMode,
      mode,
      openAiModel,
      retryMessage,
    }: {
      content: string;
      attachments?: FileAttachment[];
      useWidgetMode?: boolean;
      mode?: GenerationMode;
      openAiModel?: string;
      retryMessage?: Message;
    }) => {
      setIsMessageSending(true);
      try {
        if (!content.trim() && !attachments?.length) throw new Error("Сообщение не может быть пустым");
        const userMessage: Message = {
          chat_id: chatId,
          role: "user",
          content: content.trim() || "Проанализируй вложения.",
          attachments: attachments || [],
        };

        let savedMessage = retryMessage?.id && retryMessage.chat_id === chatId && retryMessage.role === 'user'
          ? retryMessage : null;
        if (!savedMessage) {
          const {data, error: userMessageError} = await supabase
            .from("chat_messages").insert([userMessage]).select().single();
          if (userMessageError) throw userMessageError;
          const saved = {...userMessage, id: data.id, created_at: data.created_at};
          savedMessage = saved;
          // Show the saved prompt while the assistant is still creating the response.
          queryClient.setQueryData<Message[]>(["messages", chatId], current =>
            current && !current.some(message => message.id === saved.id) ? [...current, saved] : current
          );
        }

        const retryIndex = retryMessage ? messages.findIndex(message => message.id === savedMessage.id) : -1;
        const messageHistory = buildChatContext(retryIndex < 0 ? messages : messages.slice(0, retryIndex), savedMessage);

        // Get system prompt from chat settings or use default
        const systemPrompt = chat?.system_prompt || "Ты полезный ассистент. Отвечай на вопросы пользователя чётко и лаконично.";

        const { text, error, errorCode, retryMode, usage, metadata } = await generateText(
          savedMessage.content,
          systemPrompt,
          messageHistory, // Pass message history for context
          useWidgetMode ? 'widget' : mode,
          openAiModel
        );

        if (error) {
          if (retryMode) throw new GenerationRetry(error, savedMessage, retryMode);
          if (errorCode) throw new OpenAiChatClientError(errorCode, error);
          throw new Error(error);
        }

        // Add AI response to the database
        // Keep the reply's token usage so the chat can show how full the context is
        const replyTotalTokens = Number(usage?.totalTokens) || 0;
        const assistantMessage: Message = {
          chat_id: chatId,
          role: "assistant",
          content: text,
          metadata: {
            ...metadata,
            ...(replyTotalTokens > 0 ? { usage: { totalTokens: replyTotalTokens } } : {}),
          },
        };

        const { error: assistantMessageError } = await supabase
          .from("chat_messages")
          .insert([assistantMessage]);

        if (assistantMessageError) throw assistantMessageError;

        // Atomically increment token counter via RPC to avoid lost-update race conditions
        const newTokens = usage ? parseInt(usage.totalTokens) : 0;

        const { error: updateError } = await supabase
          .rpc('increment_chat_tokens', { chat_id: chatId, amount: newTokens }) as { error: { message: string } | null };

        if (updateError) console.warn('Could not update chat token count');

        // If the chat title is "Новый чат", generate a new title based on the conversation
        if (chat?.title === "Новый чат" && messages.length <= 1) {
          const allMessages = [...messages, userMessage, assistantMessage].map(msg => ({
            role: msg.role,
            text: msg.content
          }));

          const widget = parseMessageSegments(text).find(segment => segment.type === 'widget');
          const newTitle = metadata?.artifacts?.[0]?.title.slice(0, 100) || (widget?.type === 'widget'
            ? (widget.widget.manifest.title === 'Widget' ? content.trim() : widget.widget.manifest.title).slice(0, 100)
            : await generateChatTitle(allMessages, openAiModel));

          if (newTitle && newTitle !== "Новый чат") {
            updateChatTitle.mutate(newTitle);
          }
        }

        return { userMessage: savedMessage, assistantMessage, usage };
      } finally {
        setIsMessageSending(false);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["messages", chatId] });
      queryClient.invalidateQueries({ queryKey: ["chat", chatId] });
      queryClient.invalidateQueries({ queryKey: ["chats"] });
    },
    onError: (error) => {
      // The user message may already exist even if generation failed.
      queryClient.invalidateQueries({queryKey: ["messages", chatId]});
      if (error instanceof GenerationRetry) return;
      if (!(error instanceof OpenAiChatClientError)) console.error("Error sending message:", error);
      toast({
        title: "Ошибка",
        description: error instanceof OpenAiChatClientError ? error.message : "Не удалось отправить сообщение",
        variant: "destructive",
      });
    },
  });

  const isLoading = isChatLoading || isMessagesLoading;
  const error = chatError || messagesError;

  return {
    chat,
    messages,
    isLoading,
    error,
    sendMessage,
    updateSystemPrompt,
    updateChatTitle,
    isMessageSending,
    isAssistantTyping,
  };
};
