-- 0001_initial_schema.sql
-- Recovr: Core tables, constraints, triggers, and indexes

create extension if not exists pgcrypto;

-- Helper trigger function for updated_at
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Profiles (display metadata; admin privileges live in user_roles so users cannot self-elevate)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  campus_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_profiles_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

-- Separate tamper-proof role table (no client write policies)
create table public.user_roles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  role text not null default 'student' check (role in ('student', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_user_roles_updated_at
before update on public.user_roles
for each row execute function public.set_updated_at();

-- Auto-create profile & student role on signup
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', split_part(coalesce(new.email, 'Student'), '@', 1))
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role)
  values (new.id, 'student')
  on conflict (user_id) do nothing;

  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1
    from pg_trigger
    where tgname = 'on_auth_user_created'
  ) then
    create trigger on_auth_user_created
    after insert on auth.users
    for each row execute function public.handle_new_user();
  end if;
end;
$$;

-- 2. Lost items
create table public.lost_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  description text not null,
  category text not null,
  location text not null,
  lost_at timestamptz not null,
  image_path text,
  image_sha256 text,
  ai_analysis jsonb,
  ai_confidence numeric(4,3),
  status text not null default 'open' check (status in ('open', 'matched', 'claiming', 'verified', 'returned', 'closed')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_lost_items_updated_at
before update on public.lost_items
for each row execute function public.set_updated_at();

create index idx_lost_items_user_id on public.lost_items(user_id);
create index idx_lost_items_status on public.lost_items(status);
create index idx_lost_items_created_at on public.lost_items(created_at desc);
create index idx_lost_items_category on public.lost_items(category);
create index idx_lost_items_location on public.lost_items(location);

-- 3. Found items
create table public.found_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  description text not null,
  category text not null,
  location text not null,
  found_at timestamptz not null,
  image_path text,
  image_sha256 text,
  ai_analysis jsonb,
  ai_confidence numeric(4,3),
  status text not null default 'open' check (status in ('open', 'matched', 'claiming', 'verified', 'returned', 'closed')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_found_items_updated_at
before update on public.found_items
for each row execute function public.set_updated_at();

create index idx_found_items_user_id on public.found_items(user_id);
create index idx_found_items_status on public.found_items(status);
create index idx_found_items_created_at on public.found_items(created_at desc);
create index idx_found_items_category on public.found_items(category);
create index idx_found_items_location on public.found_items(location);

-- 4. Private clues (strictly isolated from public listings and other users)
create table public.item_private_details (
  id uuid primary key default gen_random_uuid(),
  item_type text not null check (item_type in ('lost', 'found')),
  lost_item_id uuid references public.lost_items(id) on delete cascade,
  found_item_id uuid references public.found_items(id) on delete cascade,
  owner_user_id uuid not null references public.profiles(id) on delete cascade,
  clues jsonb not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chk_private_item_ref check (
    (item_type = 'lost' and lost_item_id is not null and found_item_id is null) or
    (item_type = 'found' and found_item_id is not null and lost_item_id is null)
  )
);

create trigger trg_item_private_details_updated_at
before update on public.item_private_details
for each row execute function public.set_updated_at();

create index idx_private_lost_item_id on public.item_private_details(lost_item_id);
create index idx_private_found_item_id on public.item_private_details(found_item_id);
create index idx_private_owner_user_id on public.item_private_details(owner_user_id);

-- 5. Matches
create table public.matches (
  id uuid primary key default gen_random_uuid(),
  lost_item_id uuid not null references public.lost_items(id) on delete cascade,
  found_item_id uuid not null references public.found_items(id) on delete cascade,
  score numeric(5,2) not null check (score >= 0 and score <= 100),
  confidence_label text not null check (confidence_label in ('high', 'medium')),
  breakdown jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'dismissed', 'claimed', 'resolved')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint uq_matches_pair unique (lost_item_id, found_item_id)
);

create trigger trg_matches_updated_at
before update on public.matches
for each row execute function public.set_updated_at();

create index idx_matches_lost_item_id on public.matches(lost_item_id);
create index idx_matches_found_item_id on public.matches(found_item_id);
create index idx_matches_status on public.matches(status);
create index idx_matches_created_at on public.matches(created_at desc);

-- 6. Claims
create table public.claims (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete cascade,
  lost_item_id uuid not null references public.lost_items(id) on delete cascade,
  found_item_id uuid not null references public.found_items(id) on delete cascade,
  claimant_id uuid not null references public.profiles(id) on delete cascade,
  finder_id uuid not null references public.profiles(id) on delete cascade,
  questions jsonb not null default '[]'::jsonb,
  status text not null default 'pending_verification' check (status in ('pending_verification', 'approved', 'admin_review', 'rejected', 'returned')),
  attempt_count integer not null default 0 check (attempt_count >= 0 and attempt_count <= 3),
  last_score integer,
  approved_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_claims_updated_at
before update on public.claims
for each row execute function public.set_updated_at();

create index idx_claims_match_id on public.claims(match_id);
create index idx_claims_lost_item_id on public.claims(lost_item_id);
create index idx_claims_found_item_id on public.claims(found_item_id);
create index idx_claims_claimant_id on public.claims(claimant_id);
create index idx_claims_finder_id on public.claims(finder_id);
create index idx_claims_status on public.claims(status);
create index idx_claims_created_at on public.claims(created_at desc);

-- 7. Verification attempts
create table public.verification_attempts (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null references public.claims(id) on delete cascade,
  claimant_id uuid not null references public.profiles(id) on delete cascade,
  attempt_number integer not null check (attempt_number between 1 and 3),
  submitted_answers jsonb not null,
  results jsonb not null,
  correct_count integer not null check (correct_count between 0 and 3),
  outcome text not null check (outcome in ('approved', 'admin_review', 'rejected')),
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_verification_attempts_updated_at
before update on public.verification_attempts
for each row execute function public.set_updated_at();

create index idx_verification_claim_id on public.verification_attempts(claim_id);
create index idx_verification_claimant_id on public.verification_attempts(claimant_id);
create index idx_verification_created_at on public.verification_attempts(created_at desc);

-- 8. Notifications
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  type text not null check (type in ('potential_match', 'claim_update', 'verification_result', 'recovery_status')),
  title text not null,
  message text not null,
  related_match_id uuid references public.matches(id) on delete set null,
  related_claim_id uuid references public.claims(id) on delete set null,
  is_read boolean not null default false,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_notifications_updated_at
before update on public.notifications
for each row execute function public.set_updated_at();

create index idx_notifications_user_id on public.notifications(user_id);
create index idx_notifications_created_at on public.notifications(created_at desc);

-- 9. Recovery records
create table public.recovery_records (
  id uuid primary key default gen_random_uuid(),
  claim_id uuid not null unique references public.claims(id) on delete cascade,
  match_id uuid not null references public.matches(id) on delete cascade,
  coordinator_id uuid references public.profiles(id) on delete set null,
  status text not null default 'awaiting_handoff' check (status in ('awaiting_handoff', 'handoff_scheduled', 'successfully_returned', 'disputed')),
  handoff_location text,
  handoff_notes text,
  returned_at timestamptz,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_recovery_records_updated_at
before update on public.recovery_records
for each row execute function public.set_updated_at();

create index idx_recovery_claim_id on public.recovery_records(claim_id);
create index idx_recovery_match_id on public.recovery_records(match_id);
create index idx_recovery_status on public.recovery_records(status);
create index idx_recovery_created_at on public.recovery_records(created_at desc);

-- 10. Agent logs
create table public.agent_logs (
  id uuid primary key default gen_random_uuid(),
  agent_name text not null check (agent_name in ('orchestrator', 'vision_detective', 'matching_detective', 'verification_detective', 'recovery_coordinator')),
  action text not null,
  status text not null check (status in ('started', 'succeeded', 'failed', 'cached', 'skipped')),
  user_id uuid references public.profiles(id) on delete set null,
  related_entity_type text,
  related_entity_id uuid,
  duration_ms integer,
  metadata jsonb not null default '{}'::jsonb,
  error_message text,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_agent_logs_updated_at
before update on public.agent_logs
for each row execute function public.set_updated_at();

create index idx_agent_logs_user_id on public.agent_logs(user_id);
create index idx_agent_logs_status on public.agent_logs(status);
create index idx_agent_logs_created_at on public.agent_logs(created_at desc);
create index idx_agent_logs_agent_name on public.agent_logs(agent_name);

-- 11. Audit logs
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id) on delete set null,
  action text not null,
  target_type text not null,
  target_id uuid,
  details jsonb not null default '{}'::jsonb,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_audit_logs_updated_at
before update on public.audit_logs
for each row execute function public.set_updated_at();

create index idx_audit_logs_actor_id on public.audit_logs(actor_id);
create index idx_audit_logs_created_at on public.audit_logs(created_at desc);

-- 12. Image analysis cache (SHA-256 keyed)
create table public.image_analysis_cache (
  id uuid primary key default gen_random_uuid(),
  image_sha256 text not null unique,
  model_name text not null,
  analysis jsonb not null,
  confidence numeric(4,3) not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_image_analysis_cache_updated_at
before update on public.image_analysis_cache
for each row execute function public.set_updated_at();

create index idx_image_cache_created_at on public.image_analysis_cache(created_at desc);
