import type {FileAttachment, Message} from './chat-message';

export const MAX_CHAT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_CHAT_FILES = 3;
export const MAX_CONTEXT_FILES = 16;
const textExtensions = 'txt md markdown csv tsv json jsonl ndjson log yaml yml xml html htm css scss sass less js jsx mjs cjs ts tsx mts cts py ipynb sql sh bash zsh rs go java c h cc cpp hpp cs swift rb php kt scala lua r toml ini conf vue svelte diff patch graphql proto tex'.split(' ');
const imageExtensions = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
export const chatFileTypes = ['text/*', ...[...imageExtensions, ...textExtensions, 'pdf', 'doc', 'docx'].map(ext => '.' + ext)];

export function fileKind(file: {name: string; type: string}) {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (imageExtensions.includes(ext) || /^image\/(png|jpeg|webp|gif)$/.test(file.type)) return 'image';
  if (ext === 'pdf' || file.type === 'application/pdf') return 'pdf';
  if (ext === 'docx' || file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (ext === 'doc' || file.type === 'application/msword') return 'doc';
  if (textExtensions.includes(ext) || file.type.startsWith('text/') || /^application\/(json|xml|javascript)$/.test(file.type)) return 'text';
  return null;
}

// Only canonical paths produced by our private uploader. Never fetch arbitrary URLs.
export function chatFilePath(url: string, owner?: string) {
  if (!url.startsWith('/api/storage/file?')) return null;
  const path = new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('path');
  if (!path || !/^chat-attachments\/[\w-]+\/[\w-]+(?:\.[\w-]+)?$/.test(path)) return null;
  return !owner || path.split('/')[1] === owner ? path : null;
}

export function chatFileUrl(path: string) {
  return '/api/storage/file?path=' + encodeURIComponent(path);
}

export type ChatContextMessage = {role: string; text: string; attachments?: FileAttachment[]};

export function buildChatContext(history: Message[], current: Message): ChatContextMessage[] {
  // Keep older file turns even after the ordinary conversation window rolls over.
  const selected: ChatContextMessage[] = [];
  let remaining = MAX_CONTEXT_FILES;
  for (let i = history.length; i >= 0; i--) {
    const msg = i === history.length ? current : history[i];
    const files = msg.role === 'user' && remaining ? msg.attachments?.slice(-remaining) : undefined;
    if (i < history.length - 10 && !files?.length) continue;
    remaining -= files?.length ?? 0;
    const artifacts = msg.role === 'assistant' && msg.metadata?.artifacts;
    const text = artifacts && artifacts.length
      ? msg.content + '\n' + JSON.stringify(artifacts)
      : msg.content;
    selected.push({role: msg.role, text, ...(files?.length ? {attachments: files} : {})});
  }
  return selected.reverse();
}
