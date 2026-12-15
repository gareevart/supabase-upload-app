'use client';

import {useEffect, useState} from 'react';
import {isSelectableOpenAiChatModel} from '@/lib/openai-chat-config';

export function useOpenAiChatModel(owner: string | undefined, chatId: string, defaultModel: string | undefined) {
  const key = owner ? `openai-chat-model:${owner}:${chatId}` : null;
  const [stored, setStored] = useState<{key: string; model: string | null} | null>(null);

  useEffect(() => {
    if (!key) return;
    let value: string | null = null;
    try { value = localStorage.getItem(key); } catch { /* Storage may be unavailable. */ }
    setStored({key, model: value});
  }, [key]);

  const loaded = !!key && stored?.key === key;
  const saved = loaded ? stored.model : null;
  const model = saved && (isSelectableOpenAiChatModel(saved) || saved === defaultModel) ? saved : undefined;

  function saveModel(value: string) {
    if (!key) return;
    try { localStorage.setItem(key, value); } catch { /* Keep the choice for this session. */ }
    setStored({key, model: value});
  }

  return {model, loaded, saveModel};
}
