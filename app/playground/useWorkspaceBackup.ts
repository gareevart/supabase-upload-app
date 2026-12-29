import {useCallback, useEffect, useRef, useState} from 'react';
import {MAX_PROJECT_REQUEST, parseProjectBackup, type ProjectBackup, type ProjectSave} from '@/lib/playground/project-storage';
import {validRunId} from '@/lib/playground/input';
import {fingerprintOutsideFile} from '@/lib/playground/collaboration';
import {clear, journal, store} from './workspaceBackupJournal';
import type {Workspace} from '@/lib/playground/workspace';

import {FIRST_PROJECT, projectKey} from '@/lib/playground/projects';
import {draftKey, projectEndpoint} from './project-catalog';

type Status = 'loading' | 'local' | 'saved' | 'saving' | 'partial' | 'offline' | 'conflict';

export function useWorkspaceBackup(enabled: boolean, projectId = FIRST_PROJECT, expectedOwner?: string) {
  const endpoint = expectedOwner || projectId !== FIRST_PROJECT ? projectEndpoint(projectId) : '/api/workspace-linux/project';
  const [status, setStatus] = useState<Status>(enabled ? 'loading' : 'local');
  const [cloud, setCloud] = useState(false);
  const [owner, setOwner] = useState('');
  const [archive, setArchive] = useState<string | null>(null);
  const active = useRef(true);
  const state = useRef({
    owner: '', revision: null as string | null, saved: null as string | null,
    pending: null as ProjectSave | null, sending: null as ProjectSave | null,
    conflict: false, blocked: false, paused: false, timer: undefined as ReturnType<typeof setTimeout> | undefined,
  });
  const flush = useCallback(async function upload() {
    const s = state.current;
    if (!s.owner || s.blocked || s.paused || s.conflict || s.sending || !s.pending) return;
    const save = s.pending;
    s.sending = save;
    s.pending = null;
    const body = JSON.stringify(save);
    try {
      const result = await fetch(endpoint, {
        method: 'PUT', headers: {'Content-Type': 'application/json'}, body,
        keepalive: new Blob([body]).size < 60_000, signal: AbortSignal.timeout(20_000),
      });
      if ([401, 403, 404, 409].includes(result.status)) {
        s.conflict = true;
        if (active.current) setStatus('conflict');
        return;
      }
      if (!result.ok) throw new Error('Save failed');
      s.revision = save.revision;
      s.saved = stringify(save);
      const pending = state.current.pending;
      if (pending) {
        pending.base = s.revision;
        void store(pending, projectKey(s.owner, projectId));
      } else {
        void clear(projectKey(s.owner, projectId), save.revision);
        try { if (!expectedOwner) sessionStorage.removeItem(draftKey(projectId)); } catch { /* Unavailable */ }
        if (active.current) setStatus(save.limited ? 'partial' : 'saved');
      }
    } catch {
      if (active.current) setStatus('offline');
      if (!s.pending) s.pending = save;
      // Keep the last confirmed revision. If the previous request committed
      // without returning a response, CAS protects the cloud copy.
      s.pending.base = s.revision;
      void store(s.pending, projectKey(s.owner, projectId));
      clearTimeout(s.timer);
      if (active.current) s.timer = setTimeout(() => void upload(), 5000);
      return;
    } finally {
      s.sending = null;
    }
    if (s.pending) void upload();
  }, [endpoint, expectedOwner, projectId]);

  const save = useCallback((backup: ProjectBackup) => {
    const s = state.current;
    if (!s.owner || s.blocked || s.paused) return;
    const draft = {...backup};
    if (new Blob([JSON.stringify(draft)]).size > MAX_PROJECT_REQUEST - 256) {
      draft.archive = null;
      draft.limited = true;
    }
    if (!parseProjectBackup(draft) || new Blob([JSON.stringify(draft)]).size > MAX_PROJECT_REQUEST - 256) {
      if (active.current) setStatus('offline');
      return;
    }
    if (active.current) setArchive(draft.archive);
    const encoded = stringify(draft);
    const queued = s.pending ?? s.sending;
    if (encoded === (queued ? stringify(queued) : s.saved)) {
      // A rapid undo can return to the saved revision before the worker
      // snapshots an edit. No upload will run to clear markDirty in that case.
      if (!queued && !s.conflict && active.current) setStatus(draft.limited ? 'partial' : 'saved');
      return;
    }
    s.pending = {...draft, owner: s.owner, base: s.revision, revision: crypto.randomUUID()};
    void store(s.pending, projectKey(s.owner, projectId));
    if (s.conflict) return;
    if (active.current) setStatus('saving');
    clearTimeout(s.timer);
    s.timer = setTimeout(() => void flush(), 300);
  }, [flush, projectId]);

  const load = useCallback(async (local: Workspace, signal: AbortSignal): Promise<Workspace> => {
    if (!enabled) return local;
    try {
      const response = await fetch(endpoint, {signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]), cache: 'no-store'});
      if (signal.aborted) return local;
      if (response.status === 401 && !expectedOwner) { setStatus('local'); return local; }
      if (!response.ok) throw new Error('Load failed');
      const {owner, project} = await response.json();
      if (signal.aborted) return local;
      const remote = project ? parseProjectBackup(project.backup) : null;
      if (typeof owner !== 'string' || (expectedOwner && expectedOwner !== owner) || (project && (!remote || !validRunId(project.revision)))) throw new Error('Invalid backup');
      const s = state.current;
      s.owner = owner;
      s.revision = project?.revision ?? null;
      const key = projectKey(owner, projectId);
      const pending = await journal(key);
      if (signal.aborted) return local;
      s.saved = remote && stringify(remote);
      let preferred = remote;
      if (pending && pending.owner !== owner) throw new Error('Account changed');
      if (pending && pending.revision === s.revision) void clear(key, pending.revision);
      else if (pending) {
        preferred = pending;
        if (pending.base === s.revision) {
          s.pending = pending;
          void flush();
        } else {
          s.conflict = true;
        }
      }
      setOwner(owner);
      setCloud(true);
      setArchive(preferred?.archive ?? null);
      setStatus(s.conflict ? 'conflict' : s.pending || s.sending ? 'saving' : preferred?.limited ? 'partial' : 'saved');
      return preferred?.workspace ?? local;
    } catch {
      state.current.owner = '';
      if (!signal.aborted) setStatus('offline');
      if (expectedOwner) throw new Error('Could not load project');
      return local;
    }
  }, [enabled, endpoint, expectedOwner, flush, projectId]);

  const restoreFailed = useCallback(() => {
    state.current.blocked = true;
    if (active.current) setStatus('offline');
  }, []);

  useEffect(() => {
    active.current = true;
    const sync = () => { if (document.visibilityState === 'hidden' || navigator.onLine) void flush(); };
    window.addEventListener('online', sync);
    window.addEventListener('pagehide', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      active.current = false;
      window.removeEventListener('online', sync);
      window.removeEventListener('pagehide', sync);
      document.removeEventListener('visibilitychange', sync);
      void flush();
    };
  }, [flush]);
  const markDirty = useCallback(() => {
    const s = state.current;
    if (s.owner && !s.blocked && !s.conflict && !s.paused) setStatus('saving');
  }, []);
  const startCollaboration = () => {
    const s = state.current;
    if (!s.owner || !s.revision || s.sending || s.pending || s.conflict || s.blocked) return false;
    s.paused = true;
    return true;
  };
  const adoptCollaboration = async (path: string, revision: string, content: string, outsideHash: string) => {
    const s = state.current;
    if (!s.paused || !validRunId(revision) || !s.saved) return false;
    const baseline: ProjectBackup = JSON.parse(s.saved);
    // The collaboration endpoint changes only one file. Do not accept a
    // revision that would implicitly overwrite other changes on the next save.
    if (await fingerprintOutsideFile(baseline, path) !== outsideHash || !s.paused) return false;
    baseline.workspace.files = baseline.workspace.files.map(file => file.name === path ? {...file, content} : file);
    s.revision = revision;
    s.saved = stringify(baseline);
    return true;
  };
  const endCollaboration = (blocked: boolean) => {
    state.current.paused = false;
    if (blocked) restoreFailed();
  };
  return {status, cloud, owner, archive, load, save, markDirty, restoreFailed,
    startCollaboration, adoptCollaboration, endCollaboration};
}

function stringify({workspace, archive, limited}: ProjectBackup) {
  return JSON.stringify({workspace, archive, limited});
}
