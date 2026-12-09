# Recovr — The Lost & Found Detective

**Recovr** is a privacy-first, AI-powered campus Lost & Found web application built for PromptWars. It combines structured Google Gemini visual understanding (`gemini-4-hydrogen`), explainable deterministic multi-factor matching, row-level security (RLS) with column-level tamper protection, and non-AI server-side ownership verification before releasing contact details for recovery handoff.

---

## 1. Problem Statement & Overview

Campus lost-and-found processes fail for two opposite reasons: generic bulletin boards leak identifying details to bad actors while forcing victims to scan unindexed text posts, or manual desks hold items without notifying owners. **Recovr** resolves both problems using four coordinated backend agents:

- Structured attribute extraction from private photos via Gemini Vision.
- Transparent, deterministic 100-point matching with human-readable score breakdowns (never portrayed as ownership probability).
- Zero-leakage ownership verification where AI never sees, generates from, or judges secret clue answers.
- Audited claim progress, notifications, admin escalation, and recovery status tracking through final return.

---

## 2. Four-Agent Architecture & Coordination Flow

```mermaid
flowchart LR
  U[Student Report + Photo] --> O[Orchestrator Edge Function]
  O --> V[1. Vision Detective<br/>Gemini gemini-4-hydrogen + SHA-256 Cache]
  V --> M[2. Matching Detective<br/>Deterministic 100-pt Scoring]
  M -->|Score >= 50| R[3. Recovery Coordinator<br/>Match Notifications & Agent Logs]
  R --> C[Student Starts Claim]
  C --> OV[4. Ownership Verification Detective<br/>Clue Categories Only + Server Token Overlap]
  OV -->|3/3 Approved| H[RPC Contact Reveal + Recovery Handoff]
  OV -->|2/3 Escalated| A[Admin Review Console]
  OV -->|0-1/3 Rejected| C
```

| Agent / Module | Path | Input -> Output Contract | Responsibility | Failure Handling |
| --- | --- | --- | --- | --- |
| **1. Vision Detective** | `supabase/functions/_shared/agents/visionDetective.ts` | `VisionDetectiveInput` -> `VisionDetectiveOutput` | Validates MIME/magic bytes & <=5 MB size, computes SHA-256 cache lookup, calls `gemini-4-hydrogen` (`v1beta/interactions`), flags `<0.60` confidence | Up to 3 exponential-backoff retries on HTTP 429/5xx + 90s request timeout (`AbortController`); logs failure to `agent_logs` |
| **2. Matching Detective** | `supabase/functions/_shared/agents/matchingDetective.ts` | `(sourceType, MatchableItem, counterparts[])` -> `MatchCandidateResult[]` | Deterministic 6-factor scoring (sum = 100), filters `<50`, separates `is_demo` & same-user items | Missing `ai_analysis` degrades safely to text/category/location/time |
| **3. Ownership Verification Detective** | `supabase/functions/_shared/agents/verificationDetective.ts` | `(questions[], expectedClues[], submittedAnswers[], previousAttemptCount)` -> `AnswerCheckResult` | Generates 3 questions from clue categories/hints only; checks normalized `>=80%` token overlap server-side | Enforces 3-attempt cap; 2/3 escalates to admin; `0-1/3` rejects for retry |
| **4. Recovery Coordinator** | `supabase/functions/_shared/agents/recoveryCoordinator.ts` | `(CoordinatorDbClient, status/claim event)` -> persisted rows | Inserts `notifications`, `audit_logs`, and `agent_logs`; coordinates handoff transitions (`successfully_returned`) | Server role & claim-participant authorization checked via `claimHandlers.ts` before execution |
| **Orchestrator & Claim Handlers** | `supabase/functions/_shared/orchestrator.ts`, `supabase/functions/_shared/claimHandlers.ts` | Edge Function pipelines (`process-report`, `manage-claim`) | Passes real outputs between agents, filters counterparts in PostgreSQL, updates item/claim/match state atomically | Halts matching if Vision Detective fails; logs step-by-step telemetry |

---

## 3. Technology & Integration Inventory

- **Frontend**: React 18, TypeScript, Vite 7, Tailwind CSS 3.4, `lucide-react`, `react-router-dom` (with `React.lazy()` route code-splitting for secondary pages).
- **Backend & Persistence**: Supabase (`Auth`, `PostgreSQL`, private `Storage`, `Deno` Edge Functions).
- **Google Services**: Gemini API (`gemini-4-hydrogen` via `https://generativelanguage.googleapis.com/v1beta/interactions` with `thinking_level: 'low'` and structured JSON Schema output).
- **Hosting**: Vercel (`recovr-iota.vercel.app`) with SPA rewrites and client-side build environment injection (`VITE_*` only).
- **Quality & Verification**: TypeScript (`tsc --noEmit`), ESLint 9, Vitest 3 (unit + live Supabase RLS/column-security integration tests), Playwright + `@axe-core/playwright` (WCAG 2.2 AA).

---

## 4. Database Schema, Privacy Views & RLS Security

Versioned additive migrations live in `supabase/migrations/`:

1. `0001_initial_schema.sql`: Core tables (`profiles`, `user_roles`, `lost_items`, `found_items`, `item_private_details`, `matches`, `claims`, `verification_attempts`, `notifications`, `recovery_records`, `agent_logs`, `audit_logs`, `image_analysis_cache`) with UUID PKs, foreign keys, status checks, and core indexes.
2. `0002_rls_and_storage.sql`: Enables RLS on every table + private `item-photos` Storage bucket (5 MB limit; JPEG/PNG/WebP allowed).
3. `0003_public_views_and_functions.sql`: Public views (`public_lost_items`, `public_found_items`) + `get_claim_contact_details(uuid)` (`SECURITY DEFINER` RPC restricted to approved/returned claims and authorized claim parties/admins).
4. `0004_security_hardening.sql`: Additional RLS hardening.
5. `0005_strict_column_security_and_indexes.sql`:
   - `BEFORE UPDATE` trigger `protect_item_system_columns()` blocks non-admin authenticated owners from directly mutating `status`, `ai_analysis`, `ai_confidence`, `image_sha256`, `is_demo`, or `user_id` via PostgREST.
   - Revokes `anon` direct `SELECT` on `user_id` in `lost_items` / `found_items` via column-level grants while keeping `public_lost_items` and `public_found_items` (`false as is_own`) readable without exposing reporter identifiers.
   - Composite indexes (`idx_lost_items_demo_status_created`, `idx_found_items_demo_status_created`, `idx_agent_logs_rate_limit`).

---

## 5. Genuine Gemini Intelligence & Explainable Matching

- **Vision Analysis**: Client compresses photos (`<=1600px`, `<500 KB`, JPEG/PNG/WebP), Edge Function re-validates magic bytes and size after downloading from private Storage (with brief backoff for upload propagation), checks `image_analysis_cache` by SHA-256, enforces a 10 live calls/user/hour server-side limit, and sanitizes user text inside `<untrusted_item_context>` to prevent prompt injection.
- **No Fabricated Image Similarity Claim**: Matching scores compare structured JSON visual attributes extracted by Gemini (`category`, `colour`, `shape`, `brand`, `distinguishing_features`), not raw pixel or vector image embeddings.
- **100-Point Deterministic Rubric**:
  - Category: `20`
  - Visual attributes (`colour`, `shape`, `brand`): `25`
  - Public description & title overlap: `20`
  - Campus location overlap: `15`
  - Time proximity (linear decay to `0` after 14 days): `10`
  - Distinguishing features: `10`
  - Thresholds: `>= 75` High Match, `50–74.99` Medium Match, `< 50` hidden. Every score component renders with its exact reason, matching traits, and differences.

---

## 6. Environment Variables

Provide these in `.env.local` for local dev/testing (never commit `.env.local` or secrets) and set server secrets in Supabase Edge Functions:

| Name | Purpose | Side |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Supabase project REST & Auth URL | Client-side (`Vercel` + `.env.local`) |
| `VITE_SUPABASE_ANON_KEY` | Supabase public publishable/anon key (enforced by RLS) | Client-side (`Vercel` + `.env.local`) |
| `SUPABASE_SERVICE_ROLE_KEY` | Elevated DB/Storage access inside Edge Functions | Server-side only (injected in Supabase) |
| `GEMINI_API_KEY` | Google Gemini API key for Vision Detective (`gemini-4-hydrogen`) | Server-side only (`supabase secrets set`) |

---

## 7. Setup, Run, Test & Deploy

1. **Install dependencies**:
   ```sh
   npm install
   ```
2. **Configure client environment**: Copy `.env.example` to `.env.local` and populate `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
3. **Configure Edge Function secret**:
   ```sh
   supabase secrets set GEMINI_API_KEY=your-gemini-api-key
   ```
4. **Apply SQL migrations**: Run `supabase/migrations/0001` through `0005` in order. (For instant hackathon demos, keep email confirmation disabled in **Supabase Dashboard -> Authentication -> Providers -> Email**.)
5. **Run verification commands**:
   ```sh
   npm run typecheck
   npm run lint
   npm run build
   npm test
   npm run test:e2e
   ```

---

## 8. Production URL & Demo Accounts

- **Live Web App**: https://recovr-iota.vercel.app
- **Demo Accounts** (pre-confirmed for immediate hackathon evaluation):
  - **Student A (Lost-item reporter / claimant)**: `studenta@recovr.app` / `RecovrUserA!2026`
  - **Student B (Found-item reporter / finder)**: `studentb@recovr.app` / `RecovrUserB!2026`
  - **Administrator (Coordinator console)**: `admin@recovr.app` / `RecovrAdmin!2026`
- Public seeded sample records are clearly labeled `DEMO DATA` (`is_demo = true`) and strictly isolated from live reports (`is_demo = false`).

---

## 9. Judge-Ready 2-Minute Demonstration Script

1. **Landing & Accessibility**: Open https://recovr-iota.vercel.app, verify the 3D glass cube hero (`prefers-reduced-motion` compliant), trust pillars, Skip link, and 360px mobile drawer.
2. **Explore Isolation**: Open **Explore**, toggle **Live Reports** vs **DEMO DATA**, and confirm private clues/emails are absent.
3. **Student A Reports Lost Item**: Sign in as `studenta@recovr.app`, complete the 3-step **Report Lost** wizard with a photo + 3 private clues; observe **Vision Detective** (`gemini-4-hydrogen`) attribute extraction and orchestration trace.
4. **Student B Reports Found Item**: Sign in as `studentb@recovr.app`, submit **Report Found** with a matching photo + 3 clues; observe automatic match creation (`>=50`) and bilateral **Recovery Coordinator** notifications.
5. **Match Analysis & Claim Verification**: Sign in as Student A -> **Matches** -> inspect side-by-side photos, Score Ring, 6-factor breakdown -> **Claim this item** -> complete 1-question-per-screen verification (`3/3` approves immediately, `2/3` escalates to `/admin`, `0–1/3` rejects with retry up to 3 attempts).
6. **Admin & Return Completion**: Unlock contact details, schedule handoff / **Mark Successfully Returned**, and inspect the **Agent Activity Log** (`/dashboard`) and **Audit Log** (`/admin`).

---

## 10. Known Limitations

- Visual matching compares Gemini-extracted structured attributes rather than raw visual vector embeddings.
- Free-tier Gemini API rate limits (HTTP 429) trigger up to 3 exponential-backoff retries; sustained quota exhaustion asks the user to retry AI analysis from the saved report or Dashboard.
- Notifications are stored and displayed in-app with read/unread state rather than external SMTP email or push notifications.
