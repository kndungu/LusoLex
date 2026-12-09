import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { chromium, devices, webkit } from 'playwright';

const url = process.env.LUSOLEX_PREVIEW_URL || 'http://127.0.0.1:4173/';
const base = new URL('.', url).pathname;
const underBase = (path) => base + path.replace(/^\//, '');
const library = new URL('../../reference/lusolex-icon-library-v1.0.0/', import.meta.url);
const { version, files } = JSON.parse(await readFile(new URL('asset-manifest.json', library), 'utf8'));
const assets = new Map(files.map((entry) => [entry.path, entry]));
const libraryManifest = JSON.parse(await readFile(new URL('web/manifest.webmanifest', library), 'utf8'));
const executablePath = process.env.LUSOLEX_CHROME || undefined;
const inWebKit = process.env.LUSOLEX_BROWSER === 'webkit';
const browser = inWebKit ? await webkit.launch() : await chromium.launch({ executablePath });
const profiles = inWebKit ? [
  ['iPhone WebKit profile', devices['iPhone 13']],
  ['iPad WebKit profile', devices['iPad Mini']],
] : [
  ['desktop Chromium', { viewport: { width: 1360, height: 900 } }],
  ['Android Chromium profile', devices['Pixel 7']],
];
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');

try {
  assert.equal(version, '1.0.0');
  for (const { path, sha256, bytes } of files) {
    const source = await readFile(new URL(path, library));
    assert.equal(source.length, bytes, path);
    assert.equal(hash(source), sha256, path);
  }

  for (const [platform, contextOptions] of profiles) {
    for (const colorScheme of ['light', 'dark']) {
      const context = await browser.newContext({ ...contextOptions, colorScheme });
      const page = await context.newPage();
      const requestedFavicons = new Set();
      page.on('response', (response) => {
        if (response.ok() && /\/favicon\.(svg|ico)$/.test(response.url())) requestedFavicons.add(response.url());
      });
      await page.goto(url);
      await page.getByRole('heading', { name: 'Today', exact: true }).waitFor();
      const brand = page.getByRole('link', { name: 'LusoLex home' }).locator('img');
      await brand.waitFor();
      await brand.evaluate((image) => image.decode());
      assert.equal(await brand.evaluate((image) => image.clientWidth / image.clientHeight), 1);
      const markPath = await brand.evaluate((image) => new URL(image.currentSrc).pathname);
      assert.equal(await page.locator('meta[name=theme-color]').getAttribute('content'), libraryManifest.theme_color);
      assert.equal(await page.locator('link[rel=manifest]').count(), 1);
      const manifestPath = await page.locator('link[rel=manifest]').getAttribute('href');
      const manifestResponse = await context.request.get(new URL(manifestPath, url).href);
      assert.equal(manifestResponse.ok(), true);
      const manifest = await manifestResponse.json();
      assert.equal(manifest.start_url, base);
      assert.equal(manifest.scope, base);
      assert.equal(manifest.display, 'standalone');
      assert.equal(manifest.description, 'A personal Portuguese vocabulary trainer.');
      assert.equal(manifest.background_color, libraryManifest.background_color);
      assert.deepEqual(manifest.icons, libraryManifest.icons.map((icon) => ({ ...icon, src: underBase(icon.src) })));

      const tabIcons = await page.locator('link[rel=icon], link[rel=mask-icon]').evaluateAll(
        (links) => links.map((link) => new URL(link.href).pathname),
      );
      assert.deepEqual(tabIcons, ['/favicon.ico', '/favicon.svg', '/safari-pinned-tab.svg'].map(underBase));
      const touchIcons = await page.locator('link[rel=apple-touch-icon]').evaluateAll(
        (links) => links.map((link) => [link.sizes.value, new URL(link.href).pathname]),
      );
      assert.deepEqual(touchIcons, [120, 152, 167, 180].map((size) =>
        [`${size}x${size}`, underBase(`/icons/apple-touch-icon-${size}.png`)]));

      await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), undefined, { timeout: 15_000 });
      if (!inWebKit) {
        const session = await context.newCDPSession(page);
        const installability = await session.send('Page.getInstallabilityErrors');
        assert.deepEqual(installability.installabilityErrors.filter(({ errorId }) => errorId !== 'in-incognito'), []);
        const icon = await session.send('Page.getAppId');
        assert.equal(new URL(icon.recommendedId, url).href, new URL(base, url).href);
      }
      const publicPaths = [...tabIcons, ...touchIcons.map(([, path]) => path), ...manifest.icons.map(({ src }) => src)];
      if (!inWebKit) {
        assert.ok(requestedFavicons.has(new URL(underBase('/favicon.svg'), url).href), 'Chromium selected the SVG tab icon');
        await context.setOffline(true);
        await page.reload();
        await page.getByRole('link', { name: 'LusoLex home' }).locator('img').evaluate((image) => image.decode());
      }
      for (const path of [...publicPaths, markPath]) {
        const bytes = await page.evaluate(async ({ assetPath, useCache }) => {
          const response = useCache
            ? await caches.match(assetPath, { ignoreSearch: true })
            : await fetch(assetPath);
          return response?.ok ? Array.from(new Uint8Array(await response.arrayBuffer())) : null;
        }, { assetPath: path, useCache: inWebKit });
        assert.ok(bytes, path);
        const assetSource = path === markPath ? 'masters/symbol-gradient.svg' : `web/${path.slice(base.length)}`;
        assert.equal(hash(Buffer.from(bytes)), assets.get(assetSource).sha256, path);
      }
      console.log(`${platform} ${colorScheme}: canonical mark, tab links, launcher metadata, and ${inWebKit ? 'precache' : 'offline'} icon bytes verified.`);
      await context.close();
    }
  }
} finally {
  await browser.close();
}
