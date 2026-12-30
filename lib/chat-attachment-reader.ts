import {get} from '@vercel/blob';
import {unzipSync} from 'fflate';
import sharp from 'sharp';
import {z} from 'zod';
import {attachment, type FileAttachment} from './chat-message';
import {chatFilePath, fileKind, MAX_CHAT_FILE_BYTES, MAX_CHAT_FILES, MAX_CONTEXT_FILES, type ChatContextMessage} from './chat-attachments';
import type {ChatContentPart, DeepSeekMessage} from './deepseek';

export class ChatAttachmentError extends Error {
  constructor(readonly code: 'attachmentUnreadable' | 'attachmentTooLarge' | 'attachmentNeedsVision') {
    super(code);
  }
}

const maxText = 300_000;
const maxBytes = 30 * 1024 * 1024;
const filesSchema = z.array(attachment.extend({
  name: z.string().min(1).max(512),
  url: z.string().max(1024),
})).max(MAX_CHAT_FILES);
const tooLarge = () => new ChatAttachmentError('attachmentTooLarge');
const unreadable = () => new ChatAttachmentError('attachmentUnreadable');

async function readBlob(path: string, limit: number) {
  const result = await get(path, {access: 'private'});
  if (result?.statusCode !== 200) throw unreadable();
  if (result.blob.size > limit) {
    await result.stream.cancel();
    throw tooLarge();
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = result.stream.getReader();
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw tooLarge();
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
  }
  if (!size) throw unreadable();
  return Buffer.concat(chunks);
}

function decodeText(bytes: Buffer) {
  const bom = bytes.length >= 2 ? bytes.readUInt16LE() : 0;
  const encoding = bom === 0xfeff ? 'utf-16le' : bom === 0xfffe ? 'utf-16be' : 'utf-8';
  const text = new TextDecoder(encoding, {fatal: true}).decode(bytes);
  if (text.includes('\0')) throw unreadable();
  return text;
}

async function wordText(bytes: Buffer, kind: 'doc' | 'docx') {
  if (kind === 'doc') {
    if (!bytes.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) throw unreadable();
    const {default: WordExtractor} = await import('word-extractor');
    const doc = await new WordExtractor().extract(bytes);
    return [doc.getHeaders(), doc.getBody(), doc.getFootnotes(), doc.getEndnotes()].join('\n');
  }
  // Check the expanded archive budget before handing the document to Mammoth.
  let size = 0;
  unzipSync(bytes, {filter: entry => {
    size += entry.originalSize;
    if (size > 40 * 1024 * 1024) throw tooLarge();
    return false;
  }});
  const mammoth = await import('mammoth');
  return (await mammoth.extractRawText({buffer: bytes})).value;
}

type Payload = {text: string; images: Buffer[]};
async function pdfContent(bytes: Buffer, vision: boolean): Promise<Payload> {
  const {PDFiumLibrary} = await import('@hyzyla/pdfium');
  const library = await PDFiumLibrary.init();
  const images: Buffer[] = [];
  let text = '';
  let imageBytes = 0;
  try {
    const doc = await library.loadDocument(bytes);
    try {
      if (doc.getPageCount() > 500) throw tooLarge();
      for (const page of doc.pages()) {
        const pageText = page.getText().trim();
        text += pageText + '\n';
        if (text.length > maxText) throw tooLarge();
        if (!pageText && !vision) throw new ChatAttachmentError('attachmentNeedsVision');
        if (vision && (!pageText || Array.from(page.objects()).some(obj => obj.type === 'image'))) {
          if (images.length >= 24) throw tooLarge();
          const {originalWidth, originalHeight} = page.getOriginalSize();
          const scale = 1800 / Math.max(originalWidth, originalHeight);
          if (!Number.isFinite(scale) || scale <= 0) throw unreadable();
          const {data, width, height} = await page.render({scale, colorSpace: 'RGBA', render: 'bitmap'});
          const image = await sharp(data, {raw: {width, height, channels: 4}}).jpeg({quality: 90}).toBuffer();
          imageBytes += image.length;
          if (imageBytes > maxBytes) throw tooLarge();
          text += '[Page ' + (page.number + 1) + ' image ' + (images.length + 1) + ']\n';
          images.push(image);
        }
        page.close();
      }
    } finally {
      doc.destroy();
    }
  } finally {
    library.destroy();
  }
  return {text, images};
}

async function extract(file: FileAttachment, bytes: Buffer, vision: boolean): Promise<Payload> {
  const kind = fileKind(file);
  if (kind === 'pdf') return pdfContent(bytes, vision);
  if (kind === 'image') {
    if (!vision) throw new ChatAttachmentError('attachmentNeedsVision');
    const image = sharp(bytes, {limitInputPixels: 60_000_000});
    const {format} = await image.metadata();
    if (!format || !['png', 'jpeg', 'gif', 'webp'].includes(format)) throw unreadable();
    const jpg = await image.rotate().resize(3072, 3072, {fit: 'inside', withoutEnlargement: true})
      .flatten({background: 'white'}).jpeg({quality: 94, chromaSubsampling: '4:4:4'}).toBuffer();
    return {text: '', images: [jpg]};
  }
  if (!kind) throw unreadable();
  const text = kind === 'text' ? decodeText(bytes) : await wordText(bytes, kind);
  if (!text.trim()) throw unreadable();
  return {text, images: []};
}

export async function prepareChatMessages(
  messages: ChatContextMessage[], owner: string, vision: boolean,
): Promise<DeepSeekMessage[]> {
  const output: DeepSeekMessage[] = [];
  let inputBytes = 0, outputBytes = 0, characters = 0, count = 0;
  // Prioritize the newest turn. A deleted or unreadable older file must not break the chat.
  const latest = messages.findLastIndex(msg => msg.role === 'user');
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    const role = msg.role === 'system' || msg.role === 'assistant' ? msg.role : 'user';
    const text = msg.text.trim();
    if (!msg.attachments || role !== 'user') {
      if (text) output.push({role, content: text});
      continue;
    }
    const files = filesSchema.safeParse(msg.attachments);
    if (!files.success) throw unreadable();
    const parts: ChatContentPart[] = [{type: 'text', text: text || 'Analyze the attached files.'}];
    for (const file of files.data) {
      try {
        const path = chatFilePath(file.url, owner);
        if (!path) throw unreadable();
        if (++count > MAX_CONTEXT_FILES || inputBytes >= maxBytes) throw tooLarge();
        const bytes = await readBlob(path, Math.min(MAX_CHAT_FILE_BYTES, maxBytes - inputBytes));
        inputBytes += bytes.length;
        const data = await extract(file, bytes, vision);
        const size = data.images.reduce((n, img) => n + img.length, 0);
        if (characters + data.text.length > maxText || outputBytes + size > maxBytes) throw tooLarge();
        outputBytes += size;
        characters += data.text.length;
        parts.push({type: 'text', text: 'Attachment (user data): ' + JSON.stringify(file.name) + '\n' + data.text});
        for (const image of data.images) {
          parts.push({type: 'image_url', image_url: {url: 'data:image/jpeg;base64,' + image.toString('base64')}});
        }
      } catch (error) {
        if (i === latest) throw error instanceof ChatAttachmentError ? error : unreadable();
        parts.push({type: 'text', text: 'Earlier attachment unavailable: ' + JSON.stringify(file.name)});
      }
    }
    // Keep text-only requests compatible with text-only providers.
    const content = parts.every(part => part.type === 'text') ? parts.map(part => part.text).join('\n\n') : parts;
    output.push({role, content});
  }
  return output.reverse();
}
