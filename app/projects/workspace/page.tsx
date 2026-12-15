import type { Metadata } from 'next';
import Playground from '@/app/playground/Playground';
import english from '@/app/playground/Playground.i18n/en.json';

export const metadata: Metadata = {
  title: english['playground.title'],
  description: english['playground.cardDescription'],
};

export default function WorkspacePage() {
  return <Playground accountPersistence
    collaborationEnvironment={process.env.VERCEL_ENV !== 'production' ? 'preview' : process.env.WORKSPACE_COLLABORATION === '1' ? 'production' : undefined} linuxPreviewEnabled={process.env.VERCEL_ENV !== 'production'}
    browserLinuxEnabled={process.env.VERCEL_ENV !== 'production' || process.env.WORKSPACE_BROWSER_LINUX === '1'} />;
}
