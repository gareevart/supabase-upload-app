'use client';

import {registerMessageRenderer, type MessageContentComponentProps, type TMessageContent} from '@gravity-ui/aikit';
import {PresentationCard} from '@/features/chat-artifacts/ui/PresentationCard';
import type {ChatArtifact} from '@/lib/artifacts/model';
import {widgetMessageRegistry} from './WidgetMessagePart';

export type ArtifactMessageContent = TMessageContent<'artifact', ChatArtifact>;

function ArtifactMessagePart({part}: MessageContentComponentProps<ArtifactMessageContent>) {
  switch (part.data.type) {
    case 'presentation': return <PresentationCard deck={part.data} />;
  }
}

export const chatMessageRegistry = registerMessageRenderer<ArtifactMessageContent>(
  {...widgetMessageRegistry}, 'artifact', {component: ArtifactMessagePart},
);
