/** @jest-environment node */
import {get} from '@vercel/blob';
import {strToU8, zipSync} from 'fflate';
import sharp from 'sharp';
import {toAikitMessages} from '@/features/chat-aikit/model/adapters';
import {parseChatHistory, type FileAttachment, type Message} from '../chat-message';
import {buildChatContext, chatFileUrl} from '../chat-attachments';
import {prepareChatMessages} from '../chat-attachment-reader';

jest.mock('@vercel/blob', () => ({get: jest.fn()}));

const blobs = new Map<string, Buffer>();
function store(name: string, data: Buffer): FileAttachment {
  const path = 'chat-attachments/alice/' + name;
  blobs.set(path, data);
  return {name, type: '', size: data.length, url: chatFileUrl(path)};
}
const user: Message = {role: 'user', content: 'Read these', chat_id: 'a'};
const question: Message = {...user, content: 'What was the number?'};

beforeEach(() => {
  blobs.clear();
  (get as jest.Mock).mockReset().mockImplementation(async path => {
    const data = blobs.get(path);
    return data && {statusCode: 200, blob: {size: data.length}, stream: new Response(new Uint8Array(data)).body};
  });
});

it('replays actual file content after history reload past ten turns and renders native AIKit attachments', async () => {
  const text = store('notes.txt', Buffer.from('a'.repeat(4200) + ' FINAL-721'));
  const image = store('image.png', await sharp({create: {width: 80, height: 60, channels: 3, background: 'red'}}).png().toBuffer());
  const history = parseChatHistory(JSON.parse(JSON.stringify([
    {...user, attachments: [text, image]}, ...Array(12).fill({...user, content: 'Later'}),
  ])));
  expect(toAikitMessages(history)[0]).toMatchObject({images:[image.url], fileAttachments:[{name: text.name}]});
  const context = buildChatContext(history, question);
  const messages = await prepareChatMessages(context, 'alice', true);
  expect(messages).toHaveLength(12);
  expect(messages.at(-1)?.content).toBe(question.content);
  const parts = messages[0].content;
  if (!Array.isArray(parts)) throw new Error('Expected multimodal message');
  expect(parts[1]).toMatchObject({type: 'text', text: expect.stringContaining('FINAL-721')});
  const imagePart = parts.find(part => part.type === 'image_url');
  const jpeg = Buffer.from(imagePart!.image_url.url.split(',')[1], 'base64');
  expect(await sharp(jpeg).metadata()).toMatchObject({width: 80, height: 60, format: 'jpeg'});
  expect(JSON.stringify(messages)).not.toContain('/api/storage');
});

it('reads actual zipped Word text past the old 3000-character limit', async () => {
  const doc = zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
    'word/document.xml': strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>' +
      'test '.repeat(1000) + 'DOC-END-513</w:t></w:r></w:p></w:body></w:document>'),
  });
  const attachments = [store('report.docx', Buffer.from(doc))];
  const [turn] = await prepareChatMessages(buildChatContext([], {...user, attachments}), 'alice', false);
  expect(turn.content).toContain('DOC-END-513');
});

it.each(['report.csv','code.ts','data.json','README.md'])('reads %s as text', async name => {
  const attachments = [store(name, Buffer.from('Тест 912'))];
  const [turn] = await prepareChatMessages(buildChatContext([], {...user, attachments}), 'alice', false);
  expect(turn.content).toContain('Тест 912');
});

it.each(['https://example.org/file', chatFileUrl('chat-attachments/bob/secret.txt'),
  chatFileUrl('chat-attachments/alice/../secret.txt'), chatFileUrl('profiles/alice/file.txt')])(
  'rejects inaccessible files without fetching %s', async url => {
    const attachments = [{name:'test.txt', type:'text/plain', size:4, url}];
    await expect(prepareChatMessages(buildChatContext([], {...user, attachments}), 'alice', true))
      .rejects.toMatchObject({code: 'attachmentUnreadable'});
    expect(get).not.toHaveBeenCalled();
  });

it('does not silently send corrupted files or images to a text-only provider', async () => {
  const attachments = [store('broken.png', Buffer.from('bad'))];
  const context = buildChatContext([], {...user, attachments});
  await expect(prepareChatMessages(context, 'alice', false)).rejects.toMatchObject({code: 'attachmentNeedsVision'});
  await expect(prepareChatMessages(context, 'alice', true)).rejects.toMatchObject({code: 'attachmentUnreadable'});
  const later = buildChatContext([{...user, attachments}], question);
  expect((await prepareChatMessages(later, 'alice', true))[1].content).toBe(question.content);
});

it('reports oversize text instead of silently truncating it', async () => {
  const attachments = [store('long.txt', Buffer.alloc(310000, 'A'))];
  await expect(prepareChatMessages(buildChatContext([], {...user, attachments}), 'alice', true))
    .rejects.toMatchObject({code: 'attachmentTooLarge'});
});
