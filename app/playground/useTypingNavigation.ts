import { useCallback, useEffect, useRef } from 'react';

const HIDE_AFTER_MS = 5_000;
const IDLE_AFTER_MS = 10_000;
const HIDDEN_CLASS = 'playground-nav-hidden';

export function useTypingNavigation(enabled: boolean) {
  const onEdit = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled) return;

    const mobile = window.matchMedia('(max-width: 767px)');
    let hideTimer: number | undefined;
    let idleTimer: number | undefined;

    const reset = () => {
      window.clearTimeout(hideTimer);
      window.clearTimeout(idleTimer);
      hideTimer = idleTimer = undefined;
      document.body.classList.remove(HIDDEN_CLASS);
    };

    onEdit.current = () => {
      if (!mobile.matches) return;

      // Start the hide countdown on the first edit, not on every keystroke.
      if (idleTimer === undefined) {
        hideTimer = window.setTimeout(() => document.body.classList.add(HIDDEN_CLASS), HIDE_AFTER_MS);
      }

      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(reset, IDLE_AFTER_MS);
    };

    mobile.addEventListener('change', reset);
    return () => {
      mobile.removeEventListener('change', reset);
      onEdit.current = null;
      reset();
    };
  }, [enabled]);

  return useCallback(() => onEdit.current?.(), []);
}
