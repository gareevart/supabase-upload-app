import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type { Database } from '@/lib/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { withApiAuth } from '@/app/auth/withApiAuth';
import { claimNewsletterBroadcast, NoNewsletterRecipients, sendNewsletterBroadcast } from '@/lib/newsletter-broadcast';
import { markdownToHtml } from '@/app/utils/markdownToHtml';
import { processBase64Images } from '@/app/utils/imageProcessor';

// Force dynamic rendering for this API route
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL as string;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string;

// POST handler to send a broadcast
export const POST = withApiAuth(async (request: NextRequest, user: { id: string }) => {
  try {
    const body = await request.json();
    const { id } = body;

    // Validate required fields
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
      return NextResponse.json(
        { error: 'Missing required field: id' },
        { status: 400 }
      );
    }

    // Create a new supabase client for this request
    const supabase = createServerClient<Database>(
      supabaseUrl,
      supabaseAnonKey,
      {
        cookies: {
          get: (name: string) => request.cookies.get(name)?.value,
          set: (name: string, value: string, options: CookieOptions) => {
            request.cookies.set({
              name,
              value,
              ...options,
            });
          },
          remove: (name: string, options: CookieOptions) => {
            request.cookies.delete(name);
          },
        },
      }
    ) as unknown as SupabaseClient<Database>;

    // Get user profile to check role
    const { data: profile } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', user.id)
      .in('role', ['admin', 'editor'])
      .limit(1)
      .maybeSingle();

    // Check if user has admin or editor role
    if (!profile || !profile.role || !['admin', 'editor'].includes(profile.role)) {
      return NextResponse.json(
        { error: 'Forbidden: Requires admin or editor role' },
        { status: 403 }
      );
    }

    const broadcast = await claimNewsletterBroadcast(supabase, id);
    if (!broadcast) return NextResponse.json({ error: 'Broadcast is not ready to send' }, { status: 409 });

    try {
      // Process base64 images in HTML content before sending
      let emailHtml = broadcast.content_html || markdownToHtml(typeof broadcast.content === 'string' ? broadcast.content : '');

      // Process base64 images and upload them to storage
      const { html: processedHtml, uploadedImages } = await processBase64Images(emailHtml, broadcast.user_id ?? user.id);

      console.log('Email sending - base64 images processed:', {
        originalImageCount: uploadedImages.length,
        processedHtmlLength: processedHtml.length
      });

      const delivery = await sendNewsletterBroadcast(broadcast, processedHtml);

      // Update broadcast with success status
      const { error: successUpdateError } = await supabase
        .from('sent_mails')
        .update({
          status: 'sent',
          broadcast_id: delivery.id,
          sent_at: new Date().toISOString(),
          total_recipients: delivery.sentCount
        })
        .eq('id', id).eq('status', 'sending');

      if (successUpdateError) {
        console.error('Error updating broadcast after sending:', successUpdateError);
      }

      return NextResponse.json({
        success: true,
        data: {
          broadcast_id: delivery.id,
          recipients: delivery.sentCount
        }
      });

    } catch (sendError) {
      const noRecipients = sendError instanceof NoNewsletterRecipients;
      if (!noRecipients) console.error('Broadcast delivery failed:', id);

      // Update broadcast with error status
      const { error: errorUpdateError } = await supabase
        .from('sent_mails')
        .update({
          status: 'failed'
        })
        .eq('id', id).eq('status', 'sending');

      if (errorUpdateError) {
        console.error('Error updating broadcast after failure:', errorUpdateError);
      }

      return NextResponse.json(
        { error: noRecipients ? 'No confirmed newsletter recipients remain' : 'Failed to send broadcast' },
        { status: noRecipients ? 422 : 500 }
      );
    }

  } catch (error) {
    console.error('Error in POST /api/broadcasts/send:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
});