-- 0007_pgvector_trgm_campus_and_trace.sql
-- Additive upgrade: pgvector image embeddings, pg_trgm search/candidate retrieval,
-- campus scoping, case_trace_id telemetry, and scalable candidate RPC.

create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;

-- 1. Campus scoping & vector embeddings on item tables and cache
alter table public.lost_items
  add column if not exists campus_id text not null default 'main-campus',
  add column if not exists image_embedding extensions.vector(768),
  add column if not exists embedding_model text;

alter table public.found_items
  add column if not exists campus_id text not null default 'main-campus',
  add column if not exists image_embedding extensions.vector(768),
  add column if not exists embedding_model text;

alter table public.image_analysis_cache
  add column if not exists image_embedding extensions.vector(768),
  add column if not exists embedding_model text;

alter table public.matches
  add column if not exists campus_id text not null default 'main-campus',
  add column if not exists case_trace_id uuid,
  add column if not exists clarification jsonb;

alter table public.claims
  add column if not exists case_trace_id uuid;

alter table public.agent_logs
  add column if not exists case_trace_id uuid;

-- 2. Indexes for campus filtering, pgvector cosine similarity, pg_trgm search, and trace timelines
create index if not exists idx_lost_items_campus_demo_status
  on public.lost_items(campus_id, is_demo, status, created_at desc);

create index if not exists idx_found_items_campus_demo_status
  on public.found_items(campus_id, is_demo, status, created_at desc);

create index if not exists idx_lost_items_embedding_hnsw
  on public.lost_items using hnsw (image_embedding extensions.vector_cosine_ops);

create index if not exists idx_found_items_embedding_hnsw
  on public.found_items using hnsw (image_embedding extensions.vector_cosine_ops);

create index if not exists idx_lost_items_search_trgm
  on public.lost_items using gin ((title || ' ' || description || ' ' || location) extensions.gin_trgm_ops);

create index if not exists idx_found_items_search_trgm
  on public.found_items using gin ((title || ' ' || description || ' ' || location) extensions.gin_trgm_ops);

create index if not exists idx_agent_logs_case_trace_id
  on public.agent_logs(case_trace_id, created_at asc);

-- 3. Protect new embedding columns from non-admin direct PostgREST mutation
create or replace function public.protect_item_system_columns()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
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
     or new.image_embedding is distinct from old.image_embedding
     or new.embedding_model is distinct from old.embedding_model
     or new.is_demo is distinct from old.is_demo then
    raise exception 'Forbidden: system-managed columns (status, ai_analysis, ai_confidence, image_sha256, image_embedding, embedding_model, is_demo, user_id) can only be updated by server Edge Functions or administrators.';
  end if;

  return new;
end;
$$;

revoke execute on function public.protect_item_system_columns() from public, anon, authenticated;

-- 4. Expose campus_id (not embeddings or user_id) at end of public views & anon column grants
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
  updated_at,
  campus_id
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
  updated_at,
  campus_id
from public.found_items;

grant select (
  id, campus_id, title, description, category, location, lost_at,
  image_path, ai_analysis, ai_confidence, status, is_demo, created_at, updated_at
) on public.lost_items to anon;

grant select (
  id, campus_id, title, description, category, location, found_at,
  image_path, ai_analysis, ai_confidence, status, is_demo, created_at, updated_at
) on public.found_items to anon;

grant select on public.public_lost_items to anon, authenticated;
grant select on public.public_found_items to anon, authenticated;

-- 5. Scalable Postgres counterpart retrieval RPC (replaces .limit(100) naive cap)
-- Restricted strictly to service_role Edge Functions.
create or replace function public.find_candidate_counterparts(
  p_report_type text,
  p_is_demo boolean,
  p_exclude_user_id uuid,
  p_campus_id text default 'main-campus',
  p_event_at timestamptz default now(),
  p_category text default null,
  p_search_text text default '',
  p_query_embedding extensions.vector(768) default null,
  p_limit integer default 200
)
returns table (
  id uuid,
  user_id uuid,
  campus_id text,
  title text,
  description text,
  category text,
  location text,
  event_at timestamptz,
  ai_analysis jsonb,
  is_demo boolean,
  vector_similarity double precision,
  text_similarity double precision
)
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_safe_limit integer := greatest(1, least(coalesce(p_limit, 200), 500));
  v_campus text := coalesce(nullif(trim(p_campus_id), ''), 'main-campus');
  v_search text := coalesce(nullif(trim(p_search_text), ''), '');
begin
  if p_report_type = 'lost' then
    return query
    select
      fi.id,
      fi.user_id,
      fi.campus_id,
      fi.title,
      fi.description,
      fi.category,
      fi.location,
      fi.found_at as event_at,
      fi.ai_analysis,
      fi.is_demo,
      case
        when p_query_embedding is not null and fi.image_embedding is not null
          then greatest(0.0::double precision, least(1.0::double precision, (1.0 - (fi.image_embedding <=> p_query_embedding))::double precision))
        else null::double precision
      end as vector_similarity,
      case
        when v_search <> ''
          then extensions.similarity(fi.title || ' ' || fi.description || ' ' || fi.location, v_search)::double precision
        else 0.0::double precision
      end as text_similarity
    from public.found_items fi
    where fi.is_demo = p_is_demo
      and fi.status in ('open', 'matched')
      and fi.user_id <> p_exclude_user_id
      and fi.campus_id = v_campus
    order by
      (
        case when p_query_embedding is not null and fi.image_embedding is not null
          then greatest(0.0, 1.0 - (fi.image_embedding <=> p_query_embedding)) * 3.0
          else 0.0
        end
        + case when p_category is not null and lower(fi.category) = lower(p_category) then 1.5 else 0.0 end
        + case when v_search <> '' then extensions.similarity(fi.title || ' ' || fi.description || ' ' || fi.location, v_search) else 0.0 end
        + case when abs(extract(epoch from (fi.found_at - p_event_at))) <= 1209600 then 0.5 else 0.0 end
      ) desc,
      fi.created_at desc
    limit v_safe_limit;
  else
    return query
    select
      li.id,
      li.user_id,
      li.campus_id,
      li.title,
      li.description,
      li.category,
      li.location,
      li.lost_at as event_at,
      li.ai_analysis,
      li.is_demo,
      case
        when p_query_embedding is not null and li.image_embedding is not null
          then greatest(0.0::double precision, least(1.0::double precision, (1.0 - (li.image_embedding <=> p_query_embedding))::double precision))
        else null::double precision
      end as vector_similarity,
      case
        when v_search <> ''
          then extensions.similarity(li.title || ' ' || li.description || ' ' || li.location, v_search)::double precision
        else 0.0::double precision
      end as text_similarity
    from public.lost_items li
    where li.is_demo = p_is_demo
      and li.status in ('open', 'matched')
      and li.user_id <> p_exclude_user_id
      and li.campus_id = v_campus
    order by
      (
        case when p_query_embedding is not null and li.image_embedding is not null
          then greatest(0.0, 1.0 - (li.image_embedding <=> p_query_embedding)) * 3.0
          else 0.0
        end
        + case when p_category is not null and lower(li.category) = lower(p_category) then 1.5 else 0.0 end
        + case when v_search <> '' then extensions.similarity(li.title || ' ' || li.description || ' ' || li.location, v_search) else 0.0 end
        + case when abs(extract(epoch from (li.lost_at - p_event_at))) <= 1209600 then 0.5 else 0.0 end
      ) desc,
      li.created_at desc
    limit v_safe_limit;
  end if;
end;
$$;

revoke execute on function public.find_candidate_counterparts(text, boolean, uuid, text, timestamptz, text, text, extensions.vector, integer) from public, anon, authenticated;
grant execute on function public.find_candidate_counterparts(text, boolean, uuid, text, timestamptz, text, text, extensions.vector, integer) to service_role;
