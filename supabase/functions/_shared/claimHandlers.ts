import {
  recordRecoveryStatusChange,
  recordVerificationProgress,
  type CoordinatorDbClient,
} from './agents/recoveryCoordinator.ts';
import {
  checkVerificationAnswers,
  generateVerificationQuestions,
} from './agents/verificationDetective.ts';
import type { PrivateClue, VerificationQuestion } from './types.ts';

export interface ClaimActor {
  id: string;
  isAdmin: boolean;
}

export interface ClaimActionResult {
  status: number;
  body: Record<string, unknown>;
}

export interface ClaimRow {
  id: string;
  match_id: string;
  lost_item_id: string;
  found_item_id: string;
  claimant_id: string;
  finder_id: string;
  case_trace_id?: string | null;
  questions: VerificationQuestion[];
  attempt_count: number;
  last_score?: number | null;
  status: string;
  approved_at?: string | null;
  is_demo: boolean;
}

export interface MatchRow {
  id: string;
  lost_item_id: string;
  found_item_id: string;
  case_trace_id?: string | null;
  is_demo: boolean;
}

export interface ItemSummaryRow {
  id: string;
  user_id: string;
  title: string;
  category: string;
}

export interface ClaimRepository {
  getMatchById(matchId: string): Promise<MatchRow | null>;
  getLostItemById(itemId: string): Promise<ItemSummaryRow | null>;
  getFoundItemById(itemId: string): Promise<ItemSummaryRow | null>;
  dismissMatch(matchId: string): Promise<void>;
  findExistingClaim(matchId: string, claimantId: string): Promise<ClaimRow | null>;
  getPrivateCluesForFoundItem(foundItemId: string): Promise<PrivateClue[] | null>;
  createClaim(input: {
    match_id: string;
    lost_item_id: string;
    found_item_id: string;
    claimant_id: string;
    finder_id: string;
    case_trace_id?: string | null;
    questions: VerificationQuestion[];
    status: string;
    is_demo: boolean;
  }): Promise<{ claim: ClaimRow | null; error?: string }>;
  createInitialRecoveryRecord(input: {
    claim_id: string;
    match_id: string;
    status: string;
    is_demo: boolean;
  }): Promise<void>;
  markClaimStartedStatuses(matchId: string, lostItemId: string, foundItemId: string): Promise<void>;
  getClaimById(claimId: string): Promise<ClaimRow | null>;
  insertVerificationAttempt(input: {
    claim_id: string;
    claimant_id: string;
    attempt_number: number;
    submitted_answers: string[];
    results: unknown;
    correct_count: number;
    outcome: string;
    is_demo: boolean;
  }): Promise<void>;
  updateClaim(
    claimId: string,
    patch: {
      attempt_count?: number;
      last_score?: number;
      status: string;
      approved_at?: string | null;
    }
  ): Promise<ClaimRow | null>;
  markItemsVerified(lostItemId: string, foundItemId: string): Promise<void>;
  upsertRecoveryRecord(input: {
    claim_id: string;
    match_id: string;
    coordinator_id: string;
    status: string;
    handoff_location: string | null;
    handoff_notes: string | null;
    returned_at: string | null;
    is_demo: boolean;
  }): Promise<{ recovery: Record<string, unknown> | null; error?: string }>;
  markReturnedStatuses(
    claimId: string,
    matchId: string,
    lostItemId: string,
    foundItemId: string
  ): Promise<void>;
}

export async function dismissMatchAction(
  repo: ClaimRepository,
  db: CoordinatorDbClient,
  user: ClaimActor,
  matchId?: string
): Promise<ClaimActionResult> {
  if (!matchId) {
    return { status: 400, body: { error: 'matchId is required.' } };
  }

  const matchRow = await repo.getMatchById(matchId);
  if (!matchRow) {
    return { status: 404, body: { error: 'Match not found.' } };
  }

  const [lostRow, foundRow] = await Promise.all([
    repo.getLostItemById(matchRow.lost_item_id),
    repo.getFoundItemById(matchRow.found_item_id),
  ]);

  const isOwner = lostRow?.user_id === user.id || foundRow?.user_id === user.id || user.isAdmin;
  if (!isOwner) {
    return { status: 403, body: { error: 'Forbidden.' } };
  }

  await repo.dismissMatch(matchRow.id);
  await db.insertAuditLog({
    actor_id: user.id,
    action: 'match_dismissed',
    target_type: 'match',
    target_id: matchRow.id,
    is_demo: Boolean(matchRow.is_demo),
  });

  return { status: 200, body: { ok: true, status: 'dismissed' } };
}

export async function startClaimAction(
  repo: ClaimRepository,
  db: CoordinatorDbClient,
  user: ClaimActor,
  matchId?: string,
  phraseQuestions?: (
    clues: Pick<PrivateClue, 'category' | 'prompt_hint'>[],
    itemCategory?: string
  ) => Promise<VerificationQuestion[]>
): Promise<ClaimActionResult> {
  if (!matchId) {
    return { status: 400, body: { error: 'matchId is required.' } };
  }

  const matchRow = await repo.getMatchById(matchId);
  if (!matchRow) {
    return { status: 404, body: { error: 'Match not found.' } };
  }

  const [lostRow, foundRow] = await Promise.all([
    repo.getLostItemById(matchRow.lost_item_id),
    repo.getFoundItemById(matchRow.found_item_id),
  ]);

  if (!lostRow || !foundRow) {
    return { status: 404, body: { error: 'Associated lost or found item missing.' } };
  }

  if (lostRow.user_id !== user.id && !user.isAdmin) {
    return {
      status: 403,
      body: { error: 'Only the lost-item reporter can initiate an ownership claim on this match.' },
    };
  }

  const existingClaim = await repo.findExistingClaim(matchRow.id, lostRow.user_id);
  if (existingClaim) {
    return { status: 200, body: { claim: existingClaim, reused: true } };
  }

  const clues = (await repo.getPrivateCluesForFoundItem(foundRow.id)) ?? [];
  const safeClueInput = clues.map((c) => ({ category: c.category, prompt_hint: c.prompt_hint }));
  const questions = phraseQuestions
    ? await phraseQuestions(safeClueInput, foundRow.category)
    : generateVerificationQuestions(safeClueInput, foundRow.category);

  const isDemo = Boolean(matchRow.is_demo);
  const caseTraceId = matchRow.case_trace_id ?? null;
  const { claim, error: claimErr } = await repo.createClaim({
    match_id: matchRow.id,
    lost_item_id: lostRow.id,
    found_item_id: foundRow.id,
    claimant_id: lostRow.user_id,
    finder_id: foundRow.user_id,
    case_trace_id: caseTraceId,
    questions,
    status: 'pending_verification',
    is_demo: isDemo,
  });

  if (claimErr || !claim) {
    return { status: 500, body: { error: `Could not create claim: ${claimErr ?? 'unknown'}` } };
  }

  await repo.createInitialRecoveryRecord({
    claim_id: claim.id,
    match_id: matchRow.id,
    status: 'awaiting_handoff',
    is_demo: isDemo,
  });

  await repo.markClaimStartedStatuses(matchRow.id, lostRow.id, foundRow.id);

  await db.insertNotifications([
    {
      user_id: foundRow.user_id,
      type: 'claim_update',
      title: 'New ownership claim started',
      message: `A student started an ownership claim for your found report "${foundRow.title}".`,
      related_match_id: matchRow.id,
      related_claim_id: claim.id,
      is_demo: isDemo,
    },
  ]);

  await db.insertAuditLog({
    actor_id: user.id,
    action: 'claim_started',
    target_type: 'claim',
    target_id: claim.id,
    details: { match_id: matchRow.id },
    is_demo: isDemo,
  });

  await db.insertAgentLog({
    agent_name: 'verification_detective',
    action: 'generate_questions',
    status: 'succeeded',
    case_trace_id: caseTraceId,
    user_id: user.id,
    related_entity_type: 'claim',
    related_entity_id: claim.id,
    metadata: {
      question_count: questions.length,
      trace_id: caseTraceId,
      ai_phrased: Boolean(phraseQuestions),
    },
    is_demo: isDemo,
  });

  return { status: 201, body: { claim } };
}

export async function submitVerificationAction(
  repo: ClaimRepository,
  db: CoordinatorDbClient,
  user: ClaimActor,
  claimId?: string,
  answers?: string[]
): Promise<ClaimActionResult> {
  if (!claimId || !Array.isArray(answers)) {
    return { status: 400, body: { error: 'claimId and answers[] are required.' } };
  }

  const claim = await repo.getClaimById(claimId);
  if (!claim) {
    return { status: 404, body: { error: 'Claim not found.' } };
  }

  if (claim.claimant_id !== user.id) {
    return {
      status: 403,
      body: { error: 'Forbidden: only the claimant can submit verification answers.' },
    };
  }

  if (claim.status === 'approved' || claim.status === 'returned') {
    return { status: 400, body: { error: 'This claim is already approved.' } };
  }

  if (claim.attempt_count >= 3) {
    return {
      status: 400,
      body: { error: 'Maximum of 3 verification attempts reached for this claim.' },
    };
  }

  const clues = await repo.getPrivateCluesForFoundItem(claim.found_item_id);
  if (!clues) {
    return {
      status: 400,
      body: { error: 'Found item has no private verification clues configured.' },
    };
  }

  const result = checkVerificationAnswers({
    questions: claim.questions,
    expectedClues: clues,
    submittedAnswers: answers,
    previousAttemptCount: claim.attempt_count,
  });

  const isDemo = Boolean(claim.is_demo);

  await repo.insertVerificationAttempt({
    claim_id: claim.id,
    claimant_id: user.id,
    attempt_number: result.attemptNumber,
    submitted_answers: answers.slice(0, 3),
    results: result.results,
    correct_count: result.correctCount,
    outcome: result.outcome,
    is_demo: isDemo,
  });

  const newClaimStatus =
    result.outcome === 'approved'
      ? 'approved'
      : result.outcome === 'admin_review'
      ? 'admin_review'
      : 'rejected';

  const updatedClaim = await repo.updateClaim(claim.id, {
    attempt_count: result.attemptNumber,
    last_score: result.correctCount,
    status: newClaimStatus,
    approved_at: result.outcome === 'approved' ? new Date().toISOString() : null,
  });

  if (result.outcome === 'approved') {
    await repo.markItemsVerified(claim.lost_item_id, claim.found_item_id);
  }

  await recordVerificationProgress(db, {
    claimId: claim.id,
    matchId: claim.match_id,
    claimantId: claim.claimant_id,
    finderId: claim.finder_id,
    outcome: result.outcome,
    correctCount: result.correctCount,
    attemptNumber: result.attemptNumber,
    isDemo,
  });

  await db.insertAgentLog({
    agent_name: 'verification_detective',
    action: 'check_answers',
    status: 'succeeded',
    case_trace_id: claim.case_trace_id ?? null,
    user_id: user.id,
    related_entity_type: 'claim',
    related_entity_id: claim.id,
    metadata: {
      trace_id: claim.case_trace_id ?? null,
      attempt_number: result.attemptNumber,
      correct_count: result.correctCount,
      outcome: result.outcome,
    },
    is_demo: isDemo,
  });

  return { status: 200, body: { claim: updatedClaim, verification: result } };
}

export async function adminReviewAction(
  repo: ClaimRepository,
  db: CoordinatorDbClient,
  user: ClaimActor,
  claimId?: string,
  decision?: 'approved' | 'rejected',
  note?: string
): Promise<ClaimActionResult> {
  if (!user.isAdmin) {
    return { status: 403, body: { error: 'Forbidden: administrator privileges required.' } };
  }
  if (!claimId || (decision !== 'approved' && decision !== 'rejected')) {
    return {
      status: 400,
      body: { error: 'claimId and valid decision ("approved" | "rejected") required.' },
    };
  }

  const claim = await repo.getClaimById(claimId);
  if (!claim) {
    return { status: 404, body: { error: 'Claim not found.' } };
  }

  const updatedClaim = await repo.updateClaim(claim.id, {
    status: decision,
    approved_at: decision === 'approved' ? new Date().toISOString() : null,
  });

  if (decision === 'approved') {
    await repo.markItemsVerified(claim.lost_item_id, claim.found_item_id);
  }

  const isDemo = Boolean(claim.is_demo);
  await db.insertNotifications([
    {
      user_id: claim.claimant_id,
      type: 'verification_result',
      title:
        decision === 'approved'
          ? 'Administrator approved your claim'
          : 'Administrator rejected your claim',
      message:
        decision === 'approved'
          ? 'An administrator reviewed your 2/3 verification and approved the claim. Contact details are now unlocked.'
          : `An administrator reviewed and rejected this claim.${note ? ` Note: ${note}` : ''}`,
      related_match_id: claim.match_id,
      related_claim_id: claim.id,
      is_demo: isDemo,
    },
  ]);

  await db.insertAuditLog({
    actor_id: user.id,
    action: `admin_review_${decision}`,
    target_type: 'claim',
    target_id: claim.id,
    details: { note: note ?? null },
    is_demo: isDemo,
  });

  await db.insertAgentLog({
    agent_name: 'recovery_coordinator',
    action: `admin_review_${decision}`,
    status: 'succeeded',
    case_trace_id: claim.case_trace_id ?? null,
    user_id: user.id,
    related_entity_type: 'claim',
    related_entity_id: claim.id,
    metadata: { decision, trace_id: claim.case_trace_id ?? null },
    is_demo: isDemo,
  });

  return { status: 200, body: { claim: updatedClaim } };
}

export async function updateRecoveryAction(
  repo: ClaimRepository,
  db: CoordinatorDbClient,
  user: ClaimActor,
  claimId?: string,
  status?: 'awaiting_handoff' | 'handoff_scheduled' | 'successfully_returned' | 'disputed',
  handoffLocation?: string,
  handoffNotes?: string
): Promise<ClaimActionResult> {
  if (!claimId || !status) {
    return { status: 400, body: { error: 'claimId and status are required.' } };
  }

  const claim = await repo.getClaimById(claimId);
  if (!claim) {
    return { status: 404, body: { error: 'Claim not found.' } };
  }

  const allowedActor =
    user.isAdmin || claim.claimant_id === user.id || claim.finder_id === user.id;
  if (!allowedActor) {
    return { status: 403, body: { error: 'Forbidden.' } };
  }

  if (claim.status !== 'approved' && claim.status !== 'returned') {
    return {
      status: 400,
      body: {
        error: 'Recovery handoff can only be updated after ownership verification is approved.',
      },
    };
  }

  const isReturned = status === 'successfully_returned';
  const { recovery, error: recErr } = await repo.upsertRecoveryRecord({
    claim_id: claim.id,
    match_id: claim.match_id,
    coordinator_id: user.id,
    status,
    handoff_location: handoffLocation ?? null,
    handoff_notes: handoffNotes ?? null,
    returned_at: isReturned ? new Date().toISOString() : null,
    is_demo: Boolean(claim.is_demo),
  });

  if (recErr || !recovery) {
    return {
      status: 500,
      body: { error: `Failed to update recovery record: ${recErr ?? 'unknown'}` },
    };
  }

  if (isReturned) {
    await repo.markReturnedStatuses(
      claim.id,
      claim.match_id,
      claim.lost_item_id,
      claim.found_item_id
    );
  }

  await recordRecoveryStatusChange(db, {
    actorId: user.id,
    claimId: claim.id,
    matchId: claim.match_id,
    claimantId: claim.claimant_id,
    finderId: claim.finder_id,
    newStatus: status,
    handoffLocation,
    isDemo: Boolean(claim.is_demo),
  });

  await db.insertAgentLog({
    agent_name: 'recovery_coordinator',
    action: 'update_recovery_status',
    status: 'succeeded',
    case_trace_id: claim.case_trace_id ?? null,
    user_id: user.id,
    related_entity_type: 'claim',
    related_entity_id: claim.id,
    metadata: {
      trace_id: claim.case_trace_id ?? null,
      new_status: status,
      handoff_location: handoffLocation ?? null,
    },
    is_demo: Boolean(claim.is_demo),
  });

  return { status: 200, body: { recovery } };
}
