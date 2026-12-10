import { stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { verifyBundle } from '../src/pack.ts';
import { readJson } from './pack-io.mjs';

const quote = (value) => "'" + value.replaceAll("'", "''") + "'";

async function main() {
  const { values } = parseArgs({ options: {
    pack: { type: 'string' }, learner: { type: 'string' },
  } });
  if (!values.pack || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(values.learner ?? '')) {
    throw new Error('Usage: node tools/cloud-pack.mjs --pack FILE --learner AUTH_USER_UUID');
  }
  if ((await stat(values.pack)).size > 50_000_000) throw new Error('This release exceeds the 50 MB cloud object limit');
  const { pack } = await verifyBundle(await readJson(values.pack));
  if (pack.kind === 'draft') throw new Error('Publish a reviewed pack release');
  const path = `${pack.id}/${pack.version}-${pack.manifestHash}.json`;
  const collection = quote(pack.id);
  const key = quote(pack.key);
  const hash = quote(pack.manifestHash);
  const object = quote(path);
  const learner = quote(values.learner);
  console.log(`-- Upload the verified JSON file to lusolex-packs/${path} before running this SQL.
begin;
select pg_advisory_xact_lock(hashtextextended(${collection}, 0));
do $$
begin
  if not exists (select 1 from storage.objects where bucket_id = 'lusolex-packs' and name = ${object}) then
    raise exception 'The verified pack object is not in Storage';
  end if;
  if exists (select 1 from public.study_pack_releases where pack_key = ${key}
      and (manifest_hash <> ${hash} or object_path <> ${object} or is_public)) then
    raise exception 'That release already has a different identity or scope';
  end if;
end
$$;
insert into public.study_pack_releases (pack_key, collection_id, manifest_hash, object_path, title, locale, entry_count)
  values (${key}, ${collection}, ${hash}, ${object}, ${quote(pack.title)}, ${quote(pack.locale)}, ${pack.entries.length})
  on conflict (pack_key) do update set title=excluded.title, locale=excluded.locale, entry_count=excluded.entry_count;
insert into public.study_pack_access (collection_id, user_id)
  values (${collection}, ${learner}) on conflict do nothing;
do $$
begin
  if not exists (
    select 1 from public.study_pack_releases where collection_id = ${collection} and current_release
      and string_to_array(split_part(pack_key, '@', 2), '.')::numeric[]
        > string_to_array(${quote(pack.version)}, '.')::numeric[]
  ) then
    update public.study_pack_releases set current_release = false where collection_id = ${collection} and current_release;
    update public.study_pack_releases set current_release = true where pack_key = ${key};
  end if;
end
$$;
commit;`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
