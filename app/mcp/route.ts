import { authorizeMcp, buildGareevMcp } from '@/lib/gareev-mcp/db';
import { authorizeMcpOAuth } from '@/lib/gareev-mcp/oauth-store';
import { mcpHandler } from '@/lib/gareev-mcp/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 15;

const handle = mcpHandler(authorizeMcp, buildGareevMcp, authorizeMcpOAuth);
export const POST = handle;
export const GET = handle;
export const DELETE = handle;
export {clientOptions as OPTIONS} from '@/lib/gareev-mcp/oauth-protocol';
