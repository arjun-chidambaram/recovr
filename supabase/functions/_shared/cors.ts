const ALLOWED_EXACT_ORIGINS = new Set([
  'https://recovr-iota.vercel.app',
  'https://recovr-davd4.vercel.app',
  'https://recovr-git-main-davd4.vercel.app',
]);

const VERCEL_PREVIEW_PATTERN = /^https:\/\/recovr-[a-z0-9-]+-davd4\.vercel\.app$/i;
const LOCALHOST_PATTERN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{2,5})?$/i;

export function resolveAllowedCorsOrigin(
  requestOrigin: string | null | undefined,
  extraAllowedOrigin?: string | null
): string {
  const candidate = requestOrigin?.trim() ?? '';
  if (candidate) {
    if (extraAllowedOrigin && candidate === extraAllowedOrigin.trim()) {
      return candidate;
    }
    if (
      ALLOWED_EXACT_ORIGINS.has(candidate) ||
      VERCEL_PREVIEW_PATTERN.test(candidate) ||
      LOCALHOST_PATTERN.test(candidate)
    ) {
      return candidate;
    }
  }
  return 'https://recovr-iota.vercel.app';
}

export function getCorsHeaders(
  req?: Request,
  extraAllowedOrigin?: string | null
): Record<string, string> {
  const origin = resolveAllowedCorsOrigin(req?.headers.get('origin'), extraAllowedOrigin);
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
  };
}
