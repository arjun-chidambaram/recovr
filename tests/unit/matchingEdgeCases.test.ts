import { describe, expect, it } from 'vitest';
import {
  runMatchingDetective,
  scoreItemPair,
} from '../../supabase/functions/_shared/agents/matchingDetective';
import type { MatchableItem } from '../../supabase/functions/_shared/types';

function makeItem(overrides: Partial<MatchableItem> = {}): MatchableItem {
  return {
    id: 'item-1',
    user_id: 'user-a',
    title: 'Navy Hydro Flask',
    description: 'Navy blue insulated stainless water bottle with black cap',
    category: 'bottles',
    location: 'Science Library 2nd Floor',
    event_at: '2026-12-08T10:00:00.000Z',
    ai_analysis: {
      category: 'bottles',
      colour: 'navy blue',
      shape: 'cylindrical bottle',
      brand: 'Hydro Flask',
      distinguishing_features: ['black loop cap', 'matte finish'],
      confidence: 0.92,
      needs_clearer_photo: false,
    },
    is_demo: false,
    ...overrides,
  };
}

describe('Matching Detective Edge Cases & Explainability', () => {
  it('excludes unrelated items scoring below 50', () => {
    const lost = makeItem();
    const unrelated = makeItem({
      id: 'found-unrelated',
      user_id: 'user-b',
      title: 'Red Leather Wallet',
      description: 'Small folded wallet with ID card pocket found near cafeteria',
      category: 'accessories',
      location: 'Athletic Complex',
      event_at: '2026-11-01T10:00:00.000Z',
      ai_analysis: {
        category: 'accessories',
        colour: 'crimson red',
        shape: 'rectangular bifold',
        brand: 'Fossil',
        distinguishing_features: ['gold zipper'],
        confidence: 0.9,
        needs_clearer_photo: false,
      },
    });

    const scored = scoreItemPair(lost, unrelated);
    expect(scored.score).toBeLessThan(50);
    expect(scored.confidence_label).toBe('low');
    expect(runMatchingDetective('lost', lost, [unrelated])).toEqual([]);
  });

  it('handles missing AI analysis safely without throwing', () => {
    const lost = makeItem({ ai_analysis: null });
    const found = makeItem({ id: 'found-no-ai', user_id: 'user-b', ai_analysis: null });
    const scored = scoreItemPair(lost, found);
    expect(scored.score).toBeGreaterThanOrEqual(50);
    expect(scored.breakdown.visual_attributes.score).toBe(0);
    expect(scored.breakdown.distinguishing_features.score).toBe(0);
  });

  it('drops time score to exact 0 beyond 14 days', () => {
    const lost = makeItem({ event_at: '2026-12-08T12:00:00.000Z' });
    const after15Days = makeItem({
      id: 'found-late',
      user_id: 'user-b',
      event_at: '2026-11-23T11:00:00.000Z',
    });

    const scored = scoreItemPair(lost, after15Days);
    expect(scored.breakdown.time.score).toBe(0);
    expect(scored.breakdown.time.reason).toContain('beyond 14-day window');
  });

  it('never matches same user reports and never mixes demo and live records', () => {
    const lost = makeItem({ user_id: 'user-a', is_demo: false });
    const sameUser = makeItem({ id: 'found-same-user', user_id: 'user-a', is_demo: false });
    const crossDemo = makeItem({ id: 'found-demo', user_id: 'user-b', is_demo: true });
    const validLive = makeItem({ id: 'found-valid', user_id: 'user-b', is_demo: false });

    const matches = runMatchingDetective('lost', lost, [sameUser, crossDemo, validLive]);
    expect(matches).toHaveLength(1);
    expect(matches[0].found_item_id).toBe('found-valid');
    expect(matches[0].confidence_label).toBe('high');
  });
});
