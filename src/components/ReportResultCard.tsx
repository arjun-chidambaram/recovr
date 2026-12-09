import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { ProcessReportResponse } from '../lib/api';

interface ReportResultCardProps {
  headingWord: string;
  pipelineResult: ProcessReportResponse;
  createdItemId: string | null;
  retryingAi: boolean;
  onRetryAi: () => void;
}

export function ReportResultCard({
  headingWord,
  pipelineResult,
  createdItemId,
  retryingAi,
  onRetryAi,
}: ReportResultCardProps) {
  const vision = pipelineResult.vision;
  const analysis = vision?.analysis ?? null;
  const isAiPending = Boolean(pipelineResult.aiPending || !vision || !analysis);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="recovr-card p-6 sm:p-8" aria-live="polite">
        <div className="flex items-start gap-3">
          {isAiPending ? (
            <Clock className="mt-1 h-7 w-7 shrink-0 text-amber-600" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="mt-1 h-7 w-7 shrink-0 text-emerald-600" aria-hidden="true" />
          )}
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              {isAiPending
                ? `${headingWord} Report Saved (AI Analysis Pending)`
                : `${headingWord} Report Analyzed & Saved`}
            </h1>
            {vision ? (
              <p className="mt-1 text-sm text-slate-600">
                Vision Detective analyzed your photo with{' '}
                <code className="rounded bg-[#F8F5FF] px-1.5 py-0.5 text-xs font-semibold text-[#6D4AE0]">
                  {vision.modelName}
                </code>{' '}
                {vision.cached ? '(from SHA-256 cache)' : '(live call)'}.
              </p>
            ) : (
              <p className="mt-1 text-sm text-slate-600">
                Your report and private verification clues have been saved without waiting for Gemini AI.
              </p>
            )}
          </div>
        </div>

        {isAiPending && (
          <div
            role="alert"
            className="mt-4 flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
              <div>
                <p className="font-semibold">
                  AI Analysis Pending
                  {pipelineResult.aiErrorCode ? ` (${pipelineResult.aiErrorCode})` : ''}
                </p>
                <p className="mt-0.5 text-amber-900">
                  {pipelineResult.aiError || 'Gemini Vision is currently unavailable.'}
                </p>
                {pipelineResult.aiNextStep && (
                  <p className="mt-1 text-xs text-amber-800">{pipelineResult.aiNextStep}</p>
                )}
              </div>
            </div>
            {createdItemId && (
              <button
                type="button"
                onClick={onRetryAi}
                disabled={retryingAi}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-btn bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                {retryingAi ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {retryingAi ? 'Retrying AI Analysis...' : 'Retry AI Analysis'}
              </button>
            )}
          </div>
        )}

        {analysis?.needs_clearer_photo && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
          >
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                Low photo confidence ({Math.round(analysis.confidence * 100)}%)
              </p>
              <p>{analysis.warning || 'Please upload a clearer photo if matching results are incomplete.'}</p>
            </div>
          </div>
        )}

        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          <div className="rounded-2xl border border-[#ECE6FB] bg-[#F8F5FF]/60 p-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Extracted Visual Attributes
            </h2>
            {analysis ? (
              <>
                <dl className="mt-3 space-y-1.5 text-sm">
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600">Category</dt>
                    <dd className="font-semibold text-slate-900">{analysis.category}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600">Colour</dt>
                    <dd className="font-semibold text-slate-900">
                      {analysis.colour}
                      {analysis.secondary_colour ? ` / ${analysis.secondary_colour}` : ''}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600">Shape</dt>
                    <dd className="font-semibold text-slate-900">{analysis.shape}</dd>
                  </div>
                  {analysis.material && (
                    <div className="flex justify-between gap-2">
                      <dt className="text-slate-600">Material</dt>
                      <dd className="font-semibold text-slate-900">{analysis.material}</dd>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600">Brand</dt>
                    <dd className="font-semibold text-slate-900">{analysis.brand || 'Not legible'}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-600">Vision Confidence</dt>
                    <dd className="font-semibold text-[#6D4AE0]">
                      {Math.round(analysis.confidence * 100)}%
                    </dd>
                  </div>
                </dl>
                {analysis.distinguishing_features.length > 0 && (
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {analysis.distinguishing_features.map((feat, i) => (
                      <span
                        key={i}
                        className="rounded-full border border-[#DDD2FA] bg-white px-2.5 py-0.5 text-xs font-medium text-slate-700"
                      >
                        {feat}
                      </span>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="mt-3 text-sm text-slate-600">
                AI visual extraction is pending. No visual attributes have been fabricated — use
                &ldquo;Retry AI Analysis&rdquo; above or from your Dashboard once Gemini Vision recovers.
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-[#ECE6FB] bg-white p-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Agent Orchestration Trace
            </h2>
            {pipelineResult.traceId && (
              <p className="mt-1 font-mono text-[11px] text-slate-600">
                Trace ID: {pipelineResult.traceId}
              </p>
            )}
            <ul className="mt-3 space-y-2 text-sm text-slate-700">
              {pipelineResult.steps.map((s, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#7C4DFF]" aria-hidden="true" />
                  <span>{s}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div className="mt-6 rounded-2xl border border-[#ECE6FB] bg-[#F8F5FF]/40 p-4">
          <h2 className="font-display text-base font-bold text-slate-900">
            Potential Matches Found: {pipelineResult.matches.length}
          </h2>
          {pipelineResult.matches.length === 0 ? (
            <p className="mt-1 text-sm text-slate-600">
              No counterpart reports scored 50 or above yet. Recovery Coordinator will notify you
              automatically as soon as a matching item is reported.
            </p>
          ) : (
            <div className="mt-3 space-y-2">
              {pipelineResult.matches.map((m) => (
                <div
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#ECE6FB] bg-white px-4 py-3"
                >
                  <div>
                    <span className="text-sm font-semibold text-slate-900">
                      Match Score: {Math.round(m.score)}/100
                    </span>
                    <span
                      className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${
                        m.confidence_label === 'high'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-violet-50 text-[#6D4AE0]'
                      }`}
                    >
                      {m.confidence_label === 'high' ? 'High (75+)' : 'Medium (50–74)'}
                    </span>
                  </div>
                  <Link
                    to={`/matches/${m.id}`}
                    className="recovr-btn-primary px-4 py-1.5 text-xs font-semibold"
                  >
                    Inspect Match
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          <Link to="/matches" className="recovr-btn-primary px-5 py-2.5 text-sm font-semibold">
            View All Matches
          </Link>
          <Link to="/dashboard" className="recovr-btn-secondary px-5 py-2.5 text-sm font-semibold">
            Go to Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
