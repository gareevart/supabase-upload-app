import {useCallback, useEffect, useRef, useState} from 'react';
import {FIRST_PROJECT} from '@/lib/playground/projects';
import {projectQuery} from '@/lib/workspace-runtime/project-query';
import {MAX_PREVIEW_BYTES, PREVIEW_PREFIX} from '@/lib/workspace-runtime/preview-document';
import {buildSnapshot, isReactProject} from '@/lib/workspace-runtime/run-project';
import {MAX_CODE_BYTES, MAX_REQUEST_BYTES} from '@/lib/playground/input';
import type {Workspace} from '@/lib/playground/workspace';
import type {MessageKey} from './messages';
import {wrapPreview} from './previewFrame';

const errors = new Map<string, MessageKey>([
  ['install_failed', 'projectInstallFailed'], ['build_failed', 'spritePreviewBuild'],
  ['unsupported', 'projectRunUnsupported'], ['too_large', 'spritePreviewSize'],
  ['timeout', 'spritePreviewTimeout'], ['budget', 'spriteBudget'], ['busy', 'spriteBusy'],
  ['configuration', 'spriteConfiguration'], ['access', 'spriteAccess'],
]);

type Build = {
  owner: string;
  projectId: string;
  root: string;
  loading: boolean;
  error?: MessageKey;
  result?: {html: string; source: Workspace; revision: number};
};

// Keep only the last successful build in memory. It belongs to this account
// and does not depend on a terminal, a server connection or a public URL.
export function useProjectPreview(owner?: string, projectId = FIRST_PROJECT) {
  const [build, setBuild] = useState<Build>();
  const pending = useRef<AbortController>();
  const revision = useRef(0);
  const cancel = useCallback(() => {
    pending.current?.abort();
    pending.current = undefined;
  }, []);
  useEffect(() => {
    setBuild(undefined);
    return cancel;
  }, [cancel, owner, projectId]);

  const current = build?.owner === owner && build?.projectId === projectId ? build : undefined;
  async function run(workspace: Workspace, root: string) {
    if (!owner || pending.current || !isReactProject(workspace, root)) return;
    const source = buildSnapshot(workspace, root);
    const result = current?.root === root ? current.result : undefined;
    const encoder = new TextEncoder();
    const body = JSON.stringify({workspace: source, root});
    if (source.files.reduce((bytes, file) => bytes + encoder.encode(file.content).length, 0) > MAX_CODE_BYTES ||
        encoder.encode(body).length > MAX_REQUEST_BYTES) {
      setBuild({owner, projectId, root, result, loading: false, error: 'sizeLimit'});
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setBuild({owner, projectId, root, result, loading: true});
    const fail = (error: MessageKey) => {
      if (pending.current === controller) setBuild({owner, projectId, root, result, loading: false, error});
    };
    const timer = window.setTimeout(() => {
      fail('spritePreviewTimeout');
      if (pending.current === controller) pending.current = undefined;
      controller.abort();
    }, 155_000);
    controller.signal.addEventListener('abort', () => window.clearTimeout(timer), {once: true});
    try {
      const response = await fetch('/api/workspace-linux/sprites/run' + projectQuery(projectId), {
        method: 'POST', credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: {'Content-Type': 'application/json'}, signal: controller.signal,
        body,
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        fail(response.status === 401 ? 'signInToRun' : errors.get(data?.error) ?? 'projectRunFailed');
      } else if (typeof data?.html !== 'string' || !data.html.startsWith(PREVIEW_PREFIX) ||
          data.html.length === PREVIEW_PREFIX.length) {
        fail('previewUnavailable');
      } else if (encoder.encode(data.html).length > MAX_PREVIEW_BYTES) {
        fail('spritePreviewSize');
      } else {
        setBuild({owner, projectId, root, loading: false, result: {
          html: wrapPreview(data.html), source, revision: ++revision.current,
        }});
      }
    } catch {
      if (!controller.signal.aborted) fail('projectRunFailed');
    } finally {
      window.clearTimeout(timer);
      if (pending.current === controller) pending.current = undefined;
    }
  }
  function close() {
    cancel();
    setBuild(undefined);
  }
  return {build: current, run, close};
}
