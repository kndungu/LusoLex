alter table public.study_pack_releases
  add column if not exists title text check (length(title) between 1 and 200),
  add column if not exists locale text check (locale in ('pt-BR', 'pt-PT')),
  add column if not exists entry_count integer check (entry_count between 1 and 50000);
