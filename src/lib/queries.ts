import type { AttemptHistoryRow } from '../components/claims/VerificationStepper';
import type { ContactDetails } from '../components/claims/RecoveryHandoffPanel';
import type { AgentLogRow } from '../components/dashboard/AgentActivityCard';
import { supabase } from './supabase';
import type {
  ClaimRecord,
  MatchRecord,
  NotificationRecord,
  PublicItem,
  RecoveryRecord,
} from '../types/database';

export const EXPLORE_PAGE_SIZE = 12;
export const MATCHES_PAGE_SIZE = 20;
const UNREAD_CACHE_TTL_MS = 30_000;

let unreadCache: { userId: string; count: number; expiresAt: number } | null = null;
export const NOTIFICATIONS_UPDATED_EVENT = 'recovr:notifications-updated';

export function invalidateUnreadNotificationCache(userId?: string): void {
  if (!userId || unreadCache?.userId === userId) {
    unreadCache = null;
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(NOTIFICATIONS_UPDATED_EVENT));
  }
}

export interface AdminAuditRow {
  id: string;
  action: string;
  target_type: string;
  target_id: string | null;
  details: Record<string, unknown>;
  created_at: string;
}

export function sanitizeSearchTerm(raw: string): string {
  return raw.replace(/[,()%*\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

export async function fetchPublicCatalogPage(params: {
  tab: 'found' | 'lost';
  isDemo: boolean;
  search?: string;
  category?: string;
  campusId?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ items: PublicItem[]; totalCount: number }> {
  const view = params.tab === 'found' ? 'public_found_items' : 'public_lost_items';
  const pageSize = params.pageSize ?? EXPLORE_PAGE_SIZE;
  const page = Math.max(1, params.page ?? 1);
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from(view)
    .select('*', { count: 'exact' })
    .eq('is_demo', params.isDemo);

  if (params.category && params.category !== 'all') {
    query = query.eq('category', params.category);
  }

  if (params.campusId && params.campusId !== 'all') {
    query = query.eq('campus_id', params.campusId);
  }

  const cleanSearch = params.search ? sanitizeSearchTerm(params.search) : '';
  if (cleanSearch) {
    const pattern = `%${cleanSearch}%`;
    query = query.or(
      `title.ilike.${pattern},description.ilike.${pattern},location.ilike.${pattern}`
    );
  }

  const { data, count, error } = await query
    .order('created_at', { ascending: false })
    .range(from, to);

  if (error) {
    throw new Error(error.message);
  }

  return {
    items: (data ?? []) as PublicItem[],
    totalCount: count ?? 0,
  };
}

export async function fetchMatchesPage(params: {
  confidence?: 'all' | 'high' | 'medium';
  status?: 'all' | 'pending' | 'claimed' | 'resolved';
  campusId?: string;
  sortBy?: 'newest' | 'score';
  page?: number;
  pageSize?: number;
} = {}): Promise<{ matches: MatchRecord[]; totalCount: number }> {
  const pageSize = params.pageSize ?? MATCHES_PAGE_SIZE;
  const page = Math.max(1, params.page ?? 1);
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = supabase
    .from('matches')
    .select(
      `
      *,
      lost_item:lost_items(*),
      found_item:found_items(*)
    `,
      { count: 'exact' }
    )
    .neq('status', 'dismissed');

  if (params.confidence && params.confidence !== 'all') {
    query = query.eq('confidence_label', params.confidence);
  }
  if (params.status && params.status !== 'all') {
    query = query.eq('status', params.status);
  }
  if (params.campusId && params.campusId !== 'all') {
    query = query.eq('campus_id', params.campusId);
  }

  const ordered =
    params.sortBy === 'score'
      ? query.order('score', { ascending: false }).order('created_at', { ascending: false })
      : query.order('created_at', { ascending: false }).order('score', { ascending: false });

  const { data, count, error } = await ordered.range(from, to);

  if (error) throw new Error(error.message);
  return {
    matches: (data ?? []) as MatchRecord[],
    totalCount: count ?? 0,
  };
}

export async function fetchMatchesList(): Promise<MatchRecord[]> {
  const res = await fetchMatchesPage({ page: 1, pageSize: 50 });
  return res.matches;
}

export async function fetchMatchDetail(matchId: string): Promise<MatchRecord> {
  const { data, error } = await supabase
    .from('matches')
    .select(
      `
      *,
      lost_item:lost_items(*),
      found_item:found_items(*)
    `
    )
    .eq('id', matchId)
    .single();

  if (error || !data) {
    throw new Error(error?.message || 'Match not found.');
  }
  return data as MatchRecord;
}

export async function fetchClaimContactDetails(claimId: string): Promise<ContactDetails | null> {
  const { data } = await supabase.rpc('get_claim_contact_details', {
    p_claim_id: claimId,
  });
  return Array.isArray(data) && data[0] ? (data[0] as ContactDetails) : null;
}

export async function fetchClaimWorkspace(claimId: string): Promise<{
  claim: ClaimRecord;
  recovery: RecoveryRecord | null;
  attempts: AttemptHistoryRow[];
  contact: ContactDetails | null;
}> {
  const [{ data: claimRow, error: claimErr }, { data: recRow }, { data: attemptsData }] =
    await Promise.all([
      supabase.from('claims').select('*').eq('id', claimId).single(),
      supabase.from('recovery_records').select('*').eq('claim_id', claimId).maybeSingle(),
      supabase
        .from('verification_attempts')
        .select('id, attempt_number, correct_count, outcome, results, created_at')
        .eq('claim_id', claimId)
        .order('attempt_number', { ascending: false }),
    ]);

  if (claimErr || !claimRow) {
    throw new Error(claimErr?.message || 'Claim not found.');
  }

  const typedClaim = claimRow as ClaimRecord;
  const contact =
    typedClaim.status === 'approved' || typedClaim.status === 'returned'
      ? await fetchClaimContactDetails(typedClaim.id)
      : null;

  return {
    claim: typedClaim,
    recovery: (recRow as RecoveryRecord | null) ?? null,
    attempts: (attemptsData ?? []) as AttemptHistoryRow[],
    contact,
  };
}

export async function fetchDashboardData(userId: string, isDemo: boolean): Promise<{
  lostItems: Array<PublicItem & { kind: 'lost' }>;
  foundItems: Array<PublicItem & { kind: 'found' }>;
  matchCount: number;
  claims: ClaimRecord[];
  notifications: NotificationRecord[];
  agentLogs: AgentLogRow[];
}> {
  const [
    { data: lostRows },
    { data: foundRows },
    { data: matchRows },
    { data: claimRows },
    { data: notifRows },
    { data: logRows },
  ] = await Promise.all([
    supabase
      .from('lost_items')
      .select('*')
      .eq('user_id', userId)
      .eq('is_demo', isDemo)
      .order('created_at', { ascending: false }),
    supabase
      .from('found_items')
      .select('*')
      .eq('user_id', userId)
      .eq('is_demo', isDemo)
      .order('created_at', { ascending: false }),
    supabase
      .from('matches')
      .select('id, status')
      .eq('is_demo', isDemo)
      .neq('status', 'dismissed'),
    supabase
      .from('claims')
      .select('*')
      .eq('is_demo', isDemo)
      .order('created_at', { ascending: false }),
    supabase
      .from('notifications')
      .select('*')
      .eq('user_id', userId)
      .eq('is_demo', isDemo)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('agent_logs')
      .select('id, agent_name, action, status, case_trace_id, duration_ms, error_message, is_demo, created_at')
      .eq('user_id', userId)
      .eq('is_demo', isDemo)
      .order('created_at', { ascending: false })
      .limit(15),
  ]);

  return {
    lostItems: ((lostRows ?? []) as PublicItem[]).map((r) => ({ ...r, kind: 'lost' as const })),
    foundItems: ((foundRows ?? []) as PublicItem[]).map((r) => ({ ...r, kind: 'found' as const })),
    matchCount: matchRows?.length ?? 0,
    claims: (claimRows ?? []) as ClaimRecord[],
    notifications: (notifRows ?? []) as NotificationRecord[],
    agentLogs: (logRows ?? []) as AgentLogRow[],
  };
}

export async function markNotificationRead(notifId: string): Promise<void> {
  await supabase.from('notifications').update({ is_read: true }).eq('id', notifId);
  invalidateUnreadNotificationCache();
}

export async function fetchUnreadNotificationCount(
  userId: string,
  forceRefresh = false
): Promise<number> {
  const now = Date.now();
  if (
    !forceRefresh &&
    unreadCache &&
    unreadCache.userId === userId &&
    unreadCache.expiresAt > now
  ) {
    return unreadCache.count;
  }

  const { count } = await supabase
    .from('notifications')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .eq('is_read', false);

  const safeCount = count ?? 0;
  unreadCache = {
    userId,
    count: safeCount,
    expiresAt: now + UNREAD_CACHE_TTL_MS,
  };
  return safeCount;
}

export async function fetchCaseTraceLogs(caseTraceId: string): Promise<AgentLogRow[]> {
  const { data } = await supabase
    .from('agent_logs')
    .select('id, agent_name, action, status, case_trace_id, duration_ms, error_message, is_demo, created_at')
    .eq('case_trace_id', caseTraceId)
    .order('created_at', { ascending: true });
  return (data ?? []) as AgentLogRow[];
}

export async function fetchAdminConsoleData(): Promise<{
  claims: ClaimRecord[];
  matches: MatchRecord[];
  audits: AdminAuditRow[];
}> {
  const [{ data: cData }, { data: mData }, { data: aData }] = await Promise.all([
    supabase.from('claims').select('*').order('created_at', { ascending: false }).limit(25),
    supabase.from('matches').select('*').order('created_at', { ascending: false }).limit(20),
    supabase.from('audit_logs').select('*').order('created_at', { ascending: false }).limit(30),
  ]);
  return {
    claims: (cData ?? []) as ClaimRecord[],
    matches: (mData ?? []) as MatchRecord[],
    audits: (aData ?? []) as AdminAuditRow[],
  };
}
