import type { Metadata } from 'next';
import Playground from '@/app/playground/Playground';
import english from '@/app/playground/Playground.i18n/en.json';

export const metadata: Metadata = {
  title: english['playground.title'],
  description: english['playground.cardDescription'],
};

export default function PlaygroundPage() {
  return <Playground linuxPreviewEnabled={process.env.VERCEL_ENV !== 'production'} />;
}
