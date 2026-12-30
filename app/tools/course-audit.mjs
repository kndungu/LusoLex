import {expandSelection,selections} from '../src/course-expansion.ts';
const seen=new Set();
for(const {id} of selections){
  const {entries,pending}=await expandSelection(id);
  for(const entry of entries) seen.add(entry.id);
  console.log(id, entries.length+' / '+(entries.length+pending.length));
  for(const {sense,missing} of pending) console.log('  ',sense,missing.join(', '));
}
console.log('Distinct ready senses',seen.size);
