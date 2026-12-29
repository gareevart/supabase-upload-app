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
  syncFiles(changes: import('../playground/linux-workspace-sync').LinuxChange[]): Promise<import('../playground/workspace').Workspace>;
  openTerminal(): Promise<import('ws').WebSocket>;
}

export class RuntimeError extends Error {
  constructor(readonly code: 'configuration' | 'budget' | 'timeout' | 'busy' | 'upstream' | 'conflict' | 'unsupported' | 'offline') {
    super(code);
  }
}
