import {useEffect, useState} from 'react';
import {useAuth} from '@/app/contexts/AuthContext';

// The server authorizes both discovery and the upgrade. Never cache access
// across accounts or mount a previous owner's terminal for a new session.
export function useSpriteTerminal(enabled: boolean) {
  const {user} = useAuth();
  const account = enabled ? user?.id : undefined;
  const [owner, setOwner] = useState<string>();
  useEffect(() => {
    setOwner(undefined);
    if (!account) return;
    const controller = new AbortController();
    void fetch('/api/workspace-linux/sprites/terminal', {
      mode: 'same-origin', credentials: 'same-origin', cache: 'no-store',
      signal: controller.signal, redirect: 'error',
    }).then(async response => {
      if (response.ok && (await response.json()).enabled === true && !controller.signal.aborted) setOwner(account);
    }).catch(() => { /* An unavailable pilot must leave the default workspace usable. */ });
    return () => controller.abort();
  }, [account]);
  return account && owner === account ? owner : undefined;
}
