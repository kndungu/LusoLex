begin;

alter table public.study_cloud_accounts
  add column if not exists collection_sessions_migrated boolean not null default false;

create table if not exists public.study_collection_sessions (
  user_id uuid not null references auth.users on delete cascade,
  collection_id text not null,
  version uuid not null,
  session jsonb,
  primary key (user_id, collection_id)
);
alter table public.study_collection_sessions enable row level security;
revoke all on public.study_collection_sessions from public, anon, authenticated;

create or replace function public.sync_lusolex_v2(
  account_id uuid, after_sequence bigint, pending jsonb, initial_settings jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  op jsonb;
  item_key text;
  previous_version uuid;
  active jsonb;
  page jsonb;
  head public.study_cloud_accounts%rowtype;
begin
  if owner_id is null or owner_id is distinct from account_id then raise insufficient_privilege; end if;
  if pg_catalog.jsonb_typeof(pending) is distinct from 'array' or pg_catalog.jsonb_array_length(pending) > 100 then
    raise exception 'Invalid sync batch';
  end if;

  -- Reuse the legacy history rules and hold the same per-account lock until commit.
  page := public.sync_lusolex(account_id, after_sequence, (
    select coalesce(pg_catalog.jsonb_agg(item order by position), '[]'::jsonb)
    from pg_catalog.jsonb_array_elements(pending) with ordinality as items(item, position)
    where item->>'kind' is distinct from 'pack-session'
  ), initial_settings);

  select * into head from public.study_cloud_accounts where user_id = owner_id;
  if not head.collection_sessions_migrated then
    item_key := pg_catalog.split_part(head.active_session->>'packKey', '@', 1);
    if head.session_version is not null and item_key ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$' then
      insert into public.study_collection_sessions (user_id, collection_id, version, session)
      values (owner_id, item_key, head.session_version,
        pg_catalog.jsonb_set(head.active_session, '{id}', pg_catalog.to_jsonb(item_key)))
      on conflict do nothing;
    end if;
    update public.study_cloud_accounts set collection_sessions_migrated = true where user_id = owner_id;
  end if;

  for op in select value from pg_catalog.jsonb_array_elements(pending) where value->>'kind' = 'pack-session' loop
    item_key := op->>'key';
    active := nullif(op->'value', 'null'::jsonb);
    if op->>'id' is null or item_key is null or item_key !~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,99}$'
      or not (op ? 'value') or pg_catalog.pg_column_size(op) > 65536
      or (active is not null and (pg_catalog.jsonb_typeof(active) <> 'object'
        or active->>'id' is distinct from item_key
        or pg_catalog.split_part(active->>'packKey', '@', 1) is distinct from item_key)) then
      raise exception 'Invalid collection session';
    end if;
    select version into previous_version from public.study_collection_sessions
      where user_id = owner_id and collection_id = item_key;
    if (op->>'base')::uuid is not distinct from previous_version then
      insert into public.study_collection_sessions (user_id, collection_id, version, session)
        values (owner_id, item_key, (op->>'id')::uuid, active)
        on conflict (user_id, collection_id) do update set version = excluded.version, session = excluded.session;
    end if;
  end loop;

  return pg_catalog.jsonb_build_object('changes', page->'changes', 'sessions', (
    select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'collection', collection_id, 'version', version, 'session', session
    ) order by collection_id), '[]'::jsonb)
    from public.study_collection_sessions where user_id = owner_id
  ));
end
$$;

revoke execute on function public.sync_lusolex_v2(uuid, bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sync_lusolex_v2(uuid, bigint, jsonb, jsonb) to authenticated;

commit;
