import 'server-only';
import {spritesProvider} from './providers/sprites';
import type {TerminalProvider} from './types';

export function spritesPreviewEnabled() {
  return process.env.VERCEL_ENV === 'preview' && process.env.WORKSPACE_SPRITES === '1';
}

export function spritesTerminalEnabled() {
  return spritesPreviewEnabled() && process.env.WORKSPACE_SPRITES_TERMINAL === '1';
}

// Single-owner pilot. No runtime identifiers or credentials come from the client.
export function workspacePilot(userId: string, signal: AbortSignal): TerminalProvider | null {
  if (!spritesPreviewEnabled() || !userId || userId !== process.env.WORKSPACE_SPRITES_OWNER_ID) return null;
  const name = process.env.WORKSPACE_SPRITE_NAME;
  const id = process.env.WORKSPACE_SPRITE_ID;
  const token = process.env.WORKSPACE_SPRITES_TOKEN;
  if (!name || !/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name) || name.includes('--')) return null;
  if (!id?.trim() || !token || /\s/.test(token)) return null;
  return spritesProvider({name, id, token}, signal);
}
