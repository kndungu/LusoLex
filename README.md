<p align="center">
  <img src="reference/lusolex-icon-library-v1.0.0/masters/symbol-gradient.png" width="88" alt="LusoLex symbol">
</p>

<h1 align="center">LusoLex</h1>

<p align="center"><strong>Learn Portuguese through the media you love.</strong></p>

<p align="center">Turn a favourite song, film, poem or book into a vocabulary collection. Learn something new every day and keep it in memory with spaced repetition.</p>

<p align="center"><a href="https://kndungu.github.io/LusoLex/"><strong>Open LusoLex →</strong></a> · <a href="https://kndungu.github.io/LusoLex/#listen/demo">Try Listen in 9 seconds</a> · <a href="docs/source-packs.md">Create a pack</a> · <a href="docs/hosting.md">Install on your device</a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/today-dark.png">
  <img src="docs/screenshots/today-light.png" alt="LusoLex Today page showing a Sporting anthem as the weekly focus, reviews due across three collections and new words scheduled for the day" width="100%">
</picture>

<sub>Actual app screens with demonstration study history. LusoLex supports light and dark appearances.</sub>

## A new song each week. A growing Portuguese vocabulary.

Start with a piece of media you want to understand. LusoLex builds a study collection from its vocabulary, turns it into daily practice and keeps older words in your review schedule.

1. **Create your collection.** Import your source or paste its text. LusoLex identifies vocabulary and matches it against the shared Portuguese lexicon.
2. **Choose this week’s focus.** Study new words from your current collection while reviewing due vocabulary from every previously studied pack.
3. **Practise a little every day.** Preview the day's words, review due cards and learn new ones at a sustainable pace. The daily plan adjusts when your review workload grows.
4. **Return to the original media.** Explore the source, revisit its vocabulary and follow your comprehension as more meanings become familiar.

Change your focus whenever you discover a new song. Your accumulated learning history follows you.

<table>
  <tr>
    <td align="center" width="33%"><img src="docs/screenshots/library.png" width="248" alt="Mobile Library with current focus, previously studied Sporting and Vitória packs and available vocabulary"><br><strong>Build your Library</strong></td>
    <td align="center" width="33%"><img src="docs/screenshots/study.png" width="248" alt="Mobile study session with the word janela, correct translation and recall rating controls"><br><strong>Practise &amp; review</strong></td>
    <td align="center" width="33%"><img src="docs/screenshots/progress.png" width="248" alt="Mobile Progress page showing unique meanings learned, recalled words and total review workload"><br><strong>See your progress</strong></td>
  </tr>
</table>

## Hear the words in context

<img align="right" src="docs/screenshots/listen.png" width="188" alt="Full-screen Listen player following the Portuguese spoken sample Depois da chuva">

[Try the nine-second player](https://kndungu.github.io/LusoLex/#listen/demo). Press Play and tap a linked word to pause for its meaning. Choose **Listen first** to hide the text, hear a line, and reveal it when ready.

Open a song in Library and choose **Play song**. Select a YouTube recording or attach audio from your device. Add lyrics you have permission to use. Timed LRC files follow the recording, and enhanced LRC can highlight each word. With plain text, use **Sync lines** to mark the starts yourself.

English is hidden until you ask. Machine translation runs on your device. Your private pack stores the result, so you can read it on your other devices. Local audio stays on the device where you selected it.

<br clear="right">

## Bring your own Portuguese

| What you want to understand | What LusoLex accepts |
| --- | --- |
| Songs, poems, articles and dialogue | Pasted text or a plain-text file |
| Films and television | SRT or WebVTT subtitles |
| Books and other documents | EPUB and searchable PDF pages, up to 30 pages or sections per import |
| Signs, menus and photographs | Image files with Portuguese text recognition |
| Spoken audio and video | Recordings up to three minutes and 20 MB, transcribed on your device |

The automatic importer prepares matched vocabulary for study and keeps unresolved meanings visible for further review. You can also explore the source alongside its words or reprocess a collection as the shared lexicon grows. [Supported formats and import guide](docs/source-packs.md)

## One vocabulary library, many collections

<table>
  <tr>
    <td width="43%" align="center"><img src="docs/screenshots/illustrated-word.png" width="320" alt="Illustrated beach vocabulary entry with pronunciation, an original example, audio controls and European Portuguese comparison"></td>
    <td valign="top">
      <p>Every collection references a central Portuguese vocabulary library. When the same meaning of <em>amor</em> appears in several songs, its learning history is shared across those collections.</p>
      <ul>
        <li><strong>Rich vocabulary cards</strong> with translations, forms, pronunciation, original examples, illustrations and recordings when available.</li>
        <li><strong>Brazilian and European Portuguese</strong> with shared meanings and variety-specific listening and production practice where available.</li>
        <li><strong>Four practice modes</strong> for meaning, listening, context and European Portuguese production.</li>
        <li><strong>Adaptive spaced repetition</strong> powered by FSRS, with individual skill schedules and adjustable daily targets and retention.</li>
        <li><strong>Progress across media</strong> with unique meanings learned, recall estimates, review workload and vocabulary coverage for supported sources.</li>
      </ul>
    </td>
  </tr>
</table>

[How the shared lexicon and collection packs work](docs/shared-lexicon.md)

## Study wherever you are

LusoLex is an installable Progressive Web App (PWA) for phones, tablets and desktops.

- **Start as a guest.** Study Portuguese Foundations, practise sentences and use Listen straight away. Open Library to add Cidade de Deus Essentials, Vitória Anthem or either Sporting selection. Progress stays in this browser until you choose to merge it.
- **Sign in to your account.** Personal collections, study history, the current learning focus and saved sessions sync through Supabase. Accounts are currently provisioned for the private pilot.
- **Keep studying offline.** The app caches downloaded packs and their media. Study activity syncs when connectivity returns.
- **Install it.** On iPhone or iPad, use Safari’s **Share → Add to Home Screen**. On Android and supported desktop browsers, use the browser’s install option.

**[Launch the live app](https://kndungu.github.io/LusoLex/)**

## How it works

LusoLex uses stable vocabulary sense IDs and separate collection references, so learning history and media can be reused as your library grows. Personal source documents and private collection releases are scoped to the signed-in account. Versioned packs retain their original source mappings and support reproducible offline study.

| Layer | Technology |
| --- | --- |
| Learning interface | React, TypeScript, Vite |
| Scheduling | FSRS via ts-fsrs |
| Offline packs and study history | IndexedDB via Dexie, Workbox service worker |
| Account and cloud synchronization | Supabase Auth, PostgreSQL, Storage |
| Source extraction | PDF.js, EPUB parsing, Tesseract OCR, Whisper speech recognition |
| Authoring and media production | Python and Node.js tools with verified, versioned pack builds |
| Hosting | GitHub Pages |

## Develop and test

Requirements for the frontend are standalone Node.js 24 and pnpm 11.25.0. Python 3.11 or newer runs the local authoring tools.

```sh
cd app
pnpm install --frozen-lockfile --ignore-scripts
pnpm dev
```

Run the runtime tests and production build from `app/`.

```sh
pnpm typecheck
pnpm test
pnpm build
pnpm preview
```

With the preview running, use `pnpm test:browser` for the desktop and mobile browser regression tests. Use Playwright Chromium or set `LUSOLEX_CHROME` to an installed Chrome executable. The optional `LUSOLEX_TEST_BUNDLE` points to a QA bundle for import and offline audio tests.

From the repository root, run the authoring tests and local state validation.

```sh
python3 -m unittest discover -s tests -v
python3 tools/check_state.py
```

For cloud configuration, production deployment and the private pack catalog, see the [hosting guide](docs/hosting.md). For local private packs and the media workbench, build the app and run `python3 serve.py` from the repository root.

## Documentation

- [How to study vocabulary — recall methods, worked examples and research](docs/studying-vocabulary.md)
- [Create and study a media pack](docs/source-packs.md)
- [Shared lexicon, collection format and recovery](docs/shared-lexicon.md)
- [Hosting, account configuration and device installation](docs/hosting.md)
- [Film collection authoring](docs/film-authoring.md)
- [Complete-card checks and release readiness](docs/complete-card-study.md)
- [Daily image and audio production](docs/daily-media.md)
- [Canonical LusoLex Icon Library v1.0.0](reference/lusolex-icon-library-v1.0.0/README.md)
- [Implementation plan](PLAN.md) and [project checkpoint](state/checkpoint.json)

Third-party runtime notices are in [`licenses/`](licenses/).
