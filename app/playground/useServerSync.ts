import {useLayoutEffect, useRef, useState} from 'react';
import {FIRST_PROJECT} from '@/lib/playground/projects';
import {projectQuery} from '@/lib/workspace-runtime/project-query';
import {workspaceChanges, type LinuxChange} from '@/lib/playground/linux-workspace-sync';
import {parseWorkspaceDraft, type Workspace} from '@/lib/playground/workspace';
import {filterSyncWorkspace, mergeSyncWorkspaces} from '@/lib/workspace-runtime/sync';

export type SyncProject = {workspace: Workspace; blocked: boolean; apply: (next: Workspace) => boolean};
type Problem = {state: 'conflict' | 'unsupported' | 'failed'; path?: string};
type Status = {state: 'off' | 'paused' | 'syncing' | 'synced' | Problem['state']; path?: string; retry: () => void};

const MAX_PROJECT_BYTES = 1024 ** 2; // Browser Linux and its saved project
const EDIT_DELAY = 400;
const POLL_DELAY = 3000;

class SyncError extends Error {
  constructor(readonly state: Problem['state'], readonly path?: string) { super(state); }
}

function validate(value: unknown) {
  const workspace = parseWorkspaceDraft(value, MAX_PROJECT_BYTES);
  if (!workspace) throw new SyncError('unsupported');
  return workspace;
}

async function exchange(changes: LinuxChange[], signal: AbortSignal, projectId: string) {
  const response = await fetch('/api/workspace-linux/sprites/sync' + projectQuery(projectId), {
    method: 'POST', mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify({changes}), signal,
  });
  const data = await response.json();
  if (!response.ok) {
    throw new SyncError(data?.error === 'conflict' || data?.error === 'unsupported' ? data.error : 'failed');
  }
  const raw = validate(data?.workspace);
  const remote = filterSyncWorkspace(raw);
  // Treat incomplete snapshots as unsafe, never as evidence that a file was deleted.
  if (raw.files.length !== remote.files.length || raw.folders.length !== remote.folders.length) {
    throw new SyncError('unsupported');
  }
  return remote;
}

function combine(base: Workspace | null, local: Workspace, remote: Workspace) {
  const result = mergeSyncWorkspaces(base, local, remote);
  if ('conflicts' in result) {
    const path = result.conflicts[0];
    throw path === '.' ? new SyncError('unsupported') : new SyncError('conflict', path);
  }
  return validate(result.workspace);
}

export function useServerSync(connected: boolean, project?: SyncProject, projectId = FIRST_PROJECT): Status {
  const attached = connected && !!project;
  const active = attached && !project.blocked;
  const current = useRef(project);
  const base = useRef<Workspace | null>(null);
  const edited = useRef<(next: Workspace) => void>();
  const [problem, setProblem] = useState<Problem>();
  const [syncing, setSyncing] = useState(true);

  useLayoutEffect(() => {
    base.current = null;
    setProblem(undefined);
  }, [projectId]);

  useLayoutEffect(() => {
    const previous = current.current?.workspace;
    current.current = project;
    if (project && previous && previous !== project.workspace && workspaceChanges(previous, project.workspace).length) {
      edited.current?.(project.workspace);
    }
  }, [project]);

  useLayoutEffect(() => {
    if (!attached) {
      base.current = null;
      setProblem(undefined);
      return;
    }
    if (!active || problem) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let deadline: ReturnType<typeof setTimeout>;
    let running = false;
    let applied: Workspace | undefined;

    function schedule(delay: number) {
      clearTimeout(timer);
      timer = setTimeout(sync, delay);
    }

    async function sync() {
      running = true;
      deadline = setTimeout(() => {
        controller.abort();
        setProblem({state: 'failed'});
      }, 60_000);
      try {
        validate(current.current!.workspace);
        let remote = await exchange([], controller.signal, projectId);
        if (controller.signal.aborted) return;
        const local = validate(current.current!.workspace);
        let next = combine(base.current, local, remote);
        const target = filterSyncWorkspace(next);
        const changes = workspaceChanges(remote, target);
        if (changes.length) {
          setSyncing(true);
          remote = await exchange(changes, controller.signal, projectId);
          if (controller.signal.aborted) return;
          // The reply may include independent edits from the terminal. Only the
          // paths we actually sent must match before accepting the acknowledgement.
          const sent = new Set(changes.map(change => change.path));
          const mismatch = workspaceChanges(target, remote).find(change => sent.has(change.path));
          if (mismatch) throw new SyncError('conflict', mismatch.path);
          // Rebase edits made while the write was in flight on the acknowledged
          // local version. The reply can now be merged without losing keystrokes.
          base.current = filterSyncWorkspace(local);
          next = combine(base.current, validate(current.current!.workspace), remote);
        }
        const latest = current.current!;
        if (workspaceChanges(latest.workspace, next).length) {
          applied = next;
          if (!latest.apply(next)) throw new SyncError('failed');
        }
        if (controller.signal.aborted) return;
        base.current = remote;
        const pending = workspaceChanges(remote, filterSyncWorkspace(next)).length > 0;
        setSyncing(pending);
        schedule(pending ? EDIT_DELAY : POLL_DELAY);
      } catch (error) {
        if (!controller.signal.aborted) {
          setProblem(error instanceof SyncError ? {state: error.state, path: error.path} : {state: 'failed'});
        }
      } finally {
        clearTimeout(deadline);
        running = false;
      }
    }

    edited.current = next => {
      if (running || (applied && !workspaceChanges(applied, next).length)) return;
      applied = undefined;
      setSyncing(true);
      schedule(EDIT_DELAY);
    };
    setSyncing(true);
    void sync();
    return () => {
      edited.current = undefined;
      controller.abort();
      clearTimeout(timer);
      clearTimeout(deadline);
    };
  }, [attached, active, problem, projectId]);

  const retry = () => setProblem(undefined);
  if (!attached) return {state: 'off', retry};
  if (!active) return {state: 'paused', retry};
  if (problem) return {...problem, retry};
  return {state: syncing ? 'syncing' : 'synced', retry};
}
