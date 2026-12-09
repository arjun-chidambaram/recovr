import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { IMAGE_CONSTRAINTS } from '../_shared/config.ts';
import {
  createServiceClient,
  getCorsHeaders,
  jsonResponse,
  requireAuthenticatedUser,
} from '../_shared/supabaseHelpers.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, req);
  }

  try {
    const user = await requireAuthenticatedUser(req);
    const body = (await req.json()) as { paths?: string[] };
    const paths = Array.isArray(body.paths)
      ? body.paths.filter((p) => typeof p === 'string' && p.length > 0 && !p.includes('..')).slice(0, 50)
      : [];

    if (paths.length === 0) {
      return jsonResponse({ urls: {} }, 200, req);
    }

    const service = createServiceClient();
    const [{ data: lostRows }, { data: foundRows }] = await Promise.all([
      service.from('lost_items').select('id, image_path, status, user_id').in('image_path', paths),
      service.from('found_items').select('id, image_path, status, user_id').in('image_path', paths),
    ]);

    const candidateRows = [
      ...((lostRows ?? []) as Array<{ id: string; image_path: string; status: string; user_id: string }>),
      ...((foundRows ?? []) as Array<{ id: string; image_path: string; status: string; user_id: string }>),
    ];

    const hasClosedRows = candidateRows.some(
      (r) => (r.status === 'returned' || r.status === 'closed') && r.user_id !== user.id
    );

    const participantItemIds = new Set<string>();
    if (hasClosedRows && !user.isAdmin) {
      const { data: userClaims } = await service
        .from('claims')
        .select('lost_item_id, found_item_id')
        .or(`claimant_id.eq.${user.id},finder_id.eq.${user.id}`);
      for (const claim of (userClaims ?? []) as Array<{ lost_item_id: string; found_item_id: string }>) {
        participantItemIds.add(claim.lost_item_id);
        participantItemIds.add(claim.found_item_id);
      }
    }

    const allowedSet = new Set<string>();
    for (const row of candidateRows) {
      const isClosed = row.status === 'returned' || row.status === 'closed';
      if (!isClosed || user.isAdmin || row.user_id === user.id || participantItemIds.has(row.id)) {
        allowedSet.add(row.image_path);
      }
    }
    const verifiedPaths = paths.filter((p) => allowedSet.has(p));

    if (verifiedPaths.length === 0) {
      return jsonResponse({ urls: {}, expiresInSeconds: IMAGE_CONSTRAINTS.signedUrlTtlSeconds }, 200, req);
    }

    const { data, error } = await service.storage
      .from('item-photos')
      .createSignedUrls(verifiedPaths, IMAGE_CONSTRAINTS.signedUrlTtlSeconds);

    if (error || !data) {
      return jsonResponse({ error: error?.message ?? 'Failed to create signed URLs.' }, 500, req);
    }

    const urls: Record<string, string> = {};
    for (const item of data) {
      if (item.path && item.signedUrl) {
        urls[item.path] = item.signedUrl;
      }
    }

    return jsonResponse({ urls, expiresInSeconds: IMAGE_CONSTRAINTS.signedUrlTtlSeconds }, 200, req);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected server error';
    if (msg.startsWith('UNAUTHORIZED:')) {
      return jsonResponse({ error: msg }, 401, req);
    }
    return jsonResponse({ error: msg }, 500, req);
  }
});
