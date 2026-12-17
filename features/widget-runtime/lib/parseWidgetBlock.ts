import { sanitizePermissions, WidgetManifest } from '@/shared/types/widget';

export interface ParsedWidgetBlock {
  html: string;
  manifest: WidgetManifest;
}

export type MessageSegment =
  | { type: 'text'; content: string }
  | { type: 'widget'; widget: ParsedWidgetBlock };

// Models do not always label the fence as ```widget — they often emit
// ```html or a bare ``` instead. Any fenced block is treated as a widget if
// it is explicitly labelled "widget" OR contains a widget-manifest comment.
const FENCED_BLOCK_REGEX = /^ {0,3}```([a-zA-Z]*)[ \t]*\r?\n([\s\S]*?)^ {0,3}```[ \t]*\r?$/gm;
const LEGACY_FENCE_REGEX = /```([a-zA-Z]*)[ \t]*\n([\s\S]*?)```/g;
const MANIFEST_COMMENT_REGEX = /<!--\s*widget-manifest\s*({[\s\S]*?})\s*-->/;

const isWidgetFence = (language: string, body: string): boolean =>
  language.toLowerCase() === 'widget' || MANIFEST_COMMENT_REGEX.test(body);

export const parseWidgetManifest = (html: string): WidgetManifest => {
  const fallback: WidgetManifest = { title: 'Widget', permissions: [] };
  const match = html.match(MANIFEST_COMMENT_REGEX);
  if (!match) return fallback;

  try {
    const raw = JSON.parse(match[1]);
    return {
      title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : fallback.title,
      description: typeof raw.description === 'string' ? raw.description.trim() : undefined,
      permissions: sanitizePermissions(raw.permissions),
    };
  } catch {
    return fallback;
  }
};

// Splits an assistant message into markdown text and ```widget blocks
export const parseMessageSegments = (content: string): MessageSegment[] => {
  const segments: MessageSegment[] = [];
  let lastIndex = 0;

  const strictMatches = [...content.matchAll(FENCED_BLOCK_REGEX)];
  // Keep old saved replies readable if their closing fence was inline.
  const matches = strictMatches.some(match => isWidgetFence(match[1], match[2]))
    ? strictMatches : content.matchAll(LEGACY_FENCE_REGEX);
  for (const match of matches) {
    const html = match[2].trim();
    if (!isWidgetFence(match[1], html) || !html) {
      continue;
    }

    const index = match.index ?? 0;
    const text = content.slice(lastIndex, index).trim();
    if (text) {
      segments.push({ type: 'text', content: text });
    }

    segments.push({
      type: 'widget',
      widget: { html, manifest: parseWidgetManifest(html) },
    });

    lastIndex = index + match[0].length;
  }

  const tail = content.slice(lastIndex).trim();
  if (tail) {
    segments.push({ type: 'text', content: tail });
  }

  return segments;
};

export const hasWidgetBlock = (content: string): boolean =>
  parseMessageSegments(content).some((segment) => segment.type === 'widget');

// Model text is not a widget until it has a single, complete document.
// The completion check is not a sanitizer: execution still uses the sandbox.
export function normalizeGeneratedWidget(text: string): string | null {
  const value = text.trim();
  // Keep the generation and storage limits aligned, including UTF-8 contents.
  if (new TextEncoder().encode(value).length > 200 * 1024) return null;
  const fences = [...value.matchAll(FENCED_BLOCK_REGEX)];
  const artifacts = fences.filter((match) =>
    ['', 'widget', 'html'].includes(match[1].toLowerCase()));
  if (artifacts.length > 1) return null;
  const match = artifacts[0];
  const html = match ? match[2].trim() : value;
  const document = html.replace(/^<!--\s*widget-manifest\s*\{[\s\S]*?\}\s*-->\s*/, '');
  if (!/^(?:<!doctype\s+html\s*>\s*)?<html(?:\s[^>]*)?>[\s\S]*?<body(?:\s[^>]*)?>[\s\S]*<\/body\s*>\s*<\/html\s*>$/i.test(document)) return null;
  const block = ['```widget', html, '```'].join('\n');
  if (!match || match.index === undefined) return block;
  return value.slice(0, match.index) + block + value.slice(match.index + match[0].length);
}
