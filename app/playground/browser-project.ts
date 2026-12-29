import {includesPath, type Workspace, type WorkspaceNode} from '@/lib/playground/workspace';

export type ProjectEdit =
  | {kind: 'write'; path: string; before: string | null; content: string}
  | {kind: 'mkdir'; path: string}
  | {kind: 'rename'; path: string; to: string; directory: boolean; before?: string}
  | {kind: 'remove'; path: string; directory: boolean; before?: string; expected: string[]; contents: Record<string, string>};

export type BrowserProject = {
  edit: (edit: ProjectEdit, draft: Workspace) => void;
  run: (entry: string) => void;
  capture: () => void;
};

export function structuralEdit(workspace: Workspace, node: WorkspaceNode, to?: string): ProjectEdit {
  const {path} = node;
  const directory = node.kind === 'folder';
  const before = workspace.files.find(file => file.name === path)?.content;
  if (to !== undefined) return {kind: 'rename', path, to, directory, before};
  const files = directory ? workspace.files.filter(file => includesPath(path, file.name)) : [];
  return {kind: 'remove', path, directory, before,
    expected: [...workspace.folders.filter(folder => includesPath(path, folder)), ...files.map(file => file.name)],
    contents: Object.fromEntries(files.map(file => [file.name, file.content]))};
}

// Mirror server edits into the same mount the browser terminal and backup use.
// Remove whole subtrees only with their complete, previously visible contents.
export function serverProjectEdits(before: Workspace, next: Workspace): ProjectEdit[] {
  const edits: ProjectEdit[] = [];
  const removed = before.folders.filter(folder => !next.folders.includes(folder));
  const insideRemoved = (path: string) => removed.some(parent => parent !== path && includesPath(parent, path));
  for (const path of removed) {
    if (!insideRemoved(path)) edits.push(structuralEdit(before, {path, kind: 'folder'}));
  }
  for (const file of before.files) {
    if (!insideRemoved(file.name) && !next.files.some(f => f.name === file.name)) {
      edits.push(structuralEdit(before, {path: file.name, kind: 'file'}));
    }
  }
  for (const path of [...next.folders].sort()) {
    if (!before.folders.includes(path)) edits.push({kind: 'mkdir', path});
  }
  for (const {name: path, content} of next.files) {
    const previous = before.files.find(file => file.name === path)?.content ?? null;
    if (previous !== content) edits.push({kind: 'write', path, before: previous, content});
  }
  return edits;
}
