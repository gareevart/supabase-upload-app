import {FIRST_PROJECT, isProjectId} from '@/lib/playground/projects';

// Keep URLs for the original workspace unchanged. Only an opaque project ID
// may select a sibling directory on the owner's machine, never a file path.
export function projectQuery(projectId: string) {
  return projectId === FIRST_PROJECT ? '' : '?projectId=' + encodeURIComponent(projectId);
}

export function runtimeProject(url: {searchParams: URLSearchParams}, upgrade = false) {
  const params = url.searchParams;
  const id = params.get('projectId') ?? FIRST_PROJECT;
  if (!isProjectId(id) || params.getAll('projectId').length > 1) return null;
  for (const key of params.keys()) {
    if (key === 'projectId') continue;
    if (!upgrade || key !== 'resume' || params.get(key) !== '1' || params.getAll(key).length !== 1) return null;
  }
  return id;
}
