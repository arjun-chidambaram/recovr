import type { EmailOtpType, Session } from '@supabase/supabase-js';
import { supabase } from './supabase';

export interface AuthCallbackParams {
  code: string | null;
  tokenHash: string | null;
  type: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  error: string | null;
  errorCode: string | null;
  errorDescription: string | null;
}

export type VerificationErrorKind =
  | 'expired'
  | 'already_used'
  | 'invalid_token'
  | 'missing_token'
  | 'rate_limited'
  | 'smtp_error'
  | 'unknown';

export interface ClassifiedVerificationError {
  kind: VerificationErrorKind;
  title: string;
  message: string;
}

export type ProcessAuthCallbackResult =
  | {
      status: 'verified';
      method: 'pkce' | 'otp' | 'hash_session' | 'existing_session';
      flowType?: string | null;
    }
  | {
      status: 'error';
      error: ClassifiedVerificationError;
    };

export interface AuthClientLike {
  getSession: () => Promise<{
    data: { session: Session | null };
    error: { message: string } | null;
  }>;
  exchangeCodeForSession: (authCode: string) => Promise<{
    data: { session: Session | null };
    error: { message: string; code?: string } | null;
  }>;
  verifyOtp: (params: {
    token_hash: string;
    type: EmailOtpType;
  }) => Promise<{
    data: { session: Session | null };
    error: { message: string; code?: string } | null;
  }>;
  setSession: (tokens: {
    access_token: string;
    refresh_token: string;
  }) => Promise<{
    data: { session: Session | null };
    error: { message: string; code?: string } | null;
  }>;
  resend: (params: {
    type: 'signup';
    email: string;
    options?: { emailRedirectTo?: string };
  }) => Promise<{
    error: { message: string; code?: string; status?: number } | null;
  }>;
  resetPasswordForEmail?: (
    email: string,
    options?: { redirectTo?: string }
  ) => Promise<{
    error: { message: string; code?: string } | null;
  }>;
  updateUser?: (attributes: { password: string }) => Promise<{
    error: { message: string; code?: string } | null;
  }>;
}

export function getAuthCallbackUrl(origin?: string): string {
  const baseOrigin =
    origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  const normalized = baseOrigin.replace(/\/+$/, '');
  return `${normalized}/auth/callback`;
}

export function parseAuthCallbackParams(
  search: string,
  hash: string
): AuthCallbackParams {
  const query = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const fragment = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);

  const pick = (key: string): string | null =>
    query.get(key) ?? fragment.get(key) ?? null;

  return {
    code: query.get('code'),
    tokenHash: pick('token_hash'),
    type: pick('type'),
    accessToken: fragment.get('access_token'),
    refreshToken: fragment.get('refresh_token'),
    error: pick('error'),
    errorCode: pick('error_code'),
    errorDescription: pick('error_description'),
  };
}

export function classifyVerificationError(
  rawCode?: string | null,
  rawMessage?: string | null
): ClassifiedVerificationError {
  const codeLower = (rawCode ?? '').toLowerCase();
  const msgLower = (rawMessage ?? '').toLowerCase();
  const combined = `${codeLower} ${msgLower}`;

  if (
    codeLower.includes('otp_expired') ||
    msgLower.includes('has expired') ||
    msgLower.includes('link expired') ||
    msgLower.includes('token expired')
  ) {
    return {
      kind: 'expired',
      title: 'Verification Link Expired',
      message:
        'This email confirmation link has expired. Request a new verification email below and open the latest link right away.',
    };
  }

  if (
    msgLower.includes('one-time token not found') ||
    msgLower.includes('already confirmed') ||
    msgLower.includes('already used') ||
    msgLower.includes('already been used') ||
    msgLower.includes('email link is invalid or has expired')
  ) {
    return {
      kind: 'already_used',
      title: 'Link Already Used or Expired',
      message:
        'This confirmation link is invalid, expired, or was already consumed (for example by an inbox link preview scanner). Try signing in with your password or resend a fresh verification link.',
    };
  }

  if (
    codeLower.includes('rate_limit') ||
    msgLower.includes('rate limit') ||
    msgLower.includes('security purposes') ||
    msgLower.includes('too many requests')
  ) {
    return {
      kind: 'rate_limited',
      title: 'Email Rate Limit Reached',
      message:
        'Too many confirmation emails were requested recently. Wait 60 seconds and try again, or verify Custom SMTP settings in Supabase Auth.',
    };
  }

  if (
    msgLower.includes('smtp') ||
    msgLower.includes('sending confirmation email') ||
    msgLower.includes('error sending')
  ) {
    return {
      kind: 'smtp_error',
      title: 'Email Delivery Configuration Issue',
      message:
        'Supabase could not dispatch the confirmation email via the configured email provider. Check Supabase Auth SMTP settings and allowed redirect URLs.',
    };
  }

  if (
    combined.includes('invalid') ||
    combined.includes('bad_jwt') ||
    combined.includes('flow_state_not_found') ||
    combined.includes('code verifier') ||
    combined.includes('pkce') ||
    combined.includes('malformed')
  ) {
    return {
      kind: 'invalid_token',
      title: 'Invalid Verification Token',
      message:
        'The verification token in this URL could not be validated (or was opened in a different browser than the one used to register). Request a new confirmation link below or sign in.',
    };
  }

  return {
    kind: 'unknown',
    title: 'Email Verification Failed',
    message:
      rawMessage?.trim() ||
      'Unable to verify your email confirmation link. Request a fresh email or return to Sign in.',
  };
}

const VALID_EMAIL_OTP_TYPES = new Set<EmailOtpType>([
  'signup',
  'invite',
  'magiclink',
  'recovery',
  'email_change',
  'email',
]);

export async function processAuthCallback(
  locationParts: { search: string; hash: string },
  authClient: AuthClientLike = supabase.auth as unknown as AuthClientLike
): Promise<ProcessAuthCallbackResult> {
  const params = parseAuthCallbackParams(locationParts.search, locationParts.hash);

  if (params.error || params.errorCode || params.errorDescription) {
    return {
      status: 'error',
      error: classifyVerificationError(
        params.errorCode ?? params.error,
        params.errorDescription ?? params.error
      ),
    };
  }

  // If Supabase client (detectSessionInUrl: true) already exchanged the code/hash cleanly,
  // avoid re-consuming single-use PKCE auth codes on mount/StrictMode re-renders.
  const { data: existingData } = await authClient.getSession();
  if (existingData.session) {
    return { status: 'verified', method: 'existing_session', flowType: params.type };
  }

  if (params.code) {
    const { data, error } = await authClient.exchangeCodeForSession(params.code);
    if (error || !data.session) {
      return {
        status: 'error',
        error: classifyVerificationError(error?.code, error?.message),
      };
    }
    return { status: 'verified', method: 'pkce', flowType: params.type };
  }

  if (params.tokenHash && params.type) {
    const otpType: EmailOtpType = VALID_EMAIL_OTP_TYPES.has(params.type as EmailOtpType)
      ? (params.type as EmailOtpType)
      : 'signup';
    const { data, error } = await authClient.verifyOtp({
      token_hash: params.tokenHash,
      type: otpType,
    });
    if (error || !data.session) {
      return {
        status: 'error',
        error: classifyVerificationError(error?.code, error?.message),
      };
    }
    return { status: 'verified', method: 'otp', flowType: otpType };
  }

  if (params.accessToken && params.refreshToken) {
    const { data, error } = await authClient.setSession({
      access_token: params.accessToken,
      refresh_token: params.refreshToken,
    });
    if (error || !data.session) {
      return {
        status: 'error',
        error: classifyVerificationError(error?.code, error?.message),
      };
    }
    return { status: 'verified', method: 'hash_session', flowType: params.type };
  }

  return {
    status: 'error',
    error: {
      kind: 'missing_token',
      title: 'Missing Verification Link Details',
      message:
        'No confirmation token or code was found in this URL. Open the link from your confirmation email, request a new link below, or return to Sign in.',
    },
  };
}

export async function resendSignupConfirmation(
  email: string,
  origin?: string,
  authClient: Pick<AuthClientLike, 'resend'> = supabase.auth as unknown as Pick<
    AuthClientLike,
    'resend'
  >
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const trimmed = email.trim();
  if (!trimmed || !trimmed.includes('@')) {
    return {
      ok: false,
      message: 'Enter a valid campus email address before resending the confirmation link.',
    };
  }

  const { error } = await authClient.resend({
    type: 'signup',
    email: trimmed,
    options: {
      emailRedirectTo: getAuthCallbackUrl(origin),
    },
  });

  if (error) {
    const classified = classifyVerificationError(error.code, error.message);
    return {
      ok: false,
      message: classified.message,
    };
  }

  return {
    ok: true,
    message: `Confirmation email request sent to ${trimmed}. Check your inbox and spam folder for the newest link.`,
  };
}

export async function requestPasswordReset(
  email: string,
  origin?: string,
  authClient: Pick<AuthClientLike, 'resetPasswordForEmail'> = supabase.auth as unknown as Pick<
    AuthClientLike,
    'resetPasswordForEmail'
  >
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  const trimmed = email.trim();
  if (!trimmed || !trimmed.includes('@')) {
    return { ok: false, message: 'Enter a valid campus email address first.' };
  }
  if (!authClient.resetPasswordForEmail) {
    return { ok: false, message: 'Password reset client is unavailable.' };
  }

  const { error } = await authClient.resetPasswordForEmail(trimmed, {
    redirectTo: `${getAuthCallbackUrl(origin)}?type=recovery`,
  });

  if (error) {
    const classified = classifyVerificationError(error.code, error.message);
    return { ok: false, message: classified.message };
  }

  return {
    ok: true,
    message: `Password reset email requested for ${trimmed}. Open the link in your inbox to set a new password.`,
  };
}

export async function completePasswordReset(
  newPassword: string,
  authClient: Pick<AuthClientLike, 'updateUser'> = supabase.auth as unknown as Pick<
    AuthClientLike,
    'updateUser'
  >
): Promise<{ ok: true; message: string } | { ok: false; message: string }> {
  if (newPassword.length < 6) {
    return { ok: false, message: 'New password must be at least 6 characters long.' };
  }
  if (!authClient.updateUser) {
    return { ok: false, message: 'Password update client is unavailable.' };
  }

  const { error } = await authClient.updateUser({ password: newPassword });
  if (error) {
    const classified = classifyVerificationError(error.code, error.message);
    return { ok: false, message: classified.message };
  }

  return {
    ok: true,
    message: 'Password updated! Redirecting to your Detective Dashboard...',
  };
}
