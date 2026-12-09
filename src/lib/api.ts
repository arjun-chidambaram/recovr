import { supabase } from './supabase';
import type { ClaimRecord, MatchCandidateResult, RecoveryRecord, VisionAnalysis } from '../types/database';
import type { AnswerCheckResult } from '../../supabase/functions/_shared/types';

export interface ProcessReportResponse {
  traceId?: string;
  aiPending?: boolean;
  aiError?: string | null;
  aiErrorCode?: string | null;
  aiNextStep?: string | null;
  vision: {
    imageSha256: string;
    modelName: string;
    analysis: VisionAnalysis;
    cached: boolean;
  } | null;
  matches: Array<MatchCandidateResult & { id: string; created: boolean }>;
  steps: string[];
}

async function invokeFunction<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) {
    throw new Error('Please sign in to perform this action.');
  }

  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

  const res = await fetch(`${supabaseUrl}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      apikey: anonKey,
    },
    body: JSON.stringify(body),
  });

  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const errMsg =
      typeof payload.error === 'string'
        ? payload.error
        : `Request failed with status ${res.status}`;
    throw new Error(errMsg);
  }
  return payload as T;
}

export async function processReport(
  reportType: 'lost' | 'found',
  itemId: string
): Promise<ProcessReportResponse> {
  return invokeFunction<ProcessReportResponse>('process-report', { reportType, itemId });
}

export async function startClaim(matchId: string): Promise<{ claim: ClaimRecord; reused?: boolean }> {
  return invokeFunction<{ claim: ClaimRecord; reused?: boolean }>('manage-claim', {
    action: 'start_claim',
    matchId,
  });
}

export async function submitVerification(
  claimId: string,
  answers: string[]
): Promise<{ claim: ClaimRecord; verification: AnswerCheckResult }> {
  return invokeFunction<{ claim: ClaimRecord; verification: AnswerCheckResult }>('manage-claim', {
    action: 'submit_verification',
    claimId,
    answers,
  });
}

export async function dismissMatch(matchId: string): Promise<{ ok: boolean }> {
  return invokeFunction<{ ok: boolean }>('manage-claim', {
    action: 'dismiss_match',
    matchId,
  });
}

export async function adminReviewClaim(
  claimId: string,
  decision: 'approved' | 'rejected',
  note?: string
): Promise<{ claim: ClaimRecord }> {
  return invokeFunction<{ claim: ClaimRecord }>('manage-claim', {
    action: 'admin_review',
    claimId,
    decision,
    note,
  });
}

export async function updateRecoveryStatus(params: {
  claimId: string;
  status: 'awaiting_handoff' | 'handoff_scheduled' | 'successfully_returned' | 'disputed';
  handoffLocation?: string;
  handoffNotes?: string;
}): Promise<{ recovery: RecoveryRecord }> {
  return invokeFunction<{ recovery: RecoveryRecord }>('manage-claim', {
    action: 'update_recovery',
    ...params,
  });
}

export async function getSignedPhotoUrls(paths: string[]): Promise<Record<string, string>> {
  const valid = paths.filter((p) => Boolean(p));
  if (valid.length === 0) return {};
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session) return {};
  const res = await invokeFunction<{ urls: Record<string, string> }>('get-signed-urls', {
    paths: valid,
  });
  return res.urls ?? {};
}
