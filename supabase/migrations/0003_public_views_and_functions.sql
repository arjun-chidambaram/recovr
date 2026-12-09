-- 0003_public_views_and_functions.sql
-- Public listing views excluding private clues, user_id, and personal contact details,
-- plus gated contact reveal RPC (only after claim approval/return).

create or replace view public.public_lost_items
with (security_invoker = false)
as
select
  id,
  (auth.uid() is not null and auth.uid() = user_id) as is_own,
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
with (security_invoker = false)
as
select
  id,
  (auth.uid() is not null and auth.uid() = user_id) as is_own,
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

grant select on public.public_lost_items to anon, authenticated;
grant select on public.public_found_items to anon, authenticated;

-- Reveal counterpart contact details ONLY when the claim is approved or returned
create or replace function public.get_claim_contact_details(p_claim_id uuid)
returns table (
  claimant_name text,
  claimant_email text,
  finder_name text,
  finder_email text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claim public.claims%rowtype;
begin
  select * into v_claim
  from public.claims
  where id = p_claim_id;

  if not found then
    raise exception 'Claim not found';
  end if;

  if auth.uid() is distinct from v_claim.claimant_id
     and auth.uid() is distinct from v_claim.finder_id
     and not public.is_admin(auth.uid()) then
    raise exception 'Forbidden';
  end if;

  if v_claim.status not in ('approved', 'returned') then
    raise exception 'Contact details are locked until ownership verification is approved';
  end if;

  return query
  select
    cp.full_name,
    cp.email,
    fp.full_name,
    fp.email
  from public.profiles cp
  join public.profiles fp on fp.id = v_claim.finder_id
  where cp.id = v_claim.claimant_id;
end;
$$;

grant execute on function public.get_claim_contact_details(uuid) to authenticated;
