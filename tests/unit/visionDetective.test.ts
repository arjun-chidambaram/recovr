import { describe, expect, it, vi } from 'vitest';
import {
  GeminiRateLimitError,
  GeminiTransientError,
  runVisionDetective,
} from '../../supabase/functions/_shared/agents/visionDetective.ts';

const TINY_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

describe('Vision Detective', () => {
  it('retries HTTP 429 with bounded exponential backoff + jitter across candidate models', async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ error: { message: 'rate limited for AIzaFakeSecretKey12345' } }), {
        status: 429,
      })
    );
    const delays: number[] = [];
    const sleepMock = vi.fn(async (ms: number) => {
      delays.push(ms);
    });
    const jitterMock = vi.fn(() => 50);

    let thrown: unknown = null;
    try {
      await runVisionDetective(
        {
          imageBytes: TINY_JPEG,
          mimeType: 'image/jpeg',
          userTitle: 'Bottle',
        },
        {
          apiKey: 'AIzaFakeSecretKey12345',
          models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
          maxRetries: 2,
          baseBackoffMs: 700,
          maxJitterMs: 300,
          fetchFn: fetchMock as unknown as typeof fetch,
          sleepFn: sleepMock,
          jitterFn: jitterMock,
        }
      );
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(GeminiRateLimitError);
    expect((thrown as GeminiRateLimitError).statusCode).toBe(429);
    expect((thrown as GeminiRateLimitError).errorCode).toBe('GEMINI_429');
    expect((thrown as GeminiRateLimitError).message).not.toContain('AIzaFakeSecretKey12345');
    // 2 models x (1 initial + 2 retries) = 6 total bounded calls
    expect(fetchMock).toHaveBeenCalledTimes(6);
    // 2 retries per model = 4 sleeps: [750, 1450, 750, 1450]
    expect(delays).toEqual([750, 1450, 750, 1450]);
  });

  it('handles HTTP 503 high demand on primary model and fails over to supported secondary model', async () => {
    const fetchMock = vi.fn().mockImplementation(async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { model?: string };
      if (parsed.model === 'gemini-4-hydrogen') {
        return new Response(
          JSON.stringify({
            error: {
              message: 'gemini-4-hydrogen is currently experiencing high demand',
              code: 'service_unavailable',
            },
          }),
          { status: 503 }
        );
      }
      return new Response(
        JSON.stringify({
          output_text: JSON.stringify({
            category: 'bottles',
            colour: 'cobalt blue',
            shape: 'cylindrical',
            brand: 'Hydro Flask',
            distinguishing_features: ['matte finish', 'wide mouth cap'],
            confidence: 0.93,
          }),
        }),
        { status: 200 }
      );
    });
    const sleepMock = vi.fn(async () => {});

    const out = await runVisionDetective(
      {
        imageBytes: TINY_JPEG,
        mimeType: 'image/jpeg',
        userTitle: 'Cobalt Bottle',
      },
      {
        apiKey: 'test-key',
        models: ['gemini-4-hydrogen', 'gemini-3.5-flash-lite'],
        maxRetries: 1,
        baseBackoffMs: 100,
        fetchFn: fetchMock as unknown as typeof fetch,
        sleepFn: sleepMock,
        jitterFn: () => 0,
      }
    );

    expect(out.modelName).toBe('gemini-3.5-flash-lite');
    expect(out.cached).toBe(false);
    expect(out.analysis.category).toBe('bottles');
    expect(out.analysis.colour).toBe('cobalt blue');
    expect(out.analysis.brand).toBe('Hydro Flask');
    expect(out.analysis.needs_clearer_photo).toBe(false);
    // 2 attempts on gemini-4-hydrogen + 1 succeeded attempt on gemini-3.5-flash-lite
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('throws GeminiTransientError with GEMINI_503 when all models return HTTP 503', async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ error: { code: 'service_unavailable' } }), { status: 503 })
    );
    const sleepMock = vi.fn(async () => {});

    let thrown: unknown = null;
    try {
      await runVisionDetective(
        { imageBytes: TINY_JPEG, mimeType: 'image/jpeg' },
        {
          apiKey: 'test-key',
          models: ['gemini-4-hydrogen'],
          maxRetries: 1,
          baseBackoffMs: 50,
          fetchFn: fetchMock as unknown as typeof fetch,
          sleepFn: sleepMock,
          jitterFn: () => 0,
        }
      );
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(GeminiTransientError);
    expect((thrown as GeminiTransientError).statusCode).toBe(503);
    expect((thrown as GeminiTransientError).errorCode).toBe('GEMINI_503');
    expect((thrown as GeminiTransientError).diagnostics?.modelsAttempted).toEqual([
      'gemini-4-hydrogen',
    ]);
  });

  it('throws GEMINI_TIMEOUT (504) cleanly when requests abort on timeout', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => {
      const abortErr = new Error('The operation was aborted due to timeout');
      abortErr.name = 'AbortError';
      throw abortErr;
    });
    const sleepMock = vi.fn(async () => {});

    let thrown: unknown = null;
    try {
      await runVisionDetective(
        { imageBytes: TINY_JPEG, mimeType: 'image/jpeg' },
        {
          apiKey: 'test-key',
          models: ['gemini-4-hydrogen'],
          maxRetries: 1,
          baseBackoffMs: 50,
          requestTimeoutMs: 25,
          fetchFn: fetchMock as unknown as typeof fetch,
          sleepFn: sleepMock,
          jitterFn: () => 0,
        }
      );
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(GeminiTransientError);
    expect((thrown as GeminiTransientError).statusCode).toBe(504);
    expect((thrown as GeminiTransientError).errorCode).toBe('GEMINI_TIMEOUT');
  });

  it('flags low confidence (< 0.6) and asks for a clearer photo on HTTP 200 success', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          output_text: JSON.stringify({
            category: 'electronics',
            colour: 'black',
            secondary_colour: 'silver',
            shape: 'rectangular',
            material: 'anodized aluminum',
            brand: null,
            distinguishing_features: ['blurry edge'],
            confidence: 0.42,
          }),
        }),
        { status: 200 }
      )
    );

    const out = await runVisionDetective(
      {
        imageBytes: TINY_JPEG,
        mimeType: 'image/jpeg',
      },
      {
        apiKey: 'test-key',
        fetchFn: fetchMock as unknown as typeof fetch,
      }
    );

    expect(out.modelName).toBe('gemini-4-hydrogen');
    expect(out.analysis.secondary_colour).toBe('silver');
    expect(out.analysis.material).toBe('anodized aluminum');
    expect(out.analysis.needs_clearer_photo).toBe(true);
    expect(out.analysis.warning).toContain('0.60');
  });

  it('rejects unsupported MIME types, empty files, and >5 MB payloads before calling Gemini', async () => {
    const fetchMock = vi.fn();

    await expect(
      runVisionDetective(
        { imageBytes: TINY_JPEG, mimeType: 'image/gif' },
        { apiKey: 'test-key', fetchFn: fetchMock as unknown as typeof fetch }
      )
    ).rejects.toThrow(/Unsupported image format/i);

    await expect(
      runVisionDetective(
        { imageBytes: new Uint8Array(0), mimeType: 'image/jpeg' },
        { apiKey: 'test-key', fetchFn: fetchMock as unknown as typeof fetch }
      )
    ).rejects.toThrow(/empty/i);

    const oversized = new Uint8Array(5 * 1024 * 1024 + 10);
    await expect(
      runVisionDetective(
        { imageBytes: oversized, mimeType: 'image/jpeg' },
        { apiKey: 'test-key', fetchFn: fetchMock as unknown as typeof fetch }
      )
    ).rejects.toThrow(/5 MB/i);

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
