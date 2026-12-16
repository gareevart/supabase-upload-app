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
