# Agent operating contract — Cidade de Deus / LusoLex

Read `PLAN.md` in full at first launch. On subsequent launches read `state/checkpoint.json`, `state/tasks.json`, `state/decisions.md`, `state/journal.jsonl` (last 20 events), then only the relevant plan section and changed files. The repository, not the chat, is the source of truth. This is a personal-use project; do not build commercial features. The supplied reference documents describe prior proposed architecture, not proof of an implemented app.

## Non-negotiable rules
- Work in dependency order, one bounded task at a time. Never mark a task done until its acceptance checks have actually run and evidence is on disk. A blocked task is not a completed task.
- Preserve existing IDs and learning history; inspect real source and app before making changes. No destructive migration, secret disclosure, unapproved paid API calls, unauthorized downloads, or unapproved public publishing. Use a user-provided or legitimately accessible Portuguese subtitle source. Keep copyrighted subtitle text private; release derived lexical facts and original examples, not dialogue sequences or full subtitles. Never invent film frequencies or timestamps.
- Default to Brazilian Portuguese film comprehension with European Portuguese comparison/production support; preserve slang and register. Distinguish machine-generated, verified, and missing pronunciations. No fabricated approvals, audio, image files, rights, or sources.
- Individual text-free anime/manga assets, warm cinematic lighting, crisp linework. Do not silently crop sheets or upscale low-resolution pilots into production masters. Reuse existing assets only after semantic and technical approval.
- Before each task: record intent, inputs/hashes, acceptance commands, and task status. After each atomic unit: persist outputs, checksums, job state, and journal. Before ending: update checkpoint, list exact next command, blockers and tests. Do not rely on conversation memory. If interrupted mid-task, reconcile actual files and provider job IDs before retrying. Never re-submit ambiguous paid jobs automatically.
- Use `python tools/check_state.py` to check the initial handoff ledger; extend it with actual task-specific validation as implementation progresses. It is not a content validator.
- Ask only for genuine blockers (missing authorized subtitle, credentials, rights, budget, or human approval). Work on independent unblocked tasks meanwhile. Do not simulate completion. Keep all credentials in environment variables, never logs or Git.

## On-demand media generation

When the user says **“Generate today’s media”**, run the [chat workflow](docs/daily-media.md#generate-from-chat) end to end. Default to ten image jobs and twenty audio jobs per Europe/Lisbon calendar date. Prioritise source collections by ascending entry count, completing applicable vocabulary media in the smallest before moving to the next. Reuse shared sense assets across collections. Register newly prepared source collections in the visual plan, then run `python3 -m author.source_media reserve` before the film workbench. Resume an existing reservation and generate only its unfinished candidates. The request authorizes generation through the available built-in image tool and local Piper, and a commit and push of cleared daily files and progress to `kndungu/LusoLex`. The catalog and full-pack gates still apply. Keep private dependencies local and report any withheld files. Never record human review that did not occur.

## Start command
Read README.md and PLAN.md; inspect reference bundle and available project repository; run `python tools/check_state.py`; execute P00. Do not generate full content until P01–P04 gates pass. At each new session use RESUME.md.
