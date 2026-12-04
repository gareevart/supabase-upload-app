import { authorizeMcp, buildGareevMcp } from '@/lib/gareev-mcp/db';
import { mcpHandler } from '@/lib/gareev-mcp/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 15;

const handle = mcpHandler(authorizeMcp, buildGareevMcp);
export const POST = handle;
export const GET = handle;
export const DELETE = handle;
