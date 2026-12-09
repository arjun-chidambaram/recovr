export const GEMINI_CONFIG = {
  model: 'gemini-4-hydrogen',
  fallbackModels: ['gemini-3.5-flash-lite', 'gemini-4-argon'] as readonly string[],
  embeddingModel: 'gemini-embedding-2',
  embeddingDimensions: 768,
  questionPhrasingModel: 'gemini-3.5-flash-lite',
  apiBase: 'https://generativelanguage.googleapis.com/v1beta',
  apiRevision: '2026-05-20',
  maxRetries: 1,
  baseBackoffMs: 700,
  maxJitterMs: 300,
  requestTimeoutMs: 20_000,
  circuitBreakerFailureThreshold: 2,
  circuitBreakerCooldownMs: 120_000,
  confidenceThreshold: 0.6,
  rateLimitPerHour: 10,
} as const;

export const IMAGE_CONSTRAINTS = {
  maxBytes: 5 * 1024 * 1024, // 5 MB
  allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'] as const,
  signedUrlTtlSeconds: 15 * 60, // 15 minutes
} as const;

export const MATCH_WEIGHTS = {
  category: 20,
  visual_attributes: 25,
  description: 20,
  location: 15,
  time: 10,
  distinguishing_features: 10,
} as const;

export const MATCH_THRESHOLDS = {
  minimumVisibleScore: 50,
  highScore: 75,
  maxTimeWindowDays: 14,
} as const;
