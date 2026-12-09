-- 0005_strict_column_security_and_indexes.sql
-- Additive security hardening & query-performance indexes (zero DROP/DELETE/TRUNCATE)

-- 1. Prevent authenticated owners from mutating system-managed columns via direct PostgREST UPDATE
create or replace function public.protect_item_system_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
begin
  if v_jwt_role = 'service_role' or public.is_admin(auth.uid()) then
    return new;
  end if;

  if new.user_id is distinct from old.user_id
     or new.status is distinct from old.status
     or new.ai_analysis is distinct from old.ai_analysis
     or new.ai_confidence is distinct from old.ai_confidence
     or new.image_sha256 is distinct from old.image_sha256
     or new.is_demo is distinct from old.is_demo then
    raise exception 'Forbidden: system-managed columns (status, ai_analysis, ai_confidence, image_sha256, is_demo, user_id) can only be updated by server Edge Functions or administrators.';
  end if;

  return new;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_lost_items_protect_cols') then
    create trigger trg_lost_items_protect_cols
    before update on public.lost_items
    for each row execute function public.protect_item_system_columns();
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'trg_found_items_protect_cols') then
    create trigger trg_found_items_protect_cols
    before update on public.found_items
    for each row execute function public.protect_item_system_columns();
  end if;
end;
$$;

revoke execute on function public.protect_item_system_columns() from public, anon, authenticated;

-- 2. Prevent anon from querying raw user_id on lost_items / found_items,
--    and remove user_id reference from public_lost_items / public_found_items views
create or replace view public.public_lost_items
with (security_invoker = true)
as
select
  id,
  false as is_own,
  title,
  description,
  category,
  location,
  lost_at,
  image_path,
  ai_analysis,
  ai_confidence,
  status,
  is_demo,
  created_at,
  updated_at
from public.lost_items;

create or replace view public.public_found_items
with (security_invoker = true)
as
select
  id,
  false as is_own,
  title,
  description,
  category,
  location,
  found_at,
  image_path,
  ai_analysis,
  ai_confidence,
  status,
  is_demo,
  created_at,
  updated_at
from public.found_items;

revoke select on public.lost_items from anon;
grant select (
  id, title, description, category, location, lost_at,
  image_path, ai_analysis, ai_confidence, status, is_demo, created_at, updated_at
) on public.lost_items to anon;

revoke select on public.found_items from anon;
grant select (
  id, title, description, category, location, found_at,
  image_path, ai_analysis, ai_confidence, status, is_demo, created_at, updated_at
) on public.found_items to anon;

grant select on public.public_lost_items to anon, authenticated;
grant select on public.public_found_items to anon, authenticated;

-- 3. Composite indexes for Matching Detective & AI rate-limit queries
create index if not exists idx_lost_items_demo_status_created
  on public.lost_items(is_demo, status, created_at desc);

create index if not exists idx_found_items_demo_status_created
  on public.found_items(is_demo, status, created_at desc);

create index if not exists idx_agent_logs_rate_limit
  on public.agent_logs(user_id, agent_name, status, created_at desc);
