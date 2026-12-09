import { runMatchingDetective } from './agents/matchingDetective.ts';
import {
  buildPotentialMatchNotifications,
  type AgentLogPayload,
  type CoordinatorDbClient,
  type NotificationPayload,
} from './agents/recoveryCoordinator.ts';
import {
  GeminiTransientError,
  runVisionDetective,
  type VisionCacheAdapter,
  type VisionDiagnostics,
} from './agents/visionDetective.ts';
import type {
  MatchCandidateResult,
  MatchableItem,
  VisionDetectiveOutput,
} from './types.ts';

export interface OrchestratorReportDeps {
  geminiApiKey: string;
  cache: VisionCacheAdapter;
  db: CoordinatorDbClient;
  fetchFn?: typeof fetch;
  sleepFn?: (ms: number) => Promise<void>;
  jitterFn?: (maxJitterMs: number) => number;
  models?: readonly string[];
  enableEmbeddings?: boolean;
  allowPendingFallback?: boolean;
  fetchCounterparts: (
    reportType: 'lost' | 'found',
    isDemo: boolean,
    sourceItem?: MatchableItem,
    queryEmbedding?: number[] | null
  ) => Promise<MatchableItem[]>;
  saveVisionResult: (
    reportType: 'lost' | 'found',
    itemId: string,
    vision: VisionDetectiveOutput
  ) => Promise<void>;
  upsertMatch: (candidate: MatchCandidateResult) => Promise<{ id: string; created: boolean }>;
  upsertMatchesBatch?: (
    candidates: MatchCandidateResult[]
  ) => Promise<Array<{ id: string; created: boolean }>>;
  markItemMatched: (
    reportType: 'lost' | 'found',
    itemId: string,
    counterpartIds: string[]
  ) => Promise<void>;
}

export interface OrchestratorReportInput {
  reportType: 'lost' | 'found';
  item: MatchableItem;
  imageBytes: Uint8Array;
  mimeType: string;
  userId: string;
}

export interface OrchestratorReportResult {
  traceId: string;
  aiPending: boolean;
  aiError?: string;
  aiErrorCode?: string;
  aiNextStep?: string;
  vision: VisionDetectiveOutput | null;
  matches: Array<MatchCandidateResult & { id: string; created: boolean }>;
  steps: string[];
}

export async function orchestrateReportPipeline(
  input: OrchestratorReportInput,
  deps: OrchestratorReportDeps
): Promise<OrchestratorReportResult> {
  const steps: string[] = [];
  const startAll = Date.now();
  const traceId = crypto.randomUUID();
  const allowPendingFallback = deps.allowPendingFallback ?? true;

  await deps.db.insertAgentLog({
    agent_name: 'orchestrator',
    action: `process_${input.reportType}_report`,
    status: 'started',
    case_trace_id: traceId,
    user_id: input.userId,
    related_entity_type: `${input.reportType}_item`,
    related_entity_id: input.item.id,
    metadata: { trace_id: traceId, campus_id: input.item.campus_id ?? 'main-campus' },
    is_demo: input.item.is_demo,
  });

  // Step 1: Vision Detective
  const tVision = Date.now();
  let vision: VisionDetectiveOutput | null = null;
  let aiPending = false;
  let aiError: string | undefined;
  let aiErrorCode: string | undefined;
  let aiNextStep: string | undefined;

  try {
    vision = await runVisionDetective(
      {
        imageBytes: input.imageBytes,
        mimeType: input.mimeType,
        userTitle: input.item.title,
        userDescription: input.item.description,
        isDemo: input.item.is_demo,
      },
      {
        apiKey: deps.geminiApiKey,
        cache: deps.cache,
        fetchFn: deps.fetchFn,
        sleepFn: deps.sleepFn,
        jitterFn: deps.jitterFn,
        models: deps.models,
        enableEmbeddings: deps.enableEmbeddings ?? false,
      }
    );

    await deps.saveVisionResult(input.reportType, input.item.id, vision);
    await deps.db.insertAgentLog({
      agent_name: 'vision_detective',
      action: 'analyze_item_photo',
      status: vision.cached ? 'cached' : 'succeeded',
      case_trace_id: traceId,
      user_id: input.userId,
      related_entity_type: `${input.reportType}_item`,
      related_entity_id: input.item.id,
      duration_ms: Date.now() - tVision,
      metadata: {
        trace_id: traceId,
        model: vision.modelName,
        embedding_model: vision.embeddingModel ?? null,
        has_embedding: Boolean(vision.imageEmbedding?.length),
        confidence: vision.analysis.confidence,
        needs_clearer_photo: vision.analysis.needs_clearer_photo,
        image_sha256: vision.imageSha256,
      },
      is_demo: input.item.is_demo,
    });
    steps.push(
      vision.cached
        ? `Vision Detective loaded cached analysis (${vision.modelName})`
        : `Vision Detective analyzed image via ${vision.modelName}`
    );
  } catch (err) {
    const transient = err instanceof GeminiTransientError ? err : null;
    const diagnostics: VisionDiagnostics | undefined = transient?.diagnostics;
    const safeErrMsg = err instanceof Error ? err.message : String(err);

    await deps.db.insertAgentLog({
      agent_name: 'vision_detective',
      action: 'analyze_item_photo',
      status: 'failed',
      case_trace_id: traceId,
      user_id: input.userId,
      related_entity_type: `${input.reportType}_item`,
      related_entity_id: input.item.id,
      duration_ms: Date.now() - tVision,
      metadata: diagnostics
        ? {
            trace_id: traceId,
            error_code: transient?.errorCode,
            models_attempted: diagnostics.modelsAttempted,
            statuses: diagnostics.statuses,
          }
        : { trace_id: traceId },
      error_message: safeErrMsg,
      is_demo: input.item.is_demo,
    });

    const isRecoverableGeminiOutage =
      transient !== null ||
      safeErrMsg.includes('GEMINI_API_KEY') ||
      safeErrMsg.includes('Gemini Vision API');

    if (!allowPendingFallback || !isRecoverableGeminiOutage) {
      throw err;
    }

    aiPending = true;
    aiError = safeErrMsg;
    aiErrorCode = transient?.errorCode ?? 'GEMINI_UNAVAILABLE';
    aiNextStep =
      transient?.nextStep ??
      'Report saved with AI analysis pending. Retry AI analysis shortly from this page or your Dashboard.';
    steps.push('Vision Detective queued report as AI Pending after Gemini unavailability (no AI fields fabricated)');
  }

  // Step 2: Matching Detective (uses real AI analysis + embedding if available, otherwise strictly metadata/text/location/time only)
  const tMatch = Date.now();
  const enrichedSource: MatchableItem = {
    ...input.item,
    ai_analysis: vision ? vision.analysis : null,
    image_embedding: vision?.imageEmbedding ?? input.item.image_embedding ?? null,
  };
  const counterparts = await deps.fetchCounterparts(
    input.reportType,
    input.item.is_demo,
    enrichedSource,
    enrichedSource.image_embedding ?? null
  );
  const rawCandidates = runMatchingDetective(input.reportType, enrichedSource, counterparts);
  const candidates = rawCandidates.slice(0, 15).map((c) => ({ ...c, case_trace_id: traceId }));

  const counterpartMap = new Map(counterparts.map((c) => [c.id, c]));
  const persistedMeta =
    candidates.length === 0
      ? []
      : deps.upsertMatchesBatch
      ? await deps.upsertMatchesBatch(candidates)
      : await Promise.all(candidates.map((c) => deps.upsertMatch(c)));

  const savedMatches: Array<MatchCandidateResult & { id: string; created: boolean }> = [];
  const pendingNotifications: NotificationPayload[] = [];
  const postMatchLogs: AgentLogPayload[] = [];

  for (let idx = 0; idx < candidates.length; idx++) {
    const candidate = candidates[idx];
    const saved = persistedMeta[idx];
    savedMatches.push({ ...candidate, ...saved });

    if (candidate.clarification) {
      postMatchLogs.push({
        agent_name: 'matching_detective',
        action: 'clarify_borderline_match',
        status: 'succeeded',
        case_trace_id: traceId,
        user_id: input.userId,
        related_entity_type: 'match',
        related_entity_id: saved.id,
        metadata: {
          trace_id: traceId,
          trigger: candidate.clarification.trigger,
          score: candidate.score,
        },
        is_demo: input.item.is_demo,
      });
    }

    if (saved.created) {
      const otherId =
        input.reportType === 'lost' ? candidate.found_item_id : candidate.lost_item_id;
      const counterpart = counterpartMap.get(otherId);
      if (counterpart) {
        const lostOwnerId =
          input.reportType === 'lost' ? input.item.user_id : counterpart.user_id;
        const foundOwnerId =
          input.reportType === 'found' ? input.item.user_id : counterpart.user_id;
        const lostTitle = input.reportType === 'lost' ? input.item.title : counterpart.title;
        const foundTitle = input.reportType === 'found' ? input.item.title : counterpart.title;

        pendingNotifications.push(
          ...buildPotentialMatchNotifications({
            lostOwnerId,
            foundOwnerId,
            matchId: saved.id,
            score: candidate.score,
            lostTitle,
            foundTitle,
            isDemo: input.item.is_demo,
          })
        );
      }
    }
  }

  if (pendingNotifications.length > 0) {
    await deps.db.insertNotifications(pendingNotifications);
  }

  if (savedMatches.length > 0) {
    const counterpartIds = savedMatches.map((m) =>
      input.reportType === 'lost' ? m.found_item_id : m.lost_item_id
    );
    await deps.markItemMatched(input.reportType, input.item.id, counterpartIds);
  }

  steps.push(
    `Matching Detective evaluated ${counterparts.length} candidates${vision ? '' : ' (metadata-only while AI pending)'}, found ${savedMatches.length} matches (>=50)`
  );

  postMatchLogs.push(
    {
      agent_name: 'matching_detective',
      action: 'score_counterparts',
      status: 'succeeded',
      case_trace_id: traceId,
      user_id: input.userId,
      related_entity_type: `${input.reportType}_item`,
      related_entity_id: input.item.id,
      duration_ms: Date.now() - tMatch,
      metadata: {
        trace_id: traceId,
        evaluated_count: counterparts.length,
        matches_found: savedMatches.length,
        used_ai_visuals: Boolean(vision),
        used_visual_embedding: Boolean(enrichedSource.image_embedding?.length),
      },
      is_demo: input.item.is_demo,
    },
    {
      agent_name: 'recovery_coordinator',
      action: 'notify_matches',
      status: savedMatches.length > 0 ? 'succeeded' : 'skipped',
      case_trace_id: traceId,
      user_id: input.userId,
      related_entity_type: `${input.reportType}_item`,
      related_entity_id: input.item.id,
      metadata: { trace_id: traceId, notifications_sent: pendingNotifications.length },
      is_demo: input.item.is_demo,
    },
    {
      agent_name: 'orchestrator',
      action: `process_${input.reportType}_report`,
      status: 'succeeded',
      case_trace_id: traceId,
      user_id: input.userId,
      related_entity_type: `${input.reportType}_item`,
      related_entity_id: input.item.id,
      duration_ms: Date.now() - startAll,
      metadata: { trace_id: traceId, ai_pending: aiPending, steps },
      is_demo: input.item.is_demo,
    }
  );

  if (deps.db.insertAgentLogs) {
    await deps.db.insertAgentLogs(postMatchLogs);
  } else {
    for (const logRow of postMatchLogs) {
      await deps.db.insertAgentLog(logRow);
    }
  }

  return {
    traceId,
    aiPending,
    aiError,
    aiErrorCode,
    aiNextStep,
    vision,
    matches: savedMatches,
    steps,
  };
}
