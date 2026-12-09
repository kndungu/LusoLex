# GitHub Pages

The public LusoLex app uses the [GitHub Pages project URL](https://kndungu.github.io/LusoLex/). A visitor can study with the built-in practice collection. Each browser profile stores its own progress on the device. Existing progress can be transferred with **Settings → Export backup** and **Preview restore → Merge backup** on the hosted app.

## Publish a build

GitHub Pages serves the root of `gh-pages`. The branch contains the static build artifact. Application source stays on `main`.

From `app/`, use the pinned toolchain from the [README](../README.md#develop-and-test).

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm typecheck
pnpm test
pnpm exec vite build --mode pages
```

The Pages build uses `/LusoLex/` for the app, collection downloads, and service worker. Publish the contents of `app/dist/` plus an empty `.nojekyll` file to the root of `gh-pages`. In GitHub, the publishing source is **Deploy from a branch → gh-pages → / (root)**. Publish only this artifact. The public catalog is `app/public/pack-catalog.json`. Any listed pack must be cleared for public use and available under `app/public/collection-packs/`. Local pack data and the media workbench are served separately by `serve.py`.

## Install on iPad

Open the public URL in Safari. From **Share**, choose **Add to Home Screen**, turn on **Open as Web App** if shown, and tap **Add**. Launch from the Home Screen and load the course while online to warm the offline cache. Import any backup you want available in the installed app. [Apple’s iPad guide](https://support.apple.com/guide/ipad/turn-a-website-into-an-app-ipad8f1f7a29/ipados)
