import { GEMINI_CONFIG } from '../config.ts';
import type {
  AnswerCheckItemResult,
  AnswerCheckResult,
  ClueCategory,
  PrivateClue,
  VerificationOutcome,
  VerificationQuestion,
} from '../types.ts';

const CATEGORY_QUESTION_TEMPLATES: Record<ClueCategory, string> = {
  sticker_or_mark: 'What sticker, decal, or custom mark is on the item?',
  contents_or_pocket: 'What specific item or detail is inside the pocket, sleeve, or compartment?',
  engraving_or_serial: 'What engraving, initials, or last 4 characters appear on the item?',
  case_or_accessory: 'What colour or style of case, strap, keychain, or accessory is attached?',
  damage_or_wear: 'Where is a noticeable scratch, dent, tear, or sign of wear located?',
  lockscreen_or_tag: 'What is shown on the lockscreen, name tag, or inner label?',
  other: 'Describe one unique non-public detail that proves this item belongs to you.',
};

/**
 * Generates exactly 3 ownership verification questions from clue CATEGORIES only.
 * SECURITY: Never reads or passes `clue.answer` into question generation or AI.
 */
export function generateVerificationQuestions(
  clues: Pick<PrivateClue, 'category' | 'prompt_hint'>[],
  itemCategory?: string
): VerificationQuestion[] {
  const fallbackCategories: ClueCategory[] = [
    'sticker_or_mark',
    'case_or_accessory',
    'damage_or_wear',
  ];

  const selected = clues.slice(0, 3);
  while (selected.length < 3) {
    selected.push({ category: fallbackCategories[selected.length] });
  }

  return selected.map((clue, idx) => {
    const baseQuestion =
      CATEGORY_QUESTION_TEMPLATES[clue.category] ?? CATEGORY_QUESTION_TEMPLATES.other;
    const contextSuffix = itemCategory ? ` (${itemCategory})` : '';
    const safeHint = clue.prompt_hint
      ? ` Focus on: ${clue.prompt_hint.replace(/[<>]/g, '').slice(0, 80)}.`
      : '';
    return {
      index: idx,
      category: clue.category,
      question: `${baseQuestion}${contextSuffix}${safeHint}`,
    };
  });
}

/**
 * Optional AI-assisted phrasing of ownership verification questions.
 * SECURITY INVARIANT: Function signature accepts ONLY category & prompt_hint (never clue.answer),
 * so secret ownership answers can never reach the LLM prompt or response.
 */
export async function phraseVerificationQuestionsWithAI(
  clues: Pick<PrivateClue, 'category' | 'prompt_hint'>[],
  itemCategory: string | undefined,
  deps: {
    apiKey?: string;
    fetchFn?: typeof fetch;
    timeoutMs?: number;
  } = {}
): Promise<VerificationQuestion[]> {
  const fallback = generateVerificationQuestions(clues, itemCategory);
  if (!deps.apiKey) {
    return fallback;
  }

  const sanitizedInputs = fallback.map((q, idx) => ({
    index: idx,
    category: q.category,
    prompt_hint: clues[idx]?.prompt_hint
      ? String(clues[idx].prompt_hint).replace(/[<>{}]/g, '').slice(0, 80)
      : null,
  }));

  const fetchFn = deps.fetchFn ?? fetch;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId = controller
    ? setTimeout(() => controller.abort(), deps.timeoutMs ?? 8000)
    : null;

  try {
    const res = await fetchFn(
      `${GEMINI_CONFIG.apiBase}/models/${GEMINI_CONFIG.questionPhrasingModel}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': deps.apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: [
                    'Rephrase these 3 ownership verification questions so they sound natural and clear for a student.',
                    'Return JSON with { "questions": string[] } of exact length 3.',
                    'NEVER invent facts or reveal answers; use only the clue category and optional hint.',
                    `Item category: ${itemCategory ?? 'item'}`,
                    `Clue categories JSON: ${JSON.stringify(sanitizedInputs)}`,
                  ].join('\n'),
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'object',
              properties: {
                questions: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['questions'],
            },
          },
        }),
        ...(controller ? { signal: controller.signal } : {}),
      }
    );
    if (timeoutId !== null) clearTimeout(timeoutId);
    if (!res.ok) return fallback;

    const payload = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) return fallback;

    const parsed = JSON.parse(rawText) as { questions?: unknown[] };
    if (!Array.isArray(parsed.questions) || parsed.questions.length < 3) {
      return fallback;
    }

    const phrasedList = parsed.questions;
    return fallback.map((base, idx) => {
      const candidate = phrasedList[idx];
      const cleaned =
        typeof candidate === 'string' ? candidate.replace(/[<>]/g, '').trim().slice(0, 220) : '';
      return {
        index: idx,
        category: base.category,
        question: cleaned.length >= 12 ? cleaned : base.question,
      };
    });
  } catch {
    if (timeoutId !== null) clearTimeout(timeoutId);
    return fallback;
  }
}

export function normalizeAnswer(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeTokenOverlap(expectedRaw: string, submittedRaw: string): {
  exact: boolean;
  overlapRatio: number;
} {
  const expectedNorm = normalizeAnswer(expectedRaw);
  const submittedNorm = normalizeAnswer(submittedRaw);

  if (!expectedNorm || !submittedNorm) {
    return { exact: false, overlapRatio: 0 };
  }

  if (expectedNorm === submittedNorm) {
    return { exact: true, overlapRatio: 1 };
  }

  const expectedTokens = expectedNorm.split(' ').filter(Boolean);
  const submittedTokens = submittedNorm.split(' ').filter(Boolean);

  if (expectedTokens.length === 0 || submittedTokens.length === 0) {
    return { exact: false, overlapRatio: 0 };
  }

  const expectedSet = new Set(expectedTokens);
  const submittedSet = new Set(submittedTokens);

  let matchedCount = 0;
  for (const token of expectedSet) {
    if (submittedSet.has(token)) matchedCount++;
  }

  // Require >= 80% recall of expected tokens AND guard against word-stuffing with precision check
  const recall = matchedCount / expectedSet.size;
  const precision = matchedCount / submittedSet.size;
  const effectiveOverlap = expectedSet.size === 1
    ? (recall === 1 && submittedSet.size <= 2 ? 1 : 0)
    : Math.min(recall, Math.max(precision, recall * 0.85));

  return {
    exact: false,
    overlapRatio: Math.round(effectiveOverlap * 1000) / 1000,
  };
}

/**
 * Deterministic server-side verification checker.
 * AI never sees, evaluates, or decides private answers.
 */
export function checkVerificationAnswers(params: {
  questions: VerificationQuestion[];
  expectedClues: PrivateClue[];
  submittedAnswers: string[];
  previousAttemptCount: number;
}): AnswerCheckResult {
  if (params.previousAttemptCount >= 3) {
    throw new Error('Maximum of 3 verification attempts reached for this claim.');
  }
  if (params.submittedAnswers.length < 3) {
    throw new Error('All 3 verification answers are required.');
  }

  const results: AnswerCheckItemResult[] = params.questions.slice(0, 3).map((q, idx) => {
    const expected = params.expectedClues[idx]?.answer ?? '';
    const submitted = params.submittedAnswers[idx] ?? '';
    const { exact, overlapRatio } = computeTokenOverlap(expected, submitted);
    const matched = exact || overlapRatio >= 0.8;

    return {
      index: idx,
      question: q.question,
      matched,
      overlapRatio,
    };
  });

  const correctCount = results.filter((r) => r.matched).length;
  let outcome: VerificationOutcome;
  if (correctCount === 3) {
    outcome = 'approved';
  } else if (correctCount === 2) {
    outcome = 'admin_review';
  } else {
    outcome = 'rejected';
  }

  return {
    attemptNumber: params.previousAttemptCount + 1,
    correctCount,
    totalQuestions: 3,
    outcome,
    results,
  };
}
