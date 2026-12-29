import type {Workspace} from './workspace';

export const MAX_PROJECT_NAME = 80;
export const FIRST_PROJECT = 'default';
export const PROJECTS_PATH = '/projects/workspace';
export type ProjectInfo = {
  id: string;
  name: string;
  type: 'react' | 'html' | 'other';
  updatedAt: string | null;
  revision: string | null;
};

export function isProjectId(id: unknown): id is string {
  return typeof id === 'string' && (id === FIRST_PROJECT ||
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id));
}

export function isProjectName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= MAX_PROJECT_NAME &&
    name.trim() === name && name !== '.' && name !== '..' && !/[\\/\p{Cc}\p{Cs}]/u.test(name);
}

export function projectType({files}: Workspace): ProjectInfo['type'] {
  for (const file of files) {
    if (!/(^|\/)package\.json$/.test(file.name)) continue;
    try {
      const pkg = JSON.parse(file.content);
      if (pkg?.dependencies?.react || pkg?.devDependencies?.react) return 'react';
    } catch { /* An unfinished manifest is still editable. */ }
  }
  return files.some(file => /\.html?$/i.test(file.name)) ? 'html' : 'other';
}

// Keep the original draft, tab state and journal keys for the existing project.
export function projectKey(key: string, id = FIRST_PROJECT) {
  return id === FIRST_PROJECT ? key : key + ':' + id;
}
