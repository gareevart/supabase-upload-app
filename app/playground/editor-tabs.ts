import {includesPath, MAX_FILES, type Workspace} from '@/lib/playground/workspace';
import type {ProjectEdit} from './browser-project';

// The project always needs a valid entry when files exist. The editor may
// have zero tabs, so closing a tab must never remove a file or clear entry.
export type EditorTabsState = {paths: string[]; active: string};

export function restoreTabs(saved: unknown, workspace: Workspace): EditorTabsState {
  const {entry, files} = workspace;
  const initial = {paths: entry ? [entry] : [], active: entry};
  if (!saved || typeof saved !== 'object' || !('paths' in saved) || !('active' in saved) ||
      !Array.isArray(saved.paths) || saved.paths.length > MAX_FILES ||
      typeof saved.active !== 'string' || !saved.paths.every(path => typeof path === 'string')) return initial;
  const available = new Set(files.map(file => file.name));
  const paths = [...new Set<string>(saved.paths.filter(path => available.has(path)))];
  if (saved.paths.length && !paths.length) return initial;
  return {paths, active: paths.includes(saved.active) ? saved.active : paths[0] ?? ''};
}

// Keep the nearest open neighbour when an active file or folder disappears.
// Never select an unrelated, previously closed file from the project tree.
export function retainTabs(paths: string[], active: string, keep: (path: string) => boolean): EditorTabsState {
  const kept = paths.filter(keep);
  const next = paths.slice(paths.indexOf(active)).find(keep) ?? kept.at(-1) ?? '';
  return {paths: kept, active: next};
}

export function reconcileTabs(paths: string[], active: string, next: Workspace, edit?: ProjectEdit) {
  const rename = (path: string) => edit?.kind === 'rename' && includesPath(edit.path, path)
    ? edit.to + path.slice(edit.path.length) : path;
  const available = new Set(next.files.map(file => file.name));
  return retainTabs(paths.map(rename), rename(active), path => available.has(path));
}
