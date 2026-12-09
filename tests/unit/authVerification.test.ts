import type { Session } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';
import {
  classifyVerificationError,
  completePasswordReset,
  getAuthCallbackUrl,
  parseAuthCallbackParams,
  processAuthCallback,
  requestPasswordReset,
  resendSignupConfirmation,
  type AuthClientLike,
} from '../../src/lib/authVerification';

const MOCK_SESSION = {
  access_token: 'mock-access-token',
  refresh_token: 'mock-refresh-token',
  token_type: 'bearer',
  expires_in: 3600,
  user: { id: 'user-1', email: 'student@campus.edu' },
} as unknown as Session;

function makeAuthMock(overrides: Partial<AuthClientLike> = {}): AuthClientLike {
  return {
    getSession: vi.fn(async () => ({ data: { session: null }, error: null })),
    exchangeCodeForSession: vi.fn(async () => ({
      data: { session: MOCK_SESSION },
      error: null,
    })),
    verifyOtp: vi.fn(async () => ({
      data: { session: MOCK_SESSION },
      error: null,
    })),
    setSession: vi.fn(async () => ({
      data: { session: MOCK_SESSION },
      error: null,
    })),
    resend: vi.fn(async () => ({ error: null })),
    resetPasswordForEmail: vi.fn(async () => ({ error: null })),
    updateUser: vi.fn(async () => ({ error: null })),
    ...overrides,
  };
}

describe('Supabase email verification flow helpers', () => {
  it('builds clean /auth/callback redirect URL without double slashes', () => {
    expect(getAuthCallbackUrl('https://recovr-iota.vercel.app/')).toBe(
      'https://recovr-iota.vercel.app/auth/callback'
    );
    expect(getAuthCallbackUrl('http://localhost:5173')).toBe(
      'http://localhost:5173/auth/callback'
    );
  });

  it('parses PKCE code, token_hash, hash tokens, and callback error parameters', () => {
    const pkce = parseAuthCallbackParams('?code=abc-pkce-123', '');
    expect(pkce.code).toBe('abc-pkce-123');

    const otp = parseAuthCallbackParams('?token_hash=hash-xyz&type=signup', '');
    expect(otp.tokenHash).toBe('hash-xyz');
    expect(otp.type).toBe('signup');

    const errHash = parseAuthCallbackParams(
      '',
      '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired'
    );
    expect(errHash.error).toBe('access_denied');
    expect(errHash.errorCode).toBe('otp_expired');
    expect(errHash.errorDescription).toContain('invalid or has expired');
  });

  it('completes PKCE code exchange verification and establishes session', async () => {
    const authMock = makeAuthMock();
    const res = await processAuthCallback({ search: '?code=pkce-code-1', hash: '' }, authMock);

    expect(res).toEqual({ status: 'verified', method: 'pkce', flowType: null });
    expect(authMock.exchangeCodeForSession).toHaveBeenCalledWith('pkce-code-1');
  });

  it('completes OTP token_hash verification when signup type is provided', async () => {
    const authMock = makeAuthMock();
    const res = await processAuthCallback(
      { search: '?token_hash=tok-123&type=signup', hash: '' },
      authMock
    );

    expect(res).toEqual({ status: 'verified', method: 'otp', flowType: 'signup' });
    expect(authMock.verifyOtp).toHaveBeenCalledWith({
      token_hash: 'tok-123',
      type: 'signup',
    });
  });

  it('avoids re-exchanging PKCE code if detectSessionInUrl already created session', async () => {
    const authMock = makeAuthMock({
      getSession: vi.fn(async () => ({ data: { session: MOCK_SESSION }, error: null })),
    });
    const res = await processAuthCallback({ search: '?code=already-used', hash: '' }, authMock);

    expect(res).toEqual({ status: 'verified', method: 'existing_session', flowType: null });
    expect(authMock.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  it('supports password recovery OTP verification and password update helpers', async () => {
    const authMock = makeAuthMock();
    const resetReq = await requestPasswordReset(
      'student@campus.edu',
      'https://recovr-iota.vercel.app',
      authMock
    );
    expect(resetReq.ok).toBe(true);
    expect(authMock.resetPasswordForEmail).toHaveBeenCalledWith('student@campus.edu', {
      redirectTo: 'https://recovr-iota.vercel.app/auth/callback?type=recovery',
    });

    const cb = await processAuthCallback(
      { search: '?token_hash=rec-123&type=recovery', hash: '' },
      authMock
    );
    expect(cb).toEqual({ status: 'verified', method: 'otp', flowType: 'recovery' });

    const shortPass = await completePasswordReset('123', authMock);
    expect(shortPass.ok).toBe(false);

    const updated = await completePasswordReset('NewCampusPass2026!', authMock);
    expect(updated.ok).toBe(true);
    expect(authMock.updateUser).toHaveBeenCalledWith({ password: 'NewCampusPass2026!' });
  });

  it('classifies expired confirmation links clearly', async () => {
    const authMock = makeAuthMock();
    const res = await processAuthCallback(
      {
        search: '',
        hash: '#error=access_denied&error_code=otp_expired&error_description=Email+link+has+expired',
      },
      authMock
    );

    expect(res.status).toBe('error');
    if (res.status === 'error') {
      expect(res.error.kind).toBe('expired');
      expect(res.error.title).toMatch(/Expired/i);
    }
  });

  it('classifies already-used one-time token and invalid tokens accurately', async () => {
    const authMock = makeAuthMock({
      exchangeCodeForSession: vi.fn(async () => ({
        data: { session: null },
        error: { message: 'One-time token not found', code: 'flow_state_not_found' },
      })),
    });

    const usedRes = await processAuthCallback({ search: '?code=spent', hash: '' }, authMock);
    expect(usedRes.status).toBe('error');
    if (usedRes.status === 'error') {
      expect(usedRes.error.kind).toBe('already_used');
    }

    const invalidClassified = classifyVerificationError('bad_jwt', 'Invalid verification token');
    expect(invalidClassified.kind).toBe('invalid_token');
  });

  it('returns missing_token error when URL contains neither token nor active session', async () => {
    const authMock = makeAuthMock();
    const res = await processAuthCallback({ search: '', hash: '' }, authMock);

    expect(res.status).toBe('error');
    if (res.status === 'error') {
      expect(res.error.kind).toBe('missing_token');
    }
  });

  it('supports resending signup confirmation email with /auth/callback redirect and rate-limit errors', async () => {
    const authMock = makeAuthMock();
    const okRes = await resendSignupConfirmation(
      'student@campus.edu',
      'https://recovr-iota.vercel.app',
      authMock
    );
    expect(okRes.ok).toBe(true);
    expect(authMock.resend).toHaveBeenCalledWith({
      type: 'signup',
      email: 'student@campus.edu',
      options: { emailRedirectTo: 'https://recovr-iota.vercel.app/auth/callback' },
    });

    const invalidEmailRes = await resendSignupConfirmation('not-an-email', 'https://recovr-iota.vercel.app', authMock);
    expect(invalidEmailRes.ok).toBe(false);

    const rateLimitedMock = makeAuthMock({
      resend: vi.fn(async () => ({
        error: {
          message: 'For security purposes, you can only request this after 55 seconds.',
          code: 'over_email_send_rate_limit',
        },
      })),
    });
    const rlRes = await resendSignupConfirmation(
      'student@campus.edu',
      'https://recovr-iota.vercel.app',
      rateLimitedMock
    );
    expect(rlRes.ok).toBe(false);
    expect(rlRes.message).toMatch(/Rate Limit|Wait 60 seconds/i);
  });
});
