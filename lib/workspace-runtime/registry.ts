import 'server-only';
import {spritesProvider} from './providers/sprites';
import type {TerminalProvider} from './types';

export function spritesPreviewEnabled() {
  // A copy of the Preview settings must not turn on the production runner.
  const target = process.env.VERCEL_ENV;
  const flag = process.env.WORKSPACE_SPRITES;
  return (target === 'preview' && flag === '1') || (target === 'production' && flag === 'owner');
}

export function spritesTerminalEnabled() {
  return spritesPreviewEnabled() && process.env.WORKSPACE_SPRITES_TERMINAL === '1';
}

// Single-owner pilot. The project ID only chooses a directory within the fixed binding.
export function workspacePilot(userId: string, signal: AbortSignal, projectId?: string): TerminalProvider | null {
  if (!spritesPreviewEnabled() || !userId || userId !== process.env.WORKSPACE_SPRITES_OWNER_ID) return null;
  const name = process.env.WORKSPACE_SPRITE_NAME;
  const id = process.env.WORKSPACE_SPRITE_ID;
  const token = process.env.WORKSPACE_SPRITES_TOKEN;
  if (!name || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name) || name.includes('--')) return null;
  if (!id?.trim() || !token || /\s/.test(token)) return null;
  return spritesProvider({name, id, token}, signal, projectId);
}
