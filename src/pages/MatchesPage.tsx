import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight, Loader2, Lock, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { MATCHES_PAGE_SIZE, fetchMatchesPage } from '../lib/queries';
import { CAMPUSES, getCampusLabel, type MatchRecord } from '../types/database';

export function MatchesPage() {
  const { user } = useAuth();
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [confidenceFilter, setConfidenceFilter] = useState<'all' | 'high' | 'medium'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'claimed' | 'resolved'>('all');
  const [campusFilter, setCampusFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'score'>('newest');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!user) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await fetchMatchesPage({
          confidence: confidenceFilter,
          status: statusFilter,
          campusId: campusFilter,
          sortBy,
          page,
          pageSize: MATCHES_PAGE_SIZE,
        });
        if (active) {
          setMatches(res.matches);
          setTotalCount(res.totalCount);
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load matches.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [user, confidenceFilter, statusFilter, campusFilter, sortBy, page]);

  if (!user) {
    return (
      <div className="recovr-card mx-auto max-w-xl p-8 text-center">
        <Lock className="mx-auto mb-3 h-10 w-10 text-[#6D4AE0]" aria-hidden="true" />
        <h1 className="font-display text-2xl font-bold text-slate-900">Sign in to view matches</h1>
        <Link to="/auth" className="recovr-btn-primary mt-5 inline-flex px-5 py-2.5 text-sm font-semibold">
          Sign in
        </Link>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(totalCount / MATCHES_PAGE_SIZE));
  const rangeStart = totalCount === 0 ? 0 : (page - 1) * MATCHES_PAGE_SIZE + 1;
  const rangeEnd = Math.min(totalCount, page * MATCHES_PAGE_SIZE);
  const hasActiveFilter =
    confidenceFilter !== 'all' || statusFilter !== 'all' || campusFilter !== 'all';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-3xl font-extrabold text-slate-900">
          Potential <span className="text-[#7C4DFF]">Matches</span>
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Showing matches with a deterministic match score of 50 or higher (High 75+, Medium 50–74).
        </p>
      </div>

      {!error && (
        <div className="recovr-card grid gap-3 p-4 sm:grid-cols-4">
          <div>
            <label htmlFor="match-confidence-filter" className="block text-xs font-semibold text-slate-700">
              Confidence band
            </label>
            <select
              id="match-confidence-filter"
              value={confidenceFilter}
              onChange={(e) => {
                setConfidenceFilter(e.target.value as 'all' | 'high' | 'medium');
                setPage(1);
              }}
              className="mt-1 w-full rounded-xl border border-[#DDD2FA] bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="all">All scores (50+)</option>
              <option value="high">High (75+)</option>
              <option value="medium">Medium (50–74)</option>
            </select>
          </div>
          <div>
            <label htmlFor="match-status-filter" className="block text-xs font-semibold text-slate-700">
              Match status
            </label>
            <select
              id="match-status-filter"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'all' | 'pending' | 'claimed' | 'resolved');
                setPage(1);
              }}
              className="mt-1 w-full rounded-xl border border-[#DDD2FA] bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="all">All statuses</option>
              <option value="pending">Pending claim</option>
              <option value="claimed">Claimed</option>
              <option value="resolved">Resolved</option>
            </select>
          </div>
          <div>
            <label htmlFor="match-campus-filter" className="block text-xs font-semibold text-slate-700">
              Campus zone
            </label>
            <select
              id="match-campus-filter"
              value={campusFilter}
              onChange={(e) => {
                setCampusFilter(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full rounded-xl border border-[#DDD2FA] bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="all">All campuses</option>
              {CAMPUSES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="match-sort-by" className="block text-xs font-semibold text-slate-700">
              Sort order
            </label>
            <select
              id="match-sort-by"
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value as 'newest' | 'score');
                setPage(1);
              }}
              className="mt-1 w-full rounded-xl border border-[#DDD2FA] bg-white px-3 py-2 text-sm text-slate-900"
            >
              <option value="newest">Newest matches first</option>
              <option value="score">Highest score first</option>
            </select>
          </div>
        </div>
      )}

      {loading && (
        <div className="recovr-card flex items-center justify-center gap-2 p-10 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-[#6D4AE0]" aria-hidden="true" />
          <span>Loading match results...</span>
        </div>
      )}

      {error && (
        <div role="alert" className="recovr-card border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
          {error}
        </div>
      )}

      {!loading && !error && matches.length === 0 && (
        <div className="recovr-card p-10 text-center">
          <Sparkles className="mx-auto h-8 w-8 text-[#7C4DFF]" aria-hidden="true" />
          <h2 className="mt-3 font-display text-lg font-bold text-slate-900">
            {hasActiveFilter ? 'No matches match these filters' : 'No matches yet'}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {hasActiveFilter
              ? 'Reset one of the filters above to inspect other matches.'
              : 'Submit a lost or found report with a clear photo to trigger Vision & Matching Detectives.'}
          </p>
        </div>
      )}

      {!loading && !error && matches.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span aria-live="polite">
            Showing {rangeStart}–{rangeEnd} of {totalCount} matching results
          </span>
        </div>
      )}

      <div className="grid gap-4">
        {matches.map((m) => (
          <div
            key={m.id}
            className="recovr-card flex flex-wrap items-center justify-between gap-4 p-5 sm:p-6"
          >
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-[#EDE7FF] px-3 py-0.5 text-xs font-bold text-[#4C1D95]">
                  Match Score: {Math.round(m.score)}/100
                </span>
                <span
                  className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    m.confidence_label === 'high'
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-violet-50 text-[#6D4AE0]'
                  }`}
                >
                  {m.confidence_label === 'high' ? 'High (75+)' : 'Medium (50–74)'}
                </span>
                <span className="rounded-full border border-[#ECE6FB] px-2.5 py-0.5 text-xs font-medium text-slate-600">
                  {m.status}
                </span>
                <span className="rounded-full border border-[#ECE6FB] bg-[#F8F5FF] px-2.5 py-0.5 text-xs font-medium text-[#4C1D95]">
                  {getCampusLabel(m.campus_id)}
                </span>
                {m.clarification && (
                  <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                    Clarification Suggested
                  </span>
                )}
                {m.is_demo && (
                  <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-900">
                    DEMO DATA
                  </span>
                )}
              </div>
              <h2 className="font-display text-lg font-bold text-slate-900">
                {m.lost_item?.title || 'Lost Item'} ↔ {m.found_item?.title || 'Found Item'}
              </h2>
              <p className="text-xs text-slate-600">
                {m.lost_item?.location} • {m.found_item?.location}
              </p>
            </div>

            <Link
              to={`/matches/${m.id}`}
              className="recovr-btn-primary inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold"
            >
              <span>Inspect Match</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        ))}
      </div>

      {totalPages > 1 && (
        <nav aria-label="Matches pagination" className="flex items-center justify-between gap-3 pt-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="recovr-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold disabled:opacity-50"
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            Previous matches
          </button>
          <span className="text-xs font-semibold text-slate-700">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="recovr-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold disabled:opacity-50"
          >
            Next matches
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </nav>
      )}
    </div>
  );
}
