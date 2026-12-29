'use client';

import '@xterm/xterm/css/xterm.css';
import {useCallback, useEffect, useRef, useState} from 'react';
import {ActionTooltip, Alert, Button, Text} from '@gravity-ui/uikit';
import type {Terminal} from '@xterm/xterm';
import {FIRST_PROJECT} from '@/lib/playground/projects';
import {projectQuery} from '@/lib/workspace-runtime/project-query';
import {MAX_PREVIEW_BYTES, PREVIEW_PREFIX} from '@/lib/workspace-runtime/preview-document';
import {wrapPreview} from './previewFrame';
import {BudgetLabel, useServerOverview} from './ServerBudget';
import type {MessageKey} from './messages';
import {useServerSync, type SyncProject} from './useServerSync';
import TerminalClipboard from './TerminalClipboard';
import styles from './playground.module.css';

type Props = {
  msg: (key: MessageKey, params?: Record<string, string | number>) => string;
  visible: boolean;
  project?: SyncProject;
  projectId?: string;
};
type Connection = {socket: WebSocket; timer: number; ready: boolean; rotating?: boolean};
type Notice = {key: MessageKey; code?: number; error?: boolean};

const API = '/api/workspace-linux/sprites';
const errors = new Map<string, MessageKey>([
  ['configuration', 'spriteConfiguration'], ['budget', 'spriteBudget'], ['busy', 'spriteBusy'],
  ['timeout', 'spriteTimeout'], ['limit', 'spriteLimit'], ['idle', 'spriteIdle'], ['access', 'spriteAccess'],
]);
const previewErrors = new Map<string, MessageKey>([
  ['not_running', 'spritePreviewStart'], ['build_failed', 'spritePreviewBuild'],
  ['too_large', 'spritePreviewSize'], ['offline', 'spritePreviewOffline'], ['timeout', 'spritePreviewTimeout'],
  ['access', 'spriteAccess'], ['busy', 'spriteBusy'], ['budget', 'spriteBudget'], ['configuration', 'spriteConfiguration'],
]);
type Preview = {loading: true} | {error: MessageKey} | {html: string};

function useServerPreview(enabled: boolean, projectId: string) {
  const [preview, setPreview] = useState<Preview>();
  const pending = useRef<AbortController>();
  const dismiss = useCallback(() => {
    pending.current?.abort();
    pending.current = undefined;
    setPreview(undefined);
  }, []);

  useEffect(() => {
    if (!enabled) {
      pending.current = undefined;
      // A completed offline document has no dependency on the shell.
      setPreview(value => value && 'html' in value ? value : undefined);
    }
    return () => pending.current?.abort();
  }, [enabled]);

  async function refresh() {
    if (!enabled || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setPreview({loading: true});
    const deadline = window.setTimeout(() => {
      controller.abort();
      if (pending.current === controller) {
        pending.current = undefined;
        setPreview({error: 'spritePreviewTimeout'});
      }
    }, 55_000);
    controller.signal.addEventListener('abort', () => window.clearTimeout(deadline), {once: true});
    try {
      const response = await fetch(API + '/preview' + projectQuery(projectId), {
        method: 'POST', credentials: 'same-origin', mode: 'same-origin', cache: 'no-store',
        redirect: 'error', signal: controller.signal, headers: {'Content-Type': 'application/json'}, body: '{}',
      });
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setPreview({error: previewErrors.get(data?.error) ?? 'previewUnavailable'});
      } else if (typeof data?.html !== 'string' || !data.html.startsWith(PREVIEW_PREFIX) ||
          data.html.length === PREVIEW_PREFIX.length) {
        setPreview({error: 'previewUnavailable'});
      } else if (new TextEncoder().encode(data.html).byteLength > MAX_PREVIEW_BYTES) {
        setPreview({error: 'spritePreviewSize'});
      } else {
        setPreview({html: wrapPreview(data.html)});
      }
    } catch {
      if (!controller.signal.aborted) setPreview({error: 'previewUnavailable'});
    } finally {
      window.clearTimeout(deadline);
      if (pending.current === controller) pending.current = undefined;
    }
  }
  return {preview, refresh, dismiss};
}

export default function SpriteTerminal({msg, visible, project, projectId = FIRST_PROJECT}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal>();
  const connection = useRef<Connection>();
  const [overviewKey, refreshOverview] = useState(0);
  const [resuming, setResuming] = useState(false);
  const overview = useServerOverview(visible, overviewKey);
  const [hasSession, setHasSession] = useState(false);
  const [screenReady, setScreenReady] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'connecting' | 'ready' | 'stopping'>('idle');
  const [notice, setNotice] = useState<Notice>();
  const {preview, refresh, dismiss} = useServerPreview(visible && phase === 'ready', projectId);
  const showingPreview = !!preview;
  const sync = useServerSync(phase === 'ready', project, projectId);
  const syncIssue = sync.state === 'conflict' || sync.state === 'failed' || sync.state === 'unsupported';

  const machine = phase === 'ready' || phase === 'stopping' ? 'running' : overview?.status;

  const close = useCallback(() => {
    const active = connection.current;
    if (!active) return;
    connection.current = undefined;
    window.clearTimeout(active.timer);
    active.socket.close();
    if (terminal.current) terminal.current.options.disableStdin = true;
  }, []);

  const finish = useCallback((message: Notice) => {
    close();
    setPhase('idle');
    setResuming(false);
    refreshOverview(key => key + 1);
    setNotice(message);
  }, [close]);

  const send = useCallback((data: string | Uint8Array<ArrayBuffer>) => {
    const active = connection.current;
    if (!active?.ready || active.rotating) return;
    if (active.socket.readyState !== WebSocket.OPEN || active.socket.bufferedAmount > 262_144) {
      finish({key: 'spriteFailed', error: true});
      return;
    }
    active.socket.send(data);
  }, [finish]);

  useEffect(() => {
    let disposed = false;
    let observer: ResizeObserver | undefined;
    void Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]).then(([{Terminal}, {FitAddon}]) => {
      if (disposed || !viewport.current) return;
      const term = new Terminal({
        cursorBlink: true, scrollback: 1500, fontSize: 13, disableStdin: true,
        theme: {background: '#151719', foreground: '#eef1f3', cursor: '#eef1f3'},
        linkHandler: {activate: () => {}},
      });
      terminal.current = term;
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(viewport.current);
      observer = new ResizeObserver(() => {
        if (viewport.current?.clientWidth && viewport.current.clientHeight) fit.fit();
      });
      observer.observe(viewport.current);
      term.onData(data => send(new TextEncoder().encode(data)));
      term.onBinary(data => send(Uint8Array.from(data, byte => byte.charCodeAt(0))));
      term.onResize(({cols, rows}) => send(JSON.stringify({type: 'resize', cols, rows})));
      setScreenReady(true);
    }).catch(() => {
      if (!disposed) setNotice({key: 'spriteLoadFailed', error: true});
    });
    return () => {
      disposed = true;
      close();
      observer?.disconnect();
      terminal.current?.dispose();
      terminal.current = undefined;
    };
  }, [close, send]);

  useEffect(() => {
    if (visible && phase === 'ready' && !showingPreview) terminal.current?.focus();
  }, [visible, phase, showingPreview]);

  function connect() {
    const term = terminal.current;
    if (!visible || !term || connection.current || phase !== 'idle') return;
    setNotice(undefined);
    dismiss();
    setPhase('connecting');
    attach(term);
  }

  function attach(term: Terminal, ticket?: string) {
    const url = new URL(API + '/terminal' + projectQuery(projectId), window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    if (ticket) url.searchParams.set('resume', '1');
    let socket: WebSocket;
    try { socket = new WebSocket(url.href); }
    catch { finish({key: ticket ? 'spriteReconnectFailed' : 'spriteFailed', error: true}); return; }
    socket.binaryType = 'arraybuffer';
    const fail = () => {
      if (connection.current?.socket === socket) finish({key: ticket ? 'spriteReconnectFailed' : 'spriteFailed', error: true});
    };
    const timer = window.setTimeout(() => {
      if (connection.current?.socket === socket) finish({key: 'spriteTimeout', error: true});
    }, 50_000);
    const active: Connection = {socket, ready: false, timer};
    connection.current = active;
    socket.onerror = socket.onclose = fail;
    if (ticket) socket.onopen = () => {
      if (connection.current !== active) return;
      try { socket.send(JSON.stringify({type: 'resume', ticket})); }
      catch { fail(); }
    };
    socket.onmessage = ({data}) => {
      if (connection.current !== active) return;
      if (active.ready && data instanceof ArrayBuffer) {
        term.write(new Uint8Array(data));
        return;
      }
      if (typeof data !== 'string') return fail();
      try {
        const event = JSON.parse(data);
        if (event.type === 'ready' && !active.ready) {
          window.clearTimeout(active.timer);
          if (!ticket) term.reset();
          setResuming(false);
          term.options.disableStdin = false;
          active.ready = true;
          setHasSession(true);
          setPhase('ready');
          send(JSON.stringify({type: 'resize', cols: term.cols, rows: term.rows}));
        } else if (event.type === 'rotate' && active.ready && !active.rotating) {
          // Pause stdin before acknowledging. Output continues on the old
          // transport until the server provides the exact resume position.
          active.rotating = true;
          term.options.disableStdin = true;
          setResuming(true);
          active.timer = window.setTimeout(fail, 15_000);
          socket.send(JSON.stringify({type: 'rotate'}));
        } else if (event.type === 'resume' && active.rotating && typeof event.ticket === 'string' &&
          /^[A-Za-z0-9_-]{40,950}$/.test(event.ticket)) {
          close();
          attach(term, event.ticket);
        } else if (event.type === 'exit' && Number.isInteger(event.exitCode)) {
          finish({key: 'spriteExit', code: event.exitCode});
        } else if (event.type === 'error') {
          finish({key: errors.get(event.code) ?? 'spriteFailed', error: event.code !== 'idle'});
        } else fail();
      } catch { fail(); }
    };
  }

  async function stop() {
    close();
    setPhase('stopping');
    setNotice(undefined);
    let stopped = false;
    try {
      const response = await fetch(API, {
        method: 'POST', mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', keepalive: true,
        headers: {'Content-Type': 'application/json'}, body: JSON.stringify({action: 'stop'}),
      });
      stopped = response.ok && ['stopped', 'suspended'].includes((await response.json()).status);
    } catch { /* Never assume that closing the shell stopped the VM. */ }
    finish(stopped ? {key: 'spriteStopped'} : {key: 'spriteStopFailed', error: true});
  }

  const active = phase === 'connecting' || phase === 'ready';
  return <div className={styles.linuxTerminal}>
    {!active && !showingPreview && <div className={styles.serverDetails}>
      <Text as="p" variant="body-1">{msg('spriteHint')}</Text>
      <Text as="p" variant="body-1">{msg(machine === 'running' ? 'spriteRunning' : 'spriteCost')}</Text>
    </div>}
    <div className={styles.linuxControls}>
      <Text variant="caption-2" color="secondary" role="status">{msg(resuming ? 'spriteResuming' :
        phase === 'connecting' ? 'spriteConnecting' : !active && preview ? 'spritePreviewSaved' : 'spriteDuration')}</Text>
      <BudgetLabel budget={overview?.budget} msg={msg} />
      {preview ? <>
        <Button size="m" onClick={dismiss}>{msg('spriteBackToTerminal')}</Button>
        {phase === 'ready' && <Button size="m" loading={'loading' in preview} disabled={'loading' in preview}
          onClick={() => void refresh()}>{msg('spritePreviewRefresh')}</Button>}
      </> : visible && phase === 'ready' && <>
        <ActionTooltip title={msg('spritePreviewHint')}>
          <Button size="m" view="action" onClick={() => void refresh()}>{msg('spritePreview')}</Button>
        </ActionTooltip>
        <TerminalClipboard getTerminal={() => terminal.current} enabled msg={msg} />
        <ActionTooltip title={msg('spriteInterrupt')} hotkey="ctrl+c">
          <Button size="m" view="flat" onClick={() => {
            // Write the same byte as Ctrl+C to this PTY, leaving other sessions alone.
            send(Uint8Array.of(3));
            terminal.current?.focus();
          }}>{msg('spriteInterrupt')}</Button>
        </ActionTooltip>
      </>}
      {active
        ? <Button size="m" onClick={() => finish({key: 'spriteDisconnected'})}>{msg(phase === 'connecting' ? 'cancel' : 'spriteDisconnect')}</Button>
        : !preview && <Button size="m" view="action" disabled={!screenReady || phase !== 'idle'} onClick={connect}>{msg('spriteConnect')}</Button>}
      {machine && machine !== 'stopped' && phase !== 'connecting' && (
        <Button size="m" view="outlined-danger" loading={phase === 'stopping'} disabled={phase === 'stopping'}
          onClick={() => void stop()}>{msg('spriteStop')}</Button>
      )}
    </div>
    {phase === 'ready' && (sync.state !== 'off' || preview) && <div className={styles.linuxSetup}>
      {syncIssue ? <>
        <Text role="alert" color="danger" variant="body-1" className={styles.syncProblem}>
          {sync.state === 'conflict'
            ? sync.path ? msg('spriteConflictPath', {path: sync.path}) : msg('spriteConflict')
            : msg(sync.state === 'unsupported' ? 'spriteSyncUnsupported' : 'spriteSyncError')}
        </Text>
        <Button size="m" onClick={sync.retry}>{msg('spriteRetry')}</Button>
      </> : sync.state !== 'off' && <Text role="status" color="secondary" variant="caption-2">
        {msg(sync.state === 'paused' ? 'spriteSyncPaused' : sync.state === 'synced' ? 'spriteSynced' : 'spriteSyncing')}
      </Text>}
      {preview && 'html' in preview && <Text variant="caption-2" color="secondary">{msg('spritePreviewNotice')}</Text>}
    </div>}
    {notice && (notice.error ? <Alert theme="danger" message={msg(notice.key)} /> :
      <Text role="status" className={styles.linuxSetup} variant="body-1">{msg(notice.key, notice.code === undefined ? undefined : {code: notice.code})}</Text>)}
    <div ref={viewport} className={styles.linuxViewport} hidden={showingPreview || (!hasSession && !active)} aria-label={msg('serverTerminal')} />
    {preview && ('loading' in preview
      ? <Text role="status" className={styles.linuxSetup} variant="body-1">{msg('spritePreviewLoading')}</Text>
      : 'error' in preview
        ? <Alert theme="danger" message={msg(preview.error)} />
        : <iframe className={styles.preview} title={msg('preview')} sandbox="allow-scripts"
            referrerPolicy="no-referrer" srcDoc={preview.html} />)}
  </div>;
}
