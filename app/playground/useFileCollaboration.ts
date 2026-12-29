'use client';

import {useEffect, useRef, useState} from 'react';
import * as Y from 'yjs';
import type {RealtimeChannel} from '@supabase/supabase-js';
import {collaborationTopic, decodeUpdate, encodeUpdate, openSharedFile, sharedText, type SharedFileState} from '@/lib/playground/collaboration';
import {validRunId} from '@/lib/playground/input';

type Phase = 'joining' | 'ready' | 'saving' | 'offline' | 'conflict' | 'limit';
export type CollaborationCommit = {revision: string; outsideHash: string; content: string};
type Settings = {
  projectId?: string; owner: string; path: string; content: string; environment: string;
};
type Room = {doc: Y.Doc; settings: Settings; id: string | null; outgoing: Uint8Array[]; running: boolean; failed: boolean};
const remoteOrigin = Symbol('workspace-remote-edit');
const journalKey = (settings: Settings) => 'gareev-workspace-collab:' + settings.owner + ':' + settings.environment + ':' + (settings.projectId && settings.projectId !== 'default' ? settings.projectId + ':' : '') + settings.path;

export function useFileCollaboration(settings: Settings | null, onCommit: (commit: CollaborationCommit, before: string) => Promise<boolean>) {
  const [socketReady, setSocketReady] = useState(false);
  const [phase, setPhase] = useState<Phase>('joining');
  const [doc, setDoc] = useState<Y.Doc | null>(null);
  const room = useRef<Room | null>(null);
  const latestCommit = useRef(onCommit);
  latestCommit.current = onCommit;

  useEffect(() => {
    if (!settings) { setDoc(null); return; }
    setSocketReady(false);
    setPhase('joining');
    setDoc(null);
    const active: Room = {doc: openSharedFile(null), settings, id: null, outgoing: [], running: false, failed: false};
    room.current = active;
    const controller = new AbortController();
    let changed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let persisted = settings.content;
    const key = journalKey(settings);
    let remembered: {id: string; update: string; draft: string} | null = null;
    try { remembered = JSON.parse(sessionStorage.getItem(key) ?? 'null'); } catch { /* storage unavailable */ }

    const remember = () => {
      try {
        if (active.outgoing.length && active.id) sessionStorage.setItem(key, JSON.stringify({
          id: active.id, update: encodeUpdate(Y.mergeUpdates(active.outgoing)), draft: sharedText(active.doc).toString(),
        }));
        else sessionStorage.removeItem(key);
      } catch { /* the in-memory queue and download are still available */ }
    };
    const schedule = (delay = 140) => {
      if (controller.signal.aborted || active.failed) return;
      changed = true;
      clearTimeout(timer);
      timer = setTimeout(() => { timer = undefined; void flush(); }, delay);
    };
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === remoteOrigin) return;
      active.outgoing.push(update);
      remember();
      setPhase('saving');
      schedule(180);
    };

    async function flush() {
      if (!changed || active.running || controller.signal.aborted || active.failed) return;
      changed = false;
      active.running = true;
      const batch = active.outgoing.slice();
      try {
        const res = await fetch('/api/workspace-linux/collaboration', {
          method: 'POST', headers: {'Content-Type': 'application/json'}, cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
          body: JSON.stringify({
            projectId: settings!.projectId, owner: settings!.owner, path: settings!.path, session: active.id,
            ...(active.id ? {vector: encodeUpdate(Y.encodeStateVector(active.doc))} : {expected: persisted}),
            ...(batch.length ? {update: encodeUpdate(Y.mergeUpdates(batch))} : {}),
          }),
        });
        if (controller.signal.aborted || active.failed) return;
        if ([400, 401, 403, 404, 409, 413].includes(res.status)) {
          active.failed = true;
          setPhase(res.status === 413 ? 'limit' : 'conflict');
          return;
        }
        if (!res.ok) throw new Error('Collaboration unavailable');
        const result = await res.json() as {room: SharedFileState} & CollaborationCommit;
        if (controller.signal.aborted || active.failed) return;
        if (!validRunId(result.revision) || typeof result.content !== 'string' || typeof result.outsideHash !== 'string' ||
          !result.room || (active.id && result.room.id !== active.id)) throw new Error('Invalid room');
        const payload = decodeUpdate(result.room.state);
        if (!active.id && remembered && remembered.id !== result.room.id) {
          active.failed = true;
          setPhase('conflict');
          return;
        }
        // Acknowledge only the batch accepted by this response. Draft changes
        // made while this request was in flight stay in the queue.
        active.outgoing.splice(0, batch.length);
        Y.applyUpdate(active.doc, payload, remoteOrigin);
        if (!active.id) {
          active.id = result.room.id;
          active.doc.on('update', onUpdate);
          if (remembered) {
            Y.applyUpdate(active.doc, decodeUpdate(remembered.update), null);
            remembered = null;
          }
          setDoc(active.doc);
        }
        remember();
        if (!await latestCommit.current(result, persisted)) {
          active.failed = true;
          setPhase('conflict');
          return;
        }
        if (controller.signal.aborted || active.failed) return;
        persisted = result.content;
        setPhase(active.outgoing.length ? 'saving' : 'ready');
        if (active.outgoing.length) changed = true;
      } catch {
        if (controller.signal.aborted) return;
        setPhase('offline');
        changed = false;
        schedule(3000);
      } finally {
        active.running = false;
        if (changed && !controller.signal.aborted && !active.failed && !timer) schedule();
      }
    }

    // A server notification is just an invalidation. Pull the durable state
    // once per burst; reconnect also performs a pull to catch missed events.
    const nudge = () => schedule(30);
    let channel: RealtimeChannel | undefined;
    let removeChannel: (() => void) | undefined;
    void (async () => {
      const {supabase} = await import('@/lib/supabase');
      await supabase.realtime.setAuth();
      if (controller.signal.aborted) return;
      channel = supabase.channel(collaborationTopic(settings.owner, settings.environment), {config: {private: true}});
      const subscription = channel;
      removeChannel = () => { void supabase.removeChannel(subscription); };
      channel.on('broadcast', {event: 'changed'}, nudge)
        .subscribe(status => {
          if (controller.signal.aborted) return;
          setSocketReady(status === 'SUBSCRIBED');
          if (status === 'SUBSCRIBED') nudge();
        });
    })().catch(() => {});
    window.addEventListener('online', nudge);
    window.addEventListener('focus', nudge);
    const visible = () => { if (document.visibilityState === 'visible') nudge(); };
    document.addEventListener('visibilitychange', visible);
    // Join without waiting for the socket; the subscribed callback catches
    // any revision that landed between this request and socket registration.
    nudge();
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener('online', nudge);
      window.removeEventListener('focus', nudge);
      document.removeEventListener('visibilitychange', visible);
      removeChannel?.();
      active.doc.off('update', onUpdate);
      active.doc.destroy();
      room.current = null;
    };
  }, [settings]);

  function download() {
    const active = room.current;
    if (!active) return;
    let contents = active.id ? sharedText(active.doc).toString() : active.settings.content;
    try { contents = JSON.parse(sessionStorage.getItem(journalKey(active.settings)) ?? 'null')?.draft ?? contents; }
    catch { /* use live draft */ }
    const url = URL.createObjectURL(new Blob([contents], {type: 'text/plain;charset=UTF-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = active.settings.path.split('/').at(-1) ?? 'draft.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function terminalConflict() {
    if (room.current) room.current.failed = true;
    setPhase('conflict');
  }
  return {phase, socketReady, terminalConflict, text: doc ? sharedText(doc) : null, download};
}
