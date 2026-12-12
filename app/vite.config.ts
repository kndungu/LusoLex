import { readFileSync } from 'node:fs';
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
        injectRegister: 'auto',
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
          globPatterns: ['**/*.{html,js,css,svg,png,ico,webp,woff2,webmanifest}'],
          globIgnores: ['**/source-audio-worker-*.js'],
          runtimeCaching: [{
            urlPattern: /^https:\/\/vitoriasc\.pt\/wp-content\/uploads\/2021\/07\/Logo-512x512-1\.png$/,
            handler: 'CacheFirst',
            options: { cacheName: 'club-crests', cacheableResponse: { statuses: [0, 200] } },
          }],
          navigateFallbackDenylist: [/^\/(?:LusoLex\/)?media-today(?:\/|$)/],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
        },
      }),
    ],
  };
});
