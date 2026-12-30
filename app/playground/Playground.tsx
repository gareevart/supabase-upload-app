'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import {serverProjectEdits, structuralEdit, type BrowserProject, type ProjectEdit} from './browser-project';
import CodeEditor from './CodeEditor';
import GravitySetupForm from './GravitySetupForm';
import { workspaceChanges, type LinuxChange } from '@/lib/playground/linux-workspace-sync';
import LinuxTerminal, { lastLinuxSession } from './LinuxTerminal';
import WorkspaceTree from './WorkspaceTree';
import EditorTabs from './EditorTabs';
import ProjectNavigation, {type ProjectNavigationProps} from './ProjectNavigation';
import {FIRST_PROJECT, projectKey, PROJECTS_PATH} from '@/lib/playground/projects';
import {draftKey} from './project-catalog';
import {reconcileTabs, restoreTabs, retainTabs, type EditorTabsState} from './editor-tabs';
import { useWorkspaceDrag } from './useWorkspaceDrag';
import {useWorkspaceBackup} from './useWorkspaceBackup';
import {useFileCollaboration} from './useFileCollaboration';
import {collaborationTextFits} from '@/lib/playground/collaboration';
import {useSpriteTerminal} from './useSpriteTerminal';
import {useProjectPreview} from './useProjectPreview';
import {reactProjectRoot} from '@/lib/workspace-runtime/run-project';
import ProjectPreview from './ProjectPreview';
import {ServerBudget} from './ServerBudget';
import { useTypingNavigation } from './useTypingNavigation';
import {
  ActionTooltip, Alert, Button, Dialog, Icon, Label, PlaceholderContainer, Popover, Progress,
  SegmentedRadioGroup, Select, Spin, TabPanel, TabProvider, Text, TextInput,
} from '@gravity-ui/uikit';
import { ArrowLeft, ArrowRight, ArrowRotateRight, ArrowUpRightFromSquare, Code, Ellipsis, Eye, FilePlus, FolderPlus, FolderOpen, House, Pencil, PlayFill, Square, Terminal, TrashBin } from '@gravity-ui/icons';
import { useI18n } from '@/app/contexts/I18nContext';
import { PageActionBar } from '@/shared/ui/PageActionBar';
import { translatePlayground, translateRunError, type MessageKey } from './messages';
import { playgroundFetch } from '@/lib/playground/request';
import { isSandboxPreviewUrl, MAX_CODE_BYTES, parseRunInput, PREVIEW_MS, WORKSPACE_MS, type PlaygroundBudget } from '@/lib/playground/input';
import {
  createWorkspaceNode, includesPath, joinPath, leafName, MAX_FILES, MAX_FOLDERS, MAX_NAME_BYTES, parentPath, parseWorkspaceDraft,
  relocateWorkspaceNode, removeWorkspaceNode, runnableKind, type Workspace, type WorkspaceNode,
} from '@/lib/playground/workspace';
import {
  applyTerminalChanges, GRAVITY_DEFAULTS, isGravityFolder, parseTerminalCommand, resolveTerminalDirectory,
  terminalCanCreate, type GravitySetup, type TerminalCommand,
  TERMINAL_MANIFESTS, TERMINAL_RESERVE_MS,
} from '@/lib/playground/terminal';
import styles from './playground.module.css';

const SpriteTerminal = dynamic(() => import('./SpriteTerminal'), {ssr: false});
const BrowserLinuxTerminal = dynamic(() => import('./BrowserLinuxTerminal'), {ssr: false});

const LEGACY_DRAFT = 'gareev-playground-draft-v1';
const DRAFT_TTL = 60 * 60 * 1000;
type MobilePane = 'editor' | 'files' | 'terminal' | 'preview';
type Preview = { kind: 'preview'; source?: 'html'; previewUrl: string; expiresAt: string; runId: string };
type ScriptOutput = { output: string; installLogs?: string; exitCode: number; entry: string };
type TerminalError = { key: MessageKey; params?: Record<string, string | number> } | { runError: string };
type TerminalEntry = { command?: string; logs?: string; error?: TerminalError; script?: ScriptOutput };
const MAX_TERMINAL_ENTRIES = 30;
type NameAction = { kind: 'file' | 'folder'; parent: string } | { kind: 'rename'; node: WorkspaceNode };
const DEFAULT_WORKSPACE: Workspace = { files: [], entry: '', folders: [] };

function cached<T>(key: string): T | null {
  try { return JSON.parse(sessionStorage.getItem(key) ?? 'null') as T | null; }
  catch { return null; }
}

function cache(key: string, value: unknown) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch { return false; }
}

export default function Playground({ projectId = FIRST_PROJECT, catalog, spriteTerminalEnabled = false, linuxPreviewEnabled = true, browserLinuxEnabled = false, accountPersistence = false, collaborationEnvironment }: {
  projectId?: string; catalog?: ProjectNavigationProps;
  spriteTerminalEnabled?: boolean; linuxPreviewEnabled?: boolean; browserLinuxEnabled?: boolean; accountPersistence?: boolean; collaborationEnvironment?: 'preview' | 'production';
}) {
  const { t } = useI18n();
  const DRAFT = draftKey(projectId);
  const ACTIVE = projectKey('gareev-playground-run-v1', projectId);
  const [loadFailed, setLoadFailed] = useState(false);
  const [localSaveFailed, setLocalSaveFailed] = useState(false);
  const budgetTitleId = useId();
  const mobileBudgetTitleId = useId();
  const msg = (key: MessageKey, params?: Record<string, string | number>) => translatePlayground(t, key, params);
  const [mobilePane, setMobilePane] = useState<MobilePane>('files');
  const {owner: spriteOwner, pending: checkingServer} = useSpriteTerminal(spriteTerminalEnabled);
  const projectPreview = useProjectPreview(spriteOwner, projectId);
  const [expanded, setExpanded] = useState(false);
  const spriteAvailable = !!spriteOwner;
  // Keep both consoles mounted after the first server visit. A project
  // run must always return to its own output, even after visiting the server.
  const [terminalTarget, setTerminalTarget] = useState<'project' | 'server'>();
  const showProjectTerminal = useCallback(() => {
    setTerminalTarget(current => current && 'project');
    setMobilePane('terminal');
  }, []);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [workspace, setWorkspace] = useState<Workspace>(DEFAULT_WORKSPACE);
  const persistentBrowserDraft = useRef(false);
  const [projectLoaded, setProjectLoaded] = useState(false);
  const [openFiles, setOpenFiles] = useState<string[]>();
  const backup = useWorkspaceBackup(accountPersistence, projectId, catalog?.owner ?? undefined);
  const loadAccountProject = backup.load;
  const [session, setSession] = useState<{owner: string; path: string; content: string; environment: string; projectId: string} | null>(null);
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const [newFileName, setNewFileName] = useState('');
  const [fileError, setFileError] = useState<MessageKey | null>(null);
  const [nameAction, setNameAction] = useState<NameAction | null>(null);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [moveNode, setMoveNode] = useState<WorkspaceNode | null>(null);
  const [destination, setDestination] = useState('');
  const [moveError, setMoveError] = useState<MessageKey | null>(null);
  const [linuxMode, setLinuxMode] = useState(false);
  const [browserLinuxMode, setBrowserLinuxMode] = useState(false);
  const [browserPhase, setBrowserPhase] = useState('idle');
  const [browserRunning, setBrowserRunning] = useState(false);
  const [browserSyncBlocked, setBrowserSyncBlocked] = useState(false);
  const browserProject = useRef<BrowserProject | null>(null);
  const browserReady = browserLinuxMode && browserPhase === 'ready';
  const browserFallback = browserLinuxMode && (browserPhase === 'unsupported' || browserPhase === 'failed');
  const browserActive = browserLinuxMode && ['starting', 'ready', 'stopping'].includes(browserPhase);
  const [linuxActive, setLinuxActive] = useState(false);
  const [linuxClosing, setLinuxClosing] = useState(false);
  const linuxEditQueue = useRef<((changes: LinuxChange[]) => void) | null>(null);
  const [linuxPort, setLinuxPort] = useState<{ url: string; number: number } | null>(null);
  const [terminalCommand, setTerminalCommand] = useState('');
  const [terminalCwd, setTerminalCwd] = useState('');
  const [gravitySetup, setGravitySetup] = useState<GravitySetup | null>(null);
  const [gravityError, setGravityError] = useState<MessageKey | null>(null);
  const [transcript, setTranscript] = useState<(TerminalEntry & { id: number })[]>([]);
  const [runningCommand, setRunningCommand] = useState('');
  const terminalBody = useRef<HTMLDivElement>(null);
  const terminalInput = useRef<HTMLInputElement>(null);
  const nextTerminalId = useRef(0);
  const [pendingDelete, setPendingDelete] = useState<WorkspaceNode | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [previewError, setPreviewError] = useState<MessageKey | null>(null);
  const [remaining, setRemaining] = useState(0);
  const [budget, setBudget] = useState<PlaygroundBudget | null>(null);
  const [budgetStatus, setBudgetStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [budgetRefresh, refreshBudget] = useState(0);
  const refreshLinuxBudget = useCallback(() => refreshBudget((version) => version + 1), []);
  const workspaceLocked = !!session || !projectLoaded || busy || linuxClosing || (browserActive && !browserReady);
  const htmlPreview = preview?.source === 'html' ? preview : null;
  const activeFile = openFiles?.length ? workspace.files.find(file => file.name === workspace.entry) : undefined;
  const collaboration = useFileCollaboration(session, async (commit, before) => {
    if (!session || !browserReady) return false;
    if (!await backup.adoptCollaboration(session.path, commit.revision, commit.content, commit.outsideHash)) return false;
    const current = workspaceRef.current;
    const local = current.files.find(file => file.name === session.path);
    if (!local || (local.content !== before && local.content !== commit.content)) return false;
    if (local.content !== commit.content) {
      updateWorkspace({...current, files: current.files.map(file =>
        file.name === session.path ? {...file, content: commit.content} : file)},
      false, {kind: 'write', path: session.path, before: local.content, content: commit.content});
    }
    return true;
  });
  const canJoin = !!(collaborationEnvironment && activeFile && backup.cloud && browserReady &&
    ['saved', 'partial'].includes(backup.status) && collaborationTextFits(activeFile.content));
  const canLeave = ['ready', 'conflict', 'limit', 'offline'].includes(collaboration.phase);
  function toggleCollaboration() {
    if (session) {
      if (!canLeave) return;
      if (collaboration.phase !== 'ready') collaboration.download();
      backup.endCollaboration(collaboration.phase !== 'ready');
      setSession(null);
      if (collaboration.phase === 'ready') browserProject.current?.capture();
    } else if (canJoin && activeFile && collaborationEnvironment && backup.startCollaboration()) {
      setSession({projectId, owner: backup.owner, path: activeFile.name, content: activeFile.content, environment: collaborationEnvironment});
    }
  }
  const canRun = activeFile && runnableKind(activeFile.name);
  const candidate = useMemo(() => (spriteAvailable || checkingServer) && (activeFile || selectedFolder !== null)
    ? reactProjectRoot(workspace, selectedFolder) : null, [spriteAvailable, checkingServer, workspace, selectedFolder, activeFile]);
  const projectRoot = spriteAvailable ? candidate : null;
  const checkingProject = checkingServer && candidate !== null;
  const projectBuild = !preview && !linuxPort ? projectPreview.build : undefined;
  const refreshing = projectBuild?.root === projectRoot;
  const showPublicNotice = canRun === 'html' && !preview && projectRoot === null && !checkingProject;
  const runBlocked = workspaceLocked || linuxActive || browserRunning || (browserLinuxMode && browserSyncBlocked) ||
    (accountPersistence && backup.owner !== spriteOwner) || backup.status === 'conflict';
  const runInBrowser = browserLinuxMode && (canRun === 'node' || canRun === 'python');
  const npmRun = canRun === 'node' && workspace.files.some(({ name }) =>
    leafName(name) === 'package-lock.json' && (!parentPath(name) || includesPath(parentPath(name), workspace.entry)));
  const target: WorkspaceNode | null = selectedFolder !== null
    ? selectedFolder ? { path: selectedFolder, kind: 'folder' } : null
    : activeFile ? { path: activeFile.name, kind: 'file' } : null;
  const currentFolder = selectedFolder ?? parentPath(activeFile?.name ?? '');
  const filePaths = useMemo(() => workspace.files.map(({ name }) => name), [workspace.files]);
  const encoder = new TextEncoder();
  const bytes = workspace.files.reduce((total, file) => total + encoder.encode(file.content).length, 0);
  const tooLarge = bytes > MAX_CODE_BYTES;
  const budgetBlocked = budget !== null && (
    !budget.enabled ||
    budget.remainingSeconds < (canRun === 'html' ? PREVIEW_MS : WORKSPACE_MS) / 1_000 ||
    (budget.active && !preview)
  );

  useEffect(() => {
    const controller = new AbortController();
    let local = DEFAULT_WORKSPACE;
    const resumeCloudLinux = linuxPreviewEnabled && !!lastLinuxSession(projectId);
    const draft = catalog?.owner ? null : cached<Workspace & { expires?: number }>(DRAFT);
    if (draft && (draft.expires === undefined || draft.expires > Date.now())) {
      const restored = parseWorkspaceDraft(draft); // Drafts can be edited even above the run limit.
      if (restored) {
        persistentBrowserDraft.current = draft.expires === undefined;
        local = restored;
      }
    } else if (!catalog?.owner && projectId === FIRST_PROJECT) {
      cache(DRAFT, null);
      const legacy = cached<{ code: string; expires: number }>(LEGACY_DRAFT);
      const restored = legacy && legacy.expires > Date.now() ? parseRunInput({ mode: 'javascript', code: legacy.code }) : null;
      if (restored?.mode === 'files' && legacy) {
        const migrated = { files: restored.files, entry: restored.entry, folders: [] };
        local = migrated;
        cache(DRAFT, { ...migrated, expires: legacy.expires });
      }
      cache(LEGACY_DRAFT, null);
    }
    const boot = (restored: Workspace) => {
      if (controller.signal.aborted) return;
      setOpenFiles(undefined);
      setWorkspace(restored);
      setProjectLoaded(true);
      if (resumeCloudLinux) { setLinuxMode(true); setLinuxActive(true); }
      const active = cached<Preview>(ACTIVE);
      const resumePreview = active?.kind === 'preview' && isSandboxPreviewUrl(active.previewUrl) &&
        Date.parse(active.expiresAt) > Date.now();
      if (browserLinuxEnabled && !resumeCloudLinux) {
        // Seed the shared Linux mount only after loading the project.
        setBrowserLinuxMode(true);
      }
      if (resumePreview) {
        setPreview(active);
      } else cache(ACTIVE, null);
    };
    if (accountPersistence) void loadAccountProject(local, controller.signal).then(boot).catch(() => {
      if (!controller.signal.aborted) setLoadFailed(true);
    });
    else boot(local);
    return () => controller.abort();
  }, [accountPersistence, browserLinuxEnabled, linuxPreviewEnabled, loadAccountProject, projectId, DRAFT, ACTIVE, catalog?.owner]);

  // Tab selection is local to this browser tab and account. It is never
  // inferred from the complete file list or included in a filesystem sync.
  const tabsKey = projectKey('gareev-workspace-tabs-v1:' + (backup.owner || 'local'), projectId);
  useEffect(() => {
    if (!projectLoaded || openFiles) return;
    const {paths, active} = restoreTabs(cached(tabsKey), workspace);
    setOpenFiles(paths);
    if (active && active !== workspace.entry) setWorkspace({...workspace, entry: active});
  }, [projectLoaded, openFiles, tabsKey, workspace]);

  useEffect(() => {
    if (openFiles) cache(tabsKey, {paths: openFiles, active: openFiles.length ? workspace.entry : ''});
  }, [openFiles, tabsKey, workspace.entry]);

  useEffect(() => {
    if (!preview) return;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((Date.parse(preview.expiresAt) - Date.now()) / 1000));
      setRemaining(seconds);
      if (seconds === 0) {
        setPreview(null);
        cache(ACTIVE, null);
        setPreviewError('previewExpired');
        showProjectTerminal();
      }
    };
    tick();
    const timer = window.setInterval(tick, 1_000);
    return () => window.clearInterval(timer);
  }, [preview, showProjectTerminal, ACTIVE]);

  useEffect(() => {
    const controller = new AbortController();
    let running = false;
    async function loadBudget() {
      if (running || document.visibilityState === 'hidden') return;
      running = true;
      try {
        const response = await fetch('/api/playground', { signal: controller.signal });
        if (!response.ok) throw new Error();
        const next: PlaygroundBudget = await response.json();
        if (!controller.signal.aborted) {
          setBudget(next);
          setBudgetStatus('ready');
        }
      } catch {
        if (!controller.signal.aborted) {
          setBudget(null);
          setBudgetStatus('unavailable');
        }
      } finally {
        running = false;
      }
    }
    void loadBudget();
    const timer = window.setInterval(loadBudget, 15_000);
    document.addEventListener('visibilitychange', loadBudget);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', loadBudget);
    };
  }, [budgetRefresh]);

  useEffect(() => {
    const body = terminalBody.current;
    if (body) body.scrollTop = body.scrollHeight;
  }, [mobilePane, transcript, runningCommand, previewError]);

  function appendTerminal(entry: TerminalEntry) {
    const id = nextTerminalId.current++;
    setTranscript((history) => [...history.slice(-(MAX_TERMINAL_ENTRIES - 1)), { id, ...entry }]);
  }

  function clearTerminal() {
    setTranscript([]);
    setPreviewError(null);
  }

  function updateWorkspace(next: Workspace, fromLinux = false, projectEdit?: ProjectEdit) {
    if (openFiles?.length && (fromLinux || projectEdit?.kind === 'rename' || projectEdit?.kind === 'remove')) {
      const {paths, active} = reconcileTabs(openFiles, workspaceRef.current.entry, next, projectEdit);
      if (paths.length !== openFiles.length || paths.some((path, index) => path !== openFiles[index])) {
        setOpenFiles(paths);
        if (!paths.length && mobilePane === 'editor') setMobilePane('files');
      }
      if (active && active !== next.entry) next = {...next, entry: active};
    }
    if (!fromLinux && browserReady && projectEdit) {
      backup.markDirty();
      browserProject.current?.edit(projectEdit, next);
    }
    workspaceRef.current = next;
    if (!fromLinux && linuxActive) linuxEditQueue.current?.(workspaceChanges(workspace, next));
    if (terminalCwd && !next.folders.includes(terminalCwd)) setTerminalCwd('');
    setWorkspace(next);
    if (browserLinuxMode) persistentBrowserDraft.current = true;
    if (backup.cloud) {
      // An active worker sends atomic snapshots from the same filesystem the
      // terminal uses. Don't race it with a text-only autosave.
      if ((!browserLinuxMode || browserFallback) && !backup.archive) backup.save({workspace: next, archive: null, limited: false});
      else if ((!browserLinuxMode || browserFallback) && backup.archive && !fromLinux) {
        backup.restoreFailed();
        // Keep any fallback recovery copy out of the guest's project list.
        return cache(catalog?.owner ? DRAFT + ':recovery:' + catalog.owner : DRAFT, next);
      }
      return true;
    }
    if (catalog) {
      const stored = cache(DRAFT, {...next, modified: new Date().toISOString()});
      setLocalSaveFailed(!stored);
      return stored;
    }
    return cache(DRAFT, persistentBrowserDraft.current ? next : { ...next, expires: Date.now() + DRAFT_TTL });
  }

  function setFolderOpen(path: string, open: boolean) {
    setCollapsed((previous) => open ? previous.filter((folder) => folder !== path)
      : previous.includes(path) ? previous : [...previous, path]);
  }

  function reveal(path: string) {
    setCollapsed((previous) => previous.filter((folder) => !includesPath(folder, path)));
  }

  function cancelNameAction() {
    setNameAction(null);
    setFileError(null);
  }

  function startNameAction(action: NameAction) {
    setNameAction(action);
    setNewFileName(action.kind === 'rename' ? leafName(action.node.path) : '');
    setFileError(null);
  }

  function submitName(event: FormEvent) {
    event.preventDefault();
    if (!nameAction || workspaceLocked) return;
    const name = newFileName.trim();
    const result = nameAction.kind === 'rename'
      ? relocateWorkspaceNode(workspace, nameAction.node, parentPath(nameAction.node.path), name)
      : createWorkspaceNode(workspace, nameAction.parent, name, nameAction.kind);
    if ('error' in result) return setFileError(result.error);

    const kind = nameAction.kind === 'rename' ? nameAction.node.kind : nameAction.kind;
    if (nameAction.kind === 'file') {
      openTab(result.path);
      setMobilePane('editor');
    }
    updateWorkspace(result.workspace, false, nameAction.kind === 'rename'
      ? structuralEdit(workspace, nameAction.node, result.path)
      : nameAction.kind === 'folder' ? {kind: 'mkdir', path: result.path}
        : {kind: 'write', path: result.path, before: null, content: ''});
    setSelectedFolder(kind === 'folder' ? result.path : null);
    if (nameAction.kind === 'rename' && nameAction.node.kind === 'folder') {
      const oldPath = nameAction.node.path;
      setCollapsed((previous) => previous.filter((folder) => !includesPath(oldPath, folder)));
    }
    reveal(result.path);
    cancelNameAction();
  }

  function openNewFile() {
    if (workspaceLocked) return;
    setMobilePane('files');
    startNameAction({kind: 'file', parent: currentFolder});
  }

  function moveWorkspaceNode(node: WorkspaceNode, parent: string) {
    if (workspaceLocked) return 'invalidDestination' as const;
    const result = relocateWorkspaceNode(workspace, node, parent, leafName(node.path));
    if ('error' in result) return result.error;
    updateWorkspace(result.workspace, false, structuralEdit(workspace, node, result.path));
    setSelectedFolder(node.kind === 'folder' ? result.path : null);
    if (node.kind === 'folder') {
      setCollapsed((previous) => previous.filter((folder) => !includesPath(node.path, folder)));
    }
    reveal(result.path);
    cancelNameAction();
  }

  function applyMove() {
    if (!moveNode || workspaceLocked) return;
    const problem = moveWorkspaceNode(moveNode, destination);
    if (problem) return setMoveError(problem);
    setMoveNode(null);
  }

  const explorerDrag = useWorkspaceDrag({
    disabled: workspaceLocked || mobilePane === 'terminal',
    collapsed,
    canMove: (node, parent) => !('error' in relocateWorkspaceNode(workspace, node, parent, leafName(node.path))),
    onMove: moveWorkspaceNode,
    onExpand: setFolderOpen,
  });

  function confirmDelete() {
    if (!pendingDelete || workspaceLocked) return;
    updateWorkspace(removeWorkspaceNode(workspace, pendingDelete), false, structuralEdit(workspace, pendingDelete));
    if (pendingDelete.kind === 'folder') {
      setCollapsed((previous) => previous.filter((folder) => !includesPath(pendingDelete.path, folder)));
      setSelectedFolder(parentPath(pendingDelete.path));
    }
    setPendingDelete(null);
  }

  async function run(event?: FormEvent) {
    event?.preventDefault();
    if (checkingProject || projectBuild?.loading) return;
    if (projectRoot !== null) {
      if (runBlocked || linuxPort || preview) return;
      setMobilePane('preview');
      void projectPreview.run(workspaceRef.current, projectRoot);
      return;
    }
    if (runInBrowser) {
      if (!browserReady || browserRunning || workspaceLocked || preview) return;
      showProjectTerminal();
      browserProject.current?.run(workspaceRef.current.entry);
      return;
    }
    if (workspaceLocked || linuxActive || preview || gravitySetup || budgetBlocked || (!canRun || tooLarge)) return;
    setBusy(true);
    if (canRun !== 'html') showProjectTerminal();
    setPreviewError(null);
    let logs = '';
    try {
      const response = await playgroundFetch('/api/playground', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'files', entry: workspace.entry, files: workspace.files,
          ...(workspace.folders.length ? { folders: workspace.folders } : {}) }),
      });
      const data = await response.json();
      if (!response.ok) {
        logs = typeof data.logs === 'string' ? data.logs : '';
        throw new Error(response.status === 401 ? 'Unauthorized' : data.error ?? 'Run failed.');
      }
      if (data.kind === 'preview') {
        if (!isSandboxPreviewUrl(data.previewUrl)) throw new Error('Preview is unavailable.');
        cache(ACTIVE, data);
        setPreview(data);
        setMobilePane('preview');
      } else {
        appendTerminal({ script: { ...data, entry: workspace.entry } });
      }
    } catch (issue) {
      const message = issue instanceof Error ? issue.message : '';
      appendTerminal({ logs, error: { runError: message } });
      showProjectTerminal();
    } finally {
      setBusy(false);
      refreshBudget((version) => version + 1);
    }
  }

  async function runTerminal(event: FormEvent) {
    event.preventDefault();
    const line = terminalCommand.trim();
    if (!line || workspaceLocked || preview) return;
    const cwd = terminalCwd;
    const command = parseTerminalCommand(line);
    const prompt = `/${cwd} $ ${line}`;
    const commandError = (key: MessageKey, params?: Record<string, string | number>) =>
      appendTerminal({ command: prompt, error: { key, params } });
    if (line === 'clear') {
      clearTerminal();
      setTerminalCommand('');
      return;
    }
    if (line === 'cd' || line.startsWith('cd ')) {
      const directory = resolveTerminalDirectory(cwd, line.slice(2).trim(), workspace.folders);
      if (directory === null) return commandError('terminalFolderMissing');
      appendTerminal({ command: prompt });
      setTerminalCwd(directory);
      setTerminalCommand('');
      return;
    }
    if (!command) return commandError('terminalUnsupported');
    if (command.kind === 'create') {
      setGravityError(null);
      setGravitySetup({ ...GRAVITY_DEFAULTS, folder: command.folder });
      return;
    }
    if (terminalBudgetBlocked) return commandError('terminalBudget');
    await executeTerminal(line, command);
  }

  const terminalBudgetBlocked = budget && (!budget.enabled || budget.active ||
    budget.remainingSeconds < TERMINAL_RESERVE_MS / 1_000);

  async function submitGravitySetup(event: FormEvent) {
    event.preventDefault();
    if (!gravitySetup || workspaceLocked || preview) return;
    const folder = gravitySetup.folder.trim();
    if (!isGravityFolder(folder)) return setGravityError('gravityInvalidFolder');
    if (!terminalCanCreate(workspace, terminalCwd, folder)) return setGravityError('gravityFolderExists');
    if (terminalBudgetBlocked) return setGravityError('terminalBudget');
    const options = {
      ...gravitySetup, folder, styles: gravitySetup.frontend && gravitySetup.styles, react: gravitySetup.frontend && gravitySetup.react,
    };
    setGravitySetup(null);
    setGravityError(null);
    await executeTerminal(terminalCommand.trim(), { kind: 'create', folder }, options);
  }

  async function executeTerminal(line: string, command: TerminalCommand, setup?: GravitySetup) {
    const cwd = terminalCwd;
    const prompt = `/${cwd} $ ${line}`;

    setRunningCommand(prompt);
    setTerminalCommand('');
    setBusy(true);
    let logs = '';
    try {
      const manifests = command.kind === 'install' ? TERMINAL_MANIFESTS.flatMap((name) => {
        const file = workspace.files.find((item) => item.name === joinPath(cwd, name));
        return file ? [{ name, content: file.content }] : [];
      }) : [];
      const res = await playgroundFetch('/api/playground', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'npm', command: line, manifests, ...(setup ? { setup } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) {
        logs = typeof data.logs === 'string' ? data.logs : '';
        throw new Error(res.status === 401 ? 'Unauthorized' : data.error ?? '');
      }
      if (data.kind !== 'terminal' || typeof data.exitCode !== 'number') throw new Error();
      logs = typeof data.output === 'string' ? data.output : '';
      if (data.exitCode !== 0) {
        return appendTerminal({ command: prompt, logs, error: { key: 'terminalExit', params: { code: data.exitCode } } });
      }
      const next = applyTerminalChanges(workspace, cwd, command, data.changes);
      if (!next) return appendTerminal({ command: prompt, logs, error: { key: 'terminalExportFailed' } });
      updateWorkspace(next);
      if (command.kind === 'create') {
        openTab(next.entry);
        setTerminalCwd(joinPath(cwd, command.folder));
        setSelectedFolder(null);
        reveal(next.entry);
      }
      appendTerminal({ command: prompt, logs });
    } catch (issue) {
      appendTerminal({ command: prompt, logs, error: { runError: issue instanceof Error ? issue.message : '' } });
    } finally {
      setBusy(false);
      setRunningCommand('');
      refreshBudget((version) => version + 1);
    }
  }

  async function stop() {
    if (!preview || busy) return;
    setBusy(true);
    setPreviewError(null);
    try {
      const response = await playgroundFetch(`/api/playground?runId=${encodeURIComponent(preview.runId)}`, { method: 'DELETE' });
      if (response.status === 401) {
        setPreviewError('signInToRun');
        showProjectTerminal();
        return;
      }
      if (!response.ok && response.status !== 404) throw new Error();
      setPreview(null);
      cache(ACTIVE, null);
      setMobilePane('editor');
    } catch {
      setPreviewError('stopFailed');
      showProjectTerminal();
    } finally {
      setBusy(false);
      refreshBudget((version) => version + 1);
    }
  }

  const runDisabled = projectRoot !== null ? runBlocked || !!linuxPort || !!projectBuild?.loading
    : checkingProject || !!projectBuild?.loading || (runInBrowser ? !browserReady || browserRunning || workspaceLocked || !!preview : workspaceLocked || linuxActive || !!gravitySetup || budgetBlocked || tooLarge || !canRun);
  const runLabel = projectRoot !== null
    ? msg(refreshing ? 'projectRefresh' : 'projectRun', {name: projectRoot || msg('title')})
    : canRun ? msg('runFile', { name: activeFile.name }) : msg(activeFile ? 'notRunnable' : 'runUnselected');
  const runtime = budget ? msg('runtime', {
    hours: Math.floor(budget.remainingSeconds / 3600),
    minutes: String(Math.floor(budget.remainingSeconds % 3600 / 60)).padStart(2, '0'),
    seconds: String(budget.remainingSeconds % 60).padStart(2, '0'),
  }) : msg('sharedRuntimeShort');
  const runtimePercent = budget && budget.totalSeconds > 0
    ? Math.min(100, Math.max(0, 100 * budget.remainingSeconds / budget.totalSeconds)) : 0;
  const budgetTone = !budget || budget.remainingSeconds >= 2 * 3600 ? 'success'
    : budget.remainingSeconds >= 3600 ? 'warning' : 'danger';
  const previewExpired = preview ? `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` : null;
  const canViewPreview = !!(htmlPreview || linuxPort || projectBuild);
  const visibleMobilePane = mobilePane === 'preview' && !canViewPreview
    ? activeFile ? 'editor' : 'files' : mobilePane;
  const showingTerminal = visibleMobilePane === 'terminal';
  const serverVisible = showingTerminal && spriteAvailable && terminalTarget === 'server';
  const showServerBudget = !showingTerminal && !preview && projectRoot !== null;
  const recordCodeEdit = useTypingNavigation(visibleMobilePane === 'editor' && !!activeFile);
  const language = !activeFile ? msg('noFile') : /\.tsx$/i.test(activeFile.name) ? 'TypeScript'
    : /\.jsx$/i.test(activeFile.name) ? 'JavaScript' : !canRun ? msg('plainText') : canRun === 'python' ? 'Python' : canRun === 'html' ? 'HTML'
    : /\.[cm]?ts$/i.test(activeFile.name) ? 'TypeScript' : 'JavaScript';

  function openTab(name: string) {
    if (name) setOpenFiles(paths => paths?.includes(name) ? paths : [...(paths ?? []), name]);
  }

  // Navigation alone must not enqueue project saves or Linux filesystem edits.
  function selectEntry(name: string) {
    if (workspaceRef.current.entry === name) return;
    const next = {...workspaceRef.current, entry: name};
    workspaceRef.current = next;
    setWorkspace(next);
  }

  function keepTabs({paths, active}: EditorTabsState) {
    if (session || busy) return;
    setOpenFiles(paths);
    if (!active) {
      setSelectedFolder(null);
      if (mobilePane === 'editor') setMobilePane('files');
    } else if (active !== workspace.entry) {
      setSelectedFolder(null);
      reveal(active);
      selectEntry(active);
    }
  }

  function pickFile(name: string) {
    if (session || busy || !workspace.files.some((file) => file.name === name)) return;
    cancelNameAction();
    setSelectedFolder(null);
    reveal(name);
    openTab(name);
    selectEntry(name);
    setMobilePane('editor');
  }

  function updateFile(content: string) {
    if (!activeFile || workspaceLocked) return;
    recordCodeEdit();
    const current = workspaceRef.current;
    const before = current.files.find(file => file.name === activeFile.name)?.content;
    if (before === undefined || before === content) return;
    updateWorkspace({ ...current, files: current.files.map((file) =>
      file.name === activeFile.name ? { ...file, content } : file) }, false,
      {kind: 'write', path: activeFile.name, before, content});
  }

  const syncBlocked = runBlocked || (browserLinuxMode && !browserReady && !browserFallback) ||
    (!browserReady && !!backup.archive) || backup.status === 'partial';

  function importServerWorkspace(next: Workspace) {
    if (syncBlocked || workspaceRef.current !== workspace) return false;
    if (browserReady) {
      const project = browserProject.current;
      if (!project) return false;
      backup.markDirty();
      for (const edit of serverProjectEdits(workspace, next)) project.edit(edit, next);
    }
    return importLinuxWorkspace(next);
  }

  function importLinuxWorkspace(next: Workspace) {
    const current = workspaceRef.current;
    if (session && collaboration.text &&
      next.files.find(file => file.name === session.path)?.content !==
      current.files.find(file => file.name === session.path)?.content) {
      collaboration.terminalConflict();
    }
    const keepEntry = next.files.some((file) => file.name === workspaceRef.current.entry);
    const entry = keepEntry ? workspaceRef.current.entry : next.entry;
    const saved = updateWorkspace({ ...next, entry }, true);
    setSelectedFolder((folder) => folder && !next.folders.includes(folder) ? null : folder);
    if (!keepEntry) reveal(entry);
    return saved;
  }

  function renderBudget(titleId: string) {
    return (
      <div className={styles.budgetPopover} role="group" aria-labelledby={titleId}>
        <Text as="h2" id={titleId} className={styles.budgetText} variant="subheader-2">{msg('sharedRuntime')}</Text>
        {budgetStatus !== 'ready' && (
          <Text as="p" className={styles.budgetText} color="secondary">
            {msg(budgetStatus === 'loading' ? 'loadingBudget' : 'unavailableBudget')}
          </Text>
        )}
        {budget && <>
          <div className={styles.budgetMeter}>
            <div role="progressbar" aria-labelledby={titleId} aria-valuenow={Math.round(runtimePercent)}
              aria-valuetext={runtime} data-budget-tone={budgetTone} className={styles.budgetProgress}>
              <Progress size="m" value={runtimePercent} theme={budgetTone} text={runtime} />
            </div>
            <Text as="p" className={styles.budgetText} variant="caption-2" color="secondary">
              {msg('window', { hours: Math.round(budget.totalSeconds / 3600) })}
            </Text>
          </div>
          {(budget.active || !budget.enabled) && (
            <div className={styles.budgetStatuses}>
              {budget.active && <Label theme="info" size="xs">{msg('sandboxBusy')}</Label>}
              {!budget.enabled && <Label theme="warning" size="xs">{msg('cloudDisabled')}</Label>}
            </div>
          )}
        </>}
      </div>
    );
  }

  if (loadFailed) return <Alert theme="warning" title={msg('catalogLoadError')}
    actions={<Button href={PROJECTS_PATH}>{msg('catalogHeading')}</Button>} />;
  return (
    <div className={styles.shell} data-mobile-pane={visibleMobilePane}>
      <h1 className={styles.a11yHeading}>{msg('title')}</h1>
      <PageActionBar
        ariaLabel={msg('actions')}
        className={styles.pageBar}
        breadcrumbs={catalog && <ProjectNavigation {...catalog} locked={!!session || busy || linuxClosing || backup.status === 'saving'} />}
        maxItems={2}
        items={[{ label: msg('projects'), href: '/projects' }, { label: msg('title') }]}
      />
      {localSaveFailed && <Alert theme="danger" title={msg('catalogStorageFull')} />}
      <div className={styles.activity} data-project={showServerBudget}>
        <div className={styles.activityTools}>
          <SegmentedRadioGroup size="m" width={showServerBudget ? 'max' : 'auto'} aria-label={msg('mobilePanels')}
            value={visibleMobilePane === 'terminal' ? 'terminal' : 'files'}
            onUpdate={(value) => setMobilePane(value === 'terminal' ? 'terminal' : 'files')}
            options={[
              {value: 'files', content: msg('mobileFiles')},
              {value: 'terminal', content: msg('mobileTerminal')},
            ]} />
        </div>
        <div className={styles.toolbarActions}>
          {showServerBudget ?
            <div className={styles.projectBudget}>
              <ServerBudget key={spriteOwner} compact refreshKey={projectBuild?.result?.revision} />
            </div>
            : !serverVisible && <>
            <Popover trigger="click" placement="bottom-end" offset={8} content={renderBudget(budgetTitleId)}>
              <Button className={styles.desktopBudget} view="outlined" size="m" aria-label={msg('sharedRuntime')}>
                {msg('sharedRuntimeShort')}
              </Button>
            </Popover>
            <Popover trigger="click" placement="bottom-end" offset={8} open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}
              content={<div className={styles.mobileMenu}>
                {renderBudget(mobileBudgetTitleId)}
              </div>}>
              <Button className={styles.mobileMore} size="m" view="flat" aria-label={msg('moreOptions')}>
                <Button.Icon><Icon data={Ellipsis} size={18} /></Button.Icon>
              </Button>
            </Popover>
            {showPublicNotice && (
              <Text variant="caption-1" color="secondary" className={styles.htmlNotice}>{msg('htmlPublicNotice')}</Text>
            )}
          </>}
          {canViewPreview && visibleMobilePane !== 'preview' && <MobilePaneButton icon={Eye} label={msg('preview')}
            mobileOnly={!!projectBuild && !showingTerminal} onClick={() => setMobilePane('preview')} />}
          {preview ? (
            <Button className={styles.primaryAction} view="outlined" size="m" loading={busy} aria-label={msg('stopPreview')} onClick={() => void stop()}>
              <Button.Icon><Icon data={Square} size={16} /></Button.Icon>
              <span className={styles.desktopActionText}>{msg('stopPreview')}</span>
              <span className={styles.mobileActionText}>{msg('mobileStop')}</span>
            </Button>
          ) : (activeFile || projectRoot !== null) && !showingTerminal ? (
            <ActionTooltip title={runLabel} hotkey="mod+enter" description={projectRoot !== null ? msg('projectRunHint') : undefined}>
              <Button className={styles.primaryAction} view="action" size="m" aria-label={runLabel}
                disabled={runDisabled} loading={busy || !!projectBuild?.loading} onClick={() => void run()}>
                <Button.Icon><Icon data={refreshing ? ArrowRotateRight : PlayFill} size={16} /></Button.Icon>
                <span className={styles.desktopActionText}>{msg(refreshing ? 'spritePreviewRefresh' : projectRoot !== null ? 'projectRunButton' : 'run')}</span>
                <span className={styles.mobileActionText}>{msg(refreshing ? 'spritePreviewRefresh' : 'run')}</span>
              </Button>
            </ActionTooltip>
          ) : null}
        </div>
      </div>

      <div className={styles.workbench} data-view={showingTerminal ? 'terminal' : 'files'}
        data-expanded={!!projectBuild && expanded && !showingTerminal} data-targets={showingTerminal && spriteAvailable}>
        {showingTerminal && spriteAvailable && (
          <div className={styles.terminalTarget}>
            <Text variant="body-1">{msg('terminalTarget')}</Text>
            <SegmentedRadioGroup size="m" aria-label={msg('terminalTarget')} value={terminalTarget ?? 'project'}
              onUpdate={value => setTerminalTarget(value === 'server' ? 'server' : 'project')}
              options={[
                {value: 'project', content: msg(browserLinuxMode ? 'terminalBrowser' : 'terminalProject')},
                {value: 'server', content: msg('terminalServer')},
              ]} />
          </div>
        )}
        <aside className={styles.explorer} aria-label={msg('explorer')} hidden={showingTerminal}>
          <div className={styles.sideHeading}>
            <Text as="h2" variant="caption-2">{msg('explorer')}</Text>
            <div className={styles.fileActions}>
              <div className={styles.projectRoot} {...explorerDrag.root}>
                <ActionTooltip title={msg('projectRoot')}>
                  <Button size="m" view="flat" selected={selectedFolder === ''} disabled={busy}
                    aria-label={msg('projectRoot')} onClick={() => { cancelNameAction(); setSelectedFolder(''); }}>
                    <Button.Icon><Icon data={House} size={16} /></Button.Icon>
                  </Button>
                </ActionTooltip>
              </div>
              <TreeAction icon={FilePlus} label={msg('newFile')} disabled={workspaceLocked}
                action={openNewFile} />
              <TreeAction icon={FolderPlus} label={msg('newFolder')} disabled={workspaceLocked}
                action={() => startNameAction({ kind: 'folder', parent: currentFolder })} />
              {target && <>
                <TreeAction icon={Pencil} label={msg('renameNode')} disabled={workspaceLocked}
                  action={() => startNameAction({ kind: 'rename', node: target })} />
                <TreeAction icon={ArrowRight} label={msg('moveNode')} disabled={workspaceLocked}
                  action={() => { cancelNameAction(); setMoveError(null); setDestination(parentPath(target.path)); setMoveNode(target); }} />
                <TreeAction icon={TrashBin} label={msg('deleteNode')} disabled={workspaceLocked}
                  action={() => { cancelNameAction(); setPendingDelete(target); }} />
              </>}
            </div>
          </div>
          {currentFolder && <div className={styles.treeLocation}>
            <Text variant="caption-2" color="secondary" ellipsis title={currentFolder}>/{currentFolder}</Text>
          </div>}
          {nameAction && <form className={styles.createFile} onSubmit={submitName}>
            <TextInput key={nameAction.kind} autoFocus size="m"
              controlProps={{ maxLength: MAX_NAME_BYTES, 'aria-label': msg(nameAction.kind === 'rename' ? 'newName' : nameAction.kind === 'folder' ? 'folderName' : 'filename') }}
              placeholder={msg(nameAction.kind === 'rename' ? 'newName' : nameAction.kind === 'folder' ? 'folderName' : 'filename')}
              value={newFileName} disabled={workspaceLocked} onUpdate={(value) => { setNewFileName(value); setFileError(null); }}
              onKeyDown={(event) => { if (event.key === 'Escape') cancelNameAction(); }} />
            <Button type="submit" view="normal" size="m" disabled={workspaceLocked}>{msg(nameAction.kind === 'rename' ? 'saveName' : 'create')}</Button>
          </form>}
          {fileError && <div className={styles.fileError} role="alert"><Text color="danger" variant="caption-2">
            {msg(fileError, { count: fileError === 'tooManyFolders' ? MAX_FOLDERS : MAX_FILES })}</Text></div>}
          <WorkspaceTree paths={filePaths} folders={workspace.folders} selected={target?.path ?? ''} collapsed={collapsed}
            disabled={busy} label={msg('filesList')} dragRow={explorerDrag.row} onExpand={setFolderOpen} onPick={(node) => {
              cancelNameAction();
              if (node.kind === 'file') pickFile(node.path);
              else {
                setSelectedFolder(node.path);
                setFolderOpen(node.path, selectedFolder !== node.path || collapsed.includes(node.path));
              }
            }} />
          {!workspace.files.length && !workspace.folders.length && !nameAction &&
            <Text as="p" className={styles.sidebarNote} color="secondary" variant="caption-2">{msg('addFileHint')}</Text>}
        </aside>

        <TabProvider value={activeFile?.name ?? ''} onUpdate={pickFile}>
          <section className={styles.editArea} aria-label={msg('editor')} hidden={showingTerminal}>
            {visibleMobilePane === 'preview' && !projectBuild && <div className={styles.mobileFile}>
              <Button size="m" view="flat" aria-label={msg('mobileFiles')} onClick={() => setMobilePane('files')}>
                <Button.Icon><Icon data={ArrowLeft} size={16} /></Button.Icon>
              </Button>
              <Text variant="body-1">{msg('preview')}</Text>
            </div>}
            {showPublicNotice && <Text as="p" variant="caption-1" color="secondary" className={styles.mobileHtmlNotice}>
              {msg('htmlPublicNotice')}
            </Text>}
            {activeFile && openFiles && <EditorTabs paths={openFiles} active={activeFile.name} msg={msg}
              disabled={busy || !!session} onPick={pickFile} onBack={() => setMobilePane('files')}
              onClose={name => keepTabs(retainTabs(openFiles, activeFile.name, path => path !== name))}
              onCloseOthers={() => keepTabs({paths: [activeFile.name], active: activeFile.name})}
              onCloseAll={() => keepTabs({paths: [], active: ''})} />}
            <div className={styles.canvas} data-html-preview={canViewPreview}>
              {activeFile ? (
                <TabPanel value={activeFile.name} className={styles.editorPane}>
                  <CodeEditor name={activeFile.name} value={activeFile.content}
                    sharedText={session?.path === activeFile.name ? collaboration.text : null}
                    disabled={session ? !collaboration.text || collaboration.phase === 'conflict' || collaboration.phase === 'limit' : workspaceLocked} onChange={updateFile} onRun={() => void run()} />
                </TabPanel>
              ) : (
                <div className={styles.blank}>
                  <PlaceholderContainer size="s" direction="column" align="center" image={<Icon data={Code} size={24} />}
                    title={msg(workspace.files.length ? 'noFileOpen' : 'emptyWorkspace')}
                    description={msg(workspace.files.length ? 'noFileHint' : 'emptyWorkspaceHint')}
                    actions={[{ text: msg('newFile'), view: 'action', size: 'm', disabled: workspaceLocked, onClick: openNewFile }]} />
                </div>
              )}
              {projectBuild && <ProjectPreview build={projectBuild} workspace={workspace} msg={msg}
                expanded={expanded} toggle={() => setExpanded(value => !value)}
                edit={() => setMobilePane(activeFile ? 'editor' : 'files')}
                close={() => {
                  projectPreview.close();
                  setExpanded(false);
                  setMobilePane(activeFile ? 'editor' : 'files');
                }} />}
              {htmlPreview && (
                <section className={styles.htmlPreview} aria-label={msg('htmlPreview')}>
                  <div className={styles.htmlPreviewHeader}>
                    <Text as="h2" variant="caption-2">{msg('htmlPreview')}</Text>
                    <div className={styles.htmlPreviewActions}>
                      <Text variant="caption-1" color="secondary">{msg('sandboxExpires', { time: previewExpired ?? '' })}</Text>
                      <Button size="m" view="flat" href={htmlPreview.previewUrl} target="_blank" rel="noopener noreferrer">
                        {msg('openHtmlPreview')} <Icon data={ArrowUpRightFromSquare} size={12} />
                      </Button>
                    </div>
                  </div>
                  <iframe className={styles.preview} sandbox="allow-scripts allow-same-origin" title={msg('htmlPreview')}
                    src={htmlPreview.previewUrl} referrerPolicy="no-referrer" />
                </section>
              )}
              {linuxPort && (
                <section className={styles.htmlPreview} aria-label={msg('linuxDevPreview')}>
                  <div className={styles.htmlPreviewHeader}>
                    <Text as="h2" variant="caption-2">{msg('linuxDevPreview')} · {linuxPort.number}</Text>
                    <Button size="m" view="flat" href={linuxPort.url} target="_blank" rel="noopener noreferrer">
                      {msg('open')} <Icon data={ArrowUpRightFromSquare} size={12} />
                    </Button>
                  </div>
                  <iframe className={styles.preview} sandbox="allow-scripts allow-same-origin"
                    title={msg('linuxDevPreview')} src={linuxPort.url} referrerPolicy="no-referrer" />
                </section>
              )}
            </div>
          </section>
        </TabProvider>

        {spriteAvailable && terminalTarget && (
          <section className={styles.spritePanel} aria-label={msg('serverTerminal')} hidden={!serverVisible}>
            <SpriteTerminal key={spriteOwner + ":" + projectId} projectId={projectId} msg={msg} visible={serverVisible}
              project={{workspace, blocked: syncBlocked, apply: importServerWorkspace}} />
          </section>
        )}
        <section id="playground-terminal" className={styles.terminalPanel} aria-label={msg('terminal')}
          aria-busy={busy} data-browser-active={browserActive} hidden={!showingTerminal || serverVisible}>
          <div className={styles.terminalHead}>
            <Text as="h2" variant="caption-2">{msg('terminal')}</Text>
            <div className={styles.terminalActions}>
              {browserLinuxEnabled && !linuxMode && !browserActive &&
                <Button view={browserFallback ? 'outlined' : 'flat'} size="m" disabled={!!session || busy || !!preview || !!gravitySetup || linuxActive}
                  onClick={() => setBrowserLinuxMode(value => !value)}>
                  {msg(browserFallback ? 'browserLinuxFallback' : browserLinuxMode ? 'linuxQuick' : 'browserLinux')}
                </Button>}
              {linuxPreviewEnabled && !browserLinuxMode && <Button view="flat" size="m" disabled={!!session || busy || !!preview || !!gravitySetup || linuxActive}
                onClick={() => setLinuxMode((value) => !value)}>{msg(linuxMode ? 'linuxQuick' : 'linuxTerminal')}</Button>}
              {preview && !htmlPreview && <Button href={preview.previewUrl} target="_blank" rel="noopener noreferrer" view="flat" size="m">
                {msg('open')} <Icon data={ArrowUpRightFromSquare} size={12} />
              </Button>}
              {!linuxMode && !browserLinuxMode && <Button view="flat" size="m" disabled={busy || (!transcript.length && !previewError)}
                onClick={clearTerminal}>{msg('clear')}</Button>}
            </div>
          </div>
          {browserLinuxMode ? <BrowserLinuxTerminal msg={msg} workspace={workspace}
            cloudBackup={backup.cloud} archive={backup.archive} onRestoreError={backup.restoreFailed}
            onBackup={(project) => {
              const entry = workspaceRef.current.entry;
              backup.save({...project, workspace: {...project.workspace,
                entry: project.workspace.files.some(file => file.name === entry) ? entry : project.workspace.entry}});
            }}
            onSync={importLinuxWorkspace} onSyncBlocked={setBrowserSyncBlocked} onPhase={setBrowserPhase} onRunning={setBrowserRunning} projectControl={browserProject} /> : linuxMode ? (
            <LinuxTerminal projectId={projectId} workspace={workspace} published={!!linuxPort} blocked={!!(terminalBudgetBlocked || preview || busy || tooLarge)}
              msg={msg} onActive={setLinuxActive} onClosing={setLinuxClosing} editQueue={linuxEditQueue} onSync={importLinuxWorkspace} onPort={setLinuxPort} onBudget={refreshLinuxBudget} />
          ) : gravitySetup ? (
            <GravitySetupForm setup={gravitySetup} error={gravityError ? msg(gravityError) : undefined} msg={msg}
              onUpdate={(next) => { setGravitySetup(next); setGravityError(null); }}
              onCancel={() => {
                setGravitySetup(null);
                setGravityError(null);
                requestAnimationFrame(() => terminalInput.current?.focus());
              }}
              onSubmit={submitGravitySetup} />
          ) : <>
            <div ref={terminalBody} className={styles.terminalBody} role="log" aria-label={msg('terminalHistory')}>
              {!transcript.length && !preview && !busy && !previewError &&
                <Text as="p" color="secondary" variant="body-1">{msg('terminalHelp')}</Text>}
              {transcript.map(({ id, command, logs, error, script }) => (
                <div className={styles.terminalEntry} key={id}>
                  {command && <pre>{command}</pre>}
                  {logs && <pre>{logs}</pre>}
                  {script && <>
                    {typeof script.installLogs === 'string' && <>
                      <Text as="p" variant="caption-2">{msg('dependenciesInstalled')}</Text>
                      {script.installLogs && <pre>{script.installLogs}</pre>}
                      <Text as="p" variant="caption-2">{msg('scriptOutput')}</Text>
                  </>}
                  <Label size="xs" theme={script.exitCode === 0 ? 'success' : 'danger'}>{msg('exitCode', { name: script.entry, code: script.exitCode })}</Label>
                  <pre>{script.output || msg('noOutput')}</pre>
                </>}
                {error && <Alert theme="danger" message={'key' in error ? msg(error.key, error.params) : translateRunError(t, error.runError)} />}
              </div>
            ))}
            {runningCommand && <pre>{runningCommand}</pre>}
            {busy && !preview && <span role="status" className={styles.running}><Spin size="xs" /> {
              msg(runningCommand ? 'terminalRunning' : npmRun ? 'installingAndRunning' : 'starting')
            }</span>}
            {previewError && <Alert theme="danger" message={msg(previewError)} />}
            {preview && <Label size="xs" theme="success">{msg('expires', { time: previewExpired ?? '' })}</Label>}
          </div>
          <form className={styles.terminalForm} onSubmit={runTerminal}>
            <code>/{terminalCwd} $</code>
            <TextInput size="m" controlRef={terminalInput} value={terminalCommand} onUpdate={setTerminalCommand}
              disabled={!projectLoaded || busy || !!preview} placeholder="npm create @gravity-ui" autoComplete="off"
              controlProps={{ maxLength: 320, 'aria-label': msg('terminalCommand') }} />
            <Button size="m" type="submit" view="action" disabled={!projectLoaded || busy || !!preview || !terminalCommand.trim()}>{msg('run')}</Button>
          </form>
          </>}
        </section>
      </div>

      {!serverVisible && <footer className={styles.statusbar} data-size-limit={tooLarge} aria-label={msg('workspaceStatus')}>
        <div>
          <Label theme={['offline', 'partial', 'conflict'].includes(backup.status) ? 'warning' : 'utility'} size="2xs">
            <span aria-live={accountPersistence ? "polite" : undefined}>{msg(session && collaboration.phase !== 'ready' ? 'draft' : {
              local: 'draft', loading: 'projectLoading', saving: 'projectSaving', saved: 'projectSaved',
              offline: 'projectOffline', partial: 'projectPartial', conflict: 'projectConflict',
            }[backup.status] as MessageKey)}</span>
          </Label>
          {tooLarge && <span role="alert"><Text color="danger">{msg('sizeLimit')}</Text></span>}
          {collaborationEnvironment && (session || canJoin) && <Button view="outlined" size="m"
            disabled={!!session && !canLeave} onClick={toggleCollaboration}>
            {msg(!session ? 'collabJoin' : collaboration.phase === 'ready' ? 'collabLeave' :
              ['conflict', 'offline', 'limit'].includes(collaboration.phase) ? 'collabRecover' : 'collabLeave')}
          </Button>}
          {session && <Text variant="caption-2" role="status">{msg({
            joining: 'collabJoining', ready: collaboration.socketReady ? 'collabReady' : 'collabSocket', saving: 'projectSaving',
            offline: 'collabOffline', conflict: 'collabConflict', limit: 'collabLimit',
          }[collaboration.phase] as MessageKey)}</Text>}
          {activeFile && <Button view="flat" size="m" aria-label={msg('deleteActive')}
            disabled={workspaceLocked} onClick={() => setPendingDelete({ path: activeFile.name, kind: 'file' })}><Icon data={TrashBin} size={13} /></Button>}
        </div>
        <div>{activeFile && <><Text variant="caption-2">{language}</Text><Text variant="caption-2">UTF-8</Text><Text variant="caption-2">{canRun || projectRoot !== null ? msg('runShortcut') : ''}</Text></>}</div>
      </footer>}
      <Dialog open={!!pendingDelete} onOpenChange={(nextOpen) => { if (!nextOpen) setPendingDelete(null); }} maxWidth="s" fullWidth initialFocus="cancel">
        <Dialog.Header caption={msg(pendingDelete?.kind === 'folder' ? 'deleteFolderQuestion' : 'deleteQuestion')} />
        <Dialog.Body>{msg(pendingDelete?.kind === 'folder' ? 'deleteFolderPrompt' : 'deletePrompt', { name: pendingDelete?.path ?? '' })}</Dialog.Body>
        <Dialog.Footer propsButtonApply={{size: 'm'}} propsButtonCancel={{size: 'm'}} preset="danger" textButtonApply={msg('delete')} textButtonCancel={msg('cancel')}
          onClickButtonApply={confirmDelete} onClickButtonCancel={() => setPendingDelete(null)} />
      </Dialog>
      <Dialog open={!!moveNode} onOpenChange={(nextOpen) => { if (!nextOpen) setMoveNode(null); }} maxWidth="s" fullWidth>
        <Dialog.Header caption={msg('moveNode')} />
        <Dialog.Body>
          <div className={styles.moveForm}>
            <Text>{moveNode?.path}</Text>
            <Select size="m" width="max" label={msg('destination')} aria-label={msg('destination')}
              value={[destination || '/']} onUpdate={([value]) => { setDestination(value === '/' ? '' : value); setMoveError(null); }}
              options={[{ value: '/', content: msg('projectRoot') },
                ...workspace.folders.filter((folder) => moveNode?.kind !== 'folder' || !includesPath(moveNode.path, folder))
                  .map((folder) => ({ value: folder, content: '/' + folder }))]} />
            {moveError && <Text color="danger" role="alert">{msg(moveError)}</Text>}
          </div>
        </Dialog.Body>
        <Dialog.Footer propsButtonApply={{size: 'm'}} propsButtonCancel={{size: 'm'}} textButtonApply={msg('move')} textButtonCancel={msg('cancel')}
          onClickButtonApply={applyMove} onClickButtonCancel={() => setMoveNode(null)} />
      </Dialog>
    </div>
  );
}

function MobilePaneButton({ icon, label, onClick, mobileOnly }: {
  mobileOnly?: boolean;
  icon: React.ComponentProps<typeof Icon>['data'];
  label: string;
  onClick: () => void;
}) {
  return <ActionTooltip title={label}>
    <Button className={mobileOnly ? styles.projectBack : undefined} view="flat" size="m" aria-label={label} onClick={onClick}>
      <Button.Icon><Icon data={icon} size={18} /></Button.Icon>
    </Button>
  </ActionTooltip>;
}

function TreeAction({ icon, label, disabled, action }: {
  icon: React.ComponentProps<typeof Icon>['data'];
  label: string;
  disabled: boolean;
  action: () => void;
}) {
  return <ActionTooltip title={label}>
    <Button view="flat" size="m" aria-label={label} disabled={disabled} onClick={action}>
      <Icon data={icon} size={14} />
    </Button>
  </ActionTooltip>;
}
