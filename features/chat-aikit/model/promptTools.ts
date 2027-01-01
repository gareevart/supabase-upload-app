import type {PromptSelection, TSubmitData} from '@gravity-ui/aikit';
import type {GenerationMode} from '@/hooks/useChatCompletion';

export const TOOL_SOURCE = 'chat-tools';
export const promptTools = [
  {
    id: 'presentation',
    title: 'slides.mode',
    description: 'chatTools.presentationDescription',
    placeholder: 'slides.placeholder',
    aliases: ['презентация', 'слайды', 'presentation', 'slides', 'pptx', 'powerpoint'],
  },
  {
    id: 'widget',
    title: 'chatTools.widget',
    description: 'chatTools.widgetDescription',
    placeholder: 'chatTools.widgetPlaceholder',
    aliases: ['виджет', 'widget'],
  },
] satisfies {id: GenerationMode; title: string; description: string; placeholder: string; aliases: string[]}[];

export function matchingTools(query: string) {
  const prefix = query.toLowerCase();
  return promptTools.filter(tool => tool.aliases.some(alias => alias.startsWith(prefix)));
}

export function selectedTool(selections?: readonly PromptSelection[]) {
  const selection = selections?.find(item => item.sourceId === TOOL_SOURCE);
  return promptTools.find(tool => tool.id === selection?.id);
}

export function resolveToolRequest({content, selections}: TSubmitData) {
  const selected = selectedTool(selections);
  if (selected) return {content, mode: selected.id};

  // A pasted prompt may contain a complete command without a picker selection.
  // Only consume a known leading token, never an address or a mention in prose.
  const match = /^\s*@(\S+)\s+(?=\S)/u.exec(content);
  if (!match) return {content};
  const tool = promptTools.find(item => item.aliases.includes(match[1].toLowerCase()));
  return tool ? {content: content.slice(match[0].length), mode: tool.id} : {content};
}
