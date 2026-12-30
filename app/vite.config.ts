import { readFileSync } from 'node:fs';
import { contentFiles } from './content.ts';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA, type ManifestOptions } from 'vite-plugin-pwa';

const iconManifest = JSON.parse(readFileSync(
  new URL('../reference/lusolex-icon-library-v1.0.0/web/manifest.webmanifest', import.meta.url),
  'utf8',
)) as Pick<ManifestOptions, 'background_color' | 'theme_color' | 'icons'>;

export default defineConfig(({ mode }) => {
  const base = mode === 'pages' ? '/LusoLex/' : '/';
  return {
    base,
    worker: { format: 'es' },
    plugins: [
      react(),
      {
        name: 'shared-vocabulary-visuals',
        async configureServer(server) {
          const assets = await contentFiles();
          server.middlewares.use((request, response, next) => {
            const asset = assets.get((request.url ?? '').split('?')[0].replace(/^\//, ''));
            if (!asset) return next();
            const path = (request.url ?? '').split('?')[0];
            response.setHeader('Content-Type', path.endsWith('.mp3') ? 'audio/mpeg' : path.endsWith('.json') ? 'application/json' : 'image/webp');
            response.end(asset);
          });
        },
        async generateBundle() {
          for (const [fileName, source] of await contentFiles()) this.emitFile({ type: 'asset', fileName, source });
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
