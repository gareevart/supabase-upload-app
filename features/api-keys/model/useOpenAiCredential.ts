'use client';

import {useEffect, useRef, useState} from 'react';
import {useAuth} from '@/app/contexts/AuthContext';
import {authFetch} from '@/lib/auth-fetch';

export type OpenAiCredential = {suffix: string; updatedAt: string; verified: boolean; model: string; contextTokens: number | null};
export type OpenAiKeyResult = 'saved' | 'unverified' | 'invalid' | 'rejected' | 'unavailable';
const ENDPOINT = '/api/openai-key';

function metadata(value: unknown): OpenAiCredential | null {
  if (!value || typeof value !== 'object' || !('suffix' in value) || !('updatedAt' in value) || !('verified' in value) || !('model' in value) || !('contextTokens' in value)) return null;
  const {suffix, updatedAt, verified, model, contextTokens} = value;
  return typeof suffix === 'string' && /^[A-Za-z0-9_-]{4}$/.test(suffix)
    && typeof updatedAt === 'string' && Number.isFinite(Date.parse(updatedAt)) && typeof verified === 'boolean'
    && typeof model === 'string' && (contextTokens === null || (typeof contextTokens === 'number' && Number.isSafeInteger(contextTokens) && contextTokens > 0))
    ? {suffix, updatedAt, verified, model, contextTokens} : null;
}

export function useOpenAiCredential() {
  const owner = useAuth().user?.id;
  const [stored, setStored] = useState<{owner: string; metadata: OpenAiCredential | null}>();
  const credential = stored && stored.owner === owner ? stored.metadata : null;
  const [removing, setRemoving] = useState(false);
  const mutation = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    if (!owner) return;
    let current = true;
    const snapshot = revision.current;
    void authFetch(ENDPOINT, {cache: 'no-store'}).then(async response => {
      if (!response.ok) return;
      const data = await response.json();
      if (current && revision.current === snapshot) setStored({owner, metadata: metadata(data.credential)});
    }).catch(() => {});
    return () => { current = false; };
  }, [owner]);

  async function importOpenAiKey(key: string): Promise<OpenAiKeyResult> {
    if (!owner || mutation.current) return 'unavailable';
    mutation.current = true;
    try {
      const response = await authFetch(ENDPOINT, {
        method: 'POST', cache: 'no-store',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({key}),
      });
      if (!response.ok) {
        if (response.status === 400) return 'invalid';
        if (response.status === 422) return 'rejected';
        return 'unavailable';
      }
      const data = await response.json();
      const value = metadata(data.credential);
      if (!value) return 'unavailable';
      revision.current += 1;
      setStored({owner, metadata: value});
      return value.verified ? 'saved' : 'unverified';
    } catch {
      return 'unavailable';
    } finally {
      mutation.current = false;
    }
  }

  async function removeOpenAiKey(): Promise<boolean> {
    if (!owner || mutation.current) return false;
    mutation.current = true;
    setRemoving(true);
    try {
      const response = await authFetch(ENDPOINT, {method: 'DELETE', cache: 'no-store'});
      if (!response.ok) return false;
      revision.current += 1;
      setStored({owner, metadata:null});
      return true;
    } catch {
      return false;
    } finally {
      mutation.current = false;
      setRemoving(false);
    }
  }

  return {credential, importOpenAiKey, removeOpenAiKey, removing};
}
