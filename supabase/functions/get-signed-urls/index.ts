import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { IMAGE_CONSTRAINTS } from '../_shared/config.ts';
import {
  corsHeaders,
  createServiceClient,
  jsonResponse,
  requireAuthenticatedUser,
} from '../_shared/supabaseHelpers.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  try {
    await requireAuthenticatedUser(req);
    const body = (await req.json()) as { paths?: string[] };
    const paths = Array.isArray(body.paths)
      ? body.paths.filter((p) => typeof p === 'string' && p.length > 0 && !p.includes('..')).slice(0, 50)
      : [];

    if (paths.length === 0) {
      return jsonResponse({ urls: {} });
    }

    const service = createServiceClient();
    const [{ data: lostPaths }, { data: foundPaths }] = await Promise.all([
      service.from('lost_items').select('image_path').in('image_path', paths),
      service.from('found_items').select('image_path').in('image_path', paths),
    ]);
    const allowedSet = new Set([
      ...(lostPaths ?? []).map((r) => r.image_path as string),
      ...(foundPaths ?? []).map((r) => r.image_path as string),
    ]);
    const verifiedPaths = paths.filter((p) => allowedSet.has(p));

    if (verifiedPaths.length === 0) {
      return jsonResponse({ urls: {}, expiresInSeconds: IMAGE_CONSTRAINTS.signedUrlTtlSeconds });
    }

    const { data, error } = await service.storage
      .from('item-photos')
      .createSignedUrls(verifiedPaths, IMAGE_CONSTRAINTS.signedUrlTtlSeconds);

    if (error || !data) {
      return jsonResponse({ error: error?.message ?? 'Failed to create signed URLs.' }, 500);
    }

    const urls: Record<string, string> = {};
    for (const item of data) {
      if (item.path && item.signedUrl) {
        urls[item.path] = item.signedUrl;
      }
    }

    return jsonResponse({ urls, expiresInSeconds: IMAGE_CONSTRAINTS.signedUrlTtlSeconds });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected server error';
    if (msg.startsWith('UNAUTHORIZED:')) {
      return jsonResponse({ error: msg }, 401);
    }
    return jsonResponse({ error: msg }, 500);
  }
});
