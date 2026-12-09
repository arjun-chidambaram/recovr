import { describe, expect, it } from 'vitest';
import {
  getCorsHeaders,
  resolveAllowedCorsOrigin,
} from '../../supabase/functions/_shared/cors.ts';
import { sanitizeSearchTerm } from '../../src/lib/queries';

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
});
