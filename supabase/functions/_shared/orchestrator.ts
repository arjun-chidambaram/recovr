import { runMatchingDetective } from './agents/matchingDetective.ts';
import {
  notifyPotentialMatches,
  type CoordinatorDbClient,
} from './agents/recoveryCoordinator.ts';
import {
  runVisionDetective,
  type VisionCacheAdapter,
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
  fetchCounterparts: (
    reportType: 'lost' | 'found',
    isDemo: boolean
  ) => Promise<MatchableItem[]>;
  saveVisionResult: (
    reportType: 'lost' | 'found',
    itemId: string,
    vision: VisionDetectiveOutput
  ) => Promise<void>;
  upsertMatch: (candidate: MatchCandidateResult) => Promise<{ id: string; created: boolean }>;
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
  vision: VisionDetectiveOutput;
  matches: Array<MatchCandidateResult & { id: string; created: boolean }>;
  steps: string[];
}

export async function orchestrateReportPipeline(
  input: OrchestratorReportInput,
  deps: OrchestratorReportDeps
): Promise<OrchestratorReportResult> {
  const steps: string[] = [];
  const startAll = Date.now();

  await deps.db.insertAgentLog({
    agent_name: 'orchestrator',
    action: `process_${input.reportType}_report`,
    status: 'started',
    user_id: input.userId,
    related_entity_type: `${input.reportType}_item`,
    related_entity_id: input.item.id,
    is_demo: input.item.is_demo,
  });

  // Step 1: Vision Detective
  const tVision = Date.now();
  let vision: VisionDetectiveOutput;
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
      }
    );

    await deps.saveVisionResult(input.reportType, input.item.id, vision);
    await deps.db.insertAgentLog({
      agent_name: 'vision_detective',
      action: 'analyze_item_photo',
      status: vision.cached ? 'cached' : 'succeeded',
      user_id: input.userId,
      related_entity_type: `${input.reportType}_item`,
      related_entity_id: input.item.id,
      duration_ms: Date.now() - tVision,
      metadata: {
        model: vision.modelName,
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
    await deps.db.insertAgentLog({
      agent_name: 'vision_detective',
      action: 'analyze_item_photo',
      status: 'failed',
      user_id: input.userId,
      related_entity_type: `${input.reportType}_item`,
      related_entity_id: input.item.id,
      duration_ms: Date.now() - tVision,
      error_message: err instanceof Error ? err.message : String(err),
      is_demo: input.item.is_demo,
    });
    throw err;
  }

  // Step 2: Matching Detective
  const tMatch = Date.now();
  const enrichedSource: MatchableItem = {
    ...input.item,
    ai_analysis: vision.analysis,
  };
  const counterparts = await deps.fetchCounterparts(input.reportType, input.item.is_demo);
  const candidates = runMatchingDetective(input.reportType, enrichedSource, counterparts);

  const savedMatches: Array<MatchCandidateResult & { id: string; created: boolean }> = [];
  const counterpartMap = new Map(counterparts.map((c) => [c.id, c]));

  for (const candidate of candidates) {
    const saved = await deps.upsertMatch(candidate);
    savedMatches.push({ ...candidate, ...saved });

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

        await notifyPotentialMatches(deps.db, {
          lostOwnerId,
          foundOwnerId,
          matchId: saved.id,
          score: candidate.score,
          lostTitle,
          foundTitle,
          isDemo: input.item.is_demo,
        });
      }
    }
  }

  if (savedMatches.length > 0) {
    const counterpartIds = savedMatches.map((m) =>
      input.reportType === 'lost' ? m.found_item_id : m.lost_item_id
    );
    await deps.markItemMatched(input.reportType, input.item.id, counterpartIds);
  }

  await deps.db.insertAgentLog({
    agent_name: 'matching_detective',
    action: 'score_counterparts',
    status: 'succeeded',
    user_id: input.userId,
    related_entity_type: `${input.reportType}_item`,
    related_entity_id: input.item.id,
    duration_ms: Date.now() - tMatch,
    metadata: {
      evaluated_count: counterparts.length,
      matches_found: savedMatches.length,
    },
    is_demo: input.item.is_demo,
  });
  steps.push(`Matching Detective evaluated ${counterparts.length} candidates, found ${savedMatches.length} matches (>=50)`);

  await deps.db.insertAgentLog({
    agent_name: 'recovery_coordinator',
    action: 'notify_matches',
    status: savedMatches.length > 0 ? 'succeeded' : 'skipped',
    user_id: input.userId,
    related_entity_type: `${input.reportType}_item`,
    related_entity_id: input.item.id,
    metadata: { notifications_sent: savedMatches.filter((m) => m.created).length * 2 },
    is_demo: input.item.is_demo,
  });

  await deps.db.insertAgentLog({
    agent_name: 'orchestrator',
    action: `process_${input.reportType}_report`,
    status: 'succeeded',
    user_id: input.userId,
    related_entity_type: `${input.reportType}_item`,
    related_entity_id: input.item.id,
    duration_ms: Date.now() - startAll,
    metadata: { steps },
    is_demo: input.item.is_demo,
  });

  return {
    vision,
    matches: savedMatches,
    steps,
  };
}
