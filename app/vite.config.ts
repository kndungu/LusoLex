import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA, type ManifestOptions } from 'vite-plugin-pwa';

const iconManifest = JSON.parse(readFileSync(
  new URL('../reference/lusolex-icon-library-v1.0.0/web/manifest.webmanifest', import.meta.url),
  'utf8',
)) as Pick<ManifestOptions, 'background_color' | 'theme_color' | 'icons'>;

function sharedVisualFiles() {
  const catalog = JSON.parse(readFileSync(new URL('../media/shared-visuals.json', import.meta.url), 'utf8')) as {
    entries: Record<string, { sha256: string; path: string }>;
  };
  const assets = new Map<string, Buffer>();
  for (const { sha256, path } of Object.values(catalog.entries)) {
    if (!/^[a-f0-9]{64}$/.test(sha256) || !/^media\/daily\/\d{4}-\d{2}-\d{2}\/[a-z0-9-]+\/runtime\.webp$/.test(path)) {
      throw new Error('Invalid shared vocabulary illustration path');
    }
    const bytes = readFileSync(new URL('../' + path, import.meta.url));
    if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('Shared visual digest mismatch');
    assets.set('shared-media/' + sha256 + '.webp', bytes);
  }
  const complete = JSON.parse(readFileSync(new URL('../media/shared-complete-cards.json', import.meta.url), 'utf8')) as {
    entries: Record<string, { word: { sha256: string; path: string }; example: { sha256: string; path: string }; image?: { sha256: string; path: string } }>;
  };
  const audioBatches = new Map<string, Record<string, string>>();
  const { recordings } = JSON.parse(readFileSync(new URL('../media/pronunciations.json', import.meta.url), 'utf8')) as {
    recordings: { sha256: string; path: string }[];
  };
  const resources = Object.values(complete.entries).flatMap(card => [card.word, card.example, card.image]);
  for (const group of [resources, recordings]) {
    for (const resource of group) {
      if (!resource) continue;
      if (!/^[a-f0-9]{64}$/.test(resource.sha256) || !/^media\/daily\/\d{4}-\d{2}-\d{2}\/[a-z0-9-]+\/(audio\.mp3|runtime\.webp)$/.test(resource.path)) throw new Error('Invalid shared card asset');
      const bytes = readFileSync(new URL('../' + resource.path, import.meta.url));
      if (createHash('sha256').update(bytes).digest('hex') !== resource.sha256) throw new Error('Shared card asset digest mismatch');
      const isAudio = resource.path.endsWith('.mp3');
      assets.set(`shared-media/${resource.sha256}.${isAudio ? 'mp3' : 'webp'}`, bytes);
      if (isAudio) {
        const date = resource.path.split('/')[2];
        const day = resource.path.split('/')[3].startsWith('google-') ? 'google-'+date+'-'+resource.sha256[0] : date;
        const batch = audioBatches.get(day) ?? {};
        batch[resource.sha256] = bytes.toString('base64');
        audioBatches.set(day, batch);
      }
    }
  }
  for (const [day, batch] of audioBatches) {
    assets.set(`shared-media/audio-${day}.json`, Buffer.from(JSON.stringify(batch)));
  }
  const offline = [...assets.keys()].filter(name => name.endsWith('.webp') || name.endsWith('.json'));
  assets.set('shared-media/offline-index.json', Buffer.from(JSON.stringify({version:createHash('sha256').update(JSON.stringify(offline.map(name => [name,createHash('sha256').update(assets.get(name)!).digest('hex')]))).digest('hex'), files:offline})));
  return assets;
}

export default defineConfig(({ mode }) => {
  const base = mode === 'pages' ? '/LusoLex/' : '/';
  return {
    base,
    worker: { format: 'es' },
    plugins: [
      react(),
      {
        name: 'shared-vocabulary-visuals',
        configureServer(server) {
          const assets = sharedVisualFiles();
          server.middlewares.use((request, response, next) => {
            const asset = assets.get((request.url ?? '').split('?')[0].replace(/^\//, ''));
            if (!asset) return next();
            const path = (request.url ?? '').split('?')[0];
            response.setHeader('Content-Type', path.endsWith('.mp3') ? 'audio/mpeg' : path.endsWith('.json') ? 'application/json' : 'image/webp');
            response.end(asset);
          });
        },
        generateBundle() {
          for (const [fileName, source] of sharedVisualFiles()) this.emitFile({ type: 'asset', fileName, source });
          this.emitFile({type:'asset',fileName:'maintenance-version.json',source:JSON.stringify({version:Date.now().toString(36)})});
        },
      },
      {
        name: 'source-importer-notices',
        apply: 'build',
        generateBundle() {
          for (const name of ['source-file-importers.txt', 'source-recording-import.txt', 'onnxruntime-third-party-notices.txt']) {
            const source = readFileSync(new URL(`../licenses/${name}`, import.meta.url));
            this.emitFile({ type: 'asset', fileName: `licenses/${name}`, source });
          }
        },
      },
      VitePWA({
        registerType: 'prompt',
        injectRegister: false,
        includeManifestIcons: false,
        manifest: {
          name: 'LusoLex',
          short_name: 'LusoLex',
          description: 'A personal Portuguese vocabulary trainer.',
          display: 'standalone',
          start_url: base,
          scope: base,
          theme_color: iconManifest.theme_color,
          background_color: iconManifest.background_color,
          icons: iconManifest.icons?.map((icon) => ({ ...icon, src: base + icon.src.replace(/^\//, '') })),
        },
        workbox: {
          globPatterns: ['**/*.{html,js,css,svg,png,ico,webp,woff2,webmanifest}', 'assets/rain-*.mp3'],
          maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
          globIgnores: ['**/english-worker-*.js','**/pdf-*.js','**/worker.min-*.js','**/source-audio-worker-*.js','shared-media/**','**/maintenance.html','maintenance-sw.js'],
          importScripts: ['maintenance-sw.js'],
          runtimeCaching: [{
            urlPattern: ({url,sameOrigin}) => sameOrigin && url.pathname.includes('/shared-media/') && /\.(webp|mp3)$/.test(url.pathname),
            handler:'CacheFirst',
            options:{cacheName:'lusolex-media-v1-'+base,cacheableResponse:{statuses:[200]}},
          },{
            urlPattern:({url,sameOrigin}) => sameOrigin && url.pathname.includes('/shared-media/') && url.pathname.endsWith('.json'),
            handler:'NetworkFirst',
            options:{cacheName:'lusolex-media-v1-'+base,networkTimeoutSeconds:3,cacheableResponse:{statuses:[200]}},
          },{
            urlPattern: /^https:\/\/vitoriasc\.pt\/wp-content\/uploads\/2021\/07\/Logo-512x512-1\.png$/,
            handler: 'CacheFirst',
            options: { cacheName: 'lusolex-crests-v1-'+base, cacheableResponse: { statuses: [0, 200] } },
          }],
          navigateFallbackDenylist: [/^\/(?:LusoLex\/)?media-today(?:\/|$)/,/maintenance\.html$/],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
        },
      }),
    ],
  };
});
