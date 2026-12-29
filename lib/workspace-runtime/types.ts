// Bound to one authorized runtime. Provisioning and deletion are separate concerns.
export type RuntimeStatus = 'running' | 'stopped' | 'suspended' | 'deleting' | 'error';
export type CommandResult = {exitCode: number; stdout: string; stderr: string};

export interface ComputeProvider {
  getStatus(): Promise<RuntimeStatus>;
  start(): Promise<void>;
  stop(): Promise<void>;
  exec(argv: readonly [string, ...string[]]): Promise<CommandResult>;
}

export interface TerminalProvider extends ComputeProvider {
  getOverview(): Promise<{status: RuntimeStatus; budget: import('./budget').ServerBudgetInfo | null}>;
  runProject(workspace: import('../playground/workspace').Workspace, root: string): Promise<string>;
  preview(): Promise<string>;
  syncFiles(changes: import('../playground/linux-workspace-sync').LinuxChange[]): Promise<import('../playground/workspace').Workspace>;
  openTerminal(resume?: {id: string; offset: number}): Promise<import('ws').WebSocket>;
}

export const runtimeErrorStatus = {
  configuration: 409, budget: 429, timeout: 504, busy: 429, upstream: 502, conflict: 409,
  unsupported: 422, offline: 409, access: 503, not_running: 409, too_large: 413, build_failed: 422, install_failed: 422,
} as const;

export class RuntimeError extends Error {
  constructor(readonly code: keyof typeof runtimeErrorStatus) {
    super(code);
  }
}
