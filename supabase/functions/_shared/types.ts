export type ItemCategory =
  | 'electronics'
  | 'bags'
  | 'keys'
  | 'id_cards'
  | 'clothing'
  | 'accessories'
  | 'books'
  | 'bottles'
  | 'other';

export interface VisionAnalysis {
  category: string;
  colour: string;
  secondary_colour?: string | null;
  shape: string;
  material?: string | null;
  brand: string | null;
  distinguishing_features: string[];
  confidence: number;
  needs_clearer_photo: boolean;
  warning?: string;
}

export interface VisionDetectiveInput {
  imageBytes: Uint8Array;
  mimeType: string;
  userTitle?: string;
  userDescription?: string;
  isDemo?: boolean;
}

export interface VisionDetectiveOutput {
  imageSha256: string;
  modelName: string;
  analysis: VisionAnalysis;
  cached: boolean;
  imageEmbedding?: number[] | null;
  embeddingModel?: string | null;
}

export interface MatchableItem {
  id: string;
  user_id: string;
  campus_id?: string;
  title: string;
  description: string;
  category: string;
  location: string;
  event_at: string; // lost_at or found_at ISO timestamp
  ai_analysis: Partial<VisionAnalysis> | null;
  is_demo: boolean;
  image_embedding?: number[] | null;
  vector_similarity?: number | null;
}

export interface ScoreComponent {
  score: number;
  maxScore: number;
  reason: string;
}

export interface MatchBreakdown {
  category: ScoreComponent;
  visual_attributes: ScoreComponent;
  visual_embedding?: ScoreComponent & { similarity: number; model: string };
  description: ScoreComponent;
  location: ScoreComponent;
  time: ScoreComponent;
  distinguishing_features: ScoreComponent;
  matching_characteristics: string[];
  differences: string[];
}

export interface MatchClarification {
  trigger: 'borderline_score' | 'attribute_conflict';
  summary: string;
  suggestedCheck: string;
  confirmingSignals: string[];
  conflictingSignals: string[];
  generatedBy: string;
}

export interface MatchCandidateResult {
  lost_item_id: string;
  found_item_id: string;
  campus_id?: string;
  score: number;
  confidence_label: 'high' | 'medium';
  breakdown: MatchBreakdown;
  clarification?: MatchClarification | null;
  case_trace_id?: string;
}

export type ClueCategory =
  | 'sticker_or_mark'
  | 'contents_or_pocket'
  | 'engraving_or_serial'
  | 'case_or_accessory'
  | 'damage_or_wear'
  | 'lockscreen_or_tag'
  | 'other';

export interface PrivateClue {
  category: ClueCategory;
  prompt_hint?: string;
  answer: string;
}

export interface VerificationQuestion {
  index: number;
  category: ClueCategory;
  question: string;
}

export interface AnswerCheckItemResult {
  index: number;
  question: string;
  matched: boolean;
  overlapRatio: number;
}

export type VerificationOutcome = 'approved' | 'admin_review' | 'rejected';

export interface AnswerCheckResult {
  attemptNumber: number;
  correctCount: number;
  totalQuestions: number;
  outcome: VerificationOutcome;
  results: AnswerCheckItemResult[];
}
