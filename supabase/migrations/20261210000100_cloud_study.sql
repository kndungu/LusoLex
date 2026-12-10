begin;

create table public.study_cloud_accounts (
  user_id uuid primary key references auth.users on delete cascade,
  session_version uuid,
  active_session jsonb
);

create table public.study_cloud_events (
  sequence bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  operation_id uuid not null,
  kind text not null check (kind in ('review', 'introduction', 'seed', 'setting', 'selection')),
  item_key text not null,
  payload jsonb not null,
  unique (user_id, operation_id)
);
create index study_cloud_events_pull on public.study_cloud_events (user_id, sequence);
create unique index study_cloud_review_key on public.study_cloud_events (user_id, item_key) where kind = 'review';

alter table public.study_cloud_accounts enable row level security;
alter table public.study_cloud_events enable row level security;
revoke all on public.study_cloud_accounts, public.study_cloud_events from public, anon, authenticated;

-- One writer per account ensures a cursor cannot advance past an uncommitted event.
create function public.sync_lusolex(account_id uuid, after_sequence bigint, pending jsonb, initial_settings jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  op jsonb;
  changes jsonb;
  head public.study_cloud_accounts%rowtype;
begin
  if owner_id is null or owner_id is distinct from account_id then raise insufficient_privilege; end if;
  if after_sequence is null or after_sequence < 0
    or pg_catalog.jsonb_typeof(pending) is distinct from 'array'
    or pg_catalog.jsonb_array_length(pending) > 100
    or pg_catalog.jsonb_typeof(initial_settings) is distinct from 'object'
    or pg_catalog.pg_column_size(initial_settings) > 1024 then
    raise exception 'Invalid sync batch';
  end if;

  insert into public.study_cloud_accounts (user_id) values (owner_id)
    on conflict (user_id) do nothing;
  if found then
    insert into public.study_cloud_events (user_id, operation_id, kind, item_key, payload)
      select owner_id, pg_catalog.gen_random_uuid(), 'setting', key, value
      from pg_catalog.jsonb_each(initial_settings)
      where key in ('dailyNew', 'retention', 'timezone', 'spoilers');
  end if;
  select * into head from public.study_cloud_accounts where user_id = owner_id for update;

  for op in select value from pg_catalog.jsonb_array_elements(pending) loop
    if op->>'id' is null or op->>'key' is null or pg_catalog.length(op->>'key') not between 1 and 150
      or not (op ? 'value') or pg_catalog.pg_column_size(op) > 65536 then
      raise exception 'Invalid sync operation';
    end if;
    if op->>'kind' = 'session' then
      if (op->>'base')::uuid is not distinct from head.session_version then
        head.session_version := (op->>'id')::uuid;
        head.active_session := nullif(op->'value', 'null'::jsonb);
        update public.study_cloud_accounts
          set session_version = head.session_version, active_session = head.active_session
          where user_id = owner_id;
      end if;
    else
      insert into public.study_cloud_events (user_id, operation_id, kind, item_key, payload)
        values (owner_id, (op->>'id')::uuid, op->>'kind', op->>'key', op->'value')
        on conflict do nothing;
    end if;
  end loop;

  select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(page) order by page.sequence), '[]'::jsonb)
    into changes
    from (
      select sequence, kind, item_key as key, payload as value
      from public.study_cloud_events
      where user_id = owner_id and sequence > after_sequence
      order by sequence limit 200
    ) as page;

  return pg_catalog.jsonb_build_object('changes', changes, 'sessionVersion', head.session_version, 'session', head.active_session);
end
$$;
revoke execute on function public.sync_lusolex(uuid, bigint, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sync_lusolex(uuid, bigint, jsonb, jsonb) to authenticated;

create table public.study_pack_releases (
  pack_key text primary key,
  collection_id text not null,
  manifest_hash text not null check (manifest_hash ~ '^[0-9a-f]{64}$'),
  object_path text not null unique,
  is_public boolean not null default false,
  current_release boolean not null default false
);
create unique index study_current_pack on public.study_pack_releases (collection_id) where current_release;

create table public.study_pack_access (
  collection_id text not null,
  user_id uuid not null references auth.users on delete cascade,
  primary key (collection_id, user_id)
);
alter table public.study_pack_releases enable row level security;
alter table public.study_pack_access enable row level security;
revoke all on public.study_pack_releases, public.study_pack_access from public, anon, authenticated;
grant select on public.study_pack_releases, public.study_pack_access to authenticated;

create policy study_own_pack_access on public.study_pack_access
  for select to authenticated using (user_id = (select auth.uid()));
create policy study_read_pack_release on public.study_pack_releases
  for select to authenticated using (is_public or exists (
    select 1 from public.study_pack_access as access
    where access.collection_id = study_pack_releases.collection_id and access.user_id = (select auth.uid())
  ));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lusolex-packs', 'lusolex-packs', false, 50000000, array['application/json'])
on conflict (id) do nothing;

create policy study_download_pack on storage.objects
  for select to authenticated using (
    bucket_id = 'lusolex-packs' and exists (
      select 1 from public.study_pack_releases as release where release.object_path = storage.objects.name
    )
  );

commit;
