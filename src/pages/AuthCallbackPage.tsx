import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, KeyRound, Loader2, Mail, RefreshCw } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  completePasswordReset,
  processAuthCallback,
  resendSignupConfirmation,
  type ClassifiedVerificationError,
} from '../lib/authVerification';
import { INITIAL_AUTH_URL, isSupabaseConfigured } from '../lib/supabase';

export function AuthCallbackPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { refreshProfile } = useAuth();
  const navigateRef = useRef(navigate);
  const refreshProfileRef = useRef(refreshProfile);
  navigateRef.current = navigate;
  refreshProfileRef.current = refreshProfile;

  const [status, setStatus] = useState<'verifying' | 'verified' | 'recovery' | 'error'>('verifying');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [recoverySubmitting, setRecoverySubmitting] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [verificationError, setVerificationError] =
    useState<ClassifiedVerificationError | null>(null);
  const [resendEmail, setResendEmail] = useState('');
  const [resending, setResending] = useState(false);
  const [resendFeedback, setResendFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    let redirectTimer: number | undefined;
    let cancelled = false;

    const run = async () => {
      if (!isSupabaseConfigured) {
        if (cancelled) return;
        setStatus('error');
        setVerificationError({
          kind: 'unknown',
          title: 'Supabase Not Configured',
          message: 'Supabase environment variables are missing in this deployment.',
        });
        return;
      }

      const effectiveSearch =
        location.search ||
        (INITIAL_AUTH_URL.pathname === '/auth/callback' ? INITIAL_AUTH_URL.search : '');
      const effectiveHash =
        location.hash ||
        (INITIAL_AUTH_URL.pathname === '/auth/callback' ? INITIAL_AUTH_URL.hash : '');

      const result = await processAuthCallback({
        search: effectiveSearch,
        hash: effectiveHash,
      });

      if (cancelled) return;

      if (result.status === 'verified') {
        await refreshProfileRef.current();
        if (cancelled) return;
        if (result.flowType === 'recovery') {
          setStatus('recovery');
          return;
        }
        setStatus('verified');
        redirectTimer = window.setTimeout(() => {
          navigateRef.current('/dashboard?verified=1', { replace: true });
        }, 350);
        return;
      }

      setStatus('error');
      setVerificationError(result.error);
    };

    void run();

    return () => {
      cancelled = true;
      if (redirectTimer !== undefined) {
        window.clearTimeout(redirectTimer);
      }
    };
  }, [location.hash, location.search]);

  const handleResend = async (e: React.FormEvent) => {
    e.preventDefault();
    setResending(true);
    setResendFeedback(null);
    const res = await resendSignupConfirmation(resendEmail, window.location.origin);
    setResendFeedback({
      type: res.ok ? 'success' : 'error',
      text: res.message,
    });
    setResending(false);
  };

  const handlePasswordResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setRecoveryError(null);
    if (newPassword !== confirmPassword) {
      setRecoveryError('Passwords do not match.');
      return;
    }
    setRecoverySubmitting(true);
    const res = await completePasswordReset(newPassword);
    if (res.ok) {
      await refreshProfileRef.current();
      setStatus('verified');
      window.setTimeout(() => {
        navigateRef.current('/dashboard?verified=1', { replace: true });
      }, 400);
    } else {
      setRecoveryError(res.message);
    }
    setRecoverySubmitting(false);
  };

  if (status === 'verifying') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="recovr-card mx-auto max-w-md p-8 text-center"
      >
        <Loader2 className="mx-auto h-9 w-9 animate-spin text-[#6D4AE0]" aria-hidden="true" />
        <h1 className="mt-4 font-display text-xl font-bold text-slate-900">
          Confirming your email...
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Verifying your campus verification token and establishing your session cleanly.
        </p>
      </div>
    );
  }

  if (status === 'recovery') {
    return (
      <div className="mx-auto max-w-md">
        <div className="recovr-card p-6 sm:p-8">
          <div className="text-center">
            <KeyRound className="mx-auto h-9 w-9 text-[#6D4AE0]" aria-hidden="true" />
            <h1 className="mt-3 font-display text-2xl font-bold text-slate-900">
              Set New <span className="text-[#7C4DFF]">Password</span>
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Your recovery link is verified. Choose a new password to finish restoring your session.
            </p>
          </div>

          {recoveryError && (
            <div role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              {recoveryError}
            </div>
          )}

          <form onSubmit={handlePasswordResetSubmit} className="mt-5 space-y-4">
            <div>
              <label htmlFor="recovery-new-password" className="block text-sm font-semibold text-slate-800">
                New Password
              </label>
              <input
                id="recovery-new-password"
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#DDD2FA] bg-white px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>

            <div>
              <label htmlFor="recovery-confirm-password" className="block text-sm font-semibold text-slate-800">
                Confirm New Password
              </label>
              <input
                id="recovery-confirm-password"
                type="password"
                required
                minLength={6}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-[#DDD2FA] bg-white px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>

            <button
              type="submit"
              disabled={recoverySubmitting}
              className="recovr-btn-primary flex w-full items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold disabled:opacity-60"
            >
              {recoverySubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>{recoverySubmitting ? 'Updating password...' : 'Update Password'}</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (status === 'verified') {
    return (
      <div
        role="status"
        aria-live="polite"
        className="recovr-card mx-auto max-w-md p-8 text-center"
      >
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden="true" />
        <h1 className="mt-4 font-display text-2xl font-bold text-slate-900">
          Email <span className="text-[#7C4DFF]">Confirmed</span>
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Your student account is verified and signed in. Redirecting to your Detective Dashboard...
        </p>
        <Link
          to="/dashboard?verified=1"
          className="recovr-btn-primary mt-5 inline-flex px-5 py-2.5 text-sm font-semibold"
        >
          Open Dashboard Now
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-md">
      <div className="recovr-card p-6 sm:p-8">
        <div role="alert" aria-live="polite" className="text-center">
          <AlertTriangle className="mx-auto h-10 w-10 text-rose-600" aria-hidden="true" />
          <h1 className="mt-3 font-display text-2xl font-bold text-slate-900">
            {verificationError?.title ?? 'Verification Link Unavailable'}
          </h1>
          <p className="mt-2 text-sm text-slate-700">
            {verificationError?.message ??
              'Unable to verify your confirmation link. Request a fresh email or return to Sign in.'}
          </p>
        </div>

        <form onSubmit={handleResend} className="mt-6 space-y-3 border-t border-[#ECE6FB] pt-5">
          <label htmlFor="callback-resend-email" className="block text-sm font-semibold text-slate-800">
            Resend Confirmation Link
          </label>
          <input
            id="callback-resend-email"
            type="email"
            required
            autoComplete="email"
            value={resendEmail}
            onChange={(e) => setResendEmail(e.target.value)}
            placeholder="student@campus.edu"
            className="w-full rounded-xl border border-[#DDD2FA] bg-white px-3.5 py-2.5 text-sm text-slate-900"
          />

          {resendFeedback && (
            <div
              role={resendFeedback.type === 'error' ? 'alert' : 'status'}
              aria-live="polite"
              className={`rounded-xl border p-3 text-xs ${
                resendFeedback.type === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-800'
              }`}
            >
              {resendFeedback.text}
            </div>
          )}

          <button
            type="submit"
            disabled={resending}
            className="recovr-btn-primary flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold disabled:opacity-60"
          >
            {resending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{resending ? 'Sending confirmation...' : 'Resend verification email'}</span>
          </button>
        </form>

        <div className="mt-4 flex justify-center">
          <Link
            to="/auth"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#6D4AE0] hover:underline"
          >
            <Mail className="h-4 w-4" aria-hidden="true" />
            <span>Back to Sign in</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
