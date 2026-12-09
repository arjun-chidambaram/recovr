import { MATCH_THRESHOLDS, MATCH_WEIGHTS } from '../config.ts';
import type {
  MatchBreakdown,
  MatchCandidateResult,
  MatchableItem,
} from '../types.ts';

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'with',
  'is', 'it', 'was', 'my', 'near', 'by', 'from', 'this', 'that', 'around', 'inside',
]);

function tokenize(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

function jaccardSimilarity(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const aSet = new Set(aTokens);
  const bSet = new Set(bTokens);
  let intersection = 0;
  for (const t of aSet) {
    if (bSet.has(t)) intersection++;
  }
  const union = new Set([...aSet, ...bSet]).size;
  return union === 0 ? 0 : intersection / union;
}

function overlapRecall(aTokens: string[], bTokens: string[]): number {
  if (aTokens.length === 0 || bTokens.length === 0) return 0;
  const aSet = new Set(aTokens);
  const bSet = new Set(bTokens);
  let shared = 0;
  for (const t of aSet) {
    if (bSet.has(t)) shared++;
  }
  const minLen = Math.min(aSet.size, bSet.size);
  return minLen === 0 ? 0 : shared / minLen;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function scoreItemPair(
  lost: MatchableItem,
  found: MatchableItem
): {
  score: number;
  confidence_label: 'high' | 'medium' | 'low';
  breakdown: MatchBreakdown;
} {
  const matchingCharacteristics: string[] = [];
  const differences: string[] = [];

  // 1. Category (20 pts)
  const lostCat = (lost.ai_analysis?.category || lost.category || '').toLowerCase().trim();
  const foundCat = (found.ai_analysis?.category || found.category || '').toLowerCase().trim();
  const reportCatMatch = lost.category.toLowerCase().trim() === found.category.toLowerCase().trim();
  let categoryScore = 0;
  let categoryReason = '';

  if (lostCat && foundCat && lostCat === foundCat) {
    categoryScore = MATCH_WEIGHTS.category;
    categoryReason = `Both items are in category "${lostCat}".`;
    matchingCharacteristics.push(`Category: ${lostCat}`);
  } else if (reportCatMatch) {
    categoryScore = MATCH_WEIGHTS.category;
    categoryReason = `Reported categories match ("${lost.category}").`;
    matchingCharacteristics.push(`Category: ${lost.category}`);
  } else {
    categoryScore = 0;
    categoryReason = `Categories differ ("${lostCat || lost.category}" vs "${foundCat || found.category}").`;
    differences.push(`Category mismatch: ${lostCat || lost.category} vs ${foundCat || found.category}`);
  }

  // 2. Visual attributes from Gemini (colour/secondary colour, shape/material, brand = 25 pts)
  const lostColour = tokenize(
    `${lost.ai_analysis?.colour ?? ''} ${lost.ai_analysis?.secondary_colour ?? ''}`
  );
  const foundColour = tokenize(
    `${found.ai_analysis?.colour ?? ''} ${found.ai_analysis?.secondary_colour ?? ''}`
  );
  const colourSim = overlapRecall(lostColour, foundColour);
  const colourPts = round2(colourSim * 11);

  const lostShape = tokenize(
    `${lost.ai_analysis?.shape ?? ''} ${lost.ai_analysis?.material ?? ''}`
  );
  const foundShape = tokenize(
    `${found.ai_analysis?.shape ?? ''} ${found.ai_analysis?.material ?? ''}`
  );
  const shapeSim = overlapRecall(lostShape, foundShape);
  const shapePts = round2(shapeSim * 8);

  const lostBrand = (lost.ai_analysis?.brand || '').toLowerCase().trim();
  const foundBrand = (found.ai_analysis?.brand || '').toLowerCase().trim();
  let brandPts = 0;
  if (lostBrand && foundBrand) {
    if (lostBrand === foundBrand || lostBrand.includes(foundBrand) || foundBrand.includes(lostBrand)) {
      brandPts = 6;
      matchingCharacteristics.push(`Brand: ${lost.ai_analysis?.brand}`);
    } else {
      differences.push(`Brand differs: ${lost.ai_analysis?.brand} vs ${found.ai_analysis?.brand}`);
    }
  } else if (!lostBrand && !foundBrand) {
    // Neither has a legible brand; neutral partial credit if colour & shape align
    brandPts = colourSim > 0 && shapeSim > 0 ? 3 : 0;
  } else {
    differences.push(`Brand visible on one photo only (${lostBrand || foundBrand})`);
  }

  if (colourSim >= 0.5 && lost.ai_analysis?.colour) {
    matchingCharacteristics.push(`Colour: ${lost.ai_analysis.colour}`);
  } else if (lost.ai_analysis?.colour && found.ai_analysis?.colour) {
    differences.push(`Colour differs: ${lost.ai_analysis.colour} vs ${found.ai_analysis.colour}`);
  }

  if (shapeSim >= 0.5 && lost.ai_analysis?.shape) {
    matchingCharacteristics.push(`Shape/form: ${lost.ai_analysis.shape}`);
  } else if (lost.ai_analysis?.shape && found.ai_analysis?.shape) {
    differences.push(`Shape differs: ${lost.ai_analysis.shape} vs ${found.ai_analysis.shape}`);
  }

  const visualScore = Math.min(MATCH_WEIGHTS.visual_attributes, round2(colourPts + shapePts + brandPts));
  const visualReason = `Visual attributes (colour ${colourPts}/11, shape ${shapePts}/8, brand ${brandPts}/6).`;

  // 3. Description text (20 pts)
  const lostDescTokens = tokenize(`${lost.title} ${lost.description}`);
  const foundDescTokens = tokenize(`${found.title} ${found.description}`);
  const descOverlap = overlapRecall(lostDescTokens, foundDescTokens);
  const descJaccard = jaccardSimilarity(lostDescTokens, foundDescTokens);
  const descCombined = 0.65 * descOverlap + 0.35 * descJaccard;
  const descriptionScore = Math.min(MATCH_WEIGHTS.description, round2(descCombined * MATCH_WEIGHTS.description));
  const descriptionReason =
    descriptionScore >= 12
      ? 'Strong keyword overlap between item titles and descriptions.'
      : descriptionScore > 0
      ? 'Partial keyword overlap across item descriptions.'
      : 'Minimal shared keywords in text descriptions.';
  if (descriptionScore >= 12) {
    matchingCharacteristics.push('Matching text description keywords');
  }

  // 4. Location (15 pts)
  const lostLocTokens = tokenize(lost.location);
  const foundLocTokens = tokenize(found.location);
  const locExact = lost.location.toLowerCase().trim() === found.location.toLowerCase().trim();
  const locSim = locExact ? 1 : overlapRecall(lostLocTokens, foundLocTokens);
  const locationScore = Math.min(MATCH_WEIGHTS.location, round2(locSim * MATCH_WEIGHTS.location));
  let locationReason = '';
  if (locExact) {
    locationReason = `Exact campus location match ("${lost.location}").`;
    matchingCharacteristics.push(`Location: ${lost.location}`);
  } else if (locationScore >= 7) {
    locationReason = `Nearby/overlapping location terms ("${lost.location}" vs "${found.location}").`;
    matchingCharacteristics.push(`Area overlap: ${lost.location} / ${found.location}`);
  } else {
    locationReason = `Different locations ("${lost.location}" vs "${found.location}").`;
    differences.push(`Location differs: ${lost.location} vs ${found.location}`);
  }

  // 5. Time (10 pts; falls to zero after 14 days)
  const lostMs = new Date(lost.event_at).getTime();
  const foundMs = new Date(found.event_at).getTime();
  let timeScore = 0;
  let timeReason = '';
  if (Number.isNaN(lostMs) || Number.isNaN(foundMs)) {
    timeScore = 0;
    timeReason = 'Invalid timestamp on one or both reports.';
  } else {
    const diffDays = Math.abs(foundMs - lostMs) / (1000 * 60 * 60 * 24);
    if (diffDays > MATCH_THRESHOLDS.maxTimeWindowDays) {
      timeScore = 0;
      timeReason = `Reported ${round2(diffDays)} days apart (beyond 14-day window; time score falls to 0).`;
      differences.push(`Time gap exceeds 14 days (${round2(diffDays)} days)`);
    } else {
      timeScore = round2(MATCH_WEIGHTS.time * (1 - diffDays / MATCH_THRESHOLDS.maxTimeWindowDays));
      timeReason = `Reported ${round2(diffDays)} days apart (within 14-day recovery window).`;
      if (diffDays <= 2) {
        matchingCharacteristics.push(`Reported within ${Math.max(1, Math.round(diffDays * 24))}h of each other`);
      }
    }
  }

  // 6. Distinguishing features (10 pts)
  const lostFeatures = tokenize((lost.ai_analysis?.distinguishing_features || []).join(' '));
  const foundFeatures = tokenize((found.ai_analysis?.distinguishing_features || []).join(' '));
  const featureSim = overlapRecall(lostFeatures, foundFeatures);
  const featureScore = Math.min(
    MATCH_WEIGHTS.distinguishing_features,
    round2(featureSim * MATCH_WEIGHTS.distinguishing_features)
  );
  const featureReason =
    featureScore >= 5
      ? 'Shared visual distinguishing features detected by Vision Detective.'
      : lostFeatures.length === 0 || foundFeatures.length === 0
      ? 'Insufficient distinguishing visual features extracted on one report.'
      : 'Distinct visual features differ between the two photos.';
  if (featureScore >= 5) {
    matchingCharacteristics.push('Shared distinguishing visual features');
  } else if (lostFeatures.length > 0 && foundFeatures.length > 0) {
    differences.push('Distinguishing visual marks differ');
  }

  const totalScore = Math.min(
    100,
    round2(categoryScore + visualScore + descriptionScore + locationScore + timeScore + featureScore)
  );

  const confidence_label =
    totalScore >= MATCH_THRESHOLDS.highScore
      ? 'high'
      : totalScore >= MATCH_THRESHOLDS.minimumVisibleScore
      ? 'medium'
      : 'low';

  return {
    score: totalScore,
    confidence_label,
    breakdown: {
      category: {
        score: categoryScore,
        maxScore: MATCH_WEIGHTS.category,
        reason: categoryReason,
      },
      visual_attributes: {
        score: visualScore,
        maxScore: MATCH_WEIGHTS.visual_attributes,
        reason: visualReason,
      },
      description: {
        score: descriptionScore,
        maxScore: MATCH_WEIGHTS.description,
        reason: descriptionReason,
      },
      location: {
        score: locationScore,
        maxScore: MATCH_WEIGHTS.location,
        reason: locationReason,
      },
      time: {
        score: timeScore,
        maxScore: MATCH_WEIGHTS.time,
        reason: timeReason,
      },
      distinguishing_features: {
        score: featureScore,
        maxScore: MATCH_WEIGHTS.distinguishing_features,
        reason: featureReason,
      },
      matching_characteristics: matchingCharacteristics,
      differences,
    },
  };
}

export function runMatchingDetective(
  sourceType: 'lost' | 'found',
  sourceItem: MatchableItem,
  counterparts: MatchableItem[]
): MatchCandidateResult[] {
  const results: MatchCandidateResult[] = [];

  for (const candidate of counterparts) {
    // Never mix demo and live data, and never match a user's item with their own report
    if (Boolean(candidate.is_demo) !== Boolean(sourceItem.is_demo)) continue;
    if (candidate.user_id === sourceItem.user_id) continue;

    const lost = sourceType === 'lost' ? sourceItem : candidate;
    const found = sourceType === 'found' ? sourceItem : candidate;

    const scored = scoreItemPair(lost, found);
    if (scored.score >= MATCH_THRESHOLDS.minimumVisibleScore) {
      results.push({
        lost_item_id: lost.id,
        found_item_id: found.id,
        score: scored.score,
        confidence_label: scored.confidence_label === 'high' ? 'high' : 'medium',
        breakdown: scored.breakdown,
      });
    }
  }

  return results.sort((a, b) => b.score - a.score);
}
