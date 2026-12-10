'use client';

import {useEffect, useRef, useState} from 'react';
import {Button, Text} from '@gravity-ui/uikit';
import type {Terminal} from '@xterm/xterm';
import type {MessageKey} from './messages';
import TerminalClipboard from './TerminalClipboard';
import styles from './playground.module.css';

type Progress = 'idle' | 'starting' | 'ready' | 'stopping' | 'failed' | 'unsupported';
type Msg = (key: MessageKey) => string;
type WorkerMessage = {type: string; detail?: unknown};
const defaultSize = {cols: 80, rows: 24};

export default function BrowserLinuxTerminal({msg}: {msg: Msg}) {
  const mount = useRef<HTMLDivElement>(null);
  const worker = useRef<Worker>();
  const terminal = useRef<Terminal>();
  const stopTimer = useRef<number>();
  const mounted = useRef(false);
  const lifecycle = useRef<Progress>('idle');
  const [phase, setPhase] = useState<Progress>('idle');
  const [install, setInstall] = useState<'idle' | 'working' | 'done' | 'failed'>('idle');
  const [diskError, setDiskError] = useState(false);
  const [detail, setDetail] = useState('');
  const [disk, setDisk] = useState('');

  function go(next: Progress) {
    lifecycle.current = next;
    if (mounted.current) setPhase(next);
  }

  function shutdown(render = true) {
    const active = worker.current;
    if (!active || lifecycle.current === 'stopping') return;
    lifecycle.current = 'stopping';
    if (render) setPhase('stopping');
    active.postMessage({type: 'stop'});
    stopTimer.current = window.setTimeout(() => {
      if (worker.current !== active) return;
      active.terminate();
      worker.current = undefined;
      if (mounted.current) setDiskError(true);
      go('idle');
    }, 7000);
  }

  useEffect(() => {
    mounted.current = true;
    const sync = () => {
      if (document.visibilityState === 'hidden') worker.current?.postMessage({type: 'sync'});
    };
    const pageHide = () => worker.current?.postMessage({type: 'sync'});
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', pageHide);
    return () => {
      mounted.current = false;
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('pagehide', pageHide);
      shutdown(false);
    };
  }, []);

  useEffect(() => {
    if (phase === 'idle' || phase === 'unsupported') return;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    void Promise.all([import('@xterm/xterm'), import('@xterm/addon-fit')]).then(([xterm, fit]) => {
      if (cancelled || !mount.current || terminal.current) return;
      const element = mount.current;
      const term = new xterm.Terminal({
        cursorBlink: true, scrollback: 1500, fontSize: 16,
        theme: {background: '#151719', foreground: '#eef1f3', cursor: '#eef1f3'},
        linkHandler: {activate: () => {}},
      });
      const addon = new fit.FitAddon();
      term.loadAddon(addon);
      term.open(element);
      terminal.current = term;
      const resize = () => {
        if (!element.clientWidth || !element.clientHeight) return;
        addon.fit();
        worker.current?.postMessage({type: 'resize', cols: term.cols, rows: term.rows});
      };
      const observer = new ResizeObserver(resize);
      observer.observe(element);
      resize();
      const input = term.onData(value => worker.current?.postMessage({type: 'input', value}));
      dispose = () => { observer.disconnect(); input.dispose(); term.dispose(); terminal.current = undefined; };
    }).catch(() => {
      if (!cancelled) { shutdown(); go('failed'); }
    });
    return () => { cancelled = true; dispose?.(); };
  }, [phase !== 'idle' && phase !== 'unsupported']);

  function start() {
    if (worker.current) return;
    const wasm = WebAssembly as typeof WebAssembly & {Suspending?: unknown; promising?: unknown};
    if (typeof Worker !== 'function' || typeof wasm.Suspending !== 'function' || typeof wasm.promising !== 'function') {
      go('unsupported');
      return;
    }
    go('starting');
    setDetail('');
    setDisk('');
    setInstall('idle');
    setDiskError(false);
    try {
      const active = new Worker('/workspace-linux/worker.mjs', {type: 'module', name: 'workspace-browser-linux'});
      worker.current = active;
      const bootTimer = window.setTimeout(() => {
        if (worker.current !== active || lifecycle.current !== 'starting') return;
        active.terminate();
        worker.current = undefined;
        go('failed');
      }, 90_000);
      const end = () => {
        window.clearTimeout(bootTimer);
        window.clearTimeout(stopTimer.current);
        active.terminate();
        if (worker.current === active) worker.current = undefined;
      };
      active.onmessage = ({data}: MessageEvent<WorkerMessage>) => {
        if (worker.current !== active) return;
        const {type, detail: value} = data;
        if (type === 'closed') {
          end();
          if (mounted.current && value === false) setDiskError(true);
          go('idle');
          return;
        }
        if (!mounted.current) return;
        if (type === 'output' && value instanceof Uint8Array) terminal.current?.write(value);
        if (type === 'output-text' && typeof value === 'string') terminal.current?.write(value);
        if (type === 'ready') {
          window.clearTimeout(bootTimer);
          setDisk(value === 'OPFS' ? 'OPFS' : 'IndexedDB');
          go('ready');
          const {cols, rows} = terminal.current ?? defaultSize;
          active.postMessage({type: 'resize', cols, rows});
        }
        if (type === 'unsupported') { end(); go('unsupported'); }
        if (type === 'disk-error') setDiskError(true);
        if (type === 'installing') setInstall('working');
        if (type === 'installed') setInstall('done');
        if (type === 'install-failed') setInstall('failed');
        if (type === 'shell-ended') shutdown();
        if (type === 'error') {
          if (typeof value === 'string') setDetail(value.slice(0, 300));
          if (lifecycle.current === 'starting' || (typeof value === 'string' && value.startsWith('Linux exited:'))) {
            end();
            go('failed');
          }
        }
      };
      active.onerror = () => { end(); go('failed'); };
      active.postMessage({type: 'start'});
    } catch { go('failed'); }
  }

  return <div className={styles.linuxTerminal}>
    <div className={styles.linuxSetup}>
      {(phase === 'idle' || phase === 'failed') &&
        <Button size="s" view="action" onClick={start}>{msg('browserLinuxStart')}</Button>}
      {(phase === 'starting' || phase === 'stopping') &&
        <Text role="status">{msg(phase === 'starting' ? 'browserLinuxStarting' : 'browserLinuxStopping')}</Text>}
      {phase === 'ready' && <>
        <Button size="s" view="outlined" disabled={install === 'done'} loading={install === 'working'}
          onClick={() => {setInstall('working'); worker.current?.postMessage({type: 'install-node'}); }}>
          {msg(install === 'done' ? 'browserLinuxNodeReady' : 'browserLinuxInstall')}
        </Button>
        <Button size="s" onClick={() => shutdown()}>{msg('linuxStop')}</Button>
        <Text variant="caption-2" color="secondary">{disk}</Text>
        <TerminalClipboard getTerminal={() => terminal.current} enabled={phase === 'ready'} msg={msg} />
      </>}
      {phase === 'unsupported' && <Text role="status">{msg('browserLinuxUnsupported')}</Text>}
      {phase === 'failed' && <Text role="alert" color="danger">{msg('browserLinuxFailed')}{detail ? ': ' + detail : ''}</Text>}
      {install === 'failed' && phase === 'ready' && <Text role="alert" color="danger">{msg('browserLinuxInstallFailed')}</Text>}
      {diskError && <Text role="alert" color="danger">{msg('browserLinuxDiskError')}</Text>}
      {phase === 'idle' && <Text variant="caption-2" color="secondary">{msg('browserLinuxHint')}</Text>}
    </div>
    {(phase === 'starting' || phase === 'ready' || phase === 'stopping' || phase === 'failed') &&
      <div ref={mount} className={styles.linuxViewport} aria-label={msg('browserLinux')} />}
  </div>;
}
