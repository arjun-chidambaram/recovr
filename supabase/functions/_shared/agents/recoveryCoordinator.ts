export interface NotificationPayload {
  user_id: string;
  type: 'potential_match' | 'claim_update' | 'verification_result' | 'recovery_status';
  title: string;
  message: string;
  related_match_id?: string | null;
  related_claim_id?: string | null;
  is_demo?: boolean;
}

export interface AuditLogPayload {
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id?: string | null;
  details?: Record<string, unknown>;
  is_demo?: boolean;
}

export interface AgentLogPayload {
  agent_name:
    | 'orchestrator'
    | 'vision_detective'
    | 'matching_detective'
    | 'verification_detective'
    | 'recovery_coordinator';
  action: string;
  status: 'started' | 'succeeded' | 'failed' | 'cached' | 'skipped';
  case_trace_id?: string | null;
  user_id?: string | null;
  related_entity_type?: string | null;
  related_entity_id?: string | null;
  duration_ms?: number | null;
  metadata?: Record<string, unknown>;
  error_message?: string | null;
  is_demo?: boolean;
}

export interface CoordinatorDbClient {
  insertNotifications(rows: NotificationPayload[]): Promise<void>;
  insertAuditLog(row: AuditLogPayload): Promise<void>;
  insertAgentLog(row: AgentLogPayload): Promise<void>;
  insertAgentLogs?(rows: AgentLogPayload[]): Promise<void>;
}

export function buildPotentialMatchNotifications(params: {
  lostOwnerId: string;
  foundOwnerId: string;
  matchId: string;
  score: number;
  lostTitle: string;
  foundTitle: string;
  isDemo: boolean;
}): NotificationPayload[] {
  const rounded = Math.round(params.score);
  return [
    {
      user_id: params.lostOwnerId,
      type: 'potential_match',
      title: `Potential match found (${rounded}% score)`,
      message: `Your lost report "${params.lostTitle}" matched found item "${params.foundTitle}" with a match score of ${rounded}/100.`,
      related_match_id: params.matchId,
      is_demo: params.isDemo,
    },
    {
      user_id: params.foundOwnerId,
      type: 'potential_match',
      title: `Potential owner match (${rounded}% score)`,
      message: `Your found report "${params.foundTitle}" matched lost report "${params.lostTitle}" (match score ${rounded}/100).`,
      related_match_id: params.matchId,
      is_demo: params.isDemo,
    },
  ];
}

export async function notifyPotentialMatches(
  db: CoordinatorDbClient,
  params: {
    lostOwnerId: string;
    foundOwnerId: string;
    matchId: string;
    score: number;
    lostTitle: string;
    foundTitle: string;
    isDemo: boolean;
  }
): Promise<void> {
  await db.insertNotifications(buildPotentialMatchNotifications(params));
}

export async function recordVerificationProgress(
  db: CoordinatorDbClient,
  params: {
    claimId: string;
    matchId: string;
    claimantId: string;
    finderId: string;
    outcome: 'approved' | 'admin_review' | 'rejected';
    correctCount: number;
    attemptNumber: number;
    isDemo: boolean;
  }
): Promise<void> {
  const notifications: NotificationPayload[] = [];

  if (params.outcome === 'approved') {
    notifications.push(
      {
        user_id: params.claimantId,
        type: 'verification_result',
        title: 'Ownership verified (3/3 clues matched)',
        message: 'Your ownership verification passed! Contact details are now unlocked to coordinate handoff.',
        related_match_id: params.matchId,
        related_claim_id: params.claimId,
        is_demo: params.isDemo,
      },
      {
        user_id: params.finderId,
        type: 'claim_update',
        title: 'Claim approved for your found item',
        message: 'A claimant passed all 3 ownership verification checks. Handoff coordination is ready.',
        related_match_id: params.matchId,
        related_claim_id: params.claimId,
        is_demo: params.isDemo,
      }
    );
  } else if (params.outcome === 'admin_review') {
    notifications.push(
      {
        user_id: params.claimantId,
        type: 'verification_result',
        title: 'Claim sent to administrator review (2/3)',
        message: 'You matched 2 of 3 clues. A campus administrator will review your claim shortly.',
        related_match_id: params.matchId,
        related_claim_id: params.claimId,
        is_demo: params.isDemo,
      },
      {
        user_id: params.finderId,
        type: 'claim_update',
        title: 'Claim pending admin review',
        message: 'A claim on your found item scored 2/3 and is queued for administrator review.',
        related_match_id: params.matchId,
        related_claim_id: params.claimId,
        is_demo: params.isDemo,
      }
    );
  } else {
    notifications.push({
      user_id: params.claimantId,
      type: 'verification_result',
      title: `Verification unsuccessful (${params.correctCount}/3)`,
      message:
        params.attemptNumber < 3
          ? `Attempt ${params.attemptNumber} of 3 did not pass. You may review your details and try again.`
          : 'Attempt 3 of 3 did not pass. Maximum verification attempts reached for this claim.',
      related_match_id: params.matchId,
      related_claim_id: params.claimId,
      is_demo: params.isDemo,
    });
  }

  await db.insertNotifications(notifications);
  await db.insertAuditLog({
    actor_id: params.claimantId,
    action: `verification_${params.outcome}`,
    target_type: 'claim',
    target_id: params.claimId,
    details: {
      correct_count: params.correctCount,
      attempt_number: params.attemptNumber,
      outcome: params.outcome,
    },
    is_demo: params.isDemo,
  });
}

export async function recordRecoveryStatusChange(
  db: CoordinatorDbClient,
  params: {
    actorId: string;
    claimId: string;
    matchId: string;
    claimantId: string;
    finderId: string;
    newStatus: 'awaiting_handoff' | 'handoff_scheduled' | 'successfully_returned' | 'disputed';
    handoffLocation?: string;
    isDemo: boolean;
  }
): Promise<void> {
  const labelMap = {
    awaiting_handoff: 'Awaiting handoff',
    handoff_scheduled: 'Handoff scheduled',
    successfully_returned: 'Successfully returned',
    disputed: 'Marked as disputed',
  };
  const label = labelMap[params.newStatus];
  const locNote = params.handoffLocation ? ` at ${params.handoffLocation}` : '';

  await db.insertNotifications([
    {
      user_id: params.claimantId,
      type: 'recovery_status',
      title: `Recovery update: ${label}`,
      message: `Your item recovery status is now "${label}"${locNote}.`,
      related_match_id: params.matchId,
      related_claim_id: params.claimId,
      is_demo: params.isDemo,
    },
    {
      user_id: params.finderId,
      type: 'recovery_status',
      title: `Recovery update: ${label}`,
      message: `The found item recovery status is now "${label}"${locNote}.`,
      related_match_id: params.matchId,
      related_claim_id: params.claimId,
      is_demo: params.isDemo,
    },
  ]);

  await db.insertAuditLog({
    actor_id: params.actorId,
    action: `recovery_status_${params.newStatus}`,
    target_type: 'claim',
    target_id: params.claimId,
    details: {
      status: params.newStatus,
      handoff_location: params.handoffLocation ?? null,
    },
    is_demo: params.isDemo,
  });
}
