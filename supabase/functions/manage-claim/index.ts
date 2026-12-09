import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { phraseVerificationQuestionsWithAI } from '../_shared/agents/verificationDetective.ts';
import {
  adminReviewAction,
  dismissMatchAction,
  startClaimAction,
  submitVerificationAction,
  updateRecoveryAction,
  type ClaimRepository,
  type ClaimRow,
  type ItemSummaryRow,
  type MatchRow,
} from '../_shared/claimHandlers.ts';
import {
  createServiceClient,
  getCorsHeaders,
  isValidUuid,
  jsonResponse,
  makeCoordinatorDb,
  requireAuthenticatedUser,
} from '../_shared/supabaseHelpers.ts';
import type { PrivateClue } from '../_shared/types.ts';

function makeClaimRepo(service: ReturnType<typeof createServiceClient>): ClaimRepository {
  return {
    async getMatchById(matchId) {
      const { data } = await service
        .from('matches')
        .select('id, lost_item_id, found_item_id, case_trace_id, is_demo')
        .eq('id', matchId)
        .single();
      return (data as MatchRow | null) ?? null;
    },
    async getLostItemById(itemId) {
      const { data } = await service
        .from('lost_items')
        .select('id, user_id, title, category')
        .eq('id', itemId)
        .single();
      return (data as ItemSummaryRow | null) ?? null;
    },
    async getFoundItemById(itemId) {
      const { data } = await service
        .from('found_items')
        .select('id, user_id, title, category')
        .eq('id', itemId)
        .single();
      return (data as ItemSummaryRow | null) ?? null;
    },
    async dismissMatch(matchId) {
      await service.from('matches').update({ status: 'dismissed' }).eq('id', matchId);
    },
    async findExistingClaim(matchId, claimantId) {
      const { data } = await service
        .from('claims')
        .select('*')
        .eq('match_id', matchId)
        .eq('claimant_id', claimantId)
        .maybeSingle();
      return (data as ClaimRow | null) ?? null;
    },
    async getPrivateCluesForFoundItem(foundItemId) {
      const { data } = await service
        .from('item_private_details')
        .select('clues')
        .eq('found_item_id', foundItemId)
        .maybeSingle();
      return Array.isArray(data?.clues) ? (data.clues as PrivateClue[]) : null;
    },
    async createClaim(input) {
      const { data, error } = await service.from('claims').insert(input).select('*').single();
      return { claim: (data as ClaimRow | null) ?? null, error: error?.message };
    },
    async createInitialRecoveryRecord(input) {
      await service.from('recovery_records').insert(input);
    },
    async markClaimStartedStatuses(matchId, lostItemId, foundItemId) {
      await Promise.all([
        service.from('matches').update({ status: 'claimed' }).eq('id', matchId),
        service.from('lost_items').update({ status: 'claiming' }).eq('id', lostItemId),
        service.from('found_items').update({ status: 'claiming' }).eq('id', foundItemId),
      ]);
    },
    async getClaimById(claimId) {
      const { data } = await service.from('claims').select('*').eq('id', claimId).single();
      return (data as ClaimRow | null) ?? null;
    },
    async insertVerificationAttempt(input) {
      await service.from('verification_attempts').insert(input);
    },
    async updateClaim(claimId, patch) {
      const { data } = await service
        .from('claims')
        .update(patch)
        .eq('id', claimId)
        .select('*')
        .single();
      return (data as ClaimRow | null) ?? null;
    },
    async markItemsVerified(lostItemId, foundItemId) {
      await Promise.all([
        service.from('lost_items').update({ status: 'verified' }).eq('id', lostItemId),
        service.from('found_items').update({ status: 'verified' }).eq('id', foundItemId),
      ]);
    },
    async upsertRecoveryRecord(input) {
      const { data, error } = await service
        .from('recovery_records')
        .upsert(input, { onConflict: 'claim_id' })
        .select('*')
        .single();
      return { recovery: (data as Record<string, unknown> | null) ?? null, error: error?.message };
    },
    async markReturnedStatuses(claimId, matchId, lostItemId, foundItemId) {
      await Promise.all([
        service.from('claims').update({ status: 'returned' }).eq('id', claimId),
        service.from('matches').update({ status: 'resolved' }).eq('id', matchId),
        service.from('lost_items').update({ status: 'returned' }).eq('id', lostItemId),
        service.from('found_items').update({ status: 'returned' }).eq('id', foundItemId),
      ]);
    },
  };
}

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
      action?:
        | 'start_claim'
        | 'submit_verification'
        | 'admin_review'
        | 'update_recovery'
        | 'dismiss_match';
      matchId?: string;
      claimId?: string;
      answers?: string[];
      decision?: 'approved' | 'rejected';
      status?: 'awaiting_handoff' | 'handoff_scheduled' | 'successfully_returned' | 'disputed';
      handoffLocation?: string;
      handoffNotes?: string;
      note?: string;
    };

    const service = createServiceClient();
    const db = makeCoordinatorDb(service);
    const repo = makeClaimRepo(service);
    const actor = { id: user.id, isAdmin: user.isAdmin };

    if (body.action === 'dismiss_match') {
      if (!isValidUuid(body.matchId)) {
        return jsonResponse({ error: 'Valid UUID matchId is required.' }, 400, req);
      }
      const res = await dismissMatchAction(repo, db, actor, body.matchId);
      return jsonResponse(res.body, res.status, req);
    }

    if (body.action === 'start_claim') {
      if (!isValidUuid(body.matchId)) {
        return jsonResponse({ error: 'Valid UUID matchId is required.' }, 400, req);
      }
      const geminiApiKey = Deno.env.get('GEMINI_API_KEY') ?? '';
      const res = await startClaimAction(
        repo,
        db,
        actor,
        body.matchId,
        geminiApiKey
          ? (clues, itemCategory) =>
              phraseVerificationQuestionsWithAI(clues, itemCategory, {
                apiKey: geminiApiKey,
                timeoutMs: 3500,
              })
          : undefined
      );
      return jsonResponse(res.body, res.status, req);
    }

    if (body.action === 'submit_verification') {
      if (!isValidUuid(body.claimId)) {
        return jsonResponse({ error: 'Valid UUID claimId is required.' }, 400, req);
      }
      const res = await submitVerificationAction(repo, db, actor, body.claimId, body.answers);
      return jsonResponse(res.body, res.status, req);
    }

    if (body.action === 'admin_review') {
      if (!isValidUuid(body.claimId)) {
        return jsonResponse({ error: 'Valid UUID claimId is required.' }, 400, req);
      }
      const res = await adminReviewAction(
        repo,
        db,
        actor,
        body.claimId,
        body.decision,
        body.note
      );
      return jsonResponse(res.body, res.status, req);
    }

    if (body.action === 'update_recovery') {
      if (!isValidUuid(body.claimId)) {
        return jsonResponse({ error: 'Valid UUID claimId is required.' }, 400, req);
      }
      const res = await updateRecoveryAction(
        repo,
        db,
        actor,
        body.claimId,
        body.status,
        body.handoffLocation,
        body.handoffNotes
      );
      return jsonResponse(res.body, res.status, req);
    }

    return jsonResponse({ error: 'Unsupported action.' }, 400, req);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unexpected server error';
    if (msg.startsWith('UNAUTHORIZED:')) {
      return jsonResponse({ error: msg }, 401, req);
    }
    return jsonResponse({ error: msg }, 500, req);
  }
});
