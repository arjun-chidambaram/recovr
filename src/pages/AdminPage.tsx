import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Loader2, ShieldAlert, XCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { adminReviewClaim, updateRecoveryStatus } from '../lib/api';
import { fetchAdminConsoleData, type AdminAuditRow } from '../lib/queries';
import type { ClaimRecord, MatchRecord } from '../types/database';

export function AdminPage() {
  const { user, isAdmin } = useAuth();
  const [claims, setClaims] = useState<ClaimRecord[]>([]);
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [audits, setAudits] = useState<AdminAuditRow[]>([]);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    if (!user || !isAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAdminConsoleData();
      setClaims(data.claims);
      setMatches(data.matches);
      setAudits(data.audits);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load admin console.');
    } finally {
      setLoading(false);
    }
  }, [user, isAdmin]);

  useEffect(() => {
    loadAdminData();
  }, [loadAdminData]);

  if (!user || !isAdmin) {
    return (
      <div className="recovr-card mx-auto max-w-xl p-8 text-center">
        <ShieldAlert className="mx-auto mb-3 h-10 w-10 text-rose-600" aria-hidden="true" />
        <h1 className="font-display text-2xl font-bold text-slate-900">Administrator Access Only</h1>
        <p className="mt-2 text-sm text-slate-600">
          Administrator roles live in a tamper-proof server table (
          <code className="rounded bg-[#F8F5FF] px-1.5 py-0.5 text-xs font-semibold text-[#4C1D95]">
            user_roles
          </code>
          ).
        </p>
      </div>
    );
  }

  const reviewClaims = claims.filter((c) => c.status === 'admin_review' || c.status === 'approved');

  const handleDecision = async (claimId: string, decision: 'approved' | 'rejected') => {
    try {
      const note = reviewNotes[claimId]?.trim();
      await adminReviewClaim(claimId, decision, note || undefined);
      await loadAdminData();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Review action failed.');
    }
  };

  const handleMarkReturned = async (claimId: string) => {
    try {
      await updateRecoveryStatus({
        claimId,
        status: 'successfully_returned',
        handoffLocation: 'Campus Lost & Found Desk',
      });
      await loadAdminData();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to mark returned.');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-extrabold text-slate-900">
          Coordinator <span className="text-[#7C4DFF]">Admin</span> Console
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Review 2/3 verification escalations, oversee active matches, and inspect immutable audit logs.
        </p>
      </div>

      {error && (
        <div role="alert" className="recovr-card border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="recovr-card flex items-center justify-center gap-2 p-10 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-[#6D4AE0]" aria-hidden="true" />
          <span>Loading admin queues...</span>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Claims Queue */}
          <section className="recovr-card p-6">
            <h2 className="font-display text-lg font-bold text-slate-900">
              Claims in Review &amp; Approved Handoffs ({reviewClaims.length})
            </h2>
            {reviewClaims.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">No claims awaiting review or handoff.</p>
            ) : (
              <div className="mt-4 space-y-3">
                {reviewClaims.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ECE6FB] bg-[#F8F5FF]/50 p-4 text-sm"
                  >
                    <div>
                      <span className="font-bold text-slate-900">Claim {c.id.slice(0, 8)}</span>
                      <span className="ml-2 rounded-full bg-[#EDE7FF] px-2.5 py-0.5 text-xs font-bold text-[#4C1D95]">
                        {c.status}
                      </span>
                      <span className="ml-2 text-xs text-slate-600">
                        Score: {c.last_score ?? 0}/3 • Attempts: {c.attempt_count}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {c.status === 'admin_review' && (
                        <>
                          <label htmlFor={`admin-note-${c.id}`} className="sr-only">
                            Review note for claim {c.id.slice(0, 8)}
                          </label>
                          <input
                            id={`admin-note-${c.id}`}
                            type="text"
                            value={reviewNotes[c.id] ?? ''}
                            onChange={(e) =>
                              setReviewNotes((prev) => ({ ...prev, [c.id]: e.target.value }))
                            }
                            placeholder="Optional decision note..."
                            className="rounded-xl border border-[#DDD2FA] bg-white px-2.5 py-1.5 text-xs text-slate-900"
                          />
                          <button
                            type="button"
                            onClick={() => handleDecision(c.id, 'approved')}
                            className="inline-flex items-center gap-1 rounded-btn bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDecision(c.id, 'rejected')}
                            className="inline-flex items-center gap-1 rounded-btn bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            Reject
                          </button>
                        </>
                      )}
                      {c.status === 'approved' && (
                        <button
                          type="button"
                          onClick={() => handleMarkReturned(c.id)}
                          className="recovr-btn-primary px-3 py-1.5 text-xs font-semibold"
                        >
                          Mark Successfully Returned
                        </button>
                      )}
                      <Link
                        to={`/claims/${c.id}`}
                        className="recovr-btn-secondary px-3 py-1.5 text-xs font-semibold"
                      >
                        Details
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Matches & Audit Log */}
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="recovr-card p-6">
              <h2 className="font-display text-lg font-bold text-slate-900">
                Recent Matches ({matches.length})
              </h2>
              <ul className="mt-3 space-y-2 text-xs">
                {matches.map((m) => (
                  <li
                    key={m.id}
                    className="flex items-center justify-between rounded-xl border border-[#ECE6FB] px-3 py-2"
                  >
                    <span>
                      Match {m.id.slice(0, 8)} • <strong>{Math.round(m.score)}/100</strong> ({m.status})
                    </span>
                    <Link to={`/matches/${m.id}`} className="font-semibold text-[#6D4AE0] hover:underline">
                      View
                    </Link>
                  </li>
                ))}
              </ul>
            </section>

            <section className="recovr-card p-6">
              <h2 className="font-display text-lg font-bold text-slate-900">Audit Log</h2>
              <ul
                tabIndex={0}
                aria-label="Audit log entries"
                className="mt-3 max-h-80 space-y-2 overflow-y-auto text-xs"
              >
                {audits.map((a) => (
                  <li key={a.id} className="rounded-xl border border-[#ECE6FB] bg-[#F8F5FF]/40 px-3 py-2">
                    <div className="flex justify-between font-semibold text-slate-800">
                      <span>{a.action}</span>
                      <span className="text-slate-600">
                        {new Date(a.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                    <span className="text-slate-600">
                      {a.target_type} {a.target_id ? a.target_id.slice(0, 8) : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
