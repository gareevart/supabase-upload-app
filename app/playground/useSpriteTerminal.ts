import {useEffect, useState} from 'react';
import {useAuth} from '@/app/contexts/AuthContext';

// The server authorizes both discovery and the upgrade. Never cache access
// across accounts or mount a previous owner's terminal for a new session.
export function useSpriteTerminal(enabled: boolean) {
  const {user, loading} = useAuth();
  const account = enabled ? user?.id : undefined;
  const [access, setAccess] = useState<{account: string; allowed: boolean}>();
  useEffect(() => {
    setAccess(undefined);
    if (!account) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      controller.abort();
      setAccess({account, allowed: false});
    }, 10_000);
    void fetch('/api/workspace-linux/sprites/terminal', {
      mode: 'same-origin', credentials: 'same-origin', cache: 'no-store',
      signal: controller.signal, redirect: 'error',
    }).then(async response => {
      const allowed = response.ok && (await response.json()).enabled === true;
      if (!controller.signal.aborted) setAccess({account, allowed});
    }).catch(() => {
      if (!controller.signal.aborted) setAccess({account, allowed: false});
    }).finally(() => window.clearTimeout(timer));
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [account]);
  return {
    owner: account && access?.account === account && access.allowed ? account : undefined,
    pending: enabled && (loading || (!!account && access?.account !== account)),
  };
}
