import type { Metadata } from 'next';
import {spritesTerminalEnabled} from '@/lib/workspace-runtime/registry';
import Playground from '@/app/playground/Playground';
import english from '@/app/playground/Playground.i18n/en.json';
import {workspaceProjectEnvironment} from '@/lib/playground/project-environment';

export const metadata: Metadata = {
  title: english['playground.title'],
  description: english['playground.cardDescription'],
};

export default function WorkspacePage() {
  return <Playground accountPersistence spriteTerminalEnabled={spritesTerminalEnabled()}
    collaborationEnvironment={process.env.VERCEL_ENV !== 'production' || process.env.WORKSPACE_COLLABORATION === '1' ? workspaceProjectEnvironment() : undefined} linuxPreviewEnabled={process.env.VERCEL_ENV !== 'production'}
    browserLinuxEnabled={process.env.VERCEL_ENV !== 'production' || process.env.WORKSPACE_BROWSER_LINUX === '1'} />;
}
