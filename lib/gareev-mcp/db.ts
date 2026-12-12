import { createHash, randomUUID } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { Database } from '../types';
import { buildPublicMcp } from './publications';
import { MCP_KEY_NAME, type Identity } from './http';

function database() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !secret) throw new Error('Missing server database configuration');
  return createClient<Database>(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function authorizeMcp(key: string) {
  const db = database();
  const { data, error } = await db.rpc('validate_api_key', {
    key_hash_param: createHash('sha256').update(key).digest('hex'),
  });
  if (error) return { status: 503 as const };
  const validated = data?.[0];
  if (!validated?.is_valid || !validated.user_id) return { status: 401 as const };

  const [keyRecord, roleRecord] = await Promise.all([
    db.from('api_keys').select('id').eq('id', validated.key_id)
      .eq('user_id', validated.user_id).eq('name', MCP_KEY_NAME).eq('is_active', true).maybeSingle(),
    db.from('user_roles').select('user_id').eq('user_id', validated.user_id).eq('role', 'admin').maybeSingle(),
  ]);
  if (keyRecord.error || roleRecord.error) return { status: 503 as const };
  if (!keyRecord.data || !roleRecord.data) return { status: 403 as const };
  return { identity: { userId: validated.user_id } };
}

const limit = z.number().int().min(1).max(100).default(20);
const readonly = { readOnlyHint: true, openWorldHint: false };
const json = (data: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
});
const failure = (text = 'The requested data is unavailable.') => ({
  content: [{ type: 'text' as const, text }], isError: true as const,
});
const result = ({ data, error }: { data: unknown; error: unknown }) =>
  error ? failure() : json(data);

export function buildGareevMcp(identity: Identity) {
  if (identity.access === 'public-read') return buildPublicMcp();
  const {userId, access} = identity;
  const isOAuth = access === 'oauth-read';
  const db = database();
  const server = new McpServer({ name: 'gareev-app-mcp', version: '2.1.0' });

  server.registerTool('get_blog_posts', {
    description: 'List your own blog posts, including drafts when requested.',
    inputSchema: { publishedOnly: z.boolean().optional(), draftsOnly: z.boolean().optional(), limit },
    annotations: readonly,
  }, async (p) => {
    if (p.publishedOnly && p.draftsOnly) return failure('Choose only one publication filter.');
    let q = db.from('blog_posts').select('id,title,excerpt,slug,featured_image,created_at,updated_at,published')
      .eq('author_id', userId).order('created_at', { ascending: false }).limit(p.limit ?? 20);
    if (p.publishedOnly || p.draftsOnly) q = q.eq('published', Boolean(p.publishedOnly));
    return result(await q);
  });

  if (!isOAuth) server.registerTool('create_blog_post', {
    description: 'Create an unpublished draft owned by the authenticated administrator. This tool cannot publish.',
    inputSchema: {
      title: z.string().trim().min(1).max(100),
      content: z.string().trim().min(1).max(100_000),
      excerpt: z.string().trim().max(500).optional(),
      slug: z.string().max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).optional(),
      featured_image: z.string().url().max(2048).refine((s) => s.startsWith('https://')).optional(),
      published: z.literal(false).optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (p) => {
    const base = p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/, '');
    const slug = p.slug ?? `${base || 'draft'}-${randomUUID().slice(0, 12).replace('-', '')}`;
    const { data, error } = await db.from('blog_posts').insert({
      title: p.title, content: p.content, excerpt: p.excerpt, slug,
      featured_image: p.featured_image, author_id: userId, published: false,
    }).select('id,title,slug,published').single();
    if (error?.code === '23505') return failure('This slug is already in use.');
    return result({ data, error });
  });

  server.registerTool('get_broadcasts', {
    description: 'List your own newsletter broadcasts without recipients or message bodies.',
    inputSchema: { status: z.enum(['draft', 'scheduled', 'sending', 'sent', 'failed']).optional(), limit, offset: z.number().int().min(0).max(10_000).default(0) },
    annotations: readonly,
  }, async (p) => {
    const offset = p.offset ?? 0;
    let q = db.from('sent_mails').select('id,subject,status,scheduled_for,created_at,sent_at,total_recipients')
      .eq('user_id', userId).order('created_at', { ascending: false }).range(offset, offset + (p.limit ?? 20) - 1);
    if (p.status) q = q.eq('status', p.status);
    return result(await q);
  });

  if (!isOAuth) server.registerTool('get_subscribers', {
    description: 'List newsletter consent statuses and dates for administrative review; omits email addresses and tokens.',
    inputSchema: { active_only: z.boolean().default(true), limit },
    annotations: readonly,
  }, async (p) => {
    let q = db.from('subscribe').select('id,is_active,subscribe_status,subscribed_at,unsubscribed_at')
      .order('created_at', { ascending: false }).limit(p.limit ?? 20);
    if (p.active_only !== false) q = q.eq('is_active', true).eq('subscribe_status', true);
    return result(await q);
  });

  server.registerTool('get_broadcast_groups', {
    description: 'List your own newsletter groups, optionally including aggregated subscriber counts.',
    inputSchema: { include_subscriber_count: z.boolean().optional(), limit },
    annotations: readonly,
  }, async (p) => {
    const fields = 'id,name,description,is_default,created_at' as const;
    const q = db.from('broadcast_groups')
      .select(p.include_subscriber_count ? 'id,name,description,is_default,created_at,group_subscribers(count)' : fields)
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(p.limit ?? 20);
    return result(await q);
  });

  if (!isOAuth) server.registerTool('get_user_profiles', {
    description: 'List public profile names and avatars with roles for administrative review. Omits emails.',
    inputSchema: { role: z.enum(['admin', 'editor', 'moderator', 'user']).optional(), limit },
    annotations: readonly,
  }, async (p) => {
    let q = db.from('profiles').select('id,name,username,avatar_url,role')
      .order('created_at', { ascending: false }).limit(p.limit ?? 20);
    if (p.role) q = q.eq('role', p.role);
    return result(await q);
  });

  server.registerTool('get_images', {
    description: 'List your own uploaded images and optionally their tags.',
    inputSchema: { user_id: z.string().uuid().optional(), with_tags: z.boolean().optional(), limit },
    annotations: readonly,
  }, async (p) => {
    if (p.user_id && p.user_id !== userId) return failure('Only your own images are available.');
    const q = db.from('images').select(p.with_tags
      ? 'id,file_name,file_size,mime_type,public_url,created_at,image_tags(tag_id,tags(name,color))'
      : 'id,file_name,file_size,mime_type,public_url,created_at')
      .eq('user_id', userId).order('created_at', { ascending: false }).limit(p.limit ?? 20);
    return result(await q);
  });

  if (!isOAuth) server.registerTool('get_app_stats', {
    description: 'Get administrative aggregate counts; posts, broadcasts, images and groups are scoped to you.',
    annotations: readonly,
  }, async () => {
    const keys = ['blog_posts', 'subscribers', 'broadcasts', 'images', 'users', 'broadcast_groups'] as const;
    const counts = await Promise.all([
      db.from('blog_posts').select('id', { count: 'exact', head: true }).eq('author_id', userId),
      db.from('subscribe').select('id', { count: 'exact', head: true }).eq('is_active', true).eq('subscribe_status', true),
      db.from('sent_mails').select('id', { count: 'exact', head: true }).eq('user_id', userId),
      db.from('images').select('id', { count: 'exact', head: true }).eq('user_id', userId),
      db.from('profiles').select('id', { count: 'exact', head: true }),
      db.from('broadcast_groups').select('id', { count: 'exact', head: true }).eq('user_id', userId),
    ]);
    if (counts.some(({ error }) => error)) return failure();
    return json(Object.fromEntries(keys.map((k, i) => [k, counts[i].count])));
  });
  return server;
}
