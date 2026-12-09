-- 0004_security_hardening.sql
-- Resolve Supabase security advisor findings without destructive operations

-- 1. Fix mutable search_path on set_updated_at()
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 2. Switch public views to security_invoker = true and allow anon read on public listing fields
create policy "lost_items_select_anon"
  on public.lost_items for select
  to anon
  using (true);

create policy "found_items_select_anon"
  on public.found_items for select
  to anon
  using (true);

alter view public.public_lost_items set (security_invoker = true);
alter view public.public_found_items set (security_invoker = true);

-- 3. Restrict EXECUTE on SECURITY DEFINER functions (revoke from PUBLIC and anon)
revoke execute on function public.get_claim_contact_details(uuid) from public, anon;
grant execute on function public.get_claim_contact_details(uuid) to authenticated;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

revoke execute on function public.is_admin(uuid) from public, anon;
grant execute on function public.is_admin(uuid) to authenticated;
