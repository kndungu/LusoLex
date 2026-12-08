# LusoLex icon library v1.0.0

The approved green/teal and peach/coral screenshot is preserved in `reference/`. All production assets are rendered from a manually reconstructed two-path SVG silhouette, not independent AI generations. The geometry and gradients are close approximations, not pixel-identical to the raster reference. No faces, extra pages, text, or decorative marks were added. The full-bleed version intentionally omits the screenshot's rounded border and glow so operating systems can apply their own masks and effects.

## Start here (React/PWA)
Copy the contents of `web/` into the application's `public/` directory. Merge `manifest.webmanifest` icon entries and theme colors into the existing manifest rather than replacing unrelated settings. Add the tags from `head.html` to the HTML head. Paths assume root hosting; adjust to the actual base URL. Update service-worker precache/version and verify installation on Safari iPhone/iPad and Chrome Android. `masters/symbol-gradient.svg` is the transparent brand mark for in-app UI; `symbol-black.svg`, `symbol-white.svg`, and `symbol-flat.svg` are alternatives. Keep the two paths and center gap locked. Do not stretch or recolor arbitrarily.

## Apple native
Use `apple/Assets.xcassets/AppIcon.appiconset` in an iOS/iPadOS project supporting universal 1024px icons and dark/tinted appearances. The files are opaque, full-bleed square images. Xcode can derive smaller sizes. For current layered icons, import `apple/IconComposer/background.svg` and `foreground.svg` into Icon Composer, configure appearances and system effects, preview all masks, then save an actual `.icon` project in Xcode. Monochrome source is included. This package does not contain a native Icon Composer project. Use `apple/macOS/LusoLex.icns` for legacy desktop packaging. Use the web Apple touch icons for PWA Home Screen installs. Confirm target OS and Xcode behavior before publishing.

## Android native
Merge `android/res/` into app/src/main/res/. Set android:icon="@mipmap/ic_launcher" and android:roundIcon="@mipmap/ic_launcher_round" in the application manifest. API 26+ gets separate adaptive background/foreground layers; API 33+ also receives a monochrome layer for supported themed launchers. Legacy density PNGs are included. Foreground occupies a conservative circle within the 66dp safe zone on the 108dp canvas. Set notification small icon to `@drawable/ic_notification`; this is white with transparency. Preview OEM circular, square and squircle masks. `android/play-store/icon-512.png` is a full-bleed store asset under 1 MiB, distinct from the launcher layers.

## Desktop and other surfaces
Windows multi-resolution ICO: `windows/LusoLex.ico`; sample square tile PNGs also included (not a complete MSIX asset catalog). Linux: install `linux/hicolor/` into the appropriate icon theme location and use Icon=lusolex in the .desktop file. macOS: ICNS plus PNG sizes. Electron/Tauri packaging can use those platform-specific files. Use `masters/app-rounded-preview.png` for documents, promotional avatars and previews where the OS is not applying a mask. Use the transparent mark for UI, headers and branding. `brand/tokens.json` and CSS define the proposed palette, not a complete UI accessibility palette.

## QA and maintenance
The source files are SVG vectors; edit the canonical paths once and regenerate all exports together. Preserve `reference/approved-reference.webp`. `asset-manifest.json` records SHA256 and dimensions for packaged files. Geometry tests use a 1024px raster alpha mask: maximum radial extent for maskable PWA foreground is 0.3702 of width (limit 0.40); Android is 0.2813 (limit 33/108). Preview sheet includes actual-size 16–128px renders. No Xcode, Android Studio, device or store submission tests were performed; integration and visual inspection on target platforms remain necessary. Desktop tile examples are not a full native packaging project.

## Official specifications consulted (2026-12-08)
- Apple HIG: https://developer.apple.com/design/human-interface-guidelines/app-icons/
- Apple asset catalog: https://developer.apple.com/documentation/xcode/configuring-your-app-icon
- Apple Icon Composer: https://developer.apple.com/documentation/Xcode/creating-your-app-icon-using-icon-composer
- Apple web clips: https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariWebContent/ConfiguringWebApplications/ConfiguringWebApplications.html
- Android adaptive icons: https://developer.android.com/develop/ui/compose/system/icon_design_adaptive
- Google Play: https://developer.android.com/distribute/google-play/resources/icon-design-specifications
- PWA maskable icons: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/How_to/Define_app_icons
- Google favicon: https://developers.google.com/search/docs/appearance/favicon-in-search
- Windows: https://learn.microsoft.com/en-us/windows/apps/design/style/iconography/app-icon-construction
