import { describe, expect, it } from 'vitest';
import {
  runMatchingDetective,
  scoreItemPair,
} from '../../supabase/functions/_shared/agents/matchingDetective.ts';
import type { MatchableItem } from '../../supabase/functions/_shared/types.ts';

const baseLost: MatchableItem = {
  id: 'lost-1',
  user_id: 'student-a',
  title: 'Navy Hydro Flask Water Bottle',
  description: '32oz insulated navy blue water bottle with campus sticker near desk',
  category: 'bottles',
  location: 'Science Library 2nd Floor',
  event_at: '2026-12-09T09:00:00.000Z',
  ai_analysis: {
    category: 'bottles',
    colour: 'navy blue',
    shape: 'cylindrical bottle',
    brand: 'Hydro Flask',
    distinguishing_features: ['white mountain sticker', 'black loop cap'],
    confidence: 0.92,
  },
  is_demo: false,
};

const matchingFound: MatchableItem = {
  id: 'found-1',
  user_id: 'student-b',
  title: 'Blue Insulated Bottle',
  description: 'Found a navy blue 32oz bottle on study desk',
  category: 'bottles',
  location: 'Science Library 2nd Floor',
  event_at: '2026-12-09T11:30:00.000Z',
  ai_analysis: {
    category: 'bottles',
    colour: 'navy blue',
    shape: 'cylindrical bottle',
    brand: 'Hydro Flask',
    distinguishing_features: ['mountain sticker', 'black cap'],
    confidence: 0.89,
  },
  is_demo: false,
};

describe('Matching Detective', () => {
  it('scores a strong match >= 75 with full breakdown totaling <= 100', () => {
    const res = scoreItemPair(baseLost, matchingFound);
    expect(res.score).toBeGreaterThanOrEqual(75);
    expect(res.score).toBeLessThanOrEqual(100);
    expect(res.confidence_label).toBe('high');
    expect(res.breakdown.category.score).toBe(20);
    expect(res.breakdown.location.score).toBe(15);
    expect(res.breakdown.time.score).toBeGreaterThan(9.5);
    expect(res.breakdown.matching_characteristics.length).toBeGreaterThan(0);
  });

  it('drops time score to 0 after 14 days', () => {
    const oldFound: MatchableItem = {
      ...matchingFound,
      event_at: '2026-12-25T10:00:00.000Z', // 16 days later
    };
    const res = scoreItemPair(baseLost, oldFound);
    expect(res.breakdown.time.score).toBe(0);
    expect(res.breakdown.time.reason).toContain('14-day');
  });

  it('filters out matches below 50, same-user reports, and mixed demo/live items', () => {
    const unrelated: MatchableItem = {
      id: 'found-2',
      user_id: 'student-b',
      title: 'Red Umbrella',
      description: 'Folding red umbrella',
      category: 'other',
      location: 'Gymnasium',
      event_at: '2026-12-30T10:00:00.000Z',
      ai_analysis: {
        category: 'other',
        colour: 'red',
        shape: 'umbrella',
        brand: null,
        distinguishing_features: ['wooden handle'],
        confidence: 0.9,
      },
      is_demo: false,
    };
    const demoFound: MatchableItem = {
      ...matchingFound,
      id: 'found-demo',
      is_demo: true,
    };
    const sameOwnerFound: MatchableItem = {
      ...matchingFound,
      id: 'found-self',
      user_id: 'student-a',
    };

    const candidates = runMatchingDetective('lost', baseLost, [
      matchingFound,
      unrelated,
      demoFound,
      sameOwnerFound,
    ]);

    expect(candidates).toHaveLength(1);
    expect(candidates[0].found_item_id).toBe('found-1');
  });

  it('sorts multiple matches descending and uses secondary_colour + material within weight bounds', () => {
    const exactVisual: MatchableItem = {
      ...matchingFound,
      id: 'found-exact-mat',
      ai_analysis: {
        ...matchingFound.ai_analysis,
        secondary_colour: 'silver',
        material: 'stainless steel',
      },
    };
    const lostWithMat: MatchableItem = {
      ...baseLost,
      ai_analysis: {
        ...baseLost.ai_analysis,
        secondary_colour: 'silver',
        material: 'stainless steel',
      },
    };
    const weakerLocation: MatchableItem = {
      ...matchingFound,
      id: 'found-weaker-loc',
      location: 'Student Union Cafeteria',
      event_at: '2026-12-13T11:30:00.000Z',
    };

    const candidates = runMatchingDetective('lost', lostWithMat, [weakerLocation, exactVisual]);
    expect(candidates).toHaveLength(2);
    expect(candidates[0].found_item_id).toBe('found-exact-mat');
    expect(candidates[0].score).toBeGreaterThan(candidates[1].score);
    expect(candidates[0].breakdown.visual_attributes.score).toBeLessThanOrEqual(25);
  });
});
