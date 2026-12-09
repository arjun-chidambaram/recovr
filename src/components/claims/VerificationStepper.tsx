import { useEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Loader2, ShieldCheck, Sparkles } from 'lucide-react';
import type { AnswerCheckResult, VerificationQuestion } from '../../../supabase/functions/_shared/types';
import type { ClaimRecord } from '../../types/database';

export interface AttemptHistoryRow {
  id: string;
  attempt_number: number;
  correct_count: number;
  outcome: string;
  results: Array<{ index: number; question: string; matched: boolean }>;
  created_at: string;
}

export function VerificationStepper({
  claim,
  questions,
  isClaimant,
  stage,
  qIndex,
  answers,
  attemptsLeft,
  submitting,
  latestCheck,
  attemptHistory,
  onSetStage,
  onSetQIndex,
  onUpdateAnswer,
  onSubmitAnswers,
}: {
  claim: ClaimRecord;
  questions: VerificationQuestion[];
  isClaimant: boolean;
  stage: 'questions' | 'review' | 'result';
  qIndex: number;
  answers: string[];
  attemptsLeft: number;
  submitting: boolean;
  latestCheck: AnswerCheckResult | null;
  attemptHistory: AttemptHistoryRow[];
  onSetStage: (stage: 'questions' | 'review' | 'result') => void;
  onSetQIndex: (nextIndex: number) => void;
  onUpdateAnswer: (idx: number, val: string) => void;
  onSubmitAnswers: () => void;
}) {
  const displayResults = latestCheck?.results ?? attemptHistory[0]?.results ?? null;
  const stageHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const hasInteractedRef = useRef(false);

  useEffect(() => {
    if (!hasInteractedRef.current) {
      hasInteractedRef.current = true;
      return;
    }
    stageHeadingRef.current?.focus();
  }, [stage, qIndex]);

  return (
    <>
      <ol aria-label="Verification stepper" className="grid grid-cols-3 gap-2">
        {[
          { key: 'questions', label: '1. Questions' },
          { key: 'review', label: '2. Review' },
          { key: 'result', label: '3. Result' },
        ].map((stepItem) => {
          const active = stage === stepItem.key;
          return (
            <li
              key={stepItem.key}
              className={`rounded-2xl border px-3 py-2.5 text-center text-xs font-semibold sm:text-sm ${
                active
                  ? 'border-[#5B35D5] bg-gradient-to-r from-[#5B35D5] to-[#7C4DFF] text-white'
                  : 'border-[#ECE6FB] bg-white text-slate-700'
              }`}
            >
              {stepItem.label}
            </li>
          );
        })}
      </ol>

      {!isClaimant && stage !== 'result' && (
        <div className="recovr-card p-6 text-sm text-slate-700">
          <p className="font-semibold text-slate-900">Waiting on claimant verification</p>
          <p className="mt-1">
            Claim status: <strong>{claim.status}</strong> ({claim.attempt_count}/3 attempts used).
            Contact details stay protected until verification is approved.
          </p>
        </div>
      )}

      {isClaimant && stage === 'questions' && questions.length > 0 && (
        <div className="recovr-card p-6 sm:p-8 space-y-6">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
            <h2
              ref={stageHeadingRef}
              tabIndex={-1}
              className="font-display text-sm font-bold text-slate-800 focus:outline-none"
            >
              Question {qIndex + 1} of {questions.length}
            </h2>
            <span>Attempts remaining: {attemptsLeft} of 3</span>
          </div>

          <div>
            <label
              htmlFor={`verify-q-${qIndex}`}
              className="block font-display text-lg font-bold text-slate-900"
            >
              {questions[qIndex].question}
            </label>
            <input
              id={`verify-q-${qIndex}`}
              type="text"
              value={answers[qIndex] ?? ''}
              onChange={(e) => onUpdateAnswer(qIndex, e.target.value)}
              placeholder="Enter your specific answer..."
              className="mt-3 w-full rounded-xl border border-[#DDD2FA] bg-white px-4 py-3 text-sm text-slate-900"
            />
          </div>

          <div className="flex items-center justify-between">
            <button
              type="button"
              disabled={qIndex === 0}
              onClick={() => onSetQIndex(Math.max(0, qIndex - 1))}
              className="recovr-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold disabled:opacity-40"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Previous
            </button>

            {qIndex < questions.length - 1 ? (
              <button
                type="button"
                disabled={!answers[qIndex]?.trim()}
                onClick={() => onSetQIndex(qIndex + 1)}
                className="recovr-btn-primary inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold"
              >
                Next Question
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                disabled={!answers[qIndex]?.trim()}
                onClick={() => onSetStage('review')}
                className="recovr-btn-primary inline-flex items-center gap-1.5 px-5 py-2 text-sm font-semibold"
              >
                Review Answers
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      )}

      {isClaimant && stage === 'review' && (
        <div className="recovr-card p-6 sm:p-8 space-y-5">
          <h2
            ref={stageHeadingRef}
            tabIndex={-1}
            className="font-display text-xl font-bold text-slate-900 focus:outline-none"
          >
            Review Your Answers
          </h2>
          <div className="space-y-3">
            {questions.map((q, idx) => (
              <div key={idx} className="rounded-2xl border border-[#ECE6FB] bg-[#F8F5FF]/60 p-4">
                <p className="text-xs font-semibold text-slate-600">{q.question}</p>
                <p className="mt-1 text-sm font-bold text-slate-900">{answers[idx]}</p>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => {
                onSetQIndex(0);
                onSetStage('questions');
              }}
              className="recovr-btn-secondary px-4 py-2.5 text-sm font-semibold"
            >
              Edit Answers
            </button>

            <button
              type="button"
              disabled={submitting || attemptsLeft === 0}
              onClick={onSubmitAnswers}
              className="recovr-btn-primary inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              )}
              Submit for Server Check
            </button>
          </div>
        </div>
      )}

      {stage === 'result' && (
        <div className="recovr-card p-6 sm:p-8 space-y-4">
          <div className="flex items-center gap-3">
            {claim.status === 'approved' || claim.status === 'returned' ? (
              <CheckCircle2 className="h-7 w-7 text-emerald-600" aria-hidden="true" />
            ) : (
              <Sparkles className="h-7 w-7 text-[#6D4AE0]" aria-hidden="true" />
            )}
            <div>
              <h2
                ref={stageHeadingRef}
                tabIndex={-1}
                className="font-display text-xl font-bold text-slate-900 focus:outline-none"
              >
                {claim.status === 'approved' && 'Ownership Approved (3/3 Verified)'}
                {claim.status === 'returned' && 'Item Successfully Returned'}
                {claim.status === 'admin_review' && 'Sent to Administrator Review (2/3)'}
                {claim.status === 'rejected' &&
                  `Verification Unsuccessful (${claim.last_score ?? 0}/3)`}
              </h2>
              <p className="text-xs text-slate-600">Attempts used: {claim.attempt_count} / 3</p>
            </div>
          </div>

          {displayResults && (
            <div className="space-y-2 pt-2">
              {displayResults.map((r) => (
                <div
                  key={r.index}
                  className={`flex items-center justify-between rounded-xl border px-3.5 py-2 text-xs font-medium ${
                    r.matched
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  <span className="truncate pr-3">{r.question}</span>
                  <span className="shrink-0 font-bold">
                    {r.matched ? 'Matched' : 'Did not match'}
                  </span>
                </div>
              ))}
            </div>
          )}

          {claim.status === 'rejected' && isClaimant && attemptsLeft > 0 && (
            <button
              type="button"
              onClick={() => {
                onSetQIndex(0);
                onSetStage('questions');
              }}
              className="recovr-btn-primary mt-2 inline-flex px-5 py-2 text-sm font-semibold"
            >
              Try Again ({attemptsLeft} attempts left)
            </button>
          )}
        </div>
      )}
    </>
  );
}
