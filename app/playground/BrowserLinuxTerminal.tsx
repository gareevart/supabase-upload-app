'use client';

import {useEffect, useId, useRef, useState, type MutableRefObject} from 'react';
import {ActionTooltip, Button, Icon, Text} from '@gravity-ui/uikit';
import {ArrowDownToLine, Check, CircleInfo} from '@gravity-ui/icons';
import type {Terminal} from '@xterm/xterm';
import {useI18n} from '@/app/contexts/I18nContext';
import {parseWorkspaceDraft, type Workspace} from '@/lib/playground/workspace';
import type {BrowserProject} from './browser-project';
import type {ProjectBackup} from '@/lib/playground/project-storage';
import type {MessageKey} from './messages';
import TerminalClipboard from './TerminalClipboard';
import styles from './playground.module.css';

type Progress = 'idle' | 'starting' | 'ready' | 'stopping' | 'failed' | 'unsupported';
type Msg = (key: MessageKey, params?: Record<string, string | number>) => string;
const bootLabels = {
  storage: 'browserBootStorage',
  download: 'browserBootDownload',
  compile: 'browserBootCompile',
  memory: 'browserBootMemory',
  kernel: 'browserBootKernel',
  shell: 'browserBootShell',
} satisfies Record<string, MessageKey>;
type BootStage = {step: keyof typeof bootLabels; loaded?: number; total?: number};
type BootLog = {text: string; truncated: boolean};
type WorkerMessage = {type: string; detail?: unknown};
const defaultSize = {cols: 80, rows: 24};

export default function BrowserLinuxTerminal({
  msg, workspace, onSync, onPhase, onRunning, projectControl, onSyncBlocked,
  archive, cloudBackup, onBackup, onRestoreError,
}: {
  msg: Msg;
  workspace: Workspace;
  archive: string | null;
  cloudBackup: boolean;
  onBackup: (backup: ProjectBackup) => void;
  onRestoreError: () => void;
  onSync: (next: Workspace) => boolean;
  onPhase: (phase: Progress) => void;
  onRunning: (running: boolean) => void;
  onSyncBlocked?: (value: boolean) => void;
  projectControl: MutableRefObject<BrowserProject | null>;
}) {
  const {language} = useI18n();
  const logId = useId();
  const logTitle = useId();
  const [bootStage, setBootStage] = useState<BootStage | null>(null);
  const [bootLog, setBootLog] = useState<BootLog>({text: '', truncated: false});
  const [bootDuration, setBootDuration] = useState<number | null>(null);
  const [logOpen, setLogOpen] = useState(false);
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
  const lastEdit = useRef(0);
  const pending = useRef<{id: number; draft: Workspace}[]>([]);
  const callbacks = useRef({workspace, onSync, onPhase, onRunning, onBackup, onRestoreError, archive, cloudBackup});
  callbacks.current = {workspace, onSync, onPhase, onRunning, onBackup, onRestoreError, archive, cloudBackup};
  const [hiddenPaths, setHiddenPaths] = useState(false);
  const [limited, setLimited] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [recovery, setRecovery] = useState<Workspace | null>(null);
  const [disk, setDisk] = useState('');

  useEffect(() => {
    onSyncBlocked?.(hiddenPaths || limited || !!recovery || diskError || saveError);
  }, [onSyncBlocked, hiddenPaths, limited, recovery, diskError, saveError]);

  function go(next: Progress) {
    lifecycle.current = next;
    if (mounted.current) {
      setPhase(next);
      callbacks.current.onPhase(next);
      if (next !== 'ready') callbacks.current.onRunning(false);
    }
  }

  function shutdown(render = true) {
    const active = worker.current;
    if (!active || lifecycle.current === 'stopping') return;
    if (render) go('stopping');
    else lifecycle.current = 'stopping';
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
    // Defer one task so React's development effect replay can cancel the
    // first boot before it opens the persistent Ubuntu disk.
    const autoStart = window.setTimeout(start, 0);
    const sync = () => {
      if (document.visibilityState === 'hidden') worker.current?.postMessage({type: 'sync'});
    };
    const pageHide = () => worker.current?.postMessage({type: 'sync'});
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', pageHide);
    return () => {
      mounted.current = false;
      window.clearTimeout(autoStart);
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
    setBootStage({step: 'storage'});
    setBootLog({text: '', truncated: false});
    setBootDuration(null);
    setLogOpen(false);
    lastEdit.current = 0;
    pending.current = [];
    setLimited(false);
    setHiddenPaths(false);
    setSaveError(false);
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
        if (type === 'project-backup') {
          const {snapshot, acknowledged, archive, limited} = value as {
            snapshot: Pick<Workspace, 'files' | 'folders'>;
            acknowledged: number; archive: string | null; limited: boolean;
          };
          const entry = snapshot.files[0]?.name ?? '';
          const workspace = parseWorkspaceDraft({...snapshot, entry});
          if (workspace && !pending.current.some(edit => edit.id > acknowledged)) {
            callbacks.current.onBackup({workspace, archive, limited});
          }
        }
        if (type === 'project-restore-error') callbacks.current.onRestoreError();
        if (!mounted.current) return;
        if (type === 'boot-stage' && value && typeof value === 'object' && 'step' in value &&
          typeof value.step === 'string' && Object.hasOwn(bootLabels, value.step)) {
          setBootStage(value as BootStage);
        }
        if (type === 'boot-log' && value && typeof value === 'object' && 'text' in value && typeof value.text === 'string') {
          setBootLog({text: value.text, truncated: 'truncated' in value && value.truncated === true});
        }
        if (type === 'boot-duration' && typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          setBootDuration(value);
        }
        if (type === 'project' && value && typeof value === 'object') {
          const {snapshot, acknowledged, error} = value as {
            snapshot: Pick<Workspace, 'files' | 'folders'> & {limited?: boolean; hidden?: string[]};
            acknowledged: number;
            error?: string;
          };
          const latest = callbacks.current.workspace.entry;
          const entry = snapshot.files.some(file => file.name === latest) ? latest : snapshot.files[0]?.name ?? '';
          const next = parseWorkspaceDraft({...snapshot, entry});
          if (!next) return;
          if (error) {
            const draft = pending.current.find(item => item.id === acknowledged)?.draft;
            if (draft) setRecovery(draft);
          }
          pending.current = pending.current.filter(item => item.id > acknowledged);
          if (!pending.current.length) {
            setLimited(!!snapshot.limited);
            setHiddenPaths(!!snapshot.hidden?.length);
            setSaveError(!callbacks.current.onSync(next));
          }
        }
        if (type === 'run-state') callbacks.current.onRunning(value === true);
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
      projectControl.current = {
        edit(edit, draft) {
          if (lifecycle.current !== 'ready' || worker.current !== active) return;
          const id = ++lastEdit.current;
          pending.current.push({id, draft});
          active.postMessage({type: 'edit-project', id, edit});
        },
        capture() { active.postMessage({type: 'capture-project'}); },
        run(entry) {
          if (lifecycle.current === 'ready' && worker.current === active) active.postMessage({type: 'run-file', entry});
        },
      };
      active.postMessage({type: 'start', project: callbacks.current.workspace,
        archive: callbacks.current.archive, cloudBackup: callbacks.current.cloudBackup});
    } catch { go('failed'); }
  }

  const format = (value: number) => value.toLocaleString(language, {maximumFractionDigits: 1, minimumFractionDigits: 1});
  const stepLabel = bootStage ? msg(bootLabels[bootStage.step]) : '';
  const mib = (bytes: number) => format(bytes / 1024 ** 2);
  const bytes = bootStage?.step === 'download' && typeof bootStage.loaded === 'number' && bootStage.loaded > 0
    ? typeof bootStage.total === 'number' && bootStage.total > 0
      ? msg('browserBootBytesKnown', {loaded: mib(bootStage.loaded), total: mib(bootStage.total)})
      : msg('browserBootBytesUnknown', {loaded: mib(bootStage.loaded)})
    : '';

  const bootSummary = phase === 'failed' && bootDuration === null
    ? msg('browserBootLastStep', {step: stepLabel})
    : bootDuration === null ? stepLabel : msg('browserBootReady', {seconds: format(bootDuration / 1000)});
  const detailsLabel = msg(logOpen ? 'browserBootCollapse' : 'browserBootDetails');

  return <div className={styles.linuxTerminal}>
    <div className={`${styles.linuxSetup} ${styles.browserControls}`}>
      {bootStage && phase === 'starting' && <Text role="status" className={styles.browserBootStage} variant="body-1">
        {bootSummary}{bytes && ` · ${bytes}`}
      </Text>}
      {(phase === 'idle' || phase === 'failed') &&
        <Button size="m" view="action" onClick={start}>{msg('browserLinuxStart')}</Button>}
      {phase === 'stopping' && <Text role="status">{msg('browserLinuxStopping')}</Text>}
      {phase === 'ready' && <>
        <Button size="m" view="outlined" disabled={install === 'done'} loading={install === 'working'}
          aria-label={msg(install === 'done' ? 'browserLinuxNodeReady' : 'browserLinuxInstall')}
          onClick={() => {setInstall('working'); worker.current?.postMessage({type: 'install-node'}); }}>
          <Icon data={install === 'done' ? Check : ArrowDownToLine} size={14} />
          <span className={styles.nodeLongLabel}>{msg(install === 'done' ? 'browserLinuxNodeReady' : 'browserLinuxInstall')}</span>
          <span className={styles.nodeShortLabel} aria-hidden="true">Node.js</span>
        </Button>
        <Button size="m" onClick={() => shutdown()}>{msg('linuxStop')}</Button>
        <Text className={styles.diskInfo} variant="caption-2" color="secondary">{disk}</Text>
        <TerminalClipboard getTerminal={() => terminal.current} enabled={phase === 'ready'} msg={msg} />
      </>}
      {phase === 'unsupported' && <Text role="status">{msg('browserLinuxUnsupported')}</Text>}
      {phase === 'failed' && <Text role="alert" color="danger">{msg('browserLinuxFailed')}{detail ? ': ' + detail : ''}</Text>}
      {install === 'failed' && phase === 'ready' && <Text role="alert" color="danger">{msg('browserLinuxInstallFailed')}</Text>}
      {diskError && <Text role="alert" color="danger">{msg('browserLinuxDiskError')}</Text>}
      {limited && <Text role="status" color="secondary">{msg('browserProjectLimit')}</Text>}
      {saveError && <Text role="alert" color="danger">{msg('browserProjectSave')}</Text>}
      {recovery && <>
        <Text role="alert" color="danger">{msg('browserProjectConflict')}</Text>
        <Button size="m" onClick={() => {
          const url = URL.createObjectURL(new Blob([JSON.stringify(recovery, null, 2)], {type: 'application/json'}));
          const link = document.createElement('a');
          link.href = url;
          link.download = 'workspace-editor-draft.json';
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
        }}>{msg('browserProjectDownload')}</Button>
      </>}
      {phase === 'idle' && <Text variant="caption-2" color="secondary">{msg('browserLinuxHint')}</Text>}
      {bootStage && <ActionTooltip title={detailsLabel}>
        <Button className={styles.browserBootDetails} size="m" view="flat" aria-label={detailsLabel}
          aria-expanded={logOpen} aria-controls={logId} onClick={() => setLogOpen(open => !open)}>
          <Button.Icon><Icon data={CircleInfo} size={16} /></Button.Icon>
        </Button>
      </ActionTooltip>}

    </div>
    {bootStage && <section id={logId} className={styles.browserBootJournal} aria-labelledby={logTitle} hidden={!logOpen}>
      {logOpen && <>
        <Text as="h3" id={logTitle} variant="subheader-1">{msg('browserBootLog')}</Text>
        <Text variant="body-1">{bootSummary}</Text>
        {bootLog.truncated && <Text as="p" color="secondary">{msg('browserBootLogTruncated')}</Text>}
        {bootLog.text
          ? <pre className={styles.browserBootLog} tabIndex={0}>{bootLog.text}</pre>
          : <Text as="p" color="secondary">{msg('browserBootLogEmpty')}</Text>}
      </>}
    </section>}
    {(phase === 'starting' || phase === 'ready' || phase === 'stopping' || phase === 'failed') &&
      <div ref={mount} className={styles.linuxViewport} aria-label={msg('browserLinux')} hidden={logOpen} />}
  </div>;
}
