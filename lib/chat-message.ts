import { z } from 'zod';
import {artifactSchema} from './artifacts/model';

export const attachment = z.object({
  name: z.string(),
  url: z.string(),
  type: z.string(),
  size: z.number(),
});

const source = z.object({
  title: z.string(),
  slug: z.string().optional().catch(undefined),
  url: z.string().optional().catch(undefined),
  snippet: z.string().optional().catch(undefined),
  type: z.enum(['blog', 'web']).optional().catch(undefined),
});

// Older rows can have null or incomplete JSON. Keep the text and each usable item.
function parseItems<T extends z.ZodType>(values: unknown[], item: T): z.output<T>[] {
  return values.flatMap((value) => {
    const parsed = item.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
}

function validItems<T extends z.ZodType>(item: T) {
  return z.array(z.unknown()).transform((values) => parseItems(values, item)).optional().catch(undefined);
}

const chatMessage = z.object({
  id: z.string().optional(),
  chat_id: z.string(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  created_at: z.string().optional(),
  attachments: validItems(attachment),
  metadata: z.object({
    artifacts: validItems(artifactSchema),
    sources: validItems(source),
    usage: z.object({ totalTokens: z.number() }).optional().catch(undefined),
  }).optional().catch(undefined),
});

export type FileAttachment = z.infer<typeof attachment>;
export type Message = z.infer<typeof chatMessage>;

export function parseChatHistory(rows: unknown[]): Message[] {
  return parseItems(rows, chatMessage);
}
