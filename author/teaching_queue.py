"""Select public teaching material candidates from approved local collections.

Private learner history is optional and is never copied into the output.
"""
import argparse
import base64
import json
from collections import Counter
from pathlib import Path


def entries(path):
    document = json.loads(path.read_text())
    if 'payload' in document:
        item = next(item for item in document['payload'] if item['path'].endswith('entries.json'))
        return json.loads(base64.b64decode(item['base64']))
    return [item.get('entry', item) for item in document['entries']]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('packs', nargs='+', type=Path)
    parser.add_argument('--history', type=Path, help='Optional private LusoLex backup')
    parser.add_argument('--limit', type=int, default=20)
    parser.add_argument('--audit', type=Path, action='append', default=[], help='Private audit-learning JSON; select incomplete enrichment even when a profile already exists')
    args = parser.parse_args()
    known = json.loads(Path('media/teaching-profiles.json').read_text())['entries']
    misses = Counter()
    if args.history:
        for review in json.loads(args.history.read_text())['reviews']:
            if review['result'] != 'correct' and not review.get('selfAssessed'):
                misses[review['entryId']] += 1
    audited = {}
    for path in args.audit:
        for collection in json.loads(path.read_text()):
            for row in collection['enhancements']:
                priority = (collection['total'], -row['frequency'])
                previous = audited.get(row['id'])
                if previous is None or priority < previous[0]:
                    audited[row['id']] = (priority, row['needs'])
    collections = sorted([entries(path) for path in args.packs], key=len)
    candidates = {}
    for collection in collections:
        for entry in collection:
            if (entry['id'] in audited if args.audit else entry['id'] not in known) and entry.get('pos', '').lower() != 'unreviewed':
                candidates.setdefault(entry['id'], (len(collection), entry))
    selected = sorted(candidates.values(), key=lambda item: (-misses[item[1]['id']], *(audited[item[1]['id']][0] if args.audit else (item[0], -item[1].get('frequency', 0))), item[1]['id']))[:args.limit]
    print(json.dumps([{**{key: entry[key] for key in ('id', 'lemma', 'gloss', 'pos', 'locale')},
                       **({'needs': audited[entry['id']][1]} if args.audit else {})} for _, entry in selected], ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
