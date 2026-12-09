import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlertTriangle, Loader2 } from 'lucide-react';
import {
  RecoveryHandoffPanel,
  type ContactDetails,
} from '../components/claims/RecoveryHandoffPanel';
import {
  VerificationStepper,
  type AttemptHistoryRow,
} from '../components/claims/VerificationStepper';
import { useAuth } from '../context/AuthContext';
import { submitVerification, updateRecoveryStatus } from '../lib/api';
import { supabase } from '../lib/supabase';
import type { ClaimRecord, RecoveryRecord } from '../types/database';
import type { AnswerCheckResult } from '../../supabase/functions/_shared/types';

export function ClaimVerifyPage() {
  const { id } = useParams<{ id: string }>();
  const { user, isAdmin } = useAuth();
  const [claim, setClaim] = useState<ClaimRecord | null>(null);
  const [recovery, setRecovery] = useState<RecoveryRecord | null>(null);
  const [contact, setContact] = useState<ContactDetails | null>(null);
  const [attemptHistory, setAttemptHistory] = useState<AttemptHistoryRow[]>([]);

  const [stage, setStage] = useState<'questions' | 'review' | 'result'>('questions');
  const [qIndex, setQIndex] = useState(0);
  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const [latestCheck, setLatestCheck] = useState<AnswerCheckResult | null>(null);

  const [handoffLocation, setHandoffLocation] = useState('Student Union Front Desk');
  const [handoffNotes, setHandoffNotes] = useState('');

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!id || !user) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [{ data: claimRow, error: claimErr }, { data: recRow }, { data: attemptsData }] =
        await Promise.all([
          supabase.from('claims').select('*').eq('id', id).single(),
          supabase.from('recovery_records').select('*').eq('claim_id', id).maybeSingle(),
          supabase
            .from('verification_attempts')
            .select('id, attempt_number, correct_count, outcome, results, created_at')
            .eq('claim_id', id)
            .order('attempt_number', { ascending: false }),
        ]);
      if (claimErr || !claimRow) throw new Error(claimErr?.message || 'Claim not found.');
      const typedClaim = claimRow as ClaimRecord;
      setClaim(typedClaim);
      setAttemptHistory((attemptsData ?? []) as AttemptHistoryRow[]);
      if (recRow) {
        const typedRec = recRow as RecoveryRecord;
        setRecovery(typedRec);
        if (typedRec.handoff_location) setHandoffLocation(typedRec.handoff_location);
        if (typedRec.handoff_notes) setHandoffNotes(typedRec.handoff_notes);
      }

      if (typedClaim.status === 'approved' || typedClaim.status === 'returned') {
        setStage('result');
        const { data: contactRows } = await supabase.rpc('get_claim_contact_details', {
          p_claim_id: typedClaim.id,
        });
        if (Array.isArray(contactRows) && contactRows[0]) {
          setContact(contactRows[0] as ContactDetails);
        }
      } else if (typedClaim.status === 'admin_review') {
        setStage('result');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load claim.');
    } finally {
      setLoading(false);
    }
  }, [id, user]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSubmitAnswers = async () => {
    if (!claim) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await submitVerification(claim.id, answers);
      setClaim(res.claim);
      setLatestCheck(res.verification);
      setStage('result');
      if (res.claim.status === 'approved') {
        const { data: contactRows } = await supabase.rpc('get_claim_contact_details', {
          p_claim_id: res.claim.id,
        });
        if (Array.isArray(contactRows) && contactRows[0]) {
          setContact(contactRows[0] as ContactDetails);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoveryUpdate = async (
    status: 'handoff_scheduled' | 'successfully_returned'
  ) => {
    if (!claim) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await updateRecoveryStatus({
        claimId: claim.id,
        status,
        handoffLocation,
        handoffNotes,
      });
      setRecovery(res.recovery);
      if (status === 'successfully_returned') {
        setClaim({ ...claim, status: 'returned' });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to update recovery status.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="recovr-card flex items-center justify-center gap-2 p-12 text-sm text-slate-600">
        <Loader2 className="h-5 w-5 animate-spin text-[#6D4AE0]" aria-hidden="true" />
        <span>Loading verification workflow...</span>
      </div>
    );
  }

  if (!claim) {
    return (
      <div role="alert" className="recovr-card border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
        {error || 'Claim not found.'}
      </div>
    );
  }

  const questions = claim.questions ?? [];
  const isClaimant = user?.id === claim.claimant_id;
  const isFinder = user?.id === claim.finder_id;
  const attemptsLeft = Math.max(0, 3 - claim.attempt_count);

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-3xl font-extrabold text-slate-900">
          Verify <span className="text-[#6D4AE0]">Ownership</span>
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Questions come solely from clue categories. Answers are checked deterministically on the
          server—never by AI.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          aria-live="polite"
          className="flex items-start gap-2.5 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <VerificationStepper
        claim={claim}
        questions={questions}
        isClaimant={isClaimant}
        stage={stage}
        qIndex={qIndex}
        answers={answers}
        attemptsLeft={attemptsLeft}
        submitting={submitting}
        latestCheck={latestCheck}
        attemptHistory={attemptHistory}
        onSetStage={setStage}
        onSetQIndex={setQIndex}
        onUpdateAnswer={(idx, val) => {
          const next = [...answers];
          next[idx] = val;
          setAnswers(next);
        }}
        onSubmitAnswers={handleSubmitAnswers}
      />

      {stage === 'result' && (
        <div className="space-y-6" aria-live="polite">
          {(claim.status === 'approved' || claim.status === 'returned') && (
            <RecoveryHandoffPanel
              claimStatus={claim.status}
              recovery={recovery}
              contact={contact}
              canCoordinate={Boolean(isClaimant || isFinder || isAdmin)}
              handoffLocation={handoffLocation}
              handoffNotes={handoffNotes}
              submitting={submitting}
              onLocationChange={setHandoffLocation}
              onNotesChange={setHandoffNotes}
              onUpdateRecovery={handleRecoveryUpdate}
            />
          )}

          <Link
            to="/dashboard"
            className="recovr-btn-secondary inline-flex px-5 py-2.5 text-sm font-semibold"
          >
            Back to Dashboard
          </Link>
        </div>
      )}
    </div>
  );
}
