-- Private account-owned playback metadata. Every recording retains its own text/timeline.
create table public.study_listen_companions (
  user_id uuid not null references auth.users on delete cascade,
  collection_id text not null,
  revision integer not null check (revision > 0),
  mutation_id uuid not null,
  companion jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, collection_id),
  check (collection_id ~ '^source-[a-f0-9]{64}$'),
  check (pg_column_size(companion) <= 500000)
);
alter table public.study_listen_companions enable row level security;
revoke all on public.study_listen_companions from public, anon, authenticated;
grant select on public.study_listen_companions to authenticated;
create policy read_own_listen on public.study_listen_companions for select to authenticated using (user_id = auth.uid());

create function public.save_lusolex_listen(collection text, base_revision integer, mutation uuid, data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  owner uuid := auth.uid();
  saved public.study_listen_companions%rowtype;
  track jsonb;
  cue jsonb;
  previous_start bigint;
  previous_end bigint;
  mark_start bigint;
  mark_end bigint;
  line_number bigint;
  line_count integer;
  ids text[] := array[]::text[];
begin
  if owner is null or not exists(select 1 from public.study_source_releases r where r.user_id=owner and r.collection_id=collection) then
    raise exception 'Pack unavailable' using errcode='42501';
  end if;
  if mutation is null or base_revision < 0 or data is null or pg_column_size(data)>500000
    or jsonb_typeof(data->'tracks') is distinct from 'array' or jsonb_array_length(data->'tracks')>20
    or data->>'collectionId' is distinct from collection then raise exception 'Invalid companion'; end if;
  perform pg_advisory_xact_lock(hashtextextended(owner::text || collection, 0));
  select * into saved from public.study_listen_companions where user_id=owner and collection_id=collection;
  if saved.mutation_id=mutation then return saved.companion; end if;
  if coalesce(saved.revision,0)<>base_revision then raise exception 'Listening setup changed on another device' using errcode='40001'; end if;
  for track in select value from jsonb_array_elements(data->'tracks') loop
    if coalesce(track->>'videoId','') !~ '^[A-Za-z0-9_-]{11}$'
      or track->>'videoId'=any(ids)
      or jsonb_typeof(track->'lines') is distinct from 'array'
      or jsonb_typeof(track->'cues') is distinct from 'array'
      or jsonb_array_length(track->'lines')>3000 or jsonb_array_length(track->'cues')>3000
      or coalesce(track->>'offsetMs','') !~ '^-?[0-9]{1,5}$'
      or abs((track->>'offsetMs')::integer)>60000 then raise exception 'Invalid recording'; end if;
    ids:=array_append(ids,track->>'videoId');
    line_count:=jsonb_array_length(track->'lines');
    if exists(select 1 from jsonb_array_elements(track->'lines') l where jsonb_typeof(l) <> 'string' or length(l #>> '{}') not between 1 and 4000) then raise exception 'Invalid lyric line'; end if;
    previous_start:=-1;
    previous_end:=0;
    for cue in select value from jsonb_array_elements(track->'cues') loop
      if coalesce(cue->>'line','') !~ '^[0-9]{1,8}$' or coalesce(cue->>'startMs','') !~ '^[0-9]{1,8}$'
        or (cue ? 'endMs' and coalesce(cue->>'endMs','') !~ '^[0-9]{1,8}$') then raise exception 'Invalid timing'; end if;
      line_number:=(cue->>'line')::bigint;
      mark_start:=(cue->>'startMs')::bigint;
      mark_end:=(cue->>'endMs')::bigint;
      if line_number>=line_count or mark_start<=previous_start or mark_start<previous_end or mark_start>86400000
        or (mark_end is not null and (mark_end<=mark_start or mark_end>86400000)) then raise exception 'Invalid timing'; end if;
      previous_start:=mark_start;
      previous_end:=coalesce(mark_end,mark_start);
    end loop;
  end loop;
  if data->>'active' is not null and not (data->>'active'=any(ids)) then raise exception 'Invalid selected recording'; end if;
  data:=jsonb_set(jsonb_set(data,'{revision}',to_jsonb(base_revision+1)), '{mutationId}',to_jsonb(mutation::text));
  insert into public.study_listen_companions(user_id,collection_id,revision,mutation_id,companion)
  values(owner,collection,base_revision+1,mutation,data)
  on conflict(user_id,collection_id) do update set revision=excluded.revision, mutation_id=excluded.mutation_id, companion=excluded.companion, updated_at=now();
  return data;
end;
$$;
revoke all on function public.save_lusolex_listen(text,integer,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.save_lusolex_listen(text,integer,uuid,jsonb) to authenticated;

create table public.listen_discovery_budget (
  day date not null, user_id uuid not null, calls integer not null check(calls>0), primary key(day,user_id)
);
alter table public.listen_discovery_budget enable row level security;
revoke all on public.listen_discovery_budget from public,anon,authenticated;
create function public.reserve_listen_discovery() returns boolean language plpgsql security definer set search_path='' as $$
declare owner uuid:=auth.uid(); today date:=(now() at time zone 'America/Los_Angeles')::date;
begin
  if owner is null then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended('listen-discovery-budget',0));
  if coalesce((select sum(calls) from public.listen_discovery_budget where day=today),0)>=60
    or coalesce((select calls from public.listen_discovery_budget where day=today and user_id=owner),0)>=10 then return false; end if;
  insert into public.listen_discovery_budget values(today,owner,1) on conflict(day,user_id) do update set calls=public.listen_discovery_budget.calls+1;
  delete from public.listen_discovery_budget where day<today-2;
  return true;
end;
$$;
revoke all on function public.reserve_listen_discovery() from public,anon,authenticated;
grant execute on function public.reserve_listen_discovery() to authenticated;
