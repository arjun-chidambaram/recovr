import type {
  ClueCategory,
  ItemCategory,
  MatchBreakdown,
  MatchCandidateResult,
  MatchClarification,
  VerificationQuestion,
  VisionAnalysis,
} from '../../supabase/functions/_shared/types';

export type {
  ClueCategory,
  ItemCategory,
  MatchBreakdown,
  MatchCandidateResult,
  MatchClarification,
  VerificationQuestion,
  VisionAnalysis,
};

export const CAMPUSES: { value: string; label: string }[] = [
  { value: 'main-campus', label: 'Main Campus' },
  { value: 'engineering-quad', label: 'Engineering & Science Quad' },
  { value: 'north-residence', label: 'North Residence Halls' },
];

export const CAMPUS_BUILDINGS: Record<string, string[]> = {
  'main-campus': ['Science Library', 'Student Union', 'Central Dining Hall', 'Main Quad'],
  'engineering-quad': ['Engineering Atrium', 'Physics Lab Wing', 'CS Innovation Hub', 'Maker Space'],
  'north-residence': ['North Hall Lobby', 'Campus Rec Center', 'West Gate Bike Rack', 'Graduate Commons'],
};

export function getCampusLabel(campusId?: string | null): string {
  return CAMPUSES.find((c) => c.value === campusId)?.label ?? 'Main Campus';
}

export const ITEM_CATEGORIES: { value: ItemCategory; label: string }[] = [
  { value: 'electronics', label: 'Electronics & Tech' },
  { value: 'bags', label: 'Bags & Backpacks' },
  { value: 'keys', label: 'Keys & Keychains' },
  { value: 'id_cards', label: 'ID Cards & Wallets' },
  { value: 'clothing', label: 'Clothing & Outerwear' },
  { value: 'accessories', label: 'Accessories & Jewelry' },
  { value: 'books', label: 'Books & Notebooks' },
  { value: 'bottles', label: 'Water Bottles & Flasks' },
  { value: 'other', label: 'Other Campus Item' },
];

export const CLUE_CATEGORIES: { value: ClueCategory; label: string; hintPlaceholder: string }[] = [
  {
    value: 'sticker_or_mark',
    label: 'Sticker, Decal, or Custom Mark',
    hintPlaceholder: 'e.g. Back side or lid',
  },
  {
    value: 'contents_or_pocket',
    label: 'Inside Pocket / Sleeve Contents',
    hintPlaceholder: 'e.g. Front zippered pocket',
  },
  {
    value: 'engraving_or_serial',
    label: 'Engraving, Initials, or Serial Suffix',
    hintPlaceholder: 'e.g. Bottom edge',
  },
  {
    value: 'case_or_accessory',
    label: 'Case, Strap, or Attached Keychain',
    hintPlaceholder: 'e.g. Zip pull or loop',
  },
  {
    value: 'damage_or_wear',
    label: 'Distinctive Scratch, Dent, or Wear',
    hintPlaceholder: 'e.g. Top-right corner',
  },
  {
    value: 'lockscreen_or_tag',
    label: 'Lockscreen, Name Tag, or Inner Label',
    hintPlaceholder: 'e.g. Inside collar tag',
  },
];

export interface PublicItem {
  id: string;
  is_own?: boolean;
  user_id?: string;
  campus_id?: string;
  title: string;
  description: string;
  category: string;
  location: string;
  lost_at?: string;
  found_at?: string;
  image_path: string | null;
  ai_analysis: VisionAnalysis | null;
  ai_confidence: number | null;
  status: 'open' | 'matched' | 'claiming' | 'verified' | 'returned' | 'closed';
  is_demo: boolean;
  created_at: string;
}

export interface MatchRecord {
  id: string;
  lost_item_id: string;
  found_item_id: string;
  campus_id?: string;
  case_trace_id?: string | null;
  clarification?: MatchClarification | null;
  score: number;
  confidence_label: 'high' | 'medium';
  breakdown: MatchBreakdown;
  status: 'pending' | 'dismissed' | 'claimed' | 'resolved';
  is_demo: boolean;
  created_at: string;
  lost_item?: PublicItem;
  found_item?: PublicItem;
}

export interface ClaimRecord {
  id: string;
  match_id: string;
  lost_item_id: string;
  found_item_id: string;
  claimant_id: string;
  finder_id: string;
  case_trace_id?: string | null;
  questions: VerificationQuestion[];
  status: 'pending_verification' | 'approved' | 'admin_review' | 'rejected' | 'returned';
  attempt_count: number;
  last_score: number | null;
  approved_at: string | null;
  is_demo: boolean;
  created_at: string;
}

export interface NotificationRecord {
  id: string;
  user_id: string;
  type: 'potential_match' | 'claim_update' | 'verification_result' | 'recovery_status';
  title: string;
  message: string;
  related_match_id: string | null;
  related_claim_id: string | null;
  is_read: boolean;
  is_demo: boolean;
  created_at: string;
}

export interface RecoveryRecord {
  id: string;
  claim_id: string;
  match_id: string;
  coordinator_id: string | null;
  status: 'awaiting_handoff' | 'handoff_scheduled' | 'successfully_returned' | 'disputed';
  handoff_location: string | null;
  handoff_notes: string | null;
  returned_at: string | null;
  is_demo: boolean;
  created_at: string;
}
