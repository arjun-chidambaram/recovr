import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  getCorsHeaders,
  resolveAllowedCorsOrigin,
} from '../../supabase/functions/_shared/cors.ts';
import {
  fetchUnreadNotificationCount,
  invalidateUnreadNotificationCache,
  sanitizeSearchTerm,
} from '../../src/lib/queries';
import { supabase } from '../../src/lib/supabase';

describe('CORS origin allowlist and search sanitization', () => {
  it('allows production Vercel and localhost origins while rejecting untrusted origins', () => {
    expect(resolveAllowedCorsOrigin('https://recovr-iota.vercel.app')).toBe(
      'https://recovr-iota.vercel.app'
    );
    expect(resolveAllowedCorsOrigin('https://recovr-abc123-davd4.vercel.app')).toBe(
      'https://recovr-abc123-davd4.vercel.app'
    );
    expect(resolveAllowedCorsOrigin('http://localhost:5173')).toBe('http://localhost:5173');
    expect(resolveAllowedCorsOrigin('http://127.0.0.1:4173')).toBe('http://127.0.0.1:4173');
    expect(resolveAllowedCorsOrigin('https://evil-attacker.example.com')).toBe(
      'https://recovr-iota.vercel.app'
    );

    const headers = getCorsHeaders(
      new Request('https://example.com', {
        headers: { origin: 'https://evil-attacker.example.com' },
      })
    );
    expect(headers['Access-Control-Allow-Origin']).toBe('https://recovr-iota.vercel.app');
    expect(headers['Access-Control-Allow-Origin']).not.toBe('*');
    expect(headers.Vary).toBe('Origin');
  });

  it('strips PostgREST operator metacharacters from Explore search queries', () => {
    expect(sanitizeSearchTerm('Hydro Flask%20,status.eq.returned,(id)')).toBe(
      'Hydro Flask 20 status.eq.returned id'
    );
    expect(sanitizeSearchTerm('  Science Library*  ')).toBe('Science Library');
  });

  it('caches unread notification count within 30s TTL and invalidates cleanly', async () => {
    invalidateUnreadNotificationCache();
    let calls = 0;
    const eqMock = vi.fn().mockImplementation(async () => ({ count: 4 }));
    const fromSpy = vi.spyOn(supabase, 'from').mockImplementation(() => {
      calls += 1;
      const chain = {
        select: () => chain,
        eq: (_col: string, val: unknown) => (val === false ? eqMock() : chain),
      };
      return chain as unknown as ReturnType<typeof supabase.from>;
    });

    try {
      const first = await fetchUnreadNotificationCount('user-cache-1');
      const second = await fetchUnreadNotificationCount('user-cache-1');
      expect(first).toBe(4);
      expect(second).toBe(4);
      expect(calls).toBe(1);

      invalidateUnreadNotificationCache('user-cache-1');
      const third = await fetchUnreadNotificationCount('user-cache-1');
      expect(third).toBe(4);
      expect(calls).toBe(2);
    } finally {
      fromSpy.mockRestore();
      invalidateUnreadNotificationCache();
    }
  });

  it('configures explicit CSP, X-Frame-Options, X-Content-Type-Options, and Referrer-Policy in vercel.json', () => {
    const raw = fs.readFileSync(path.resolve('vercel.json'), 'utf8');
    const parsed = JSON.parse(raw) as {
      headers?: Array<{ headers: Array<{ key: string; value: string }> }>;
    };
    const headerList = parsed.headers?.[0]?.headers ?? [];
    const byKey = new Map(headerList.map((h) => [h.key, h.value]));

    expect(byKey.get('X-Frame-Options')).toBe('DENY');
    expect(byKey.get('X-Content-Type-Options')).toBe('nosniff');
    expect(byKey.get('Referrer-Policy')).toBe('strict-origin-when-cross-origin');
    expect(byKey.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
  });
});
