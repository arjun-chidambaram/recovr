import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Loader2, Lock, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { supabase } from '../lib/supabase';
import type { MatchRecord } from '../types/database';

export function MatchesPage() {
  const { user } = useAuth();
  const [matches, setMatches] = useState<MatchRecord[]>([]);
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
        const { data, error: err } = await supabase
          .from('matches')
          .select(
            `
            *,
            lost_item:lost_items(*),
            found_item:found_items(*)
          `
          )
          .neq('status', 'dismissed')
          .order('score', { ascending: false });

        if (err) throw err;
        if (active) setMatches((data ?? []) as MatchRecord[]);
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
  }, [user]);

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
          <h2 className="mt-3 font-display text-lg font-bold text-slate-900">No matches yet</h2>
          <p className="mt-1 text-sm text-slate-600">
            Submit a lost or found report with a clear photo to trigger Vision &amp; Matching Detectives.
          </p>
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
    </div>
  );
}
