import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { WIDGET_GENERATION_SYSTEM_PROMPT, WIDGET_GENERATION_REMINDER } from '@/lib/widgetPrompt';
import { getProviderModel } from '@/lib/chatModels';
import { createDeepSeekCompletion, DeepSeekError } from '@/lib/deepseek';
import { createPersonalOpenAiCompletion, listPersonalOpenAiChatModels, OpenAiChatError, readPersonalOpenAiKey } from '@/lib/openai-chat';
import { isSelectableOpenAiChatModel } from '@/lib/openai-chat-config';
import { ChatAttachmentError, prepareChatMessages } from '@/lib/chat-attachment-reader';
import type { ChatContextMessage } from '@/lib/chat-attachments';
import { normalizeGeneratedWidget } from '@/features/widget-runtime/lib/parseWidgetBlock';
import {readGeneratedArtifact, selectArtifactGenerator} from '@/lib/artifacts/generation';
import type {ChatArtifact} from '@/lib/artifacts/model';

export const runtime = 'nodejs';

export async function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}

const DEFAULT_SYSTEM_PROMPT = 'Ты полезный ассистент. Отвечай понятно и по делу.';

// Widget mode is enabled by the explicit UI toggle OR auto-detected from the
// request text ("создай виджет ...", "make a widget ..."), so generation
// works even if the user forgets to press the toggle
const looksLikeWidgetRequest = (text: unknown): boolean =>
  typeof text === 'string' &&
  /(виджет|widget)/i.test(text) &&
  /(созда|сдела|напиш|сгенерир|построй|обнови|измени|доработ|generate|create|make|build|update|change)/i.test(text);

export async function POST(request: Request) {
  const {
    prompt,
    systemPrompt,
    messageContext,
    model,
    openAiModel,
    widgetMode,
    intent,
  } = await request.json();

  const lastUserContextText = Array.isArray(messageContext)
    ? [...messageContext].reverse().find((m: any) => m?.role === 'user')?.text
    : undefined;

  const generator = selectArtifactGenerator(intent, Boolean(widgetMode),
    typeof lastUserContextText === 'string' ? lastUserContextText : typeof prompt === 'string' ? prompt : '');
  const effectiveWidgetMode = !generator && intent !== 'title' && (
    Boolean(widgetMode) || looksLikeWidgetRequest(prompt) || looksLikeWidgetRequest(lastUserContextText)
  );

  try {
    // Get auth header from request
    const authHeader = request.headers.get('authorization');
    if (!authHeader) {
      return NextResponse.json(
        { error: 'Not authenticated' },
        { status: 401 }
      );
    }

    // Create Supabase client with the user's token
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: {
        headers: {
          Authorization: authHeader,
        },
      },
    });

    // Verify user is authenticated
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json(
        { error: 'Not authenticated' },
        { status: 401 }
      );
    }

    const chatModel = getProviderModel(model);
    if (!chatModel) {
      return NextResponse.json({ error: 'Unsupported model' }, { status: 400 });
    }

    const finalSystemPrompt = effectiveWidgetMode
      ? WIDGET_GENERATION_SYSTEM_PROMPT
      : generator?.instructions || (typeof systemPrompt === 'string' && systemPrompt.trim()) || DEFAULT_SYSTEM_PROMPT;

    const messages: ChatContextMessage[] = [];
    const artifactFailure = (errorCode: 'artifactIncomplete' | 'artifactInvalidOutput') =>
      NextResponse.json({errorCode, artifactType: generator?.type}, {status: 422, headers: {'Cache-Control': 'private, no-store'}});
    const widgetFailure = (code: 'widgetIncomplete' | 'widgetInvalidOutput', provider: string) => {
      console.warn('[widget-generation]', {code, provider});
      return NextResponse.json({errorCode: code}, {status: 422, headers: {'Cache-Control': 'private, no-store'}});
    };
    if (finalSystemPrompt.trim()) {
      messages.push({ role: 'system', text: finalSystemPrompt.trim() });
    }

    // Add message context (conversation history) if provided
    if (Array.isArray(messageContext) && messageContext.length > 0) {
      // Filter out empty messages
      const validMessages = messageContext.filter((msg: any) =>
        msg && typeof msg.text === 'string' &&
        (msg.text.trim().length > 0 || (msg.role === 'user' && msg.attachments?.length))
      );
      messages.push(...validMessages);
    } else if (typeof prompt === 'string' && prompt.trim()) {
      // If no context is provided, just add the user prompt
      messages.push({ role: 'user', text: prompt.trim() });
    }

    // Anchor the widget format requirement right before generation —
    // with long histories the model tends to ignore the first system message
    if (effectiveWidgetMode) {
      messages.push({ role: 'system', text: WIDGET_GENERATION_REMINDER });
    } else if (generator) {
      messages.push({role: 'system', text: 'Return the complete ' + generator.type + ' JSON object only. No commentary.'});
    }

    // Ensure we have at least one non-system message
    const nonSystemMessagesCount = messages.filter(msg => msg.role !== 'system').length;
    if (nonSystemMessagesCount === 0) {
      console.error('No valid messages after filtering');
      return NextResponse.json(
        { error: 'No valid messages to send to the model' },
        { status: 400 }
      );
    }

    let generatedText: string;
    let artifact: ChatArtifact | null = null;
    let usage;
    let provider: 'openai' | 'deepseek' = 'deepseek';
    let actualModel = chatModel;
    try {
      // The widget toggle changes the instructions, not the provider.
      const personalKey = await readPersonalOpenAiKey(user.id);
      let chosenModel: string | null = null;
      if (personalKey) {
        if (isSelectableOpenAiChatModel(openAiModel)) chosenModel = openAiModel;
        else {
          // A stale client may still send an old, removed catalog entry.
          if (openAiModel != null && openAiModel !== 'gpt-5-mini' && openAiModel !== 'gpt-5') {
            return NextResponse.json({error: 'Unsupported OpenAI model'}, {status: 400});
          }
          chosenModel = (await listPersonalOpenAiChatModels(personalKey, request.signal)).defaultModel;
        }
        if (!chosenModel) throw new OpenAiChatError('openaiModelSelectionRequired', 422);
      }
      const payload = await prepareChatMessages(messages, user.id, Boolean(personalKey) || chatModel === 'deepseek-flash');
      const structured = Boolean(effectiveWidgetMode || generator);
      const maxTokens = structured ? 16384 : 4096;
      const completion = personalKey && chosenModel
        ? await createPersonalOpenAiCompletion(personalKey, payload, request.signal, chosenModel, maxTokens)
        : await createDeepSeekCompletion({
          model: chatModel,
          messages: payload,
          temperature: structured ? 0.3 : 0.6,
          maxTokens,
        });
      if (personalKey) {
        provider = 'openai';
        if ('model' in completion && typeof completion.model === 'string') actualModel = completion.model;
      }
      if (generator) {
        if (completion.finishReason === 'length') return artifactFailure('artifactIncomplete');
        artifact = readGeneratedArtifact(generator.type, completion.text);
        if (!artifact || (completion.finishReason && completion.finishReason !== 'stop')) {
          return artifactFailure('artifactInvalidOutput');
        }
        generatedText = artifact.title;
      } else if (effectiveWidgetMode) {
        if (completion.finishReason === 'length') return widgetFailure('widgetIncomplete', provider);
        const output = normalizeGeneratedWidget(completion.text);
        if (!output || (completion.finishReason && completion.finishReason !== 'stop')) {
          return widgetFailure('widgetInvalidOutput', provider);
        }
        generatedText = output;
      } else {
        generatedText = completion.text;
      }
      usage = completion.usage;
    } catch (error) {
      if (error instanceof ChatAttachmentError) {
        return NextResponse.json({errorCode: error.code}, {status: 422, headers: {'Cache-Control': 'private, no-store'}});
      }
      if (error instanceof OpenAiChatError) {
        if (generator && error.code === 'openaiEmptyResponse') return artifactFailure('artifactInvalidOutput');
        if (effectiveWidgetMode && error.code === 'openaiEmptyResponse') return widgetFailure('widgetInvalidOutput', 'openai');
        return NextResponse.json({errorCode: error.code}, {status: error.status,
          headers: {'Cache-Control': 'private, no-store'}});
      }
      if (error instanceof DeepSeekError) {
        if (generator && error.message === 'Empty model response') return artifactFailure('artifactInvalidOutput');
        if (effectiveWidgetMode && error.message === 'Empty model response') return widgetFailure('widgetInvalidOutput', 'deepseek');
        return NextResponse.json({ error: error.message }, { status: error.status });
      }
      throw error;
    }

    return NextResponse.json({
      text: generatedText,
      metadata: {provider, model: actualModel, ...(artifact && {artifacts: [artifact]})},
      usage: usage
        ? { ...usage, reasoningTokens: 0 }
        : undefined,
    });

  } catch (error) {
    console.error('Error in generate-text API:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
