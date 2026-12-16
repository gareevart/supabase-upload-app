'use client';

import {useEffect, useState} from 'react';
import {authFetch} from '@/lib/auth-fetch';
import {isSelectableOpenAiChatModel} from '@/lib/openai-chat-config';

type Catalog = {models: string[]; defaultModel: string | null};
type Result = {scope: string; catalog: Catalog | null};

export function useOpenAiChatCatalog(owner?: string, revision?: string) {
  const scope = owner && revision ? owner + ':' + revision : null;
  const [result, setResult] = useState<Result | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!scope) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await authFetch('/api/openai-key/models', {
          cache: 'no-store', signal: controller.signal,
        });
        if (!response.ok) throw new Error('Model catalog unavailable');
        const data = await response.json();
        if (!Array.isArray(data.models)) throw new Error('Invalid model catalog');
        const models: string[] = data.models.filter(isSelectableOpenAiChatModel);
        if (!controller.signal.aborted) setResult({scope, catalog: {
          models, defaultModel: models.includes(data.defaultModel) ? data.defaultModel : null,
        }});
      } catch {
        if (!controller.signal.aborted) setResult({scope, catalog: null});
      }
    })();
    return () => controller.abort();
  }, [scope, attempt]);
  const current = scope && result?.scope === scope ? result : null;
  return {catalog: current?.catalog ?? null, failed: !!current && !current.catalog, retry() {
    setResult(null);
    setAttempt((value) => value + 1);
  }};
}
