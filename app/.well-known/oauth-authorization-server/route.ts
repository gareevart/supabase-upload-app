import {json, serverMetadata} from '@/lib/gareev-mcp/oauth-protocol';
export function GET() { return json(serverMetadata); }
export {clientOptions as OPTIONS} from '@/lib/gareev-mcp/oauth-protocol';
