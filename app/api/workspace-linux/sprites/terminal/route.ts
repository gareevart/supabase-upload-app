import {upgradeWebSocket} from '@vercel/functions';
import {NextResponse, type NextRequest} from 'next/server';
import {runtimeProject} from '@/lib/workspace-runtime/project-query';
import {withApiAuth} from '@/app/auth/withApiAuth';
import {spritesTerminalEnabled, workspacePilot} from '@/lib/workspace-runtime/registry';
import {bridgeTerminal} from '@/lib/workspace-runtime/terminal';
import {terminalTickets} from '@/lib/workspace-runtime/terminal-ticket';

export const runtime = 'nodejs';
export const maxDuration = 300;

const headers = {'Cache-Control': 'private, no-store'};
const reject = (status: number) => new NextResponse(null, {status, headers});
const isUpgrade = (req: NextRequest) =>
  req.headers.get('upgrade')?.toLowerCase() === 'websocket' || req.headers.has('sec-websocket-key');

const authenticated = withApiAuth(async (req, user) => {
  const projectId = runtimeProject(req.nextUrl, isUpgrade(req));
  if (!projectId) return reject(400);
  // The HTTP request ends at upgrade. The socket owns its own cancellation.
  const controller = new AbortController();
  const provider = workspacePilot(user.id, controller.signal, projectId);
  if (!provider) return reject(404);
  if (!isUpgrade(req)) return NextResponse.json({enabled: true}, {headers});

  try {
    const tickets = terminalTickets(process.env.WORKSPACE_SPRITES_TOKEN ?? '', [
      user.id, req.nextUrl.origin, process.env.WORKSPACE_SPRITE_ID ?? '',
      process.env.VERCEL_ENV ?? '', process.env.VERCEL_DEPLOYMENT_ID ?? '', projectId,
    ]);
    const resume = req.nextUrl.searchParams.has('resume');
    const response = await upgradeWebSocket(client => {
      bridgeTerminal(client, provider, controller, {tickets, resume});
    }, {maxPayload: 64 * 1024});
    return new NextResponse(null, {status: response.status, headers});
  } catch {
    controller.abort();
    return reject(503);
  }
});

export function GET(req: NextRequest) {
  if (!spritesTerminalEnabled()) return reject(404);
  const origin = req.headers.get('origin');
  const site = req.headers.get('sec-fetch-site');
  if (req.headers.has('authorization') || (site && site !== 'same-origin') ||
      ((origin !== null || isUpgrade(req)) && origin !== req.nextUrl.origin)) return reject(403);
  return authenticated(req);
}
