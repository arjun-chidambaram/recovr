-- 0006_rls_initplan_and_indexes.sql
-- Additive performance & security advisor fixes (zero DROP / DELETE / TRUNCATE)

-- 1. Wrap auth.uid() in (select auth.uid()) so Postgres evaluates it once per statement instead of per row
alter policy "profiles_select_own_or_admin"
  on public.profiles
  using (id = (select auth.uid()) or public.is_admin((select auth.uid())));

alter policy "profiles_update_own"
  on public.profiles
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

alter policy "user_roles_select_own_or_admin"
  on public.user_roles
  using (user_id = (select auth.uid()) or public.is_admin((select auth.uid())));

alter policy "lost_items_insert_own"
  on public.lost_items
  with check (user_id = (select auth.uid()));

alter policy "lost_items_update_own_or_admin"
  on public.lost_items
  using (user_id = (select auth.uid()) or public.is_admin((select auth.uid())))
  with check (user_id = (select auth.uid()) or public.is_admin((select auth.uid())));

alter policy "found_items_insert_own"
  on public.found_items
  with check (user_id = (select auth.uid()));

alter policy "found_items_update_own_or_admin"
  on public.found_items
  using (user_id = (select auth.uid()) or public.is_admin((select auth.uid())))
  with check (user_id = (select auth.uid()) or public.is_admin((select auth.uid())));

alter policy "private_details_select_owner_only"
  on public.item_private_details
  using (owner_user_id = (select auth.uid()));

alter policy "private_details_insert_owner_only"
  on public.item_private_details
  with check (owner_user_id = (select auth.uid()));

alter policy "private_details_update_owner_only"
  on public.item_private_details
  using (owner_user_id = (select auth.uid()))
  with check (owner_user_id = (select auth.uid()));

alter policy "private_details_delete_owner_only"
  on public.item_private_details
  using (owner_user_id = (select auth.uid()));

alter policy "matches_select_involved_or_admin"
  on public.matches
  using (
    public.is_admin((select auth.uid()))
    or exists (
      select 1 from public.lost_items li
      where li.id = matches.lost_item_id and li.user_id = (select auth.uid())
    )
    or exists (
      select 1 from public.found_items fi
      where fi.id = matches.found_item_id and fi.user_id = (select auth.uid())
    )
  );

alter policy "matches_update_involved_or_admin"
  on public.matches
  using (
    public.is_admin((select auth.uid()))
    or exists (
      select 1 from public.lost_items li
      where li.id = matches.lost_item_id and li.user_id = (select auth.uid())
    )
    or exists (
      select 1 from public.found_items fi
      where fi.id = matches.found_item_id and fi.user_id = (select auth.uid())
    )
  )
  with check (
    public.is_admin((select auth.uid()))
    or exists (
      select 1 from public.lost_items li
      where li.id = matches.lost_item_id and li.user_id = (select auth.uid())
    )
    or exists (
      select 1 from public.found_items fi
      where fi.id = matches.found_item_id and fi.user_id = (select auth.uid())
    )
  );

alter policy "claims_select_involved_or_admin"
  on public.claims
  using (
    claimant_id = (select auth.uid())
    or finder_id = (select auth.uid())
    or public.is_admin((select auth.uid()))
  );

alter policy "verification_attempts_select_claimant_or_admin"
  on public.verification_attempts
  using (
    claimant_id = (select auth.uid())
    or public.is_admin((select auth.uid()))
  );

alter policy "notifications_select_own"
  on public.notifications
  using (user_id = (select auth.uid()) or public.is_admin((select auth.uid())));

alter policy "notifications_update_own"
  on public.notifications
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

alter policy "recovery_records_select_involved_or_admin"
  on public.recovery_records
  using (
    public.is_admin((select auth.uid()))
    or exists (
      select 1 from public.claims c
      where c.id = recovery_records.claim_id
        and (c.claimant_id = (select auth.uid()) or c.finder_id = (select auth.uid()))
    )
  );

alter policy "agent_logs_select_own_or_admin"
  on public.agent_logs
  using (user_id = (select auth.uid()) or public.is_admin((select auth.uid())));

-- 2. Explicit client deny policy on image_analysis_cache (server Edge Functions use service_role)
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'image_analysis_cache'
      and policyname = 'image_analysis_cache_no_client_access'
  ) then
    create policy "image_analysis_cache_no_client_access"
      on public.image_analysis_cache
      for all
      to anon, authenticated
      using (false)
      with check (false);
  end if;
end;
$$;

-- 3. Covering indexes for unindexed foreign keys
create index if not exists idx_notifications_related_claim_id
  on public.notifications(related_claim_id);

create index if not exists idx_notifications_related_match_id
  on public.notifications(related_match_id);

create index if not exists idx_recovery_records_coordinator_id
  on public.recovery_records(coordinator_id);
