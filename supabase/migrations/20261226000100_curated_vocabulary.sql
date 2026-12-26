-- Curated teaching materials are maintained by release publishers. Older clients
-- can still read every pinned version, but cannot expand the list by tokenizing examples.
begin;
create or replace function public.guard_lusolex_curated_vocabulary()
returns trigger language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and exists (
    select 1 from public.study_source_releases r
    join public.study_source_documents d using (user_id,source_id)
    where r.user_id = new.user_id and r.collection_id = new.collection_id
      and (d.source->>'vocabularyMode' = 'curated'
        or d.source->>'extractor' like 'Original vocabulary study examples%'
        or d.source->>'cover' in ('vitoria-sc','sporting-chant','sporting-march'))
  ) then
    raise exception 'This collection has a curated word list.';
  end if;
  return new;
end
$$;
revoke all on function public.guard_lusolex_curated_vocabulary() from public, anon, authenticated;
create or replace trigger guard_lusolex_curated_vocabulary before insert on public.study_source_releases
for each row execute function public.guard_lusolex_curated_vocabulary();
commit;
