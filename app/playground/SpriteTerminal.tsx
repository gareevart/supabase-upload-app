'use client';

import '@xterm/xterm/css/xterm.css';
import {useCallback, useEffect, useRef, useState} from 'react';
import {ActionTooltip, Alert, Button, Text} from '@gravity-ui/uikit';
import type {Terminal} from '@xterm/xterm';
import {MAX_PREVIEW_BYTES, PREVIEW_PREFIX} from '@/lib/workspace-runtime/preview-document';
import type {MessageKey} from './messages';
import {useServerSync, type SyncProject} from './useServerSync';
import TerminalClipboard from './TerminalClipboard';
import styles from './playground.module.css';

type Props = {
  msg: (key: MessageKey, params?: Record<string, string | number>) => string;
  visible: boolean;
  project?: SyncProject;
};
type Connection = {socket: WebSocket; timer: number; ready: boolean};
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

// The preview's own CSP limits subresources but does not stop it navigating
// itself. A trusted wrapper also enforces frame-src 'none' on those navigations.
// Only the nested opaque sandbox runs project scripts.
function wrapPreview(html: string) {
  const source = html.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
  return PREVIEW_PREFIX + '<style>body{margin:0}iframe{display:block;width:100%;height:100vh;border:0}</style>' +
    '<iframe title="Vite" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="' + source + '"></iframe>';
}

function useServerPreview(enabled: boolean) {
  const [preview, setPreview] = useState<Preview>();
  const pending = useRef<AbortController>();
  const dismiss = useCallback(() => {
    pending.current?.abort();
    pending.current = undefined;
    setPreview(undefined);
  }, []);

  useEffect(() => {
    if (!enabled) dismiss();
    return () => pending.current?.abort();
  }, [enabled, dismiss]);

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
      const response = await fetch(API + '/preview', {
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
  return {preview: enabled ? preview : undefined, refresh, dismiss};
}

export default function SpriteTerminal({msg, visible, project}: Props) {
  const viewport = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal>();
  const connection = useRef<Connection>();
  const [machine, setMachine] = useState<'running' | 'stopped' | 'unknown'>();
  const [hasSession, setHasSession] = useState(false);
  const [screenReady, setScreenReady] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'connecting' | 'ready' | 'stopping'>('idle');
  const [notice, setNotice] = useState<Notice>();
  const {preview, refresh, dismiss} = useServerPreview(visible && phase === 'ready');
  const showingPreview = !!preview;
  const sync = useServerSync(phase === 'ready', project);
  const syncIssue = sync.state === 'conflict' || sync.state === 'failed' || sync.state === 'unsupported';

  // Inspecting the machine never starts it. Only show Stop before a
  // connection if the server is running or its state cannot be verified.
  useEffect(() => {
    if (!visible || phase !== 'idle') return;
    const controller = new AbortController();
    void fetch(API, {
      credentials: 'same-origin', mode: 'same-origin', cache: 'no-store',
      signal: controller.signal, redirect: 'error',
    }).then(async response => {
      const status = response.ok ? (await response.json()).status : undefined;
      if (controller.signal.aborted) return;
      setMachine(status === 'running' ? 'running' :
        status === 'stopped' || status === 'suspended' ? 'stopped' : 'unknown');
    }).catch(() => {
      if (!controller.signal.aborted) setMachine('unknown');
    });
    return () => controller.abort();
  }, [visible, phase]);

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
    setNotice(message);
  }, [close]);

  const send = useCallback((data: string | Uint8Array<ArrayBuffer>) => {
    const active = connection.current;
    if (!active?.ready) return;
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
    setMachine('unknown');
    setPhase('connecting');
    const url = new URL(API + '/terminal', window.location.origin);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    let socket: WebSocket;
    try { socket = new WebSocket(url.href); }
    catch { finish({key: 'spriteFailed', error: true}); return; }
    socket.binaryType = 'arraybuffer';
    const fail = () => {
      if (connection.current?.socket === socket) finish({key: 'spriteFailed', error: true});
    };
    const timer = window.setTimeout(() => {
      if (connection.current?.socket === socket) finish({key: 'spriteTimeout', error: true});
    }, 50_000);
    const active: Connection = {socket, ready: false, timer};
    connection.current = active;
    socket.onerror = socket.onclose = fail;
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
          term.reset();
          term.options.disableStdin = false;
          active.ready = true;
          setMachine('running');
          setHasSession(true);
          setPhase('ready');
          send(JSON.stringify({type: 'resize', cols: term.cols, rows: term.rows}));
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
    setMachine(stopped ? 'stopped' : 'unknown');
    finish(stopped ? {key: 'spriteStopped'} : {key: 'spriteStopFailed', error: true});
  }

  const active = phase === 'connecting' || phase === 'ready';
  return <div className={styles.linuxTerminal}>
    {!active && <div className={styles.serverDetails}>
      <Text as="p" variant="body-1">{msg('spriteHint')}</Text>
      <Text as="p" variant="body-1">{msg(machine === 'running' ? 'spriteRunning' : 'spriteCost')}</Text>
    </div>}
    <div className={styles.linuxControls}>
      <Text variant="caption-2" color="secondary" role="status">{msg(phase === 'connecting' ? 'spriteConnecting' : 'spriteDuration')}</Text>
      {preview ? <>
        <Button size="m" onClick={dismiss}>{msg('spriteBackToTerminal')}</Button>
        <Button size="m" loading={'loading' in preview} disabled={'loading' in preview}
          onClick={() => void refresh()}>{msg('spritePreviewRefresh')}</Button>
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
        : <Button size="m" view="action" disabled={!screenReady || phase !== 'idle'} onClick={connect}>{msg('spriteConnect')}</Button>}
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
