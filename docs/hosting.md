# GitHub Pages

The public LusoLex app uses the [GitHub Pages project URL](https://kndungu.github.io/LusoLex/). A visitor can immediately study Portuguese Foundations, install public vocabulary selections, practise sentences and create personal packs. See [guest rollout](guest-rollout.md) for scope and checks. Each browser profile stores its own progress on the device. Existing progress can be transferred with **Settings → Export backup** and **Preview restore → Merge backup** on the hosted app.

## Publish a build

GitHub Pages serves the root of `gh-pages`. The branch contains the static build artifact. Application source stays on `main`.

From `app/`, use the pinned toolchain from the [README](../README.md#develop-and-test).

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm typecheck
pnpm test
VITE_LUSOLEX_SOURCE_PACKS=true pnpm exec vite build --mode pages
```

The Pages build uses `/LusoLex/` for the app, collection downloads, and service worker. Publish the contents of `app/dist/` plus an empty `.nojekyll` file to the root of `gh-pages`. In GitHub, the publishing source is **Deploy from a branch → gh-pages → / (root)**. Publish only this artifact. The public selections are pinned in `app/src/public-courses.ts`. The legacy `pack-catalog.json` auto-installer is reserved for the local root-path pilot. Local pack data and the media workbench are served separately by `serve.py`.

## Install on iPad

Open the public URL in Safari. From **Share**, choose **Add to Home Screen**, turn on **Open as Web App** if shown, and tap **Add**. Launch from the Home Screen and load the course while online to warm the offline cache. Import any backup you want available in the installed app. [Apple’s iPad guide](https://support.apple.com/guide/ipad/turn-a-website-into-an-app-ipad8f1f7a29/ipados)

## Enable cloud accounts

Supply `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` at build time or in `app/.env.local`. An unconfigured build runs in guest mode. Only the publishable key belongs in frontend configuration. Apply the versioned SQL in `supabase/migrations/` to create the account sync endpoint and private pack catalog.

Keep the Email provider enabled and disable public signups in **Authentication → Sign In / Providers** for the private pilot. Under **Authentication → Users → Add user → Create new user**, enter the learner’s email and a unique password and enable **Auto Confirm User**. The learner can then sign in under **Settings → LusoLex account** in the hosted app. Enter passwords through the dashboard or the app’s sign-in form. [Supabase password authentication](https://supabase.com/docs/guides/auth/passwords)

Use **Settings → LusoLex account → Bring this device’s progress** from the browser that already has the guest history. Existing backup files can also be merged in Settings. A signed-in browser keeps a dedicated IndexedDB database with its offline media and unsent actions. The guest database stays separate. Reviews sync on saves, reconnects and app foregrounding. Progress saves automatically; routine successful saves and syncs are silent. A failed sync displays a warning with a retry action, and a successful retry clears it.

Open **Library → Available packs** to see uninstalled packs the account can access. Choose a pack to download it for offline use and make it your current learning focus. The account remembers current and previous choices, so another device downloads those packs when it syncs. Downloaded packs appear under **Your collections**. Today reviews due vocabulary across downloaded collections and introduces new words from the current focus.

## Publish a pack to the cloud catalog

Build the approved release with the existing pack tools. Prepare the versioned destination and registration SQL from `app/`. Use the intended learner's Supabase Auth user ID for a private release.

```sh
node tools/cloud-pack.mjs --pack /path/to/verified-pack.json --learner AUTH_USER_UUID
```

Apply the pack catalog metadata migration before registering releases. Upload the verified file to the printed object path in the private `lusolex-packs` bucket. Run the generated SQL in the project SQL editor. It checks that the uploaded object exists, lists the pack for the entitled learner, and publishes the latest version in one transaction. Keep a version available while a learner might still resume its sessions. The source inputs, master images, and review receipts stay in private authoring storage. Pack publication requires clearance for this specific hosting scope. A manually imported pack stays on the importing device until it has an authorized cloud release.

### YouTube discovery

Apply the Listen migration, deploy `youtube-discovery` with the Supabase CLI or Edge Functions dashboard, and configure the server-side secret `YOUTUBE_DATA_API_KEY` in the project. Build Pages with `VITE_LUSOLEX_SOURCE_PACKS=true`. Listen is enabled by default for source-pack builds and can be disabled with `VITE_LUSOLEX_LISTEN=false`. The discovery endpoint authenticates the account, reserves a daily request allowance, and returns transient public metadata. The YouTube API key is held by Supabase. A link can be pasted without search. See [the Listen handoff](listen-implementation.md) for deployment checks.

## Maintenance and cache recovery

The service worker installs the small application shell first. Shared images and digest-checked audio use a separate runtime cache; the app warms the current offline media index in the background. Existing precached shared media is copied locally during the transition. A daily audio bundle can change during publication, so a missing digest falls back to its immutable individual recording.

Use Settings → Maintenance → Refresh app to replace the application shell while retaining IndexedDB, account authentication and cached media. If startup stalls, open the direct recovery page at `/LusoLex/media-today/maintenance.html`. Both require a working connection. Delete all device data signs out and removes this browser's LusoLex databases and storage, including unsynced or local-only data, without deleting the cloud account. Reset account deletes personal cloud history, source packs, listening metadata and preferences after typed confirmation. Shared access grants and the authentication account remain. A server epoch guards every personal write, and updated devices switch to a clean local database when they discover a new epoch. An offline device sees the reset after reconnecting and updating; older clients are prevented from syncing the deleted state. Test destructive behaviour against isolated databases and simulated accounts only.

## Email confirmation and password recovery

For the hosted app, allow both exact returns in Supabase Authentication → URL Configuration.

- `https://kndungu.github.io/LusoLex/?account=signup`
- `https://kndungu.github.io/LusoLex/?account=recover`

Keep email confirmation enabled. Check sender delivery with a controlled mailbox, confirm the template preserves the confirmation URL, and test password reset for a pilot account. Request and open the email in the same browser profile. A link opened outside an installed PWA may lack its PKCE verifier. If this happens, request a fresh link from the browser that handles email links and use the new password in the PWA. Verify signup in staging before allowing public registrations. The Settings form checks the live policy on mount, so opening registration requires no frontend release. Avoid enabling anonymous database access to support signup.
