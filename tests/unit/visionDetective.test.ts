import { describe, expect, it, vi } from 'vitest';
import {
  GeminiRateLimitError,
  runVisionDetective,
} from '../../supabase/functions/_shared/agents/visionDetective.ts';

const TINY_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);

describe('Vision Detective', () => {
  it('retries up to 3 times on HTTP 429 with exponential backoff and throws helpful error', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'rate limited' }), { status: 429 })
    );
    const delays: number[] = [];
    const sleepMock = vi.fn(async (ms: number) => {
      delays.push(ms);
    });

    await expect(
      runVisionDetective(
        {
          imageBytes: TINY_JPEG,
          mimeType: 'image/jpeg',
          userTitle: 'Bottle',
        },
        {
          apiKey: 'test-key',
          fetchFn: fetchMock as unknown as typeof fetch,
          sleepFn: sleepMock,
        }
      )
    ).rejects.toThrow(GeminiRateLimitError);

    // 1 initial attempt + 3 retries = 4 total fetch calls
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(delays).toEqual([800, 1600, 3200]);
  });

  it('flags low confidence (< 0.6) and asks for a clearer photo', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          output_text: JSON.stringify({
            category: 'electronics',
            colour: 'black',
            shape: 'rectangular',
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
    expect(out.analysis.needs_clearer_photo).toBe(true);
    expect(out.analysis.warning).toContain('0.60');
  });
});
