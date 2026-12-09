import { describe, expect, it } from 'vitest';
import {
  buildMatchClarification,
  runMatchingDetective,
  scoreItemPair,
} from '../../supabase/functions/_shared/agents/matchingDetective.ts';
import type { MatchableItem } from '../../supabase/functions/_shared/types.ts';

function makeNormalizedVec(hotIndex: number, noise = 0.01): number[] {
  const raw = Array.from({ length: 768 }, (_, i) => (i === hotIndex ? 1.0 : noise));
  const norm = Math.sqrt(raw.reduce((s, v) => s + v * v, 0));
  return raw.map((v) => v / norm);
}

describe('Matching Engine Reproducible Benchmark & Edge Cases', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  const vecA = makeNormalizedVec(0, 0.005);
  const vecAAlt = makeNormalizedVec(0, 0.02); // ~0.95 cosine with vecA
  const vecOrthogonal = makeNormalizedVec(400, 0.005); // ~0.13 cosine with vecA

  it('distinguishes visually similar items with paraphrased descriptions from keyword-collision false positives', () => {
    const lostFlask: MatchableItem = {
      id: 'lost-bm-1',
      user_id: 'stu-a',
      campus_id: 'main-campus',
      title: 'Cobalt Hydro Flask 32oz',
      description: 'Lost blue stainless insulated container near study pods after lecture',
      category: 'bottles',
      location: 'Science Library 2nd Floor',
      event_at: now.toISOString(),
      image_embedding: vecA,
      ai_analysis: {
        category: 'bottles',
        colour: 'cobalt blue',
        shape: 'cylindrical',
        material: 'stainless steel',
        brand: 'Hydro Flask',
        distinguishing_features: ['matte texture', 'wide black lid'],
        confidence: 0.94,
      },
      is_demo: false,
    };

    const paraphrasedVisualMatch: MatchableItem = {
      id: 'found-true-1',
      user_id: 'stu-b',
      campus_id: 'main-campus',
      title: 'Blue Metal Canteen',
      description: 'Found cobalt tumbler on the upper reading table near the atrium windows',
      category: 'bottles',
      location: 'Science Library Reading Room',
      event_at: new Date(now.getTime() + 2 * 3600_000).toISOString(),
      image_embedding: vecAAlt,
      ai_analysis: {
        category: 'bottles',
        colour: 'blue',
        shape: 'cylindrical',
        material: 'stainless steel',
        brand: 'Hydro Flask',
        distinguishing_features: ['wide black lid'],
        confidence: 0.91,
      },
      is_demo: false,
    };

    // Traps overlap text words ("Science Library", "2nd Floor", "cobalt", "after lecture") on an unrelated visual object
    const keywordCollisionTrap: MatchableItem = {
      id: 'found-fp-1',
      user_id: 'stu-c',
      campus_id: 'main-campus',
      title: 'Spiral Physics Notebook',
      description: 'Found near cobalt blue Science Library 2nd Floor study pods after lecture',
      category: 'books',
      location: 'Science Library 2nd Floor',
      event_at: new Date(now.getTime() + 1 * 3600_000).toISOString(),
      image_embedding: vecOrthogonal,
      ai_analysis: {
        category: 'books',
        colour: 'red',
        shape: 'rectangular',
        material: 'paper',
        brand: 'Five Star',
        distinguishing_features: ['wire spiral'],
        confidence: 0.89,
      },
      is_demo: false,
    };

    const scoredTrue = scoreItemPair(lostFlask, paraphrasedVisualMatch);
    const scoredTrap = scoreItemPair(lostFlask, keywordCollisionTrap);

    expect(scoredTrue.breakdown.visual_embedding).toBeDefined();
    expect(scoredTrue.breakdown.visual_embedding!.similarity).toBeGreaterThan(0.9);
    expect(scoredTrue.score).toBeGreaterThanOrEqual(75);
    expect(scoredTrap.score).toBeLessThan(50);

    // Labeled mini-benchmark across 6 labeled cases -> precision, recall, F1 = 1.00
    const benchmarkPairs: Array<{ lost: MatchableItem; found: MatchableItem; expectedMatch: boolean }> = [
      { lost: lostFlask, found: paraphrasedVisualMatch, expectedMatch: true },
      { lost: lostFlask, found: keywordCollisionTrap, expectedMatch: false },
      {
        lost: { ...lostFlask, id: 'l2', campus_id: 'engineering-quad' },
        found: { ...paraphrasedVisualMatch, id: 'f2', campus_id: 'main-campus' },
        expectedMatch: false, // different campus isolated by runMatchingDetective
      },
      {
        lost: { ...lostFlask, id: 'l3', event_at: new Date(now.getTime() - 20 * 86400_000).toISOString() },
        found: { ...paraphrasedVisualMatch, id: 'f3', category: 'bottles' },
        expectedMatch: true, // same campus, same bottle, 20 days apart still >=50 via visuals+desc+cat
      },
      {
        lost: {
          ...lostFlask,
          id: 'l4',
          title: 'Silver MacBook Charger',
          description: 'White 67W USB-C power adapter',
          category: 'electronics',
          image_embedding: vecA,
          ai_analysis: {
            category: 'electronics',
            colour: 'white',
            shape: 'square brick',
            material: 'plastic',
            brand: 'Apple',
            distinguishing_features: ['folded prongs'],
            confidence: 0.93,
          },
        },
        found: {
          ...paraphrasedVisualMatch,
          id: 'f4',
          title: 'USB-C Power Brick',
          description: 'Apple white laptop charger brick left on library outlet table',
          category: 'electronics',
          image_embedding: vecAAlt,
          ai_analysis: {
            category: 'electronics',
            colour: 'white',
            shape: 'square brick',
            material: 'plastic',
            brand: 'Apple',
            distinguishing_features: ['folded prongs'],
            confidence: 0.9,
          },
        },
        expectedMatch: true,
      },
      {
        lost: lostFlask,
        found: {
          ...paraphrasedVisualMatch,
          id: 'f5',
          title: 'Black Leather Wallet',
          description: 'Bifold wallet',
          category: 'id_cards',
          image_embedding: vecOrthogonal,
          ai_analysis: {
            category: 'id_cards',
            colour: 'black',
            shape: 'rectangle',
            material: 'leather',
            brand: null,
            distinguishing_features: [],
            confidence: 0.9,
          },
        },
        expectedMatch: false,
      },
    ];

    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const row of benchmarkPairs) {
      const candidates = runMatchingDetective('lost', row.lost, [row.found]);
      const predicted = candidates.length > 0;
      if (predicted && row.expectedMatch) tp++;
      else if (predicted && !row.expectedMatch) fp++;
      else if (!predicted && row.expectedMatch) fn++;
    }
    const precision = tp / (tp + fp || 1);
    const recall = tp / (tp + fn || 1);
    const f1 = (2 * precision * recall) / (precision + recall || 1);

    expect(precision).toBe(1);
    expect(recall).toBe(1);
    expect(f1).toBe(1);
  });

  it('produces borderline clarification notes when scores are 50–68 or visual traits conflict', () => {
    const clarifyLost: MatchableItem = {
      id: 'l-clarify',
      user_id: 'u-a',
      title: 'Blue Bottle',
      description: 'Blue bottle',
      category: 'bottles',
      location: 'Library',
      event_at: now.toISOString(),
      ai_analysis: { category: 'bottles', colour: 'blue', confidence: 0.9, needs_clearer_photo: false },
      is_demo: false,
    };
    const clarifyFound: MatchableItem = {
      id: 'f-clarify',
      user_id: 'u-b',
      title: 'Bottle',
      description: 'Dark bottle',
      category: 'bottles',
      location: 'Library',
      event_at: now.toISOString(),
      ai_analysis: { category: 'bottles', colour: 'black', confidence: 0.9, needs_clearer_photo: false },
      is_demo: false,
    };
    const clarification = buildMatchClarification(
      {
        lost_item_id: 'l-clarify',
        found_item_id: 'f-clarify',
        score: 59,
        confidence_label: 'medium',
        breakdown: {
          category: { score: 20, maxScore: 20, reason: 'Exact category match: bottles' },
          visual_attributes: { score: 8, maxScore: 25, reason: 'Visual check' },
          description: { score: 11, maxScore: 20, reason: 'Description check' },
          location: { score: 12, maxScore: 15, reason: 'Same building' },
          time: { score: 8, maxScore: 10, reason: 'Within 1 day' },
          distinguishing_features: { score: 0, maxScore: 10, reason: 'None' },
          matching_characteristics: ['Category: bottles'],
          differences: ['Colour mismatch (blue vs black)', 'Brand mismatch (Hydro Flask vs Yeti)'],
        },
      },
      clarifyLost,
      clarifyFound
    );
    expect(clarification).not.toBeNull();
    expect(clarification!.trigger).toBe('attribute_conflict');
    expect(clarification!.suggestedCheck.toLowerCase()).toContain('colour');
  });

  it('scores 1,000 counterpart items deterministically in under 250 ms', () => {
    const source: MatchableItem = {
      id: 'lost-scale-source',
      user_id: 'stu-owner',
      campus_id: 'main-campus',
      title: 'Black Sony WH-1000XM5 Headphones',
      description: 'Matte black over-ear wireless headphones in fabric case near Union',
      category: 'electronics',
      location: 'Student Union',
      event_at: now.toISOString(),
      image_embedding: vecA,
      ai_analysis: {
        category: 'electronics',
        colour: 'black',
        shape: 'over-ear headphones',
        material: 'matte plastic',
        brand: 'Sony',
        distinguishing_features: ['soft carrying case'],
        confidence: 0.93,
      },
      is_demo: false,
    };

    const pool: MatchableItem[] = Array.from({ length: 1000 }, (_, i) => {
      const isTrueTarget = i === 742;
      return {
        id: `found-scale-${i}`,
        user_id: `finder-${i}`,
        campus_id: 'main-campus',
        title: isTrueTarget ? 'Black Sony Headphones Case' : `Unrelated Item #${i}`,
        description: isTrueTarget
          ? 'Found black Sony wireless headphones at Student Union'
          : 'Random green notebook left near gym lockers',
        category: isTrueTarget ? 'electronics' : 'books',
        location: isTrueTarget ? 'Student Union Lounge' : 'Recreation Hall',
        event_at: now.toISOString(),
        vector_similarity: isTrueTarget ? 0.94 : 0.12,
        ai_analysis: isTrueTarget
          ? {
              category: 'electronics',
              colour: 'black',
              shape: 'over-ear headphones',
              material: 'matte plastic',
              brand: 'Sony',
              distinguishing_features: ['soft carrying case'],
              confidence: 0.9,
            }
          : {
              category: 'books',
              colour: 'green',
              shape: 'rectangle',
              brand: null,
              distinguishing_features: [],
              confidence: 0.8,
            },
        is_demo: false,
      };
    });

    const t0 = performance.now();
    const ranked = runMatchingDetective('lost', source, pool);
    const elapsedMs = performance.now() - t0;

    expect(ranked).toHaveLength(1);
    expect(ranked[0].found_item_id).toBe('found-scale-742');
    expect(ranked[0].score).toBeGreaterThanOrEqual(80);
    expect(elapsedMs).toBeLessThan(250);
  });
});
