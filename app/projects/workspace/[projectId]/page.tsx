import {notFound} from 'next/navigation';
import ProjectWorkspace from '@/app/playground/ProjectWorkspace';
import {isProjectId} from '@/lib/playground/projects';
import {spritesTerminalEnabled} from '@/lib/workspace-runtime/registry';
import {workspaceProjectEnvironment} from '@/lib/playground/project-environment';

export const metadata = {title: 'Workspace'};

export default async function WorkspaceEditorPage({params}: {params: Promise<{projectId: string}>}) {
  const {projectId} = await params;
  if (!isProjectId(projectId)) notFound();
  const production = process.env.VERCEL_ENV === 'production';
  return <ProjectWorkspace key={projectId} id={projectId} editor={{
    spriteTerminalEnabled: spritesTerminalEnabled(),
    collaborationEnvironment: !production || process.env.WORKSPACE_COLLABORATION === '1' ? workspaceProjectEnvironment() : undefined,
    linuxPreviewEnabled: !production,
    browserLinuxEnabled: !production || process.env.WORKSPACE_BROWSER_LINUX === '1',
  }} />;
}
