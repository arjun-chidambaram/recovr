import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { GEMINI_CONFIG, IMAGE_CONSTRAINTS } from '../_shared/config.ts';
import {
  GeminiRateLimitError,
  GeminiTransientError,
  VisionValidationError,
  formatPgVector,
  generateImageEmbedding,
  listSupportedGeminiModels,
  parsePgVector,
} from '../_shared/agents/visionDetective.ts';
import { orchestrateReportPipeline } from '../_shared/orchestrator.ts';
import {
  createServiceClient,
  detectImageMimeType,
  getCorsHeaders,
  isValidUuid,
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
      action?: 'process' | 'list_models' | 'probe_embedding';
      reportType?: 'lost' | 'found';
      itemId?: string;
    };

    if (body.action === 'list_models') {
      const geminiApiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
      const info = await listSupportedGeminiModels(geminiApiKey);
      return jsonResponse(
        {
          configuredPrimary: GEMINI_CONFIG.model,
          fallbackModels: GEMINI_CONFIG.fallbackModels,
          embeddingModel: GEMINI_CONFIG.embeddingModel,
          apiBase: GEMINI_CONFIG.apiBase,
          status: info.status,
          availableModels: info.models,
        },
        200,
        req
      );
    }

    if (body.action === 'probe_embedding') {
      const geminiApiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
      // Minimal valid 1x1 pixel RGB PNG
      const probePng = new Uint8Array([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
        0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
        0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d, 0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
        0x44, 0xae, 0x42, 0x60, 0x82,
      ]);
      const emb = await generateImageEmbedding(
        { imageBytes: probePng, mimeType: 'image/png', visualSummaryText: 'blue stainless water bottle' },
        { apiKey: geminiApiKey }
      );
      return jsonResponse(
        {
          embeddingModel: GEMINI_CONFIG.embeddingModel,
          expectedDimensions: GEMINI_CONFIG.embeddingDimensions,
          dimensions: emb?.vector.length ?? 0,
          ok: Boolean(emb && emb.vector.length === GEMINI_CONFIG.embeddingDimensions),
        },
        emb ? 200 : 503,
        req
      );
    }

    if (body.reportType !== 'lost' && body.reportType !== 'found') {
      return jsonResponse({ error: 'reportType must be "lost" or "found".' }, 400, req);
    }
    if (!isValidUuid(body.itemId)) {
      return jsonResponse({ error: 'Valid UUID itemId is required.' }, 400, req);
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
      return jsonResponse({ error: 'Report not found.' }, 404, req);
    }

    if (itemRow.user_id !== user.id && !user.isAdmin) {
      return jsonResponse({ error: 'Forbidden: you do not own this report.' }, 403, req);
    }

    if (!itemRow.image_path) {
      return jsonResponse(
        { error: 'Report must include an uploaded photograph before running Vision Detective.' },
        400,
        req
      );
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
      return jsonResponse({ error: 'Unable to verify AI rate limit.' }, 500, req);
    }

    if ((recentAiCount ?? 0) >= GEMINI_CONFIG.rateLimitPerHour) {
      return jsonResponse(
        {
          error: `AI analysis rate limit reached (${GEMINI_CONFIG.rateLimitPerHour} analyses per hour). Please wait before analyzing another photo.`,
          code: 'RATE_LIMIT_EXCEEDED',
        },
        429,
        req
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
      return jsonResponse({ error: 'Could not retrieve uploaded photograph from private storage.' }, 400, req);
    }

    const imageBytes = new Uint8Array(await fileBlob.arrayBuffer());
    if (imageBytes.byteLength > IMAGE_CONSTRAINTS.maxBytes) {
      return jsonResponse({ error: 'Uploaded photograph exceeds 5 MB limit.' }, 400, req);
    }

    const detectedMime = detectImageMimeType(imageBytes);
    if (!detectedMime) {
      return jsonResponse(
        { error: 'Invalid image file signature. Only JPEG, PNG, and WebP photographs are allowed.' },
        400,
        req
      );
    }

    const geminiApiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
    const db = makeCoordinatorDb(service);

    const sourceItem: MatchableItem = {
      id: itemRow.id,
      user_id: itemRow.user_id,
      campus_id: (itemRow.campus_id as string | null) ?? 'main-campus',
      title: itemRow.title,
      description: itemRow.description,
      category: itemRow.category,
      location: itemRow.location,
      event_at: itemRow[timeField],
      ai_analysis: itemRow.ai_analysis,
      image_embedding: parsePgVector(itemRow.image_embedding),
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
        enableEmbeddings: true,
        cache: {
          async getBySha256(sha256: string) {
            const { data } = await service
              .from('image_analysis_cache')
              .select('model_name, analysis, image_embedding, embedding_model')
              .eq('image_sha256', sha256)
              .maybeSingle();
            if (!data) return null;
            return {
              model_name: data.model_name as string,
              analysis: data.analysis as VisionAnalysis,
              image_embedding: parsePgVector(data.image_embedding),
              embedding_model: (data.embedding_model as string | null) ?? null,
            };
          },
          async save(entry) {
            await service.from('image_analysis_cache').upsert(
              {
                image_sha256: entry.image_sha256,
                model_name: entry.model_name,
                analysis: entry.analysis,
                confidence: entry.confidence,
                image_embedding: formatPgVector(entry.image_embedding),
                embedding_model: entry.embedding_model ?? null,
                is_demo: entry.is_demo,
              },
              { onConflict: 'image_sha256' }
            );
          },
        },
        async fetchCounterparts(reportType, isDemo, enrichedSource, queryEmb) {
          const { data: rpcRows, error: rpcErr } = await service.rpc('find_candidate_counterparts', {
            p_report_type: reportType,
            p_is_demo: isDemo,
            p_exclude_user_id: itemRow.user_id,
            p_campus_id: enrichedSource?.campus_id ?? (itemRow.campus_id as string | null) ?? 'main-campus',
            p_event_at: itemRow[timeField],
            p_category: enrichedSource?.ai_analysis?.category ?? itemRow.category,
            p_search_text: `${itemRow.title} ${itemRow.description} ${itemRow.location}`.slice(0, 200),
            p_query_embedding: formatPgVector(queryEmb),
            p_limit: 200,
          });

          if (!rpcErr && Array.isArray(rpcRows)) {
            return (rpcRows as Array<Record<string, unknown>>).map((row) => ({
              id: String(row.id),
              user_id: String(row.user_id),
              campus_id: String(row.campus_id ?? 'main-campus'),
              title: String(row.title),
              description: String(row.description),
              category: String(row.category),
              location: String(row.location),
              event_at: String(row.event_at),
              ai_analysis: (row.ai_analysis as VisionAnalysis | null) ?? null,
              vector_similarity:
                typeof row.vector_similarity === 'number' ? row.vector_similarity : null,
              is_demo: Boolean(row.is_demo),
            }));
          }

          // Safe fallback query filtered by campus, status, and date window if RPC is unavailable
          const counterpartTable = reportType === 'lost' ? 'found_items' : 'lost_items';
          const counterpartTime = reportType === 'lost' ? 'found_at' : 'lost_at';
          const { data, error } = await service
            .from(counterpartTable)
            .select(
              `id, user_id, campus_id, title, description, category, location, ${counterpartTime}, ai_analysis, is_demo`
            )
            .eq('is_demo', isDemo)
            .eq('campus_id', enrichedSource?.campus_id ?? (itemRow.campus_id as string | null) ?? 'main-campus')
            .in('status', ['open', 'matched'])
            .neq('user_id', itemRow.user_id)
            .order('created_at', { ascending: false })
            .limit(200);
          if (error || !data) return [];
          const rows = data as unknown as Array<Record<string, unknown>>;
          return rows.map((row) => ({
            id: String(row.id),
            user_id: String(row.user_id),
            campus_id: String(row.campus_id ?? 'main-campus'),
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
          const { error: saveErr } = await service
            .from(target)
            .update({
              image_sha256: vision.imageSha256,
              ai_analysis: vision.analysis,
              ai_confidence: vision.analysis.confidence,
              image_embedding: formatPgVector(vision.imageEmbedding),
              embedding_model: vision.embeddingModel ?? null,
            })
            .eq('id', itemId);
          if (saveErr) {
            throw new Error(`Failed to persist Vision result on ${target}: ${saveErr.message}`);
          }
        },
        async upsertMatchesBatch(candidates) {
          if (candidates.length === 0) return [];
          const lostIds = Array.from(new Set(candidates.map((c) => c.lost_item_id)));
          const foundIds = Array.from(new Set(candidates.map((c) => c.found_item_id)));

          const { data: existingRows } = await service
            .from('matches')
            .select('id, lost_item_id, found_item_id')
            .in('lost_item_id', lostIds)
            .in('found_item_id', foundIds);

          const existingByPair = new Map<string, string>();
          for (const row of existingRows ?? []) {
            existingByPair.set(`${row.lost_item_id}:${row.found_item_id}`, String(row.id));
          }

          const toInsert: Array<{ idx: number; payload: Record<string, unknown> }> = [];
          const results: Array<{ id: string; created: boolean }> = new Array(candidates.length);
          const updatePromises: Promise<unknown>[] = [];

          for (let i = 0; i < candidates.length; i++) {
            const candidate = candidates[i];
            const pairKey = `${candidate.lost_item_id}:${candidate.found_item_id}`;
            const existingId = existingByPair.get(pairKey);
            const campusId =
              candidate.campus_id ?? (itemRow.campus_id as string | null) ?? 'main-campus';
            if (existingId) {
              results[i] = { id: existingId, created: false };
              updatePromises.push(
                service
                  .from('matches')
                  .update({
                    score: candidate.score,
                    confidence_label: candidate.confidence_label,
                    breakdown: candidate.breakdown,
                    campus_id: campusId,
                    case_trace_id: candidate.case_trace_id ?? null,
                    clarification: candidate.clarification ?? null,
                  })
                  .eq('id', existingId)
              );
            } else {
              toInsert.push({
                idx: i,
                payload: {
                  lost_item_id: candidate.lost_item_id,
                  found_item_id: candidate.found_item_id,
                  campus_id: campusId,
                  case_trace_id: candidate.case_trace_id ?? null,
                  clarification: candidate.clarification ?? null,
                  score: candidate.score,
                  confidence_label: candidate.confidence_label,
                  breakdown: candidate.breakdown,
                  is_demo: Boolean(itemRow.is_demo),
                },
              });
            }
          }

          if (updatePromises.length > 0) {
            await Promise.all(updatePromises);
          }

          if (toInsert.length > 0) {
            const { data: insertedRows, error: insertErr } = await service
              .from('matches')
              .insert(toInsert.map((entry) => entry.payload))
              .select('id, lost_item_id, found_item_id');

            if (insertErr || !insertedRows) {
              throw new Error(`Failed to batch-save matches: ${insertErr?.message}`);
            }

            const insertedByPair = new Map<string, string>();
            for (const row of insertedRows) {
              insertedByPair.set(`${row.lost_item_id}:${row.found_item_id}`, String(row.id));
            }
            for (const entry of toInsert) {
              const pairKey = `${entry.payload.lost_item_id}:${entry.payload.found_item_id}`;
              const createdId = insertedByPair.get(pairKey);
              if (!createdId) {
                throw new Error('Batch-inserted match ID missing from Supabase response.');
              }
              results[entry.idx] = { id: createdId, created: true };
            }
          }

          return results;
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
                campus_id: candidate.campus_id ?? (itemRow.campus_id as string | null) ?? 'main-campus',
                case_trace_id: candidate.case_trace_id ?? null,
                clarification: candidate.clarification ?? null,
              })
              .eq('id', existing.id);
            return { id: existing.id as string, created: false };
          }

          const { data: inserted, error: insertErr } = await service
            .from('matches')
            .insert({
              lost_item_id: candidate.lost_item_id,
              found_item_id: candidate.found_item_id,
              campus_id: candidate.campus_id ?? (itemRow.campus_id as string | null) ?? 'main-campus',
              case_trace_id: candidate.case_trace_id ?? null,
              clarification: candidate.clarification ?? null,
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
          const { error: srcErr } = await service
            .from(srcTable)
            .update({ status: 'matched' })
            .eq('id', itemId)
            .eq('status', 'open');
          if (srcErr) {
            throw new Error(`Failed to mark ${srcTable} matched: ${srcErr.message}`);
          }
          if (counterpartIds.length > 0) {
            const { error: dstErr } = await service
              .from(dstTable)
              .update({ status: 'matched' })
              .in('id', counterpartIds)
              .eq('status', 'open');
            if (dstErr) {
              throw new Error(`Failed to mark ${dstTable} matched: ${dstErr.message}`);
            }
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
