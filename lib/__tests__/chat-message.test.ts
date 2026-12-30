import { parseChatHistory } from '../chat-message';

const user = { id: '1', chat_id: 'c', role: 'user', content: 'Question' };
const reply = { id: '2', chat_id: 'c', role: 'assistant', content: 'Answer' };
const file = { name: 'a.txt', type: 'text/plain', size: 4, url: '/a.txt' };
const source = { title: 'Docs', type: 'web', url: 'https://example.org' };

it('keeps the order, attachment, sources and usage of saved messages', () => {
  const rows = [
    { ...user, attachments: [file] },
    { ...reply, metadata: { sources: [source], usage: { totalTokens: 42 } } },
  ];
  expect(parseChatHistory(rows)).toEqual(rows);
});

it('keeps readable messages and valid items when optional JSON is incomplete', () => {
  const rows = [
    { ...user, attachments: [null, file, { name: 'partial' }], metadata: null },
    { ...reply, attachments: null, metadata: { sources: [{}, source], usage: 'old' } },
    { ...user, role: 'unknown' },
    { ...user, id: '3', attachments: 'old' },
  ];
  expect(parseChatHistory(rows)).toEqual([
    { ...user, attachments: [file] },
    { ...reply, metadata: { sources: [source] } },
    { ...user, id: '3' },
  ]);
});
