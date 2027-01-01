/** @jest-environment node */
import {strFromU8, unzipSync} from 'fflate';
import {parseChatHistory} from '@/lib/chat-message';
import {buildChatContext} from '@/lib/chat-attachments';
import {readGeneratedArtifact, selectArtifactGenerator} from '@/lib/artifacts/generation';
import {artifactSchema, MAX_SLIDES, type Presentation} from '@/lib/artifacts/model';
import {toAikitMessages} from '@/features/chat-aikit/model/adapters';
import {layoutSlide, PAGE} from '../slideLayout';
import {createPowerPoint, presentationFilename} from '../pptx';

const deck: Presentation = {
  version: 1, type: 'presentation', theme: 'green', title: 'Обзор & результаты',
  slides: [
    {layout: 'cover', title: 'Первый слайд', subtitle: 'Цель встречи'},
    {layout: 'points', title: 'Что изменилось', items: [{heading: 'Заголовок', text: 'Данные отчёта'}]},
    {layout: 'metric', title: 'Удержание', value: '87%', detail: 'Когорта 1'},
    {layout: 'comparison', title: 'Выбор', items: [{heading: 'A', text: 'До'}, {heading: 'B', text: 'После'}]},
    {layout: 'bars', title: 'Время', unit: 'с', items: [{label: 'A', value: 0}, {label: 'B', value: 1.2}]},
    {layout: 'statement', title: 'Решение', detail: 'Оставить вариант B'},
  ],
};

it.each(['Создай презентацию', 'Сделай презентацию о виджетах', 'Подготовь 5 слайдов по PDF',
  'Собери PPTX из данных', 'Обнови презентацию', '5 слайдов о продукте', 'Build a pitch deck', 'Make a presentation about widgets'])('routes %s', prompt => {
  expect(selectArtifactGenerator(undefined, false, prompt)?.type).toBe('presentation');
});
it.each(['Как создать презентацию?', 'Создай виджет для презентации', 'Не делай презентацию',
  'Сделай план презентации', 'Напиши текст для первого слайда', 'Мне нужна помощь с презентацией', 'Explain how to create slides', 'Show the deck'])('keeps %s in chat', prompt => {
  expect(selectArtifactGenerator(undefined, false, prompt)).toBeUndefined();
});

it('never lets inferred artifact requests override explicit controls or title generation', () => {
  expect(selectArtifactGenerator('title', false, 'Make a presentation')).toBeUndefined();
  expect(selectArtifactGenerator(undefined, true, 'Make slides')).toBeUndefined();
  expect(selectArtifactGenerator('presentation', false, 'Quarterly review')?.type).toBe('presentation');
});

it('saves typed slide data, restores the preview and keeps the latest conversation context', () => {
  const saved = {role: 'assistant', content: deck.title, chat_id: 'a', metadata: {artifacts: [deck], usage: {totalTokens: 8}}};
  const history = parseChatHistory(JSON.parse(JSON.stringify([saved])));
  expect(history).toEqual([saved]);
  expect(toAikitMessages(history)[0].content).toEqual([{type: 'artifact', data: deck}]);
  const context = buildChatContext(history, {role: 'user', content: 'Explain slide 3', chat_id: 'a'});
  expect(context[0].text).toContain('87%');
  const older = parseChatHistory([{...saved, metadata: {artifacts: [{...deck, version: 99}, null]}}]);
  expect(toAikitMessages(older)[0].content).toBe(deck.title);
});

it('allows a JSON fence, drops unknown properties and refuses partial and oversized decks', () => {
  const output = JSON.stringify({...deck, html: '<script>noop</script>'});
  expect(readGeneratedArtifact('presentation', ['```json', output, '```'].join('\n'))).toEqual(deck);
  expect(readGeneratedArtifact('presentation', output.slice(0, -3))).toBeNull();
  for (const slides of [[], Array(MAX_SLIDES + 1).fill(deck.slides[0]), [{layout: 'html'}],
    [{layout: 'cover', title: ' '}], [{layout: 'points', title: 'A', items: []}]]) {
    expect(artifactSchema.safeParse({...deck, slides}).success).toBe(false);
  }
});

it('fits long titles and unbroken identifiers without losing text or exceeding the canvas', () => {
  const sample: Presentation = {...deck, slides: [
    {layout: 'points', title: 'Ж'.repeat(120), items: Array(4).fill({heading: 'Ж'.repeat(64), text: 'Я'.repeat(180)})},
    ...deck.slides,
  ]};
  const layouts = sample.slides.map((_, i) => layoutSlide(sample, i));
  const text = layouts[0].parts.flatMap(p => p.kind === 'text' ? p.lines : []).join('');
  expect(text).toContain('Я'.repeat(180));
  for (const {parts} of layouts) for (const part of parts) {
    expect(part.x).toBeGreaterThanOrEqual(0);
    expect(part.y).toBeGreaterThanOrEqual(0);
    expect(part.x + part.w).toBeLessThanOrEqual(PAGE.w);
    expect(part.y + part.h).toBeLessThanOrEqual(PAGE.h);
  }
});

it('exports real PowerPoint slides with editable text and native shapes', async () => {
  expect(presentationFilename('../demo: results?.pptx')).toBe('demo results.pptx');
  // Exercise the browser writer. The Node path imports fs/https dynamically, outside Jest's VM.
  const browser = jest.replaceProperty(globalThis, 'process', Object.create(process, {versions: {value: {}}}));
  let bytes: ArrayBuffer;
  try {
    bytes = await createPowerPoint(deck).write({outputType: 'arraybuffer'}) as ArrayBuffer;
  } finally {
    browser.restore();
  }
  const files = unzipSync(new Uint8Array(bytes));
  const slidePaths = Object.keys(files).filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path));
  expect(slidePaths).toHaveLength(deck.slides.length);
  expect(strFromU8(files['ppt/slides/slide1.xml'])).toContain('prst="ellipse"');
  expect(strFromU8(files['ppt/slides/slide3.xml'])).toContain('<a:t>87%</a:t>');
  expect(strFromU8(files['ppt/slides/slide5.xml'])).toContain('prst="rect"');
  expect(strFromU8(files['ppt/slides/slide6.xml'])).toContain('Обзор &amp; результаты');
});
