import '@testing-library/jest-dom';
import {ThemeProvider} from '@gravity-ui/uikit';
import {TextEncoder} from 'node:util';
import {fireEvent, render, screen, waitFor} from '@testing-library/react';
import type {Terminal} from '@xterm/xterm';
import TerminalClipboard from '../TerminalClipboard';
import {prepareTerminalPaste, terminalText} from '@/lib/playground/terminal-clipboard';

beforeEach(() => {
  Object.assign(globalThis, {TextEncoder});
  Object.defineProperty(window, 'matchMedia', {configurable: true, value: (media: string) => ({
    media, matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn(),
    addListener: jest.fn(), removeListener: jest.fn(), dispatchEvent: jest.fn(),
  })});
});

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
afterEach(() => {
  if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

function setup(bracketed = false) {
  const t = {
    modes: {bracketedPasteMode: bracketed},
    paste: jest.fn(),
    focus: jest.fn(),
    getSelection: () => '',
    buffer: {active: {
      length: 3,
      getLine: (i: number) => ({
        isWrapped: i === 1,
        translateToString: (trim?: boolean) => {
          const value = ['ubuntu:# apt up', 'date      ', 'Done      '][i];
          return trim ? value.trimEnd() : value;
        },
      }),
    }},
  };
  render(<ThemeProvider theme="light"><TerminalClipboard enabled getTerminal={() => t as unknown as Terminal} msg={key => key} /></ThemeProvider>);
  return t;
}

test('uses medium Gravity UI buttons in the toolbar and clipboard dialog actions', () => {
  setup();
  const paste = screen.getByRole('button', {name: 'terminalPaste'});
  expect(paste).toHaveClass('g-button_size_m');
  expect(screen.getByRole('button', {name: 'terminalCopy'})).toHaveClass('g-button_size_m');
  fireEvent.click(paste);
  for (const name of ['terminalClipboardRead', 'terminalPasteApply', 'cancel']) {
    expect(screen.getByRole('button', {name})).toHaveClass('g-button_size_m');
  }
});

test('inserts a command without an automatic Enter, including a trailing copied CRLF', () => {
  const terminal = setup();
  fireEvent.click(screen.getByRole('button', {name: 'terminalPaste'}));
  fireEvent.change(screen.getByRole('textbox', {name: 'terminalPasteInput'}), {target: {value: 'apt update\r\n'}});
  expect(terminal.paste).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: 'terminalPasteApply'}));
  expect(terminal.paste).toHaveBeenCalledWith('apt update');
});

test('previews clipboard text before inserting and preserves the native paste fallback', async () => {
  const terminal = setup();
  const readText = jest.fn().mockResolvedValueOnce('apt update').mockRejectedValueOnce(new Error('denied'));
  Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {readText}});
  fireEvent.click(screen.getByRole('button', {name: 'terminalPaste'}));
  fireEvent.click(screen.getByRole('button', {name: 'terminalClipboardRead'}));
  await waitFor(() => expect(screen.getByRole('textbox', {name: 'terminalPasteInput'})).toHaveValue('apt update'));
  expect(terminal.paste).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', {name: 'terminalClipboardRead'}));
  expect(await screen.findByText('terminalPasteBlocked')).toBeInTheDocument();
});

test('rejoins soft-wrapped commands and copies only the selected text', async () => {
  setup();
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {writeText}});
  fireEvent.click(screen.getByRole('button', {name: 'terminalCopy'}));
  const input = screen.getByRole('textbox', {name: 'terminalCopyInput'}) as HTMLTextAreaElement;
  expect(input).toHaveValue('ubuntu:# apt update\nDone');
  expect(input.readOnly).toBe(true);
  input.setSelectionRange(9, 19);
  fireEvent.click(screen.getByRole('button', {name: 'terminalCopySelection'}));
  expect(writeText).toHaveBeenCalledWith('apt update');
  expect(await screen.findByText('terminalCopyDone')).toBeInTheDocument();
});

test('uses xterm selection where it already exists', () => {
  expect(terminalText({getSelection: () => 'only this'} as Pick<Terminal, 'getSelection' | 'buffer'>)).toBe('only this');
});

test('blocks multiline paste in applications without bracketed paste and limits the size by bytes', () => {
  expect(prepareTerminalPaste('echo one\necho two\r', false)).toEqual({text: '', error: 'terminalPasteOneLine'});
  expect(prepareTerminalPaste('echo one\necho two\r', true)).toEqual({text: 'echo one\necho two', error: undefined});
  expect(prepareTerminalPaste('я'.repeat(9000), true)).toEqual({text: '', error: 'terminalPasteTooLarge'});
});

test('strips control codes so pasted text cannot inject an Enter or leave bracketed mode', () => {
  expect(prepareTerminalPaste('echo\u001b[201~\u0003\r\r', true)).toEqual({text: 'echo[201~', error: undefined});
});
