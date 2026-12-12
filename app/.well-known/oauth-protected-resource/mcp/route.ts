import {json, resourceMetadata} from '@/lib/gareev-mcp/oauth-protocol';
export function GET() { return json(resourceMetadata); }
export {clientOptions as OPTIONS} from '@/lib/gareev-mcp/oauth-protocol';
