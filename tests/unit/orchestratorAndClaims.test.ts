import { describe, expect, it, vi } from 'vitest';
import {
  adminReviewAction,
  dismissMatchAction,
  startClaimAction,
  submitVerificationAction,
  updateRecoveryAction,
  type ClaimRepository,
  type ClaimRow,
} from '../../supabase/functions/_shared/claimHandlers';
import type {
  AgentLogPayload,
  AuditLogPayload,
  CoordinatorDbClient,
  NotificationPayload,
} from '../../supabase/functions/_shared/agents/recoveryCoordinator';
import { orchestrateReportPipeline } from '../../supabase/functions/_shared/orchestrator';
import { isValidUuid } from '../../supabase/functions/_shared/validation';
import { GeminiRateLimitError } from '../../supabase/functions/_shared/agents/visionDetective';

function createMemoryDb() {
  const notifications: NotificationPayload[] = [];
  const auditLogs: AuditLogPayload[] = [];
  const agentLogs: AgentLogPayload[] = [];

  const db: CoordinatorDbClient = {
    async insertNotifications(rows) {
      notifications.push(...rows);
    },
    async insertAuditLog(row) {
      auditLogs.push(row);
    },
    async insertAgentLog(row) {
      agentLogs.push(row);
    },
  };

  return { db, notifications, auditLogs, agentLogs };
}

function createFakeRepo() {
  const claims = new Map<string, ClaimRow>();
  const matches = new Map<string, { id: string; lost_item_id: string; found_item_id: string; is_demo: boolean; status: string }>([
    [
      'match-1',
      {
        id: 'match-1',
        lost_item_id: 'lost-1',
        found_item_id: 'found-1',
        is_demo: false,
        status: 'pending',
      },
    ],
  ]);
  const attempts: unknown[] = [];
  const verifiedItems: string[] = [];
  const returnedItems: string[] = [];

  const repo: ClaimRepository = {
    async getMatchById(id) {
      return matches.get(id) ?? null;
    },
    async getLostItemById(id) {
      return id === 'lost-1'
        ? { id: 'lost-1', user_id: 'user-a', title: 'Lost Bottle', category: 'bottles' }
        : null;
    },
    async getFoundItemById(id) {
      return id === 'found-1'
        ? { id: 'found-1', user_id: 'user-b', title: 'Found Bottle', category: 'bottles' }
        : null;
    },
    async dismissMatch(id) {
      const m = matches.get(id);
      if (m) m.status = 'dismissed';
    },
    async findExistingClaim(matchId, claimantId) {
      return (
        Array.from(claims.values()).find(
          (c) => c.match_id === matchId && c.claimant_id === claimantId
        ) ?? null
      );
    },
    async getPrivateCluesForFoundItem() {
      return [
        { category: 'sticker_or_mark', prompt_hint: 'Back sticker', answer: 'NASA Apollo sticker' },
        { category: 'case_or_accessory', prompt_hint: 'Lid strap', answer: 'Black paracord strap' },
        { category: 'damage_or_wear', prompt_hint: 'Bottom edge', answer: 'Small dent near rim' },
      ];
    },
    async createClaim(input) {
      const row: ClaimRow = {
        id: `claim-${claims.size + 1}`,
        attempt_count: 0,
        last_score: null,
        approved_at: null,
        ...input,
      };
      claims.set(row.id, row);
      return { claim: row };
    },
    async createInitialRecoveryRecord() {},
    async markClaimStartedStatuses() {},
    async getClaimById(id) {
      return claims.get(id) ?? null;
    },
    async insertVerificationAttempt(input) {
      attempts.push(input);
    },
    async updateClaim(id, patch) {
      const existing = claims.get(id);
      if (!existing) return null;
      const updated = { ...existing, ...patch };
      claims.set(id, updated);
      return updated;
    },
    async markItemsVerified(lostId, foundId) {
      verifiedItems.push(lostId, foundId);
    },
    async upsertRecoveryRecord(input) {
      return { recovery: { ...input } };
    },
    async markReturnedStatuses(_claimId, _matchId, lostId, foundId) {
      returnedItems.push(lostId, foundId);
    },
  };

  return { repo, claims, matches, attempts, verifiedItems, returnedItems };
}

describe('orchestrateReportPipeline', () => {
  it('coordinates all 4 agents, saves match, notifies both students, and logs steps', async () => {
    const { db, notifications, agentLogs } = createMemoryDb();
    const saveVisionResult = vi.fn(async () => {});
    const upsertMatch = vi.fn(async () => ({ id: 'match-created-1', created: true }));
    const markItemMatched = vi.fn(async () => {});

    // Use pre-populated SHA cache to test deterministic pipeline wiring without network
    const result = await orchestrateReportPipeline(
      {
        reportType: 'lost',
        item: {
          id: 'lost-10',
          user_id: 'user-a',
          title: 'Navy Hydro Flask',
          description: 'Navy blue bottle near Science Library',
          category: 'bottles',
          location: 'Science Library 2nd Floor',
          event_at: new Date().toISOString(),
          ai_analysis: null,
          is_demo: false,
        },
        imageBytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]),
        mimeType: 'image/png',
        userId: 'user-a',
      },
      {
        geminiApiKey: 'test-key',
        db,
        cache: {
          async getBySha256() {
            return {
              model_name: 'gemini-4-hydrogen',
              analysis: {
                category: 'bottles',
                colour: 'navy blue',
                shape: 'cylindrical flask',
                brand: null,
                distinguishing_features: ['matte finish', 'black cap'],
                confidence: 0.94,
                needs_clearer_photo: false,
              },
            };
          },
          async save() {},
        },
        async fetchCounterparts() {
          return [
            {
              id: 'found-10',
              user_id: 'user-b',
              title: 'Blue Insulated Bottle',
              description: 'Found a navy blue insulated bottle at Science Library',
              category: 'bottles',
              location: 'Science Library 2nd Floor',
              event_at: new Date().toISOString(),
              ai_analysis: {
                category: 'bottles',
                colour: 'navy blue',
                shape: 'cylindrical flask',
                brand: null,
                distinguishing_features: ['matte finish', 'black cap'],
                confidence: 0.91,
                needs_clearer_photo: false,
              },
              is_demo: false,
            },
          ];
        },
        saveVisionResult,
        upsertMatch,
        markItemMatched,
      }
    );

    expect(saveVisionResult).toHaveBeenCalledTimes(1);
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].score).toBeGreaterThanOrEqual(75);
    expect(markItemMatched).toHaveBeenCalledWith('lost', 'lost-10', ['found-10']);
    expect(notifications).toHaveLength(2);
    expect(notifications.map((n) => n.user_id).sort()).toEqual(['user-a', 'user-b']);

    const agentNames = agentLogs.map((l) => l.agent_name);
    expect(agentNames).toContain('orchestrator');
    expect(agentNames).toContain('vision_detective');
    expect(agentNames).toContain('matching_detective');
    expect(agentNames).toContain('recovery_coordinator');
  });

  it('aborts downstream matching and logs failure when allowPendingFallback is false and Vision Detective hits 429', async () => {
    const { db, agentLogs } = createMemoryDb();
    const fetchCounterparts = vi.fn(async () => []);
    const originalFetch = globalThis.fetch;

    globalThis.fetch = vi.fn(async () => {
      return new Response('rate limited', { status: 429 });
    }) as unknown as typeof fetch;

    try {
      await expect(
        orchestrateReportPipeline(
          {
            reportType: 'lost',
            item: {
              id: 'lost-429',
              user_id: 'user-a',
              title: 'Keys',
              description: 'Lost keys',
              category: 'keys',
              location: 'Union',
              event_at: new Date().toISOString(),
              ai_analysis: null,
              is_demo: false,
            },
            imageBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]),
            mimeType: 'image/jpeg',
            userId: 'user-a',
          },
          {
            geminiApiKey: 'test-key',
            db,
            models: ['gemini-4-hydrogen'],
            allowPendingFallback: false,
            sleepFn: async () => {},
            jitterFn: () => 0,
            cache: {
              async getBySha256() {
                return null;
              },
              async save() {},
            },
            fetchCounterparts,
            async saveVisionResult() {},
            async upsertMatch() {
              return { id: 'none', created: false };
            },
            async markItemMatched() {},
          }
        )
      ).rejects.toBeInstanceOf(GeminiRateLimitError);

      expect(fetchCounterparts).not.toHaveBeenCalled();
      expect(
        agentLogs.some((l) => l.agent_name === 'vision_detective' && l.status === 'failed')
      ).toBe(true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('saves report cleanly as AI Pending without fabricating AI fields when Gemini returns 503', async () => {
    const { db, agentLogs } = createMemoryDb();
    const saveVisionResult = vi.fn(async () => {});
    const fetchCounterparts = vi.fn(async () => []);

    const result = await orchestrateReportPipeline(
      {
        reportType: 'lost',
        item: {
          id: 'lost-503',
          user_id: 'user-a',
          title: 'Campus Backpack',
          description: 'Black backpack near library',
          category: 'bags',
          location: 'Main Library',
          event_at: new Date().toISOString(),
          ai_analysis: null,
          is_demo: false,
        },
        imageBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]),
        mimeType: 'image/jpeg',
        userId: 'user-a',
      },
      {
        geminiApiKey: 'test-key',
        db,
        models: ['gemini-4-hydrogen'],
        sleepFn: async () => {},
        jitterFn: () => 0,
        fetchFn: vi.fn(async () =>
          new Response(JSON.stringify({ error: { code: 'service_unavailable' } }), { status: 503 })
        ) as unknown as typeof fetch,
        cache: {
          async getBySha256() {
            return null;
          },
          async save() {},
        },
        fetchCounterparts,
        saveVisionResult,
        async upsertMatch() {
          return { id: 'none', created: false };
        },
        async markItemMatched() {},
      }
    );

    expect(result.aiPending).toBe(true);
    expect(result.vision).toBeNull();
    expect(result.aiErrorCode).toBe('GEMINI_503');
    expect(saveVisionResult).not.toHaveBeenCalled();
    expect(fetchCounterparts).toHaveBeenCalledTimes(1);
    expect(
      agentLogs.some((l) => l.agent_name === 'vision_detective' && l.status === 'failed')
    ).toBe(true);
  });
});

describe('claimHandlers lifecycle, admin review, retry, and authorization', () => {
  it('enforces start_claim ownership, idempotency, retry after rejection, and recovery completion', async () => {
    const { db, notifications, auditLogs } = createMemoryDb();
    const { repo, verifiedItems, returnedItems } = createFakeRepo();

    // Non-owner (Student B) cannot claim Student A's lost match
    const forbiddenClaim = await startClaimAction(
      repo,
      db,
      { id: 'user-b', isAdmin: false },
      'match-1'
    );
    expect(forbiddenClaim.status).toBe(403);

    // Owner (Student A) starts claim
    const created = await startClaimAction(
      repo,
      db,
      { id: 'user-a', isAdmin: false },
      'match-1'
    );
    expect(created.status).toBe(201);
    const claim = created.body.claim as ClaimRow;
    expect(claim.questions).toHaveLength(3);
    expect(JSON.stringify(claim.questions)).not.toContain('NASA');

    // Calling start_claim again reuses existing claim idempotently
    const reused = await startClaimAction(
      repo,
      db,
      { id: 'user-a', isAdmin: false },
      'match-1'
    );
    expect(reused.status).toBe(200);
    expect(reused.body.reused).toBe(true);

    // Attempt 1: Wrong answers (0/3) -> rejected, allows retry
    const attempt1 = await submitVerificationAction(
      repo,
      db,
      { id: 'user-a', isAdmin: false },
      claim.id,
      ['wrong one', 'wrong two', 'wrong three']
    );
    expect(attempt1.status).toBe(200);
    expect((attempt1.body.claim as ClaimRow).status).toBe('rejected');

    // Attempt 2: Correct answers (3/3) -> approved
    const attempt2 = await submitVerificationAction(
      repo,
      db,
      { id: 'user-a', isAdmin: false },
      claim.id,
      ['NASA Apollo sticker', 'Black paracord strap', 'Small dent near rim']
    );
    expect(attempt2.status).toBe(200);
    expect((attempt2.body.claim as ClaimRow).status).toBe('approved');
    expect(verifiedItems).toEqual(['lost-1', 'found-1']);

    // Already approved claim cannot be re-submitted
    const blockedRetry = await submitVerificationAction(
      repo,
      db,
      { id: 'user-a', isAdmin: false },
      claim.id,
      ['a', 'b', 'c']
    );
    expect(blockedRetry.status).toBe(400);

    // Complete recovery handoff
    const recDone = await updateRecoveryAction(
      repo,
      db,
      { id: 'user-a', isAdmin: false },
      claim.id,
      'successfully_returned',
      'Student Union Desk'
    );
    expect(recDone.status).toBe(200);
    expect(returnedItems).toEqual(['lost-1', 'found-1']);
    expect(auditLogs.some((a) => a.action === 'recovery_status_successfully_returned')).toBe(true);
    expect(notifications.some((n) => n.type === 'recovery_status')).toBe(true);
  });

  it('routes 2/3 verification to admin_review and restricts admin_review decisions to admins', async () => {
    const { db, auditLogs } = createMemoryDb();
    const { repo } = createFakeRepo();

    const created = await startClaimAction(
      repo,
      db,
      { id: 'user-a', isAdmin: false },
      'match-1'
    );
    const claim = created.body.claim as ClaimRow;

    // Recovery update blocked before approval
    const prematureRec = await updateRecoveryAction(
      repo,
      db,
      { id: 'user-a', isAdmin: false },
      claim.id,
      'successfully_returned'
    );
    expect(prematureRec.status).toBe(400);

    // 2/3 match -> admin_review
    const partial = await submitVerificationAction(
      repo,
      db,
      { id: 'user-a', isAdmin: false },
      claim.id,
      ['NASA Apollo sticker', 'Black paracord strap', 'completely unrelated']
    );
    expect((partial.body.claim as ClaimRow).status).toBe('admin_review');

    // Ordinary student cannot execute admin_review
    const nonAdminTry = await adminReviewAction(
      repo,
      db,
      { id: 'user-a', isAdmin: false },
      claim.id,
      'approved'
    );
    expect(nonAdminTry.status).toBe(403);

    // Admin rejects claim
    const adminReject = await adminReviewAction(
      repo,
      db,
      { id: 'admin-1', isAdmin: true },
      claim.id,
      'rejected',
      'Serial check incomplete'
    );
    expect(adminReject.status).toBe(200);
    expect((adminReject.body.claim as ClaimRow).status).toBe('rejected');
    expect(auditLogs.some((a) => a.action === 'admin_review_rejected')).toBe(true);

    // Non-owner cannot dismiss match
    const badDismiss = await dismissMatchAction(
      repo,
      db,
      { id: 'stranger', isAdmin: false },
      'match-1'
    );
    expect(badDismiss.status).toBe(403);
  });

  it('propagates unified case_trace_id across all agents and logs borderline match clarifications', async () => {
    const { db, agentLogs } = createMemoryDb();
    let capturedTraceId = '';

    const result = await orchestrateReportPipeline(
      {
        reportType: 'lost',
        item: {
          id: 'lost-trace-1',
          user_id: 'user-a',
          campus_id: 'engineering-quad',
          title: 'Black Hydro Flask',
          description: 'Matte black insulated flask lost near Physics Wing',
          category: 'bottles',
          location: 'Engineering Atrium',
          event_at: new Date().toISOString(),
          ai_analysis: null,
          is_demo: false,
        },
        imageBytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]),
        mimeType: 'image/png',
        userId: 'user-a',
      },
      {
        geminiApiKey: 'test-key',
        db,
        cache: {
          async getBySha256() {
            return {
              model_name: 'gemini-4-hydrogen',
              analysis: {
                category: 'bottles',
                colour: 'black',
                shape: 'cylindrical',
                brand: 'Hydro Flask',
                distinguishing_features: ['rubber boot'],
                confidence: 0.9,
                needs_clearer_photo: false,
              },
            };
          },
          async save() {},
        },
        async fetchCounterparts() {
          return [
            {
              id: 'found-borderline',
              user_id: 'user-b',
              campus_id: 'engineering-quad',
              title: 'Black Hydro Flask Bottle',
              description: 'Black insulated flask found near Engineering Atrium lobby',
              category: 'bottles',
              location: 'Engineering Atrium Lobby',
              event_at: new Date().toISOString(),
              ai_analysis: {
                category: 'bottles',
                colour: 'black',
                shape: 'cylindrical',
                brand: 'Yeti',
                distinguishing_features: ['black lid'],
                confidence: 0.85,
                needs_clearer_photo: false,
              },
              is_demo: false,
            },
          ];
        },
        async saveVisionResult() {},
        async upsertMatch(candidate) {
          capturedTraceId = candidate.case_trace_id ?? '';
          return { id: 'match-trace-1', created: true };
        },
        async markItemMatched() {},
      }
    );

    expect(result.traceId).toBeTruthy();
    expect(capturedTraceId).toBe(result.traceId);
    expect(agentLogs.every((l) => l.case_trace_id === result.traceId)).toBe(true);
    expect(result.matches[0]?.clarification?.trigger).toBeDefined();
    expect(agentLogs.some((l) => l.action === 'clarify_borderline_match')).toBe(true);

    // Continue trace through startClaimAction -> submitVerificationAction -> updateRecoveryAction
    const traceMatch = {
      id: 'match-trace-1',
      lost_item_id: 'lost-trace-1',
      found_item_id: 'found-borderline',
      case_trace_id: result.traceId,
      is_demo: false,
    };
    const storedClaims: ClaimRow[] = [];
    const traceRepo: ClaimRepository = {
      ...createFakeRepo().repo,
      async getMatchById() {
        return traceMatch;
      },
      async getLostItemById() {
        return { id: 'lost-trace-1', user_id: 'user-a', title: 'Black Hydro Flask', category: 'bottles' };
      },
      async getFoundItemById() {
        return { id: 'found-borderline', user_id: 'user-b', title: 'Dark Water Bottle', category: 'bottles' };
      },
      async findExistingClaim() {
        return null;
      },
      async createClaim(input) {
        const created: ClaimRow = {
          id: 'claim-trace-1',
          ...input,
          attempt_count: 0,
          last_score: null,
          approved_at: null,
        };
        storedClaims.push(created);
        return { claim: created };
      },
      async getClaimById(id) {
        return storedClaims.find((c) => c.id === id) ?? null;
      },
      async updateClaim(id, patch) {
        const idx = storedClaims.findIndex((c) => c.id === id);
        if (idx >= 0) storedClaims[idx] = { ...storedClaims[idx], ...patch };
        return storedClaims[idx] ?? null;
      },
    };

    const started = await startClaimAction(traceRepo, db, { id: 'user-a', isAdmin: false }, 'match-trace-1');
    expect((started.body.claim as ClaimRow).case_trace_id).toBe(result.traceId);

    await submitVerificationAction(
      traceRepo,
      db,
      { id: 'user-a', isAdmin: false },
      'claim-trace-1',
      ['NASA Apollo sticker', 'Black paracord strap', 'Small dent near rim']
    );
    await updateRecoveryAction(
      traceRepo,
      db,
      { id: 'user-a', isAdmin: false },
      'claim-trace-1',
      'successfully_returned',
      'Science Library Desk'
    );

    const endToEndLogs = agentLogs.filter((l) => l.case_trace_id === result.traceId);
    expect(endToEndLogs.length).toBeGreaterThanOrEqual(7);
  });

  it('batches multi-match writes, notifications, and agent logs safely and rejects unauthorized claim checks', async () => {
    const notifications: NotificationPayload[] = [];
    const insertNotifications = vi.fn(async (rows: NotificationPayload[]) => {
      notifications.push(...rows);
    });
    const insertAgentLog = vi.fn(async () => {});
    const insertAgentLogs = vi.fn(async () => {});
    const upsertMatchSingle = vi.fn(async () => ({ id: 'unused', created: false }));
    const upsertMatchesBatch = vi.fn(async (candidates: Array<{ found_item_id: string }>) =>
      candidates.map((c, idx) => ({ id: `batch-match-${idx}-${c.found_item_id}`, created: true }))
    );

    const baseCounterpart = (idx: number) => ({
      id: `found-${idx}`,
      user_id: `finder-${idx}`,
      campus_id: 'main-campus',
      title: 'Blue Bottle',
      description: 'Blue insulated water bottle at Library',
      category: 'bottles',
      location: 'Science Library',
      event_at: new Date().toISOString(),
      ai_analysis: {
        category: 'bottles',
        colour: 'blue',
        shape: 'cylindrical',
        brand: 'Hydro Flask',
        distinguishing_features: ['dented rim'],
        confidence: 0.9,
      },
      is_demo: false,
    });

    const out = await orchestrateReportPipeline(
      {
        reportType: 'lost',
        item: {
          id: 'lost-batch-1',
          user_id: 'student-a',
          campus_id: 'main-campus',
          title: 'Blue Hydro Flask',
          description: 'Blue insulated water bottle left at Library',
          category: 'bottles',
          location: 'Science Library',
          event_at: new Date().toISOString(),
          ai_analysis: null,
          is_demo: false,
        },
        imageBytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 5, 5, 5]),
        mimeType: 'image/png',
        userId: 'student-a',
      },
      {
        geminiApiKey: 'test-key',
        db: {
          insertNotifications,
          async insertAuditLog() {},
          insertAgentLog,
          insertAgentLogs,
        },
        cache: {
          async getBySha256() {
            return {
              model_name: 'gemini-3.5-flash-lite',
              analysis: {
                category: 'bottles',
                colour: 'blue',
                shape: 'cylindrical',
                brand: 'Hydro Flask',
                distinguishing_features: ['dented rim'],
                confidence: 0.92,
                needs_clearer_photo: false,
              },
            };
          },
          async save() {},
        },
        async fetchCounterparts() {
          return [baseCounterpart(1), baseCounterpart(2), baseCounterpart(3)];
        },
        async saveVisionResult() {},
        upsertMatch: upsertMatchSingle,
        upsertMatchesBatch,
        async markItemMatched() {},
      }
    );

    expect(out.matches).toHaveLength(3);
    expect(upsertMatchesBatch).toHaveBeenCalledTimes(1);
    expect(upsertMatchSingle).not.toHaveBeenCalled();
    // All 6 notifications (3 matches x 2 users) sent in ONE batched DB call
    expect(insertNotifications).toHaveBeenCalledTimes(1);
    expect(notifications).toHaveLength(6);
    // All post-match agent logs flushed in ONE batch instead of individual inserts
    expect(insertAgentLogs).toHaveBeenCalledTimes(1);

    // UUID validation & unauthorized claimant/starter checks
    expect(isValidUuid('00000000-0000-4000-8000-000000000111')).toBe(true);
    expect(isValidUuid('not-a-uuid')).toBe(false);
    expect(isValidUuid('')).toBe(false);

    const { repo } = createFakeRepo();
    const { db } = createMemoryDb();
    const unauthStart = await startClaimAction(repo, db, { id: 'user-b', isAdmin: false }, 'match-1');
    expect(unauthStart.status).toBe(403);

    const reusedStart = await startClaimAction(repo, db, { id: 'user-a', isAdmin: false }, 'match-1');
    expect(reusedStart.status).toBe(201);
    const idempotentStart = await startClaimAction(repo, db, { id: 'user-a', isAdmin: false }, 'match-1');
    expect(idempotentStart.status).toBe(200);
    expect(idempotentStart.body.reused).toBe(true);

    const claimId = (reusedStart.body.claim as ClaimRow).id;
    const strangerSubmit = await submitVerificationAction(
      repo,
      db,
      { id: 'stranger-x', isAdmin: false },
      claimId,
      ['a', 'b', 'c']
    );
    expect(strangerSubmit.status).toBe(403);
  });
});
