import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';

const url = process.env.LUSOLEX_PREVIEW_URL;
const endpoint = process.env.LUSOLEX_TEST_SUPABASE_URL;
if (!url || !endpoint) throw new Error('Provide preview and configured Supabase URLs.');
const user = {
  id: '11111111-1111-4111-8111-111111111111',
  aud: 'authenticated',
  role: 'authenticated',
  email: 'learner@example.test',
  created_at: '2026-01-01T00:00:00Z',
};
const token = {
  access_token: 'fixture-token',
  refresh_token: 'fixture-refresh',
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user,
};
const document = {
  type: 'song',
  segments: [
    { text: 'A rua acorda', location: { type: 'line', number: 1 } },
    { text: 'O dia começa', location: { type: 'line', number: 2 } },
  ],
};
function canonical(value) {
  return Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value)
            .sort()
            .map((key) => [key, canonical(value[key])]),
        )
      : value;
}
const source_id = createHash('sha256')
  .update(JSON.stringify(canonical(document)))
  .digest('hex');
const collection_id = 'source-' + source_id;
const row = {
  title: 'Original test song',
  source_id,
  collection_id,
  pack_key: collection_id + '@1.0.0',
  current_release: true,
  locale: 'pt-PT',
  entry_count: 1,
};
const cards = [
  {
    sense: { kind: 'draft', id: 'draft-' + 'b'.repeat(64), word: 'rua', meaning: 'street' },
    anchors: [{ segment: 0, start: 2, end: 5 }],
  },
];
let companion, created;
const browser = await chromium.launch({
  executablePath: process.env.LUSOLEX_CHROME,
  headless: true,
  args: ['--disable-background-networking'],
});
try {
  async function device() {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      serviceWorkers: 'block',
    });
    await context.addInitScript(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), {
      key: 'sb-' + new URL(endpoint).hostname.split('.')[0] + '-auth-token',
      value: token,
    });
    await context.route(endpoint + '/**', async (route) => {
      const { pathname, searchParams } = new URL(route.request().url());
      const json = (data) => route.fulfill({ json: data });
      if (pathname.endsWith('/sync_lusolex_v2'))
        return json({
          changes:
            route.request().postDataJSON().after_sequence === 0
              ? [{ sequence: 1, kind: 'selection', key: 'collection', value: collection_id }]
              : [],
          sessions: [],
        });
      if (pathname.endsWith('/save_lusolex_source_pack')) {
        const data = route.request().postDataJSON();
        const pack_key = data.pack_id + '@1.0.0';
        created = {
          row: {
            ...row,
            title: data.pack_title,
            locale: data.pack_locale,
            source_id: data.source_key,
            pack_key,
            collection_id: data.pack_id,
            entry_count: data.card_selection.length,
          },
          source: data.document,
          definition: data.card_selection,
        };
        companion = undefined;
        return json(pack_key);
      }
      if (
        created &&
        pathname.endsWith('/study_source_releases') &&
        searchParams.get('pack_key') === 'eq.' + created.row.pack_key
      )
        return json(
          searchParams.get('select') === 'definition' ? [{ definition: created.definition }] : [created.row],
        );
      if (
        created &&
        pathname.endsWith('/study_source_documents') &&
        searchParams.get('source_id') === 'eq.' + created.row.source_id
      )
        return json([{ source: created.source }]);
      if (pathname.endsWith('/study_source_releases'))
        return json(searchParams.get('pack_key') ? [{ definition: cards }] : [row]);
      if (pathname.endsWith('/study_source_documents')) return json([{ source: document }]);
      if (pathname.endsWith('/study_listen_companions')) return json(companion ? [{ companion }] : []);
      if (pathname.endsWith('/save_lusolex_listen')) {
        const { data, base_revision } = route.request().postDataJSON();
        assert.equal(base_revision, companion?.revision ?? 0);
        companion = { ...data, revision: base_revision + 1 };
        return json(companion);
      }
      if (pathname.endsWith('/youtube-discovery'))
        return json([
          {
            videoId: 'abcdefghijk',
            title: 'Original test song',
            channel: 'Fixture artist',
            channelId: 'fixture',
            eligible: true,
          },
        ]);
      if (pathname.endsWith('/user')) return json(user);
      if (pathname.endsWith('/token')) return json(token);
      return json([]);
    });
    // This fake implements the documented player boundary. It loads no remote media.
    await context.route('https://www.youtube.com/iframe_api', (route) =>
      route.fulfill({
        contentType: 'application/javascript',
        body: `
    window.YT={Player:class {
      constructor(element,options){this.events=options.events;this.time=0;this.rate=1;this.interval=undefined;const b=document.createElement('button');b.textContent='Fixture play';element.append(b);b.onclick=()=>this.playVideo();this.element=element;setTimeout(()=>this.events.onReady({target:this}),10);}
      getCurrentTime(){return this.time} getDuration(){return 30} getAvailablePlaybackRates(){return [0.75,1]} getPlaybackRate(){return this.rate}
      setPlaybackRate(rate){this.rate=rate;this.events.onPlaybackRateChange({data:rate,target:this});}
      seekTo(seconds){this.time=seconds;this.events.onStateChange({data:1,target:this})}
      playVideo(){clearInterval(this.interval);this.interval=setInterval(()=>this.time+=0.1*this.rate,100);this.events.onStateChange({data:1,target:this})}
      pauseVideo(){clearInterval(this.interval);this.events.onStateChange({data:2,target:this})}
      destroy(){clearInterval(this.interval);this.element.remove();}
    }};window.onYouTubeIframeAPIReady();
  `,
      }),
    );
    await context.addInitScript(() =>
      Object.defineProperty(window, 'Translator', {
        configurable: true,
        value: {
          availability: async () => 'available',
          create: async () => ({
            translate: async (text) => (text.includes('rua') ? 'The street wakes up.' : 'The day begins.'),
            destroy() {},
          }),
        },
      }),
    );
    return context;
  }
  const context = await device();
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.goto(url + '#library');
  await page.getByRole('button', { name: 'Play song' }).click({ timeout: 20000 });
  await page.getByRole('button', { name: 'Find on YouTube' }).click();
  await page.getByRole('button', { name: 'Use recording' }).click();
  await page.getByRole('button', { name: 'Fixture play' }).waitFor();
  await page.getByRole('button', { name: 'Edit lyrics' }).click();
  await page
    .getByRole('textbox', { name: 'Your lyrics or timed LRC, SRT or WebVTT' })
    .fill('[00:00.00]A rua acorda\n[00:04.00]O dia começa');
  await page.getByRole('button', { name: 'Save lyrics' }).click();
  await page.getByRole('button', { name: 'Replay line 2' }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Replay line 2' }).click();
  await page.locator('.listen-line.current').getByText('O dia começa').waitFor();
  await page.getByRole('button', { name: 'Listen first' }).click();
  await page.getByRole('button', { name: 'Reveal line' }).click();
  await page.locator('.listen-line.current').getByText('O dia começa').waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByRole('button', { name: 'Follow', exact: true }).click();
  await page.getByRole('button', { name: 'Edit lyrics' }).click();
  const field = page.getByRole('textbox', { name: 'Your lyrics or timed LRC, SRT or WebVTT' });
  await field.fill('A rua acorda!\nO dia começa');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  assert.equal(await field.inputValue(), 'A rua acorda!\nO dia começa');
  await page.getByRole('button', { name: 'Save lyrics' }).click();
  await page.getByRole('button', { name: 'Fix timing' }).click();
  await page.getByRole('button', { name: 'Clear mark' }).click();
  await page.getByText('1 / 2 timed').waitFor();
  await page.getByText('Play to time · Tap to select', { exact: true }).waitFor();
  assert.equal(companion.tracks[0].cues.length, 1);
  assert.equal(companion.tracks[0].timingDraft.cues.length, 1);
  const second = await device();
  const tablet = await second.newPage();
  tablet.setDefaultTimeout(10000);
  await tablet.setViewportSize({ width: 1024, height: 768 });
  await tablet.goto(url + '#library');
  await tablet.getByRole('link',{name:'Listen',exact:true}).click();
  await tablet.getByRole('heading',{name:'More to listen to'}).waitFor();
  await tablet.getByRole('button', { name: 'Play song' }).click();
  await tablet.getByRole('button', { name: 'Resume sync' }).click();
  await tablet.getByText('1 / 2 timed').waitFor();
  await tablet.getByRole('button', { name: 'Preview', exact: true }).click();
  await tablet.locator('.checking .listen-lines').waitFor();
  await tablet.getByRole('button', { name: 'Sync', exact: true }).click();
  await tablet.getByRole('button', { name: 'Back to Listen' }).click();
  await second.close();
  for (const width of [320, 390, 768, 1024]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'sync width ' + width,
    );
    if (process.env.LISTEN_SCREEN)
      await page.screenshot({ path: process.env.LISTEN_SCREEN + 'sync-' + width + '.png', fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Beginning' }).click();
  await page.keyboard.press('Space');
  await page.getByText('2 / 2 timed').waitFor();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByText('1 / 2 timed').waitFor();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.getByText('2 / 2 timed').waitFor();
  await page.getByRole('button', { name: 'All lines +0.25s' }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Fix timing' }).waitFor();
  await page.locator('.listen-tools button:enabled').filter({ hasText: 'Fix timing' }).waitFor();
  assert.equal(companion.tracks[0].offsetMs, 250);
  assert.equal(companion.tracks[0].timingDraft, undefined);
  assert.equal(companion.tracks[0].lines[0], 'A rua acorda!');
  await page.reload();
  await page.getByRole('button', { name: 'Fixture play' }).waitFor();
  assert.equal(companion.active, 'abcdefghijk');
  assert.equal(companion.tracks[0].cues.length, 2);
  // The actual tapped row wins over the selection. No confirmation or Done required.
  await page.getByRole('button', { name: 'Fix timing' }).click();
  const rows = page.locator('.sync-list button');
  const before = companion.revision;
  await rows.nth(1).click();
  assert.equal(companion.revision, before);
  await page.getByRole('button', { name: 'Fixture play' }).click();
  await page.getByRole('button', { name: '+3s', exact: true }).click();
  await rows.first().click();
  await page.getByText('Tap a line to time it', { exact: true }).waitFor();
  assert.ok(companion.tracks[0].cues[0].startMs >= 2750);
  await page.getByRole('button', { name: '+3s', exact: true }).click();
  await rows.nth(1).click();
  await page.getByText('Tap a line to time it', { exact: true }).waitFor();
  assert.ok(companion.tracks[0].cues[1].startMs >= 5750);
  await page.reload();
  await page.getByRole('button', { name: 'Fix timing' }).click();
  assert.match(await rows.nth(1).locator('time').innerText(), /^0:06/);
  await page.getByRole('button', { name: 'Back to Listen' }).click();
  if (process.env.LISTEN_SCREEN)
    await page.screenshot({ path: process.env.LISTEN_SCREEN + 'cinema.png', fullPage: true });
  await page.getByRole('button', { name: 'Replay line 2' }).click();
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.getByText('The day begins.', { exact: true }).waitFor();
  assert.equal(companion.tracks[0].english[1], 'The day begins.');
  await page.locator('.recording-menu summary').click();
  await page.getByRole('button', { name: 'Change recording' }).click();
  await page.getByLabel('Or use audio from this device').setInputFiles('src/listen/rain.mp3');
  await page.locator('.audio-only').waitFor();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.listen-sample audio')?.currentTime > 0.1);
  assert.equal(companion.tracks.length, 2);
  assert.ok(companion.tracks[1].localHash);
  assert.ok(!JSON.stringify(companion).includes('blob:'));
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.listen-sample audio')?.duration > 8);
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await page.getByRole('button', { name: 'Create a pack' }).click();
  await page.getByLabel('Pack title (optional)').fill('The morning');
  await page
    .getByLabel('Portuguese source text')
    .fill('[00:00.00]<00:00.00>A <00:00.35>rua <00:00.60>acorda\n[00:04.00]O dia começa');
  await page.getByRole('button', { name: 'Import automatically' }).click();
  await page.getByRole('button', { name: 'Use recording' }).click();
  await page.getByRole('button', { name: 'Fixture play' }).waitFor();
  assert.equal(companion.tracks[0].lines[0], 'A rua acorda');
  assert.deepEqual(companion.tracks[0].cues[0].wordStarts, [0, 350, 600]);
  assert.equal(companion.tracks[0].english[0], 'The street wakes up.');
  assert.equal(await page.locator('.lyric-english').count(), 0);
  await page.getByRole('button', { name: 'English', exact: true }).click();
  await page.getByText('The street wakes up.', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'PASS mobile source installation, search, attachment, timed lyric import, seeking, listen first persisted reload, local playback, timed song creation and English',
  );
} finally {
  await browser.close();
}
