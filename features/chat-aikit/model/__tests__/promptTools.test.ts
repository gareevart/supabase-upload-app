import {matchingTools, promptTools, resolveToolRequest, selectedTool, TOOL_SOURCE} from '../promptTools';

it('filters by tool name and alias prefixes in either language', () => {
  expect(matchingTools('')).toEqual(promptTools);
  for (const prefix of ['w', 'Wi', 'в', 'Вид']) {
    expect(matchingTools(prefix).map(tool => tool.id)).toEqual(['widget']);
  }
  for (const prefix of ['пр', 'Слай', 'PPT', 'power', 'Pre']) {
    expect(matchingTools(prefix).map(tool => tool.id)).toEqual(['presentation']);
  }
  expect(matchingTools('unknown')).toEqual([]);
});

it.each(promptTools)('submits the selected $id with the original prompt', tool => {
  const selections = [{sourceId: TOOL_SOURCE, id: tool.id, title: tool.title}];
  const content = 'План на неделю';
  expect(selectedTool(selections)).toEqual(tool);
  expect(resolveToolRequest({content, selections})).toEqual({content, mode: tool.id});
  expect(resolveToolRequest({content, selections: []})).toEqual({content});
});

it.each([
  ['@Презентация Обзор', 'presentation'],
  ['@PPTX  Обзор', 'presentation'],
  ['@slides\nОбзор', 'presentation'],
  ['@Виджет Обзор', 'widget'],
  ['@widget Обзор', 'widget'],
])('understands pasted prompts starting with %s', (content, mode) => {
  expect(resolveToolRequest({content})).toEqual({content: 'Обзор', mode});
});

it.each(['user@widget.com', 'Привет @виджет', '@somebody привет', '@widget-test example', '@slides'])(
  'leaves %s untouched', content => {
    expect(resolveToolRequest({content})).toEqual({content});
  },
);

it('uses the explicit selection and ignores IDs belonging to other sources', () => {
  const content = '@widget Обзор';
  const selection = {sourceId: TOOL_SOURCE, id: 'presentation', title: 'Презентация'};
  expect(resolveToolRequest({content, selections: [selection]})).toEqual({mode: 'presentation', content});
  expect(selectedTool([{...selection, sourceId: 'files'}])).toBeUndefined();
  expect(selectedTool([{...selection, id: 'unsupported'}])).toBeUndefined();
});
