-- 0002_rls_and_storage.sql
-- Row Level Security policies, admin helper, and private image storage bucket

create or replace function public.is_admin(check_user_id uuid default auth.uid())
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.user_roles
    where user_id = check_user_id
      and role = 'admin'
  );
$$;

-- Enable RLS on every table
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.lost_items enable row level security;
alter table public.found_items enable row level security;
alter table public.item_private_details enable row level security;
alter table public.matches enable row level security;
alter table public.claims enable row level security;
alter table public.verification_attempts enable row level security;
alter table public.notifications enable row level security;
alter table public.recovery_records enable row level security;
alter table public.agent_logs enable row level security;
alter table public.audit_logs enable row level security;
alter table public.image_analysis_cache enable row level security;

-- profiles: users can read own profile (and admins can read all); contact info for other users is NEVER exposed directly
create policy "profiles_select_own_or_admin"
  on public.profiles for select
  to authenticated
  using (id = auth.uid() or public.is_admin());

create policy "profiles_update_own"
  on public.profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- user_roles: read own role or admin; NO client insert/update/delete allowed
create policy "user_roles_select_own_or_admin"
  on public.user_roles for select
  to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- lost_items: authenticated users can read public fields via views or direct authenticated browse,
-- and insert/update their own lost items (excluding private clues which live in item_private_details)
create policy "lost_items_select_authenticated"
  on public.lost_items for select
  to authenticated
  using (true);

create policy "lost_items_insert_own"
  on public.lost_items for insert
  to authenticated
  with check (user_id = auth.uid());

create policy "lost_items_update_own_or_admin"
  on public.lost_items for update
  to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

-- found_items
create policy "found_items_select_authenticated"
  on public.found_items for select
  to authenticated
  using (true);

create policy "found_items_insert_own"
  on public.found_items for insert
  to authenticated
  with check (user_id = auth.uid());

create policy "found_items_update_own_or_admin"
  on public.found_items for update
  to authenticated
  using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());

-- item_private_details: STRICTLY owner-only (not even admins need raw clue answers on client; Edge Functions use service_role)
create policy "private_details_select_owner_only"
  on public.item_private_details for select
  to authenticated
  using (owner_user_id = auth.uid());

create policy "private_details_insert_owner_only"
  on public.item_private_details for insert
  to authenticated
  with check (owner_user_id = auth.uid());

create policy "private_details_update_owner_only"
  on public.item_private_details for update
  to authenticated
  using (owner_user_id = auth.uid())
  with check (owner_user_id = auth.uid());

create policy "private_details_delete_owner_only"
  on public.item_private_details for delete
  to authenticated
  using (owner_user_id = auth.uid());

-- matches: visible to involved reporters and admins (or authenticated users for their items)
create policy "matches_select_involved_or_admin"
  on public.matches for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.lost_items li
      where li.id = matches.lost_item_id and li.user_id = auth.uid()
    )
    or exists (
      select 1 from public.found_items fi
      where fi.id = matches.found_item_id and fi.user_id = auth.uid()
    )
  );

create policy "matches_update_involved_or_admin"
  on public.matches for update
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.lost_items li
      where li.id = matches.lost_item_id and li.user_id = auth.uid()
    )
    or exists (
      select 1 from public.found_items fi
      where fi.id = matches.found_item_id and fi.user_id = auth.uid()
    )
  )
  with check (
    public.is_admin()
    or exists (
      select 1 from public.lost_items li
      where li.id = matches.lost_item_id and li.user_id = auth.uid()
    )
    or exists (
      select 1 from public.found_items fi
      where fi.id = matches.found_item_id and fi.user_id = auth.uid()
    )
  );

-- claims: visible to claimant, finder, and admin; created/updated via Edge Functions (service_role) or read by involved parties
create policy "claims_select_involved_or_admin"
  on public.claims for select
  to authenticated
  using (
    claimant_id = auth.uid()
    or finder_id = auth.uid()
    or public.is_admin()
  );

-- verification_attempts: visible to claimant (only their results, no expected answers stored) and admin
create policy "verification_attempts_select_claimant_or_admin"
  on public.verification_attempts for select
  to authenticated
  using (
    claimant_id = auth.uid()
    or public.is_admin()
  );

-- notifications: user reads & marks own notifications as read
create policy "notifications_select_own"
  on public.notifications for select
  to authenticated
  using (user_id = auth.uid() or public.is_admin());

create policy "notifications_update_own"
  on public.notifications for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- recovery_records: visible to claim's claimant/finder and admins
create policy "recovery_records_select_involved_or_admin"
  on public.recovery_records for select
  to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.claims c
      where c.id = recovery_records.claim_id
        and (c.claimant_id = auth.uid() or c.finder_id = auth.uid())
    )
  );

-- agent_logs: users see their own logs; admins see all
create policy "agent_logs_select_own_or_admin"
  on public.agent_logs for select
  to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- audit_logs: admin only
create policy "audit_logs_select_admin"
  on public.audit_logs for select
  to authenticated
  using (public.is_admin());

-- image_analysis_cache: server-side Edge Functions only via service_role (no client policy needed)

-- Private storage bucket for uploaded item photos (max 5 MB, JPEG/PNG/WebP)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'item-photos',
  'item-photos',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

-- Storage policies: users upload into their own folder `<uid>/...` and authenticated users can view via signed URLs
create policy "item_photos_insert_own_folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'item-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

create policy "item_photos_select_owner_or_admin"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'item-photos'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_admin()
    )
  );

create policy "item_photos_delete_own_folder"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'item-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
