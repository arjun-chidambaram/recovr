import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Loader2, Lock, RefreshCw } from 'lucide-react';
import { AgentActivityCard, type AgentLogRow } from '../components/dashboard/AgentActivityCard';
import { DashboardSidebar } from '../components/dashboard/DashboardSidebar';
import { NotificationsCard } from '../components/dashboard/NotificationsCard';
import { RecoveryDonut } from '../components/dashboard/RecoveryDonut';
import { useAuth } from '../context/AuthContext';
import { processReport } from '../lib/api';
import { fetchDashboardData, markNotificationRead } from '../lib/queries';
import type { ClaimRecord, NotificationRecord, PublicItem } from '../types/database';

export function DashboardPage() {
  const { user, fullName, isAdmin } = useAuth();
  const [dataMode, setDataMode] = useState<'live' | 'demo'>('live');
  const [lostCount, setLostCount] = useState(0);
  const [foundCount, setFoundCount] = useState(0);
  const [matchCount, setMatchCount] = useState(0);
  const [pendingClaimsCount, setPendingClaimsCount] = useState(0);
  const [statusCounts, setStatusCounts] = useState({
    open: 0,
    matched: 0,
    claiming: 0,
    returned: 0,
  });
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [agentLogs, setAgentLogs] = useState<AgentLogRow[]>([]);
  const [myReports, setMyReports] = useState<Array<PublicItem & { kind: 'lost' | 'found' }>>([]);
  const [reportsSearch, setReportsSearch] = useState('');
  const [showAllReports, setShowAllReports] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  const [verifiedBanner, setVerifiedBanner] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retryMsg, setRetryMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (searchParams.get('verified') === '1') {
      setVerifiedBanner(true);
      const next = new URLSearchParams(searchParams);
      next.delete('verified');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const isDemo = dataMode === 'demo';

  const load = useCallback(async () => {
    if (!user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const data = await fetchDashboardData(user.id, isDemo);

    const typedLost = data.lostItems;
    const typedFound = data.foundItems;
    const allItems = [...typedLost, ...typedFound];

    const counts = { open: 0, matched: 0, claiming: 0, returned: 0 };
    for (const item of allItems) {
      if (item.status === 'open') counts.open++;
      else if (item.status === 'matched') counts.matched++;
      else if (item.status === 'claiming' || item.status === 'verified') counts.claiming++;
      else if (item.status === 'returned') counts.returned++;
    }

    setLostCount(typedLost.length);
    setFoundCount(typedFound.length);
    setMyReports(
      allItems.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    );
    setMatchCount(data.matchCount);
    const typedClaims = data.claims;
    setClaims(typedClaims);
    setPendingClaimsCount(
      typedClaims.filter(
        (c) =>
          c.status === 'pending_verification' ||
          c.status === 'admin_review' ||
          c.status === 'approved'
      ).length
    );
    setStatusCounts(counts);
    setNotifications(data.notifications);
    setAgentLogs(data.agentLogs);
    setLoading(false);
  }, [user, isDemo]);

  useEffect(() => {
    load();
  }, [load]);

  const markRead = async (notifId: string) => {
    await markNotificationRead(notifId);
    setNotifications((prev) => prev.map((n) => (n.id === notifId ? { ...n, is_read: true } : n)));
  };

  const handleRetryVision = async (kind: 'lost' | 'found', itemId: string) => {
    setRetryingId(itemId);
    setRetryMsg(null);
    try {
      const res = await processReport(kind, itemId);
      if (res.aiPending || !res.vision) {
        setRetryMsg(
          `AI Analysis still pending (${res.aiErrorCode ?? 'AI_UNAVAILABLE'}): ${
            res.aiError ?? 'Gemini Vision unavailable.'
          } ${res.aiNextStep ?? ''}`.trim()
        );
      } else {
        setRetryMsg(
          `Vision Detective completed via ${res.vision.modelName} (${Math.round(
            res.vision.analysis.confidence * 100
          )}% confidence, ${res.matches.length} matches).`
        );
      }
      await load();
    } catch (e) {
      setRetryMsg(e instanceof Error ? e.message : 'Unable to run Vision Detective.');
    } finally {
      setRetryingId(null);
    }
  };

  if (!user) {
    return (
      <div className="recovr-card mx-auto max-w-xl p-8 text-center">
        <Lock className="mx-auto mb-3 h-10 w-10 text-[#6D4AE0]" aria-hidden="true" />
        <h1 className="font-display text-2xl font-bold text-slate-900">Sign in to open Dashboard</h1>
        <Link to="/auth" className="recovr-btn-primary mt-5 inline-flex px-5 py-2.5 text-sm font-semibold">
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
      <DashboardSidebar fullName={fullName} isAdmin={isAdmin} />

      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-3xl font-extrabold text-slate-900">
            Detective <span className="text-[#6D4AE0]">Dashboard</span>
          </h1>

          <div className="flex rounded-2xl border border-[#ECE6FB] bg-white p-1" role="group" aria-label="Dataset filter">
            <button
              type="button"
              onClick={() => setDataMode('live')}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
                dataMode === 'live' ? 'bg-[#EDE7FF] text-[#4C1D95]' : 'text-slate-600'
              }`}
            >
              Live Data
            </button>
            <button
              type="button"
              onClick={() => setDataMode('demo')}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold ${
                dataMode === 'demo' ? 'bg-amber-100 text-amber-900' : 'text-slate-600'
              }`}
            >
              DEMO DATA
            </button>
          </div>
        </div>

        {verifiedBanner && (
          <div
            role="status"
            aria-live="polite"
            className="recovr-card flex flex-wrap items-center justify-between gap-3 border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900"
          >
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
              <span>
                Email confirmed! Your Recovr student account is verified and signed in.
              </span>
            </div>
            <button
              type="button"
              onClick={() => setVerifiedBanner(false)}
              className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {retryMsg && (
          <div
            role="status"
            aria-live="polite"
            className="recovr-card border-violet-200 bg-[#F8F5FF] p-4 text-sm text-[#4C1D95]"
          >
            {retryMsg}
          </div>
        )}

        {loading ? (
          <div className="recovr-card flex items-center justify-center gap-2 p-10 text-sm text-slate-600">
            <Loader2 className="h-5 w-5 animate-spin text-[#6D4AE0]" aria-hidden="true" />
            <span>Loading telemetry...</span>
          </div>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {[
                { label: 'Lost reports', value: lostCount },
                { label: 'Found reports', value: foundCount },
                { label: 'Potential matches', value: matchCount },
                { label: 'Pending claims', value: pendingClaimsCount },
              ].map((stat) => (
                <div key={stat.label} className="recovr-card p-5">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    {stat.label}
                  </p>
                  <p className="mt-2 font-display text-3xl font-extrabold text-slate-900">
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="recovr-card p-6">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Recovery Status Breakdown
                </h2>
                <div className="mt-4">
                  <RecoveryDonut
                    openCount={statusCounts.open}
                    matchedCount={statusCounts.matched}
                    claimingCount={statusCounts.claiming}
                    returnedCount={statusCounts.returned}
                  />
                </div>

                {claims.length > 0 && (
                  <div className="mt-5 border-t border-[#ECE6FB] pt-4">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                      Active Claims
                    </h3>
                    <ul className="mt-2 space-y-2">
                      {claims.slice(0, 4).map((c) => (
                        <li
                          key={c.id}
                          className="flex items-center justify-between rounded-xl bg-[#F8F5FF] px-3 py-2 text-xs"
                        >
                          <span className="font-semibold text-slate-800">
                            Claim ({c.status.replace('_', ' ')})
                          </span>
                          <Link
                            to={`/claims/${c.id}`}
                            className="font-bold text-[#5B35D5] hover:underline"
                          >
                            Open
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <NotificationsCard notifications={notifications} onMarkRead={markRead} />
            </div>

            <div className="grid gap-6 lg:grid-cols-2">
              <div className="recovr-card p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Your Reports ({myReports.length})
                  </h2>
                  {myReports.length > 6 && (
                    <button
                      type="button"
                      onClick={() => setShowAllReports((v) => !v)}
                      className="text-xs font-semibold text-[#5B35D5] hover:underline"
                    >
                      {showAllReports ? 'Show recent 6' : `View all ${myReports.length}`}
                    </button>
                  )}
                </div>
                {myReports.length > 0 && (
                  <div className="mt-3">
                    <label htmlFor="dashboard-report-search" className="sr-only">
                      Filter your reports
                    </label>
                    <input
                      id="dashboard-report-search"
                      type="search"
                      value={reportsSearch}
                      onChange={(e) => setReportsSearch(e.target.value)}
                      placeholder="Filter your reports by title or location..."
                      className="w-full rounded-xl border border-[#DDD2FA] bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                )}
                {myReports.length === 0 ? (
                  <p className="mt-3 text-sm text-slate-600">
                    No {isDemo ? 'DEMO DATA' : 'live'} reports submitted yet.
                  </p>
                ) : (
                  <ul className="mt-3 max-h-80 space-y-2.5 overflow-y-auto text-xs">
                    {myReports
                      .filter((item) => {
                        const q = reportsSearch.trim().toLowerCase();
                        if (!q) return true;
                        return (
                          item.title.toLowerCase().includes(q) ||
                          item.location.toLowerCase().includes(q)
                        );
                      })
                      .slice(0, showAllReports || reportsSearch.trim() ? undefined : 6)
                      .map((item) => (
                      <li
                        key={item.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ECE6FB] bg-[#F8F5FF]/40 px-3.5 py-2.5"
                      >
                        <div>
                          <span className="font-bold text-slate-900">{item.title}</span>
                          <span className="ml-2 rounded-full bg-white px-2 py-0.5 text-[10px] font-bold uppercase text-[#4C1D95]">
                            {item.kind} • {item.status}
                          </span>
                          {item.is_demo && (
                            <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                              DEMO DATA
                            </span>
                          )}
                        </div>
                        {item.ai_confidence === null && item.image_path ? (
                          <button
                            type="button"
                            disabled={retryingId === item.id}
                            onClick={() => handleRetryVision(item.kind, item.id)}
                            className="inline-flex items-center gap-1 rounded-btn bg-[#EDE7FF] px-2.5 py-1 text-[11px] font-semibold text-[#4C1D95]"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${retryingId === item.id ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            Run Vision Detective
                          </button>
                        ) : (
                          <span className="text-slate-600">
                            AI conf:{' '}
                            {item.ai_confidence !== null
                              ? `${Math.round(item.ai_confidence * 100)}%`
                              : 'Pending'}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <AgentActivityCard agentLogs={agentLogs} isDemo={isDemo} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
