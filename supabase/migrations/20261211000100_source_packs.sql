begin;

-- The canonical lexicon is assembled from catalog releases explicitly pinned here.
create table public.study_lexicon_sources (
  pack_key text primary key references public.study_pack_releases on delete restrict,
  priority integer not null unique
);
alter table public.study_lexicon_sources enable row level security;
revoke all on public.study_lexicon_sources from public, anon, authenticated;
grant select on public.study_lexicon_sources to authenticated;
create policy study_read_lexicon_sources on public.study_lexicon_sources for select to authenticated
  using (exists (select 1 from public.study_pack_releases r where r.pack_key = study_lexicon_sources.pack_key));
insert into public.study_lexicon_sources (pack_key, priority)
select pack_key, 10 from public.study_pack_releases where pack_key = 'cidade-de-deus-2002@0.3.0';

create table public.study_source_documents (
  user_id uuid not null references auth.users on delete cascade,
  source_id text not null,
  source jsonb not null,
  primary key (user_id, source_id)
);
create table public.study_source_releases (
  user_id uuid not null references auth.users on delete cascade,
  collection_id text not null,
  version integer not null check (version > 0),
  pack_key text generated always as (collection_id || '@1.0.' || (version - 1)::text) stored,
  source_id text not null,
  title text not null,
  locale text not null check (locale in ('pt-BR', 'pt-PT')),
  entry_count integer not null check (entry_count between 1 and 250),
  definition jsonb not null,
  current_release boolean not null default false,
  primary key (user_id, collection_id, version),
  foreign key (user_id, source_id) references public.study_source_documents on delete cascade,
  unique (user_id, pack_key)
);
create unique index study_source_current on public.study_source_releases (user_id, collection_id) where current_release;
alter table public.study_source_documents enable row level security;
alter table public.study_source_releases enable row level security;
revoke all on public.study_source_documents, public.study_source_releases from public, anon, authenticated;
grant select on public.study_source_documents, public.study_source_releases to authenticated;
create policy study_read_own_source on public.study_source_documents for select to authenticated
  using (user_id = (select auth.uid()));
create policy study_read_own_source_release on public.study_source_releases for select to authenticated
  using (user_id = (select auth.uid()));

create function public.save_lusolex_source_pack(
  source_key text, pack_id text, pack_title text, pack_locale text, document jsonb, card_selection jsonb
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
  release_version integer;
  release_key text;
  card_count integer;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  if source_key is null or source_key !~ '^[a-f0-9]{64}$'
    or pack_id is null or pack_id !~ '^source-[a-f0-9]{64}$'
    or pack_title is null or pg_catalog.length(pg_catalog.btrim(pack_title)) not between 1 and 200
    or pack_locale is null or pack_locale not in ('pt-BR', 'pt-PT')
    or pg_catalog.jsonb_typeof(document) is distinct from 'object'
    or pg_catalog.octet_length(document::text) > 512000
    or pg_catalog.jsonb_typeof(card_selection) is distinct from 'array'
    or pg_catalog.octet_length(card_selection::text) > 512000 then
    raise exception 'Invalid source pack';
  end if;
  card_count := pg_catalog.jsonb_array_length(card_selection);
  if card_count not between 1 and 250 then raise exception 'Choose between 1 and 250 entries'; end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text, 0));
  insert into public.study_source_documents (user_id, source_id, source) values (owner_id, source_key, document)
    on conflict do nothing;
  if not exists (select 1 from public.study_source_documents d where d.user_id=owner_id
    and d.source_id=source_key and d.source=document) then raise exception 'That source already has different contents'; end if;
  select r.pack_key into release_key from public.study_source_releases r
    where r.user_id=owner_id and r.collection_id=pack_id and r.source_id=source_key
      and r.title=pack_title and r.locale=pack_locale and r.definition=card_selection;
  if found then return release_key; end if;
  if (select count(*) from public.study_source_releases r where r.user_id=owner_id) >= 500 then
    raise exception 'The account has reached the source release limit';
  end if;
  select coalesce(max(r.version),0)+1 into release_version from public.study_source_releases r
    where r.user_id=owner_id and r.collection_id=pack_id;
  update public.study_source_releases r set current_release=false
    where r.user_id=owner_id and r.collection_id=pack_id and r.current_release;
  insert into public.study_source_releases (user_id, collection_id, version, source_id, title, locale, entry_count, definition, current_release)
    values (owner_id, pack_id, release_version, source_key, pack_title, pack_locale, card_count, card_selection, true)
    returning pack_key into release_key;
  return release_key;
end
$$;
revoke execute on function public.save_lusolex_source_pack(text,text,text,text,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.save_lusolex_source_pack(text,text,text,text,jsonb,jsonb) to authenticated;

commit;
