import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { AgentLogRow } from '../components/dashboard/AgentActivityCard';
import { useAuth } from '../context/AuthContext';
import { dismissMatch, getSignedPhotoUrls, startClaim } from '../lib/api';
import { fetchCaseTraceLogs, fetchMatchDetail } from '../lib/queries';
import type { MatchRecord, VisionAnalysis } from '../types/database';

function ScoreRing({ score }: { score: number }) {
  const clamped = Math.max(0, Math.min(100, score));
  const r = 46;
  const circumference = 2 * Math.PI * r;
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div className="relative flex h-32 w-32 items-center justify-center">
      <svg className="h-32 w-32 -rotate-90" viewBox="0 0 112 112" role="img" aria-label={`Match score ${Math.round(clamped)} out of 100`}>
        <circle cx="56" cy="56" r={r} fill="none" stroke="#EDE7FF" strokeWidth="10" />
        <circle
          cx="56"
          cy="56"
          r={r}
          fill="none"
          stroke="url(#recovrRingGrad)"
          strokeWidth="10"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
        <defs>
          <linearGradient id="recovrRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#6D4AE0" />
            <stop offset="100%" stopColor="#8B5CF6" />
          </linearGradient>
        </defs>
      </svg>
      <div className="absolute text-center">
        <span className="font-display text-2xl font-extrabold text-slate-900">
          {Math.round(clamped)}
        </span>
        <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-600">
          Match Score
        </span>
      </div>
    </div>
  );
}

export function MatchDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [match, setMatch] = useState<MatchRecord | null>(null);
  const [traceLogs, setTraceLogs] = useState<AgentLogRow[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!id || !user) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const row = await fetchMatchDetail(id);
        if (!active) return;
        setMatch(row);

        const paths = [row.lost_item?.image_path, row.found_item?.image_path].filter(
          (p): p is string => Boolean(p)
        );
        const [signed, logs] = await Promise.all([
          paths.length > 0 ? getSignedPhotoUrls(paths).catch(() => ({})) : Promise.resolve({}),
          row.case_trace_id ? fetchCaseTraceLogs(row.case_trace_id).catch(() => []) : Promise.resolve([]),
        ]);
        if (active) {
          setUrls(signed);
          setTraceLogs(logs);
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Unable to load match details.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [id, user]);

  const handleDismiss = async () => {
    if (!match) return;
    setActionLoading(true);
    setError(null);
    try {
      await dismissMatch(match.id);
      navigate('/matches');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to dismiss match.');
    } finally {
      setActionLoading(false);
    }
  };

  const handleClaim = async () => {
    if (!match) return;
    setActionLoading(true);
    setError(null);
    try {
      const { claim } = await startClaim(match.id);
      navigate(`/claims/${claim.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to start claim.');
    } finally {
      setActionLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="recovr-card flex items-center justify-center gap-2 p-12 text-sm text-slate-600">
        <Loader2 className="h-5 w-5 animate-spin text-[#6D4AE0]" aria-hidden="true" />
        <span>Loading match evidence...</span>
      </div>
    );
  }

  if (error || !match) {
    return (
      <div role="alert" className="recovr-card border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
        <p className="font-semibold">Unable to display match</p>
        <p className="mt-1">{error || 'Match not found.'}</p>
        <Link to="/matches" className="recovr-btn-secondary mt-4 inline-flex px-4 py-2 text-xs font-semibold">
          Back to Matches
        </Link>
      </div>
    );
  }

  const lost = match.lost_item;
  const found = match.found_item;
  const isLostOwner = user?.id === lost?.user_id;
  const components = [
    { label: 'Category', item: match.breakdown.category },
    { label: 'Visual Attributes', item: match.breakdown.visual_attributes },
    ...(match.breakdown.visual_embedding
      ? [
          {
            label: `Visual Embedding (${match.breakdown.visual_embedding.model}, ${Math.round(
              match.breakdown.visual_embedding.similarity * 100
            )}% cosine)`,
            item: match.breakdown.visual_embedding,
          },
        ]
      : []),
    { label: 'Description', item: match.breakdown.description },
    { label: 'Location', item: match.breakdown.location },
    { label: 'Time Proximity', item: match.breakdown.time },
    { label: 'Distinguishing Features', item: match.breakdown.distinguishing_features },
  ];

  const renderVisionTraits = (analysis: VisionAnalysis | null | undefined, label: string) => {
    if (!analysis) {
      return (
        <p className="text-xs text-slate-600">
          {label}: Vision Detective attributes pending.
        </p>
      );
    }
    return (
      <div className="space-y-1.5">
        <p className="text-xs font-bold uppercase tracking-wider text-slate-600">{label}</p>
        <div className="flex flex-wrap gap-1.5 text-xs">
          <span className="rounded-full bg-[#EDE7FF] px-2.5 py-0.5 font-semibold text-[#4C1D95]">
            {analysis.category}
          </span>
          <span className="rounded-full border border-[#ECE6FB] bg-white px-2.5 py-0.5 text-slate-700">
            Colour: {analysis.colour}
            {analysis.secondary_colour ? ` / ${analysis.secondary_colour}` : ''}
          </span>
          <span className="rounded-full border border-[#ECE6FB] bg-white px-2.5 py-0.5 text-slate-700">
            Shape: {analysis.shape}
          </span>
          {analysis.material && (
            <span className="rounded-full border border-[#ECE6FB] bg-white px-2.5 py-0.5 text-slate-700">
              Material: {analysis.material}
            </span>
          )}
          {analysis.brand && (
            <span className="rounded-full border border-[#ECE6FB] bg-white px-2.5 py-0.5 font-medium text-slate-800">
              Brand: {analysis.brand}
            </span>
          )}
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-700">
            Vision conf: {Math.round(analysis.confidence * 100)}%
          </span>
        </div>
        {analysis.distinguishing_features?.length > 0 && (
          <p className="text-xs text-slate-600">
            Features: {analysis.distinguishing_features.join(', ')}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Score Ring */}
      <div className="recovr-card flex flex-wrap items-center justify-between gap-6 p-6 sm:p-8">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full px-3 py-1 text-xs font-bold ${
                match.confidence_label === 'high'
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-[#EDE7FF] text-[#6D4AE0]'
              }`}
            >
              {match.confidence_label === 'high' ? 'High Match (75+)' : 'Medium Match (50–74)'}
            </span>
            {match.is_demo && (
              <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
                DEMO DATA
              </span>
            )}
          </div>
          <h1 className="font-display text-2xl font-extrabold text-slate-900 sm:text-3xl">
            Match Analysis: <span className="text-[#7C4DFF]">{lost?.title}</span>
          </h1>
          <p className="max-w-xl text-sm text-slate-600">
            Deterministic score across Gemini Vision visual traits, description, campus location,
            and time window. Contact details stay hidden until ownership verification passes.
          </p>
        </div>

        <ScoreRing score={match.score} />
      </div>

      {/* Side-by-Side Images */}
      <div className="grid gap-6 md:grid-cols-2">
        <div className="recovr-card overflow-hidden">
          <div className="border-b border-[#ECE6FB] bg-[#F8F5FF] px-5 py-3 text-xs font-bold uppercase tracking-wider text-[#4C1D95]">
            Lost Item Report
          </div>
          <div className="h-64 bg-slate-100">
            {lost?.image_path && urls[lost.image_path] ? (
              <img
                src={urls[lost.image_path]}
                alt={`Lost item: ${lost.title}`}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-600">
                Photo preview unavailable
              </div>
            )}
          </div>
          <div className="p-5 space-y-1.5">
            <h2 className="font-display text-lg font-bold text-slate-900">{lost?.title}</h2>
            <p className="text-sm text-slate-600">{lost?.description}</p>
            <p className="text-xs text-slate-600">
              {lost?.location} • {lost?.lost_at ? new Date(lost.lost_at).toLocaleString() : ''}
            </p>
          </div>
        </div>

        <div className="recovr-card overflow-hidden">
          <div className="border-b border-[#ECE6FB] bg-[#F8F5FF] px-5 py-3 text-xs font-bold uppercase tracking-wider text-[#4C1D95]">
            Found Item Report
          </div>
          <div className="h-64 bg-slate-100">
            {found?.image_path && urls[found.image_path] ? (
              <img
                src={urls[found.image_path]}
                alt={`Found item: ${found.title}`}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-600">
                Photo preview unavailable
              </div>
            )}
          </div>
          <div className="p-5 space-y-1.5">
            <h2 className="font-display text-lg font-bold text-slate-900">{found?.title}</h2>
            <p className="text-sm text-slate-600">{found?.description}</p>
            <p className="text-xs text-slate-600">
              {found?.location} • {found?.found_at ? new Date(found.found_at).toLocaleString() : ''}
            </p>
          </div>
        </div>
      </div>

      {/* Side-by-Side Extracted Gemini Vision Attributes */}
      <div className="recovr-card p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-5 w-5 text-[#6D4AE0]" aria-hidden="true" />
          <h2 className="font-display text-lg font-bold text-slate-900">
            Extracted Visual Attributes (Side-by-Side)
          </h2>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-[#ECE6FB] bg-[#F8F5FF]/50 p-4">
            {renderVisionTraits(lost?.ai_analysis, 'Lost Photo Traits')}
          </div>
          <div className="rounded-2xl border border-[#ECE6FB] bg-[#F8F5FF]/50 p-4">
            {renderVisionTraits(found?.ai_analysis, 'Found Photo Traits')}
          </div>
        </div>
      </div>

      {/* Borderline / Conflict Agent Clarification Card */}
      {match.clarification && (
        <div
          role="note"
          className="recovr-card border-amber-200 bg-amber-50/70 p-6 space-y-2 text-sm text-amber-950"
        >
          <div className="flex items-center gap-2 font-display text-base font-bold">
            <AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden="true" />
            <span>
              Matching Detective Clarification ({match.clarification.trigger.replace('_', ' ')})
            </span>
          </div>
          <p>{match.clarification.summary}</p>
          <p className="font-medium text-amber-900">
            Suggested next check: {match.clarification.suggestedCheck}
          </p>
        </div>
      )}

      {/* Matching Characteristics & Differences + Score Breakdown */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="recovr-card p-6 space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-900">Score Breakdown</h2>
          <div className="space-y-3">
            {components.map(({ label, item }) => {
              const pct = item.maxScore > 0 ? Math.round((item.score / item.maxScore) * 100) : 0;
              return (
                <div key={label} className="space-y-1">
                  <div className="flex justify-between text-xs font-semibold text-slate-800">
                    <span>{label}</span>
                    <span>
                      {item.score} / {item.maxScore}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-[#EDE7FF]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#6D4AE0] to-[#8B5CF6]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <p className="text-xs text-slate-600">{item.reason}</p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="recovr-card p-6 space-y-5">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900">
              Matching Characteristics
            </h2>
            {match.breakdown.matching_characteristics.length === 0 ? (
              <p className="mt-2 text-sm text-slate-600">No exact overlapping characteristics listed.</p>
            ) : (
              <ul className="mt-2 space-y-1.5 text-sm text-slate-700">
                {match.breakdown.matching_characteristics.map((c, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="border-t border-[#ECE6FB] pt-4">
            <h2 className="font-display text-lg font-bold text-slate-900">Notable Differences</h2>
            {match.breakdown.differences.length === 0 ? (
              <p className="mt-2 text-sm text-emerald-700">No major conflicts detected across attributes.</p>
            ) : (
              <ul className="mt-2 space-y-1.5 text-sm text-slate-700">
                {match.breakdown.differences.map((d, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" aria-hidden="true" />
                    <span>{d}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap gap-3 border-t border-[#ECE6FB] pt-5">
            <button
              type="button"
              disabled={actionLoading || match.status === 'dismissed'}
              onClick={handleDismiss}
              className="recovr-btn-secondary inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-semibold"
            >
              <XCircle className="h-4 w-4" aria-hidden="true" />
              Not a match
            </button>

            {isLostOwner && (
              <button
                type="button"
                disabled={actionLoading}
                onClick={handleClaim}
                className="recovr-btn-primary inline-flex items-center gap-1.5 px-6 py-2.5 text-sm font-semibold"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                {actionLoading ? 'Starting Claim...' : 'Claim this item'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Unified Multi-Agent Case Trace Timeline */}
      {traceLogs.length > 0 && (
        <div className="recovr-card p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-display text-lg font-bold text-slate-900">
              <Activity className="h-5 w-5 text-[#6D4AE0]" aria-hidden="true" />
              <span>Multi-Agent Case Trace Timeline</span>
            </h2>
            {match.case_trace_id && (
              <span className="rounded-full bg-[#F8F5FF] px-3 py-1 font-mono text-xs text-[#4C1D95]">
                Trace {match.case_trace_id.slice(0, 12)}
              </span>
            )}
          </div>
          <ol className="space-y-2 text-xs">
            {traceLogs.map((log) => (
              <li
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#ECE6FB] bg-[#F8F5FF]/40 px-3.5 py-2.5"
              >
                <div>
                  <span className="font-bold text-slate-900">
                    {log.agent_name} • {log.action}
                  </span>
                  <span className="ml-2 text-slate-600">
                    {new Date(log.created_at).toLocaleTimeString()}
                    {log.duration_ms !== null ? ` • ${log.duration_ms} ms` : ''}
                  </span>
                </div>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-[10px] font-bold uppercase text-[#4C1D95]">
                  {log.status}
                </span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
