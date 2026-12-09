-- Fix protect_item_system_columns() as SECURITY INVOKER so `current_user` and
-- `current_setting('role', true)` reflect the actual caller role ('authenticated',
-- 'anon', or 'service_role' for both legacy JWT and modern sb_secret_ keys) rather
-- than always becoming 'postgres' under SECURITY DEFINER.

create or replace function public.protect_item_system_columns()
returns trigger
language plpgsql
security invoker
set search_path = public, extensions
as $$
declare
  v_claims_raw text := nullif(current_setting('request.jwt.claims', true), '');
  v_jwt_role text := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    case when v_claims_raw is not null then nullif(v_claims_raw::jsonb ->> 'role', '') else null end,
    nullif(current_setting('role', true), ''),
    ''
  );
begin
  if current_user in ('service_role', 'postgres', 'supabase_admin')
     or v_jwt_role = 'service_role'
     or public.is_admin(auth.uid()) then
    return new;
  end if;

  if new.user_id is distinct from old.user_id
     or new.status is distinct from old.status
     or new.ai_analysis is distinct from old.ai_analysis
     or new.ai_confidence is distinct from old.ai_confidence
     or new.image_sha256 is distinct from old.image_sha256
     or new.image_embedding is distinct from old.image_embedding
     or new.embedding_model is distinct from old.embedding_model
     or new.is_demo is distinct from old.is_demo then
    raise exception 'Forbidden: system-managed columns (status, ai_analysis, ai_confidence, image_sha256, image_embedding, embedding_model, is_demo, user_id) can only be updated by server Edge Functions or administrators.';
  end if;

  return new;
end;
$$;
