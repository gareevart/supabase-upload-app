import type {Metadata} from 'next';
import ProjectWorkspace from '@/app/playground/ProjectWorkspace';
import english from '@/app/playground/Playground.i18n/en.json';

export const metadata: Metadata = {
  title: english['playground.title'],
  description: english['playground.cardDescription'],
};

export default function WorkspacePage() {
  return <ProjectWorkspace />;
}
