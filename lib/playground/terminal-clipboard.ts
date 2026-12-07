import type {Terminal} from '@xterm/xterm';

export const MAX_TERMINAL_PASTE = 16 * 1024;
export const MAX_TERMINAL_COPY_ROWS = 1500;

// Only text can enter a PTY via the clipboard dialog. Strip trailing Enter
// and control codes, including a possible injected end-of-bracketed-paste.
export function prepareTerminalPaste(value: string, bracketed: boolean) {
  const text = value.replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
    .replace(/\n+$/, '');
  if (!text.trim()) return {text: '', error: undefined};
  if (new TextEncoder().encode(text).length > MAX_TERMINAL_PASTE) {
    return {text: '', error: 'terminalPasteTooLarge' as const};
  }
  if (text.includes('\n') && !bracketed) {
    return {text: '', error: 'terminalPasteOneLine' as const};
  }
  return {text, error: undefined};
}

export function terminalText(terminal: Pick<Terminal, 'getSelection' | 'buffer'>) {
  const selection = terminal.getSelection();
  if (selection) return selection;
  const buffer = terminal.buffer.active;
  const rows: string[] = [];
  for (let i = Math.max(0, buffer.length - MAX_TERMINAL_COPY_ROWS); i < buffer.length; i++) {
    const row = buffer.getLine(i);
    if (!row) continue;
    const nextIsWrapped = !!buffer.getLine(i + 1)?.isWrapped;
    if (row.isWrapped && rows.length) rows[rows.length - 1] += row.translateToString(!nextIsWrapped);
    else rows.push(row.translateToString(!nextIsWrapped));
  }
  return rows.join('\n').replace(/\n+$/, '');
}
