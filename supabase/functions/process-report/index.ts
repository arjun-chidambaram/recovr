import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { GEMINI_CONFIG, IMAGE_CONSTRAINTS } from '../_shared/config.ts';
import {
  GeminiRateLimitError,
  GeminiTransientError,
  VisionValidationError,
  listSupportedGeminiModels,
} from '../_shared/agents/visionDetective.ts';
import { orchestrateReportPipeline } from '../_shared/orchestrator.ts';
import {
  createServiceClient,
  detectImageMimeType,
  getCorsHeaders,
  jsonResponse,
  makeCoordinatorDb,
  requireAuthenticatedUser,
} from '../_shared/supabaseHelpers.ts';
import type { MatchableItem, VisionAnalysis } from '../_shared/types.ts';

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: getCorsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405, req);
  }

  try {
    const user = await requireAuthenticatedUser(req);
    const body = (await req.json()) as {
      action?: 'process' | 'list_models';
      reportType?: 'lost' | 'found';
      itemId?: string;
    };

    if (body.action === 'list_models') {
      const geminiApiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
      const info = await listSupportedGeminiModels(geminiApiKey);
      return jsonResponse({
        configuredPrimary: GEMINI_CONFIG.model,
        fallbackModels: GEMINI_CONFIG.fallbackModels,
        apiBase: GEMINI_CONFIG.apiBase,
        status: info.status,
        availableModels: info.models,
      });
    }

    if (body.reportType !== 'lost' && body.reportType !== 'found') {
      return jsonResponse({ error: 'reportType must be "lost" or "found".' }, 400);
    }
    if (!body.itemId || typeof body.itemId !== 'string') {
      return jsonResponse({ error: 'itemId is required.' }, 400);
    }

    const service = createServiceClient();
    const table = body.reportType === 'lost' ? 'lost_items' : 'found_items';
    const timeField = body.reportType === 'lost' ? 'lost_at' : 'found_at';

    const { data: itemRow, error: itemError } = await service
      .from(table)
      .select('*')
      .eq('id', body.itemId)
      .single();

    if (itemError || !itemRow) {
      return jsonResponse({ error: 'Report not found.' }, 404);
    }

    if (itemRow.user_id !== user.id && !user.isAdmin) {
      return jsonResponse({ error: 'Forbidden: you do not own this report.' }, 403);
    }

    if (!itemRow.image_path) {
      return jsonResponse({ error: 'Report must include an uploaded photograph before running Vision Detective.' }, 400);
    }

    // Server-side AI rate limit: max 10 successful non-cached AI analyses per user per hour
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { count: recentAiCount, error: rateErr } = await service
      .from('agent_logs')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .eq('agent_name', 'vision_detective')
      .eq('status', 'succeeded')
      .gte('created_at', oneHourAgo);

    if (rateErr) {
      return jsonResponse({ error: 'Unable to verify AI rate limit.' }, 500);
    }

    if ((recentAiCount ?? 0) >= GEMINI_CONFIG.rateLimitPerHour) {
      return jsonResponse(
        {
          error: `AI analysis rate limit reached (${GEMINI_CONFIG.rateLimitPerHour} analyses per hour). Please wait before analyzing another photo.`,
          code: 'RATE_LIMIT_EXCEEDED',
        },
        429
      );
    }

    // Download image from private bucket with brief backoff for storage propagation, then validate magic bytes + size
    let fileBlob: Blob | null = null;
    let downloadError: { message?: string } | null = null;
    for (let dlAttempt = 0; dlAttempt < 4; dlAttempt++) {
      const res = await service.storage.from('item-photos').download(itemRow.image_path);
      if (res.data && !res.error) {
        fileBlob = res.data;
        downloadError = null;
        break;
      }
      downloadError = res.error;
      if (dlAttempt < 3) {
        await new Promise((resolve) => setTimeout(resolve, 400 * Math.pow(2, dlAttempt)));
      }
    }

    if (downloadError || !fileBlob) {
      return jsonResponse({ error: 'Could not retrieve uploaded photograph from private storage.' }, 400);
    }

    const imageBytes = new Uint8Array(await fileBlob.arrayBuffer());
    if (imageBytes.byteLength > IMAGE_CONSTRAINTS.maxBytes) {
      return jsonResponse({ error: 'Uploaded photograph exceeds 5 MB limit.' }, 400);
    }

    const detectedMime = detectImageMimeType(imageBytes);
    if (!detectedMime) {
      return jsonResponse(
        { error: 'Invalid image file signature. Only JPEG, PNG, and WebP photographs are allowed.' },
        400
      );
    }

    const geminiApiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
    const db = makeCoordinatorDb(service);

    const sourceItem: MatchableItem = {
      id: itemRow.id,
      user_id: itemRow.user_id,
      title: itemRow.title,
      description: itemRow.description,
      category: itemRow.category,
      location: itemRow.location,
      event_at: itemRow[timeField],
      ai_analysis: itemRow.ai_analysis,
      is_demo: Boolean(itemRow.is_demo),
    };

    const result = await orchestrateReportPipeline(
      {
        reportType: body.reportType,
        item: sourceItem,
        imageBytes,
        mimeType: detectedMime,
        userId: user.id,
      },
      {
        geminiApiKey,
        db,
        cache: {
          async getBySha256(sha256: string) {
            const { data } = await service
              .from('image_analysis_cache')
              .select('model_name, analysis')
              .eq('image_sha256', sha256)
              .maybeSingle();
            if (!data) return null;
            return {
              model_name: data.model_name as string,
              analysis: data.analysis as VisionAnalysis,
            };
          },
          async save(entry) {
            await service.from('image_analysis_cache').upsert(
              {
                image_sha256: entry.image_sha256,
                model_name: entry.model_name,
                analysis: entry.analysis,
                confidence: entry.confidence,
                is_demo: entry.is_demo,
              },
              { onConflict: 'image_sha256' }
            );
          },
        },
        async fetchCounterparts(reportType, isDemo) {
          const counterpartTable = reportType === 'lost' ? 'found_items' : 'lost_items';
          const counterpartTime = reportType === 'lost' ? 'found_at' : 'lost_at';
          const { data, error } = await service
            .from(counterpartTable)
            .select(
              `id, user_id, title, description, category, location, ${counterpartTime}, ai_analysis, is_demo`
            )
            .eq('is_demo', isDemo)
            .in('status', ['open', 'matched'])
            .neq('user_id', itemRow.user_id)
            .order('created_at', { ascending: false })
            .limit(100);
          if (error || !data) return [];
          const rows = data as unknown as Array<Record<string, unknown>>;
          return rows.map((row) => ({
            id: String(row.id),
            user_id: String(row.user_id),
            title: String(row.title),
            description: String(row.description),
            category: String(row.category),
            location: String(row.location),
            event_at: String(row[counterpartTime]),
            ai_analysis: (row.ai_analysis as VisionAnalysis | null) ?? null,
            is_demo: Boolean(row.is_demo),
          }));
        },
        async saveVisionResult(reportType, itemId, vision) {
          const target = reportType === 'lost' ? 'lost_items' : 'found_items';
          await service
            .from(target)
            .update({
              image_sha256: vision.imageSha256,
              ai_analysis: vision.analysis,
              ai_confidence: vision.analysis.confidence,
            })
            .eq('id', itemId);
        },
        async upsertMatch(candidate) {
          const { data: existing } = await service
            .from('matches')
            .select('id')
            .eq('lost_item_id', candidate.lost_item_id)
            .eq('found_item_id', candidate.found_item_id)
            .maybeSingle();

          if (existing) {
            await service
              .from('matches')
              .update({
                score: candidate.score,
                confidence_label: candidate.confidence_label,
                breakdown: candidate.breakdown,
              })
              .eq('id', existing.id);
            return { id: existing.id as string, created: false };
          }

          const { data: inserted, error: insertErr } = await service
            .from('matches')
            .insert({
              lost_item_id: candidate.lost_item_id,
              found_item_id: candidate.found_item_id,
              score: candidate.score,
              confidence_label: candidate.confidence_label,
              breakdown: candidate.breakdown,
              is_demo: Boolean(itemRow.is_demo),
            })
            .select('id')
            .single();

          if (insertErr || !inserted) {
            throw new Error(`Failed to save match: ${insertErr?.message}`);
          }
          return { id: inserted.id as string, created: true };
        },
        async markItemMatched(reportType, itemId, counterpartIds) {
          const srcTable = reportType === 'lost' ? 'lost_items' : 'found_items';
          const dstTable = reportType === 'lost' ? 'found_items' : 'lost_items';
          await service.from(srcTable).update({ status: 'matched' }).eq('id', itemId).eq('status', 'open');
          if (counterpartIds.length > 0) {
            await service.from(dstTable).update({ status: 'matched' }).in('id', counterpartIds).eq('status', 'open');
          }
        },
      }
    );

    return jsonResponse(result, 200, req);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected server error';
    if (msg.startsWith('UNAUTHORIZED:')) {
      return jsonResponse({ error: msg }, 401, req);
    }
    if (err instanceof GeminiRateLimitError) {
      return jsonResponse({ error: err.message, code: 'GEMINI_429', nextStep: err.nextStep }, 429, req);
    }
    if (err instanceof GeminiTransientError) {
      return jsonResponse(
        { error: err.message, code: err.errorCode, nextStep: err.nextStep },
        err.statusCode >= 400 ? err.statusCode : 503,
        req
      );
    }
    if (err instanceof VisionValidationError) {
      return jsonResponse({ error: err.message }, 400, req);
    }
    return jsonResponse({ error: msg }, 500, req);
  }
});
