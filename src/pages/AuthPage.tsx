import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, KeyRound, Loader2, LogIn, MailCheck, RefreshCw, UserPlus } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  classifyVerificationError,
  getAuthCallbackUrl,
  requestPasswordReset,
  resendSignupConfirmation,
} from '../lib/authVerification';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export function AuthPage() {
  const navigate = useNavigate();
  const { refreshProfile } = useAuth();
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [loading, setLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);

    if (!isSupabaseConfigured) {
      setError('Supabase environment variables are not configured yet.');
      return;
    }

    const trimmedEmail = email.trim();
    setLoading(true);
    try {
      if (mode === 'register') {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            emailRedirectTo: getAuthCallbackUrl(window.location.origin),
            data: {
              full_name: fullName.trim() || trimmedEmail.split('@')[0],
            },
          },
        });
        if (signUpErr) throw signUpErr;

        if (data.session) {
          await refreshProfile();
          navigate('/dashboard');
        } else {
          setPendingVerificationEmail(trimmedEmail);
          setInfo(
            `Confirmation email sent to ${trimmedEmail}. Open the link in that email to verify your account and sign in automatically.`
          );
        }
      } else if (mode === 'forgot') {
        const res = await requestPasswordReset(trimmedEmail, window.location.origin);
        if (res.ok) {
          setInfo(res.message);
        } else {
          setError(res.message);
        }
      } else {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (signInErr) throw signInErr;
        await refreshProfile();
        navigate('/dashboard');
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Authentication failed.';
      if (rawMsg.toLowerCase().includes('email not confirmed')) {
        setPendingVerificationEmail(trimmedEmail);
      }
      const classified = classifyVerificationError(undefined, rawMsg);
      setError(classified.kind === 'unknown' ? rawMsg : classified.message);
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    const targetEmail = (pendingVerificationEmail ?? email).trim();
    if (!targetEmail) return;
    setResending(true);
    setError(null);
    const result = await resendSignupConfirmation(targetEmail, window.location.origin);
    if (result.ok) {
      setInfo(result.message);
    } else {
      setError(result.message);
    }
    setResending(false);
  };

  return (
    <div className="mx-auto max-w-md">
      <div className="recovr-card p-6 sm:p-8">
        <div className="mb-6 text-center">
          <h1 className="font-display text-2xl font-extrabold text-slate-900">
            {mode === 'login'
              ? 'Welcome back to '
              : mode === 'forgot'
              ? 'Reset password for '
              : 'Join '}
            <span className="text-[#7C4DFF]">Recovr</span>
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            The Lost &amp; Found Detective — Student &amp; Coordinator Portal
          </p>
        </div>

        <div className="mb-6 grid grid-cols-2 gap-2 rounded-2xl bg-[#F8F5FF] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setPendingVerificationEmail(null);
              setError(null);
              setInfo(null);
            }}
            className={`rounded-xl py-2 text-sm font-semibold transition-colors ${
              mode === 'login'
                ? 'bg-gradient-to-r from-[#6D4AE0] to-[#8B5CF6] text-white'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setPendingVerificationEmail(null);
              setError(null);
              setInfo(null);
            }}
            className={`rounded-xl py-2 text-sm font-semibold transition-colors ${
              mode === 'register'
                ? 'bg-gradient-to-r from-[#6D4AE0] to-[#8B5CF6] text-white'
                : 'text-slate-700 hover:text-slate-900'
            }`}
          >
            Register
          </button>
        </div>

        {error && (
          <div
            role="alert"
            aria-live="polite"
            className="mb-4 flex items-start gap-2 rounded-2xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" aria-hidden="true" />
            <span>{error}</span>
          </div>
        )}

        {info && (
          <div
            role="status"
            aria-live="polite"
            className="mb-4 rounded-2xl border border-violet-200 bg-[#F8F5FF] p-4 text-sm text-[#4C1D95]"
          >
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#6D4AE0]" aria-hidden="true" />
              <span>{info}</span>
            </div>
          </div>
        )}

        {pendingVerificationEmail && (
          <div className="mb-4 rounded-2xl border border-[#DDD2FA] bg-[#F8F5FF]/70 p-4 text-xs text-slate-700">
            <div className="flex items-center gap-2 font-semibold text-slate-900">
              <MailCheck className="h-4 w-4 text-[#6D4AE0]" aria-hidden="true" />
              <span>Pending verification for {pendingVerificationEmail}</span>
            </div>
            <p className="mt-1">
              Did not receive the email or did the link expire? Request a new confirmation link, or return to Sign in once confirmed.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={resending}
                className="inline-flex items-center gap-1.5 rounded-btn bg-[#6D4AE0] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#5B39CB] disabled:opacity-60"
              >
                {resending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{resending ? 'Resending...' : 'Resend verification email'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setPendingVerificationEmail(null);
                  setError(null);
                }}
                className="rounded-btn border border-[#DDD2FA] bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Back to Sign in
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {mode === 'register' && (
            <div>
              <label htmlFor="auth-name" className="block text-sm font-semibold text-slate-800">
                Full Name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Maya Patel"
                className="mt-1.5 w-full rounded-xl border border-[#DDD2FA] bg-white px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-sm font-semibold text-slate-800">
              Campus Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="student@campus.edu"
              className="mt-1.5 w-full rounded-xl border border-[#DDD2FA] bg-white px-3.5 py-2.5 text-sm text-slate-900"
            />
          </div>

          {mode !== 'forgot' && (
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="auth-password" className="block text-sm font-semibold text-slate-800">
                  Password
                </label>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('forgot');
                      setPendingVerificationEmail(null);
                      setError(null);
                      setInfo(null);
                    }}
                    className="text-xs font-semibold text-[#6D4AE0] hover:underline"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                id="auth-password"
                type="password"
                required
                minLength={6}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="mt-1.5 w-full rounded-xl border border-[#DDD2FA] bg-white px-3.5 py-2.5 text-sm text-slate-900"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="recovr-btn-primary mt-2 flex w-full items-center justify-center gap-2 px-5 py-3 text-sm font-semibold"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : mode === 'login' ? (
              <LogIn className="h-4 w-4" aria-hidden="true" />
            ) : mode === 'forgot' ? (
              <KeyRound className="h-4 w-4" aria-hidden="true" />
            ) : (
              <UserPlus className="h-4 w-4" aria-hidden="true" />
            )}
            <span>
              {mode === 'login'
                ? 'Sign in'
                : mode === 'forgot'
                ? 'Send Password Reset Email'
                : 'Create Student Account'}
            </span>
          </button>

          {mode === 'forgot' && (
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
                setInfo(null);
              }}
              className="mt-2 block w-full text-center text-xs font-semibold text-[#6D4AE0] hover:underline"
            >
              Back to Sign in
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
