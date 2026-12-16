export const WORKSPACE_CODEX_MODEL = 'gpt-6-luna';
export const CODEX_REQUEST_BYTES = 512 * 1024;

const localToolNames = new Set(['exec_command', 'write_stdin', 'apply_patch', 'shell', 'shell_command']);

const responseItemTypes = new Set([
  'message', 'input_text', 'output_text', 'refusal', 'reasoning', 'summary_text', 'reasoning_text',
  'function_call', 'function_call_output', 'custom_tool_call', 'custom_tool_call_output',
]);

// Only inline text/tool history: no remote images, stored response references,
// provider-side tools, or other input types that can reach external resources.
function textHistory(items: unknown, depth = 0): boolean {
  if (typeof items === 'string') return true;
  if (!Array.isArray(items) || depth > 4) return false;
  return items.every(item => {
    if (!item || typeof item !== 'object' || !responseItemTypes.has(item.type)) return false;
    return (item.content === undefined || textHistory(item.content, depth + 1)) &&
      (item.summary === undefined || textHistory(item.summary, depth + 1)) &&
      (item.output === undefined || textHistory(item.output, depth + 1));
  });
}

export function workspaceCodexPayload(raw: unknown) {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (value.model !== WORKSPACE_CODEX_MODEL || !Array.isArray(value.input) || !textHistory(value.input)
    || value.stream !== true || value.previous_response_id || value.conversation) return null;
  const requestedTools = value.tools ?? [];
  if (!Array.isArray(requestedTools) || requestedTools.length > 50 || requestedTools.some(tool =>
    !tool || typeof tool !== 'object' || !['function', 'custom', 'namespace'].includes(tool.type))) return null;
  // The client also advertises internal namespaces, including multi-agent and
  // goals tools. Do not send those or provider-hosted tools to the model.
  const tools = requestedTools.filter(tool => tool.type !== 'namespace' && localToolNames.has(tool.name));
  return {
    model: WORKSPACE_CODEX_MODEL, stream: true, store: false,
    max_output_tokens: 8192,
    input: value.input, tools, tool_choice: 'auto', parallel_tool_calls: value.parallel_tool_calls === true,
    include: ['reasoning.encrypted_content'],
    ...(typeof value.instructions === 'string' ? {instructions: value.instructions} : {}),
    ...(value.reasoning && typeof value.reasoning === 'object' ? {reasoning: value.reasoning} : {}),
  };
}

export async function readCodexRequest(request: Request): Promise<unknown> {
  const length = request.headers.get('content-length');
  if (length && (!/^\d+$/.test(length) || Number(length) > CODEX_REQUEST_BYTES)) throw new Error('too large');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('missing body');
  let total = 0;
  let json = '';
  const decoder = new TextDecoder('utf-8', {fatal: true});
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > CODEX_REQUEST_BYTES) throw new Error('too large');
      json += decoder.decode(value, {stream: true});
    }
    return JSON.parse(json + decoder.decode());
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
