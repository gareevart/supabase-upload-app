'use client';

import {useEffect, useId, useRef, useState} from 'react';
import {Button, Dialog, Icon, Text} from '@gravity-ui/uikit';
import {ArrowRightToSquare, Copy} from '@gravity-ui/icons';
import type {Terminal} from '@xterm/xterm';
import {MAX_TERMINAL_PASTE, prepareTerminalPaste, terminalText} from '@/lib/playground/terminal-clipboard';
import type {MessageKey} from './messages';
import styles from './playground.module.css';

type Mode = 'paste' | 'copy';
type Status = 'terminalPasteBlocked' | 'terminalCopyDone' | 'terminalCopyBlocked' | 'terminalPasteTooLarge' | 'terminalPasteOneLine';
type Props = {
  getTerminal: () => Terminal | undefined;
  enabled: boolean;
  msg: (key: MessageKey) => string;
};

export default function TerminalClipboard({getTerminal, enabled, msg}: Props) {
  const [mode, setMode] = useState<Mode | null>(null);
  const [text, setText] = useState('');
  const [status, setStatus] = useState<Status>();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const clipboardAction = useRef(0);
  const labelId = useId();
  const hintId = useId();

  useEffect(() => {
    if (mode === 'copy' && textarea.current) {
      textarea.current.scrollTop = textarea.current.scrollHeight;
    }
  }, [mode]);

  function open(next: Mode) {
    const terminal = getTerminal();
    if (!terminal || !enabled) return;
    clipboardAction.current++;
    setStatus(undefined);
    setText(next === 'copy' ? terminalText(terminal) : '');
    setMode(next);
  }

  function close() {
    clipboardAction.current++;
    setMode(null);
    setText('');
    setStatus(undefined);
  }

  function submitPaste() {
    const terminal = getTerminal();
    if (!enabled || !terminal) return;
    const {text: input, error} = prepareTerminalPaste(text, terminal.modes.bracketedPasteMode);
    if (!input) { setStatus(error); return; }
    terminal.paste(input);
    close();
    window.requestAnimationFrame(() => terminal.focus());
  }

  async function readClipboard() {
    const action = ++clipboardAction.current;
    setStatus(undefined);
    try {
      const value = await navigator.clipboard.readText();
      if (clipboardAction.current === action) {
        if (value.length > MAX_TERMINAL_PASTE) {setStatus('terminalPasteTooLarge'); return;}
        setText(value);
      }
    } catch {
      if (clipboardAction.current === action) {
        setStatus('terminalPasteBlocked');
        textarea.current?.focus();
      }
    }
  }

  async function copySelection() {
    const target = textarea.current;
    if (!target || !text) return;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const copied = start !== end ? text.slice(start, end) : text;
    const action = ++clipboardAction.current;
    try {
      await navigator.clipboard.writeText(copied);
      if (clipboardAction.current === action) setStatus('terminalCopyDone');
    } catch {
      if (clipboardAction.current === action) {
        target.focus();
        target.setSelectionRange(start !== end ? start : 0, start !== end ? end : text.length);
        setStatus('terminalCopyBlocked');
      }
    }
  }

  return <>
    <Button size="m" view="flat" className={styles.clipboardButton} aria-label={msg('terminalPaste')}
      title={msg('terminalPaste')} disabled={!enabled} onClick={() => open('paste')}>
      <Icon data={ArrowRightToSquare} size={16} /><span className={styles.clipboardLabel}>{msg('terminalPaste')}</span>
    </Button>
    <Button size="m" view="flat" className={styles.clipboardButton} aria-label={msg('terminalCopy')}
      title={msg('terminalCopy')} disabled={!enabled} onClick={() => open('copy')}>
      <Icon data={Copy} size={16} /><span className={styles.clipboardLabel}>{msg('terminalCopy')}</span>
    </Button>
    <Dialog open={mode !== null} onOpenChange={(nextOpen) => { if (!nextOpen) close(); }} maxWidth="s" fullWidth className={styles.terminalClipboardDialog} contentOverflow="auto" aria-labelledby={labelId}
      initialFocus={mode === 'paste' ? textarea : undefined}>
      {mode && <>
        <Dialog.Header caption={msg(mode === 'paste' ? 'terminalPasteTitle' : 'terminalCopyTitle')} id={labelId} />
        <Dialog.Body>
          <div className={styles.terminalClipboard}>
            <Text as="p" variant="body-1" color="secondary" id={hintId}>
              {msg(mode === 'paste' ? 'terminalPasteHint' : 'terminalCopyHint')}
            </Text>
            <textarea
              ref={textarea}
              aria-label={msg(mode === 'paste' ? 'terminalPasteInput' : 'terminalCopyInput')}
              aria-describedby={hintId}
              rows={mode === 'paste' ? 4 : 8}
              readOnly={mode === 'copy'}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              maxLength={mode === 'paste' ? MAX_TERMINAL_PASTE : undefined}
              value={text}
              onChange={event => { clipboardAction.current++; setText(event.target.value); setStatus(undefined); }}
            />
            <div className={styles.terminalClipboardActions}>
              {mode === 'paste' && <Button size="m" view="outlined" onClick={() => void readClipboard()}>
                {msg('terminalClipboardRead')}
              </Button>}
              {mode === 'copy' && <Button size="m" view="action" disabled={!text} onClick={() => void copySelection()}>
                {msg('terminalCopySelection')}
              </Button>}
            </div>
            {status && <Text role="status" variant="body-1" color="secondary">{msg(status)}</Text>}
          </div>
        </Dialog.Body>
        {mode === 'paste' && <Dialog.Footer textButtonApply={msg('terminalPasteApply')} textButtonCancel={msg('cancel')}
          propsButtonCancel={{size: 'm'}} propsButtonApply={{size: 'm', disabled: !text.trim() || !enabled}} onClickButtonApply={submitPaste} onClickButtonCancel={close} />}
        {mode === 'copy' && <Dialog.Footer propsButtonCancel={{size: 'm'}} textButtonCancel={msg('terminalClipboardClose')} onClickButtonCancel={close} />}
      </>}
    </Dialog>
  </>;
}
