import {includesPath, joinPath, leafName, parentPath, runnableKind, type Workspace} from '../playground/workspace';
import {filterSyncWorkspace, isSyncPath} from './sync';

// A package script is neither necessary nor sufficient. The server builds
// index.html with the local Vite API, without running scripts from the manifest.
export function isReactProject(workspace: Workspace, root: string): boolean {
  if (root && !isSyncPath(root)) return false;
  const manifest = workspace.files.find(file => file.name === joinPath(root, 'package.json'));
  if (!manifest || !workspace.files.some(file => file.name === joinPath(root, 'index.html'))) return false;
  try {
    const pkg = JSON.parse(manifest.content);
    return ['react', 'vite'].every(name =>
      [pkg?.dependencies, pkg?.devDependencies].some(group =>
        typeof group?.[name] === 'string' && group[name].trim().length > 0));
  } catch {
    return false;
  }
}

// An empty string identifies the top-level project. Null keeps the existing
// single-file action, including scripts outside a nested React project.
export function reactProjectRoot(workspace: Workspace, selectedFolder: string | null): string | null {
  const {entry, files} = workspace;
  if (selectedFolder === null && runnableKind(entry) === 'python') return null;
  const path = selectedFolder ?? entry;
  const roots = files.filter(file => leafName(file.name) === 'package.json').map(file => parentPath(file.name));
  const nearest = roots.filter(root => !root || includesPath(root, path)).sort((a, b) => b.length - a.length)[0];
  if (nearest !== undefined) return isReactProject(workspace, nearest) ? nearest : null;
  if (selectedFolder === null && runnableKind(entry)) return null;
  const matches = roots.filter(root => (!selectedFolder || includesPath(selectedFolder, root)) && isReactProject(workspace, root));
  return matches.length === 1 ? matches[0] : null;
}

export function buildSnapshot(workspace: Workspace, root: string): Workspace {
  const {files, folders} = filterSyncWorkspace(workspace);
  return {
    entry: joinPath(root, 'index.html'),
    files: root ? files.filter(file => includesPath(root, file.name)) : files,
    folders: root ? folders.filter(path => includesPath(root, path) || includesPath(path, root)) : folders,
  };
}
