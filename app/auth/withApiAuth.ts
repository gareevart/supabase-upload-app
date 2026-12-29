import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type { Database } from '@/lib/types';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL as string;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string;

type SessionCookie = { name: string; value: string; options: CookieOptions };

function createRequestSupabaseClient(req: NextRequest, pending: Map<string, SessionCookie>) {
  return createServerClient<Database>(
    supabaseUrl,
    supabaseAnonKey,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (cookies: SessionCookie[]) => {
          for (const cookie of cookies) {
            req.cookies.set(cookie.name, cookie.value);
            pending.set(cookie.name, cookie);
          }
        },
      },
    }
  );
}

const corsHeaders = {
  'Access-Control-Allow-Origin': process.env.NEXT_PUBLIC_APP_URL || '*',
  'Access-Control-Allow-Credentials': 'true',
};

export const withApiAuth = (handler: (req: NextRequest, user: { id: string }) => Promise<NextResponse>) => {
  return async (req: NextRequest) => {
    const pending = new Map<string, SessionCookie>();
    const finalize = (response: NextResponse) => {
      for (const [name, value] of Object.entries(corsHeaders)) response.headers.set(name, value);
      for (const { name, value, options } of pending.values()) response.cookies.set(name, value, options);
      if (pending.size) response.headers.set('Cache-Control', 'private, no-store');
      return response;
    };
    let userId: string;
    try {
      const client = createRequestSupabaseClient(req, pending);
      // Preserve cookie precedence for callers that send both credentials.
      let result = await client.auth.getUser();
      const authorization = req.headers.get('authorization');
      if (!result.data.user && authorization?.startsWith('Bearer ') && !authorization.startsWith('Bearer sk_')) {
        result = await client.auth.getUser(authorization.slice(7));
      }
      if (result.error || !result.data.user) {
        const unavailable = result.error && (result.error.status === 0 || (result.error.status ?? 0) >= 500);
        return finalize(NextResponse.json(
          { error: unavailable ? 'Authentication service unavailable' : 'Unauthorized' },
          { status: unavailable ? 503 : 401, headers: { 'Cache-Control': 'private, no-store' } },
        ));
      }
      userId = result.data.user.id;
    } catch {
      return finalize(NextResponse.json({ error: 'Authentication service unavailable' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } }));
    }

    try {
      return finalize(await handler(req, { id: userId }));
    } catch (error) {
      console.error('API handler failed:', error);
      return finalize(NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: { 'Cache-Control': 'private, no-store' } }));
    }
  };
};
