import {workspaceCodexRoute} from '@/lib/playground/codex-server';

export const runtime = 'nodejs';
export const GET = workspaceCodexRoute('status');
