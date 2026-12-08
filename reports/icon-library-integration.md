# LusoLex Icon Library v1.0.0 integration

The complete library is preserved under `reference/lusolex-icon-library-v1.0.0`. All 113 manifest-listed files passed byte length and SHA-256 verification against the supplied archive. The approved raster reference, canonical SVGs, native platform exports, tokens, and generation script are included. The original ZIP SHA-256 was `0dc44d40b6e4d734d0f320622527f9bd320284e84f9303a236aad1df78a2b814`. [Library README](../reference/lusolex-icon-library-v1.0.0/README.md) · [Approved reference](../reference/lusolex-icon-library-v1.0.0/reference/approved-reference.webp) · [Asset manifest](../reference/lusolex-icon-library-v1.0.0/asset-manifest.json)

| Surface | Integration and verification |
| --- | --- |
| App branding | The desktop and mobile layouts import the transparent gradient master directly. Displayed width and height stay equal. The sidebar uses the supplied ink token. The shipped SVG matched the master byte for byte. |
| Browser tabs | Chrome retrieved the supplied SVG favicon. The ICO fallback and Safari pinned-tab SVG are wired and match the library. |
| PWA installation | The generated manifest reads the supplied 192 and 512 px icons for each of the standard, maskable, and monochrome purposes. The original app name, scope, start URL, description, and standalone display mode were retained. Workbox precaches the icon files and versions its assets by content. |
| macOS launcher | Chrome installed a test instance in a disposable profile. Its generated 512 px system launcher icon was extracted and inspected. Chrome opened the installed PWA in standalone mode and rendered the Today screen. |
| Android and Apple web profiles | Chromium verified the Android layout, installability metadata, and offline icon loads. WebKit verified iPhone and iPad layouts, Apple touch icon metadata, and precached bytes. All browser profiles were checked in light and dark environments. |
| Native Apple, Android, Windows, and Linux | The current app is a PWA. The versioned library contains the iOS catalog and Icon Composer source layers, Android launcher resources, macOS ICNS, Windows ICO and tile PNGs, and Linux hicolor assets for native packaging. |

Physical Android and Apple Home Screen installs were outside the available test setup. No Android device was attached and no iOS simulator was installed. WebKit was tested through Playwright instead of the installed iOS Safari app. Windows and Linux launchers were not exercised on their target operating systems.

## Repeat the checks

From `app/`, build with `pnpm build`, start the local preview, then run `node tests/branding-browser.mjs` with `LUSOLEX_CHROME` pointing to an installed Chrome or with Playwright Chromium installed. Use `LUSOLEX_BROWSER=webkit node tests/branding-browser.mjs` with Playwright WebKit installed. The test verifies the preserved library and compares fetched icon bytes to its versioned manifest. If another export size is required, use the bundled canonical masters and generator. [Chromium checks](test-icon-browser.log) · [WebKit checks](test-icon-webkit.log) · [Desktop install](test-icon-launcher.log)
