begin;

alter table public.study_source_releases add column if not exists cover text;

-- Catalog art is copied from the owning source document, without exposing its contents.
create or replace function public.set_lusolex_source_cover()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select source->>'cover' into new.cover
  from public.study_source_documents
  where user_id = new.user_id and source_id = new.source_id;
  if new.cover is null then
    select cover into new.cover
    from public.study_source_releases
    where user_id = new.user_id and collection_id = new.collection_id and cover is not null
    order by version desc limit 1;
  end if;
  return new;
end
$$;

revoke all on function public.set_lusolex_source_cover() from public, anon, authenticated;

drop trigger if exists set_lusolex_source_cover on public.study_source_releases;
create trigger set_lusolex_source_cover
before insert or update of source_id on public.study_source_releases
for each row execute function public.set_lusolex_source_cover();

update public.study_source_releases as release
set cover = document.source->>'cover'
from public.study_source_documents as document
where release.user_id=document.user_id and release.source_id=document.source_id
  and document.source ? 'cover'
  and release.cover is distinct from document.source->>'cover';

commit;
