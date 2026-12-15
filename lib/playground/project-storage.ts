import {parseWorkspaceDraft, type Workspace} from './workspace';

export const MAX_ARCHIVE_LENGTH = Math.ceil(2 * 1024 ** 2 / 3) * 4;
export const MAX_PROJECT_REQUEST = 4 * 1024 ** 2;
export type ProjectBackup = { workspace: Workspace; archive: string | null; limited: boolean };
export type ProjectSave = ProjectBackup & { owner: string; base: string | null; revision: string };

export function parseProjectBackup(value: unknown): ProjectBackup | null {
  if (!value || typeof value !== 'object') return null;
  const {workspace, archive, limited} = value as Record<string, unknown>;
  const project = parseWorkspaceDraft(workspace, 1024 ** 2);
  if (!project || typeof limited !== 'boolean' || !(archive === null || (
    typeof archive === 'string' && archive.length <= MAX_ARCHIVE_LENGTH && archive.length % 4 === 0 &&
    /^H4sI[A-Za-z0-9+/]*={0,2}$/.test(archive)
  ))) return null;
  return {workspace: project, archive, limited};
}
