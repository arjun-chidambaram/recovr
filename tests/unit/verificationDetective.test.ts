import { describe, expect, it } from 'vitest';
import {
  checkVerificationAnswers,
  generateVerificationQuestions,
  normalizeAnswer,
} from '../../supabase/functions/_shared/agents/verificationDetective.ts';
import type { PrivateClue } from '../../supabase/functions/_shared/types.ts';

const sampleClues: PrivateClue[] = [
  { category: 'sticker_or_mark', answer: 'NASA Apollo rocket sticker' },
  { category: 'engraving_or_serial', answer: 'Initials A.K. 2025' },
  { category: 'case_or_accessory', answer: 'Black paracord loop strap' },
];

describe('Ownership Verification Detective', () => {
  it('generates 3 questions from clue categories without leaking answer text', () => {
    const questions = generateVerificationQuestions(
      sampleClues.map((c) => ({ category: c.category })),
      'bottles'
    );
    expect(questions).toHaveLength(3);
    const joined = questions.map((q) => q.question.toLowerCase()).join(' ');
    expect(joined).not.toContain('nasa');
    expect(joined).not.toContain('apollo');
    expect(joined).not.toContain('a.k.');
    expect(joined).not.toContain('paracord');
  });

  it('approves 3 of 3 correct answers with normalization (case, spacing, punctuation)', () => {
    const questions = generateVerificationQuestions(sampleClues);
    const res = checkVerificationAnswers({
      questions,
      expectedClues: sampleClues,
      submittedAnswers: [
        '  nasa, apollo rocket sticker! ',
        'initials a k 2025',
        'black paracord loop strap.',
      ],
      previousAttemptCount: 0,
    });

    expect(res.correctCount).toBe(3);
    expect(res.outcome).toBe('approved');
    expect(res.attemptNumber).toBe(1);
  });

  it('sends 2 of 3 correct (including >=80% token overlap) to admin_review', () => {
    const reviewClues: PrivateClue[] = [
      { category: 'sticker_or_mark', answer: 'blue mountain range decal sticker' },
      { category: 'engraving_or_serial', answer: 'serial 9842' },
      { category: 'case_or_accessory', answer: 'yellow silicone sleeve' },
    ];
    const questions = generateVerificationQuestions(
      reviewClues.map((c) => ({ category: c.category }))
    );

    const res = checkVerificationAnswers({
      questions,
      expectedClues: reviewClues,
      submittedAnswers: [
        'blue mountain range sticker', // 4/5 = 80% overlap -> passes
        'serial 9842', // exact -> passes
        'red leather pouch', // wrong -> fails
      ],
      previousAttemptCount: 0,
    });

    expect(res.correctCount).toBe(2);
    expect(res.outcome).toBe('admin_review');
  });

  it('rejects 0 or 1 of 3 correct answers and blocks after 3 attempts', () => {
    const questions = generateVerificationQuestions(sampleClues);
    const res = checkVerificationAnswers({
      questions,
      expectedClues: sampleClues,
      submittedAnswers: ['wrong', 'also wrong', 'black paracord loop strap'],
      previousAttemptCount: 1,
    });

    expect(res.correctCount).toBe(1);
    expect(res.outcome).toBe('rejected');
    expect(res.attemptNumber).toBe(2);

    expect(() =>
      checkVerificationAnswers({
        questions,
        expectedClues: sampleClues,
        submittedAnswers: ['a', 'b', 'c'],
        previousAttemptCount: 3,
      })
    ).toThrow(/Maximum of 3 verification attempts/);
  });

  it('normalizes punctuation and whitespace', () => {
    expect(normalizeAnswer('  Hello,   World-2026! ')).toBe('hello world 2026');
  });
});
