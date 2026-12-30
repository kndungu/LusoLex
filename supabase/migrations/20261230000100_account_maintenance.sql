begin;

-- Keep the epoch outside the deleted study history. Older clients are epoch zero.
create table public.study_account_epochs (
  user_id uuid primary key references auth.users on delete cascade,
  epoch integer not null check (epoch > 0)
);
alter table public.study_account_epochs enable row level security;
revoke all on public.study_account_epochs from public, anon, authenticated;

create function public.get_lusolex_epoch() returns integer
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise insufficient_privilege; end if;
  return coalesce((select epoch from public.study_account_epochs where user_id=auth.uid()),0);
end $$;

create function public.require_lusolex_epoch() returns void
language plpgsql security definer set search_path = '' as $$
declare
  owner_id uuid := auth.uid();
  supplied text;
begin
  if owner_id is null then raise insufficient_privilege; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(owner_id::text,0));
  supplied := coalesce(substring(nullif(current_setting('request.headers',true),'')::jsonb->>'x-client-info' from '^lusolex-epoch-([0-9]+)$'),'0');
  if supplied is distinct from public.get_lusolex_epoch()::text then
    raise exception 'LusoLex account was reset; reload before syncing' using errcode='42501';
  end if;
end $$;

-- Existing signatures remain compatible until an account explicitly resets.
alter function public.sync_lusolex(uuid,bigint,jsonb,jsonb) rename to sync_lusolex_internal;
alter function public.sync_lusolex_v2(uuid,bigint,jsonb,jsonb) rename to sync_lusolex_v2_internal;
alter function public.save_lusolex_source_pack(text,text,text,text,jsonb,jsonb) rename to save_lusolex_source_pack_internal;
alter function public.save_lusolex_listen(text,integer,uuid,jsonb) rename to save_lusolex_listen_internal;

revoke all on function public.sync_lusolex_internal(uuid,bigint,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.sync_lusolex_v2_internal(uuid,bigint,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.save_lusolex_source_pack_internal(text,text,text,text,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.save_lusolex_listen_internal(text,integer,uuid,jsonb) from public,anon,authenticated;

create function public.sync_lusolex(account_id uuid,after_sequence bigint,pending jsonb,initial_settings jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform public.require_lusolex_epoch();
  return public.sync_lusolex_internal(account_id,after_sequence,pending,initial_settings);
end $$;
create function public.sync_lusolex_v2(account_id uuid,after_sequence bigint,pending jsonb,initial_settings jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform public.require_lusolex_epoch();
  return public.sync_lusolex_v2_internal(account_id,after_sequence,pending,initial_settings);
end $$;
create function public.save_lusolex_source_pack(source_key text,pack_id text,pack_title text,pack_locale text,document jsonb,card_selection jsonb) returns text
language plpgsql security definer set search_path='' as $$
begin
  perform public.require_lusolex_epoch();
  return public.save_lusolex_source_pack_internal(source_key,pack_id,pack_title,pack_locale,document,card_selection);
end $$;
create function public.save_lusolex_listen(collection text,base_revision integer,mutation uuid,data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform public.require_lusolex_epoch();
  return public.save_lusolex_listen_internal(collection,base_revision,mutation,data);
end $$;

create function public.reset_lusolex_account(confirmation text) returns integer
language plpgsql security definer set search_path='' as $$
declare
  owner_id uuid := auth.uid();
  next_epoch integer;
begin
  if confirmation is distinct from 'RESET ACCOUNT' then raise exception 'Confirmation required'; end if;
  perform public.require_lusolex_epoch();
  delete from public.study_listen_companions where user_id=owner_id;
  delete from public.study_source_documents where user_id=owner_id;
  delete from public.study_collection_sessions where user_id=owner_id;
  delete from public.study_cloud_events where user_id=owner_id;
  delete from public.study_cloud_accounts where user_id=owner_id;
  insert into public.study_account_epochs(user_id,epoch) values(owner_id,1)
  on conflict(user_id) do update set epoch=public.study_account_epochs.epoch+1
  returning epoch into next_epoch;
  return next_epoch;
end $$;

revoke all on function public.require_lusolex_epoch() from public,anon,authenticated;
revoke all on function public.get_lusolex_epoch() from public,anon,authenticated;
revoke all on function public.reset_lusolex_account(text) from public,anon,authenticated;
revoke all on function public.sync_lusolex(uuid,bigint,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.sync_lusolex_v2(uuid,bigint,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.save_lusolex_source_pack(text,text,text,text,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.save_lusolex_listen(text,integer,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.get_lusolex_epoch(), public.reset_lusolex_account(text),
  public.sync_lusolex(uuid,bigint,jsonb,jsonb), public.sync_lusolex_v2(uuid,bigint,jsonb,jsonb),
  public.save_lusolex_source_pack(text,text,text,text,jsonb,jsonb), public.save_lusolex_listen(text,integer,uuid,jsonb)
to authenticated;

commit;
