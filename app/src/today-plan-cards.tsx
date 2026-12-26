import { Fragment, useState, type ReactNode } from 'react';
import { ChevronDown, Plus, RotateCcw } from 'lucide-react';
import type { Entry, Pack } from './pack';
import { type dailyPlan, type Skill, skillLabels } from './study';

const number = new Intl.NumberFormat('en');
const pageSize = 20;
type Preview = 'review' | 'new';

type Plan = Omit<ReturnType<typeof dailyPlan>, 'due'> & { due: (ReturnType<typeof dailyPlan>['due'][number] & { pack?: Pack })[] };

export function TodayPlanCards({ pack, plan, global = false, reviewPacks = 0, actions }: { actions?: Record<Preview, {detail:string;button:ReactNode}>; pack?: Pack; plan: Plan; global?: boolean; reviewPacks?: number }) {
  const [preview, setPreview] = useState<Preview>();
  const [limit, setLimit] = useState(pageSize);
  const review = preview === 'review';
  const reviewWords = new Map<string, { entry: Entry; skills: Skill[]; sourcePack?: Pack; titles: Set<string> }>();
  if (review) {
    for (const { entry, skill, pack: sourcePack } of plan.due) {
      const row = reviewWords.get(entry.id);
      if (row) { row.skills.push(skill); if (sourcePack) row.titles.add(sourcePack.title); }
      else reviewWords.set(entry.id, { entry, skills: [skill], sourcePack: sourcePack ?? pack, titles: new Set(sourcePack ? [sourcePack.title] : []) });
    }
  }
  const words = review ? [...reviewWords.values()] :
    preview === 'new' ? plan.next.map((entry) => ({ entry, skills: [], sourcePack: pack, titles: new Set<string>() })) : [];
  const cards = [
    { id: 'review', title: 'Due for review', detail: global ? `${reviewPacks} ${reviewPacks === 1 ? 'collection' : 'collections'} · review prompts` : 'Spaced repetition', count: plan.due.length, Icon: RotateCcw },
    { id: 'new', title: 'New words', detail: global ? pack?.title ?? 'Choose a focus' : 'Available today', count: plan.next.length, Icon: Plus },
  ] as const;

  const expanded = (
    <section id="today-plan-preview" className="panel plan-preview" aria-labelledby="today-preview-title" hidden={!preview}>
      {preview && <>
        <h3 id="today-preview-title">{review ? 'Review preview' : 'New word preview'}</h3>
        {words.length > 0 ? <ol className="plan-vocabulary">
          {words.slice(0, limit).map(({ entry, skills, sourcePack, titles }) => {
            const source = sourcePack?.sourceContexts?.[entry.id];
            const termLocale = source ? sourcePack?.locale : entry.locale;
            return <li key={entry.id}>
              <div><strong lang={termLocale}>{source ? source.text.slice(source.start, source.end) : entry.lemma}</strong>
                <span>{entry.gloss}</span></div>
              {source ? <p lang={sourcePack?.locale}>{source.text}</p> : entry.example && <p
                lang={sourcePack?.sourceAudioLocales?.[entry.id] ?? entry.locale}>{entry.example.sentence}
                <small className="muted">{entry.example.translation}</small>
              </p>}
              {skills.length > 0 && <small className="muted">{skills.map((skill) => skillLabels[skill]).join(' · ')}</small>}
              {global && titles.size > 0 && <small className="muted">{[...titles].join(' · ')}</small>}
            </li>;
          })}
        </ol> : <p className="muted">{review ? (global ? 'No reviews due across your downloaded packs.' : 'No reviews due in this pack.') : 'No new words scheduled for today.'}</p>}
        {words.length > limit && <button className="button secondary compact" type="button"
          onClick={() => setLimit(limit + pageSize)}>Show more words</button>}
      </>}
    </section>
  );
  return <div className={actions ? 'agenda-list' : 'plan-grid'}>
    {(actions ? [...cards].reverse() : cards).map(({id,title,detail,count,Icon}) => <Fragment key={id}>
      <div className={actions ? 'agenda-extra' : 'plan-item'}>
        <button type="button" className={actions ? 'agenda-preview' : 'panel plan-row'}
          aria-expanded={preview === id} aria-controls={preview === id ? 'today-plan-preview' : undefined}
          onClick={() => {setPreview(preview === id ? undefined : id);setLimit(pageSize);}}>
          <span className={actions ? 'agenda-icon' : id === 'new' ? 'section-icon warm-icon' : 'section-icon'}><Icon size={19}/></span>
          <span><strong>{title}{actions && <b> {number.format(count)}</b>}</strong><small>{actions?.[id].detail ?? detail}</small></span>
          <span className="plan-row-count">{!actions && <b>{number.format(count)}</b>}<ChevronDown size={15} aria-hidden="true"/></span>
        </button>
        {actions?.[id].button}
      </div>
      {preview === id && expanded}
    </Fragment>)}
  </div>;
}
