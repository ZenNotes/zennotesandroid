# ZenNotes for Android

A Capacitor shell that runs the ZenNotes product core (`packages/app-core` from
the [zennotes monorepo](https://github.com/ZenNotes/zennotes)) inside the Android System
WebView, backed by a local-first vault on the device filesystem. Implements the
architecture in `docs/specs/mobile/` (the Phase 2 "Android fast-follow"),
derived from the iPhone shell at `../zennotesiphone` — the two shells share the
same structure and bridge modules; platform-specific divergences are noted
below.

The app consumes the public `@zennotes/app-core`, `@zennotes/bridge-contract`,
and `@zennotes/shared-domain` packages. The exact archives are vendored under
`vendor/zennotes/` with their source identity and checksums (`manifest.json`),
and `package-lock.json` pins the complete install. No source checkout is used.
The vendored set is the core release
[core-2.102.0-core.hf60fa42099fb8a41](https://github.com/ZenNotes/zennotes/releases/tag/core-2.102.0-core.hf60fa42099fb8a41)
(desktop commit `fc0d3a98`, clean tree). Run `npm run
boundaries:check` to verify archives, installed versions, singleton
editor/React peers, and imports; it refuses an archive built from a dirty
upstream tree unless `ZEN_ALLOW_DIRTY_CORE=1` is set for a local try-out.
`npm run core:adopt -- <core-tag>` swaps in a new release (see "Adopting a
newer core" below).

## Architecture

```
src/
  main.tsx                install bridge → open vault → renderZenNotesApp()
  bridge/
    mobile-bridge.ts      the mobile ZenBridge (window.zen) implementation
    vault-fs.ts           desktop vault.ts semantics over Capacitor Filesystem
    vault-core.ts         pure helpers ported 1:1 (folder map, meta extraction,
                          naming, search scoring) — keep in sync with desktop
    native-fs.ts          Capacitor Filesystem wrapper (vault root = app-scoped
                          external storage via Directory.External)
    events.ts             VaultChangeEvent emitter (in-app writes + rescan)
    widget-snapshot.ts    the Home Screen widget snapshot: the contract + pure selectors
    widgets.ts            publishes it through the ZenWidgets plugin on every change
  ui-mobile/
    MobileShell.tsx       bottom nav (capture ⊕ / search / sidebar / palette),
                          phone drawer behavior through public core APIs
    mobile.css            safe areas, overlay drawers, keyboard handling
    widget-links.ts       the zennotes:// links the widgets fire; deep-links.ts runs them
android/                  Capacitor-generated Gradle project (appId md.zennotes)
  app/src/main/java/md/zennotes/
    MainActivity.java     registers native plugins, stashes ACTION_SEND shares
    DirectUploadPlugin.java streams signed object PUTs on Android 7+
    EdgeSwipePlugin.java  Android-only: claims a mid-screen band of the left edge from
                          the system Back gesture so the edge swipe can open Browse
    ShareInboxPlugin.java Android ShareInbox (same jsName/contract as iOS)
    WidgetBridgePlugin.java ZenWidgets (same jsName/contract as iOS): writes the snapshot
    widgets/              New Note, Recent Notes, Today's Tasks: AppWidgetProviders +
                          RemoteViewsServices rendering that snapshot
```

Key decisions (all forced by "don't modify the zennotes repo"):

- **`runtime: 'web'`** — the bridge contract has no `'mobile'` runtime yet.
  Every desktop-only affordance in app-core gates on `runtime === 'desktop'`,
  so `'web'` + the capability flags produces correct mobile behavior. When the
  contract gains `'mobile'` + the new capability flags (spec 02), flip it here.
- **`platform: 'android'` + `hostKind: 'android'`** (iOS shell reports
  `'ios'`) — app-core only special-cases `'darwin'`, so Android still gets
  Ctrl-based keymaps and no Mac-only chrome; `hostKind` is how core tells the
  native shells apart (it replaced the earlier `'linux'` stand-in in 1.1.21).
- **Vault location** — app-scoped external storage:
  `/Android/data/md.zennotes/files/ZenNotes/<vault>` (`Directory.External`),
  the spec-03 Android default tier: no permission prompt, works under scoped
  storage. **Do not switch to `Directory.Documents`** — on Android that is the
  public Documents collection, which the Filesystem plugin permission-gates
  and Android 11+ scoped storage effectively breaks.
- **Home Screen widgets** — the iPhone's three (New Note, Recent Notes,
  Today's Tasks) on the same `src/bridge/widgets.ts` publisher and the same
  snapshot contract, rendered here as classic RemoteViews in Java
  (`md.zennotes.widgets`): no Glance, no Kotlin, the build stays Java-only.
  The snapshot lives in the app's private files
  (`files/widgets/snapshot.json`; iOS uses the App Group), the two list
  widgets are `RemoteViewsService`-backed and scroll, colors come from the
  app's live theme in the snapshot, and every tap is an ACTION_VIEW
  `zennotes://` intent into the single-task MainActivity. Warm, it arrives
  as `onNewIntent` → `appUrlOpen`; at boot the shell asks the plugin for
  the newest link it saw (`ZenWidgets.consumeLaunchLink`, stashed from
  `onCreate` and `onNewIntent`) because Capacitor's `getLaunchUrl` captures
  the activity's intent once and an activity recreated into its old task
  reports the task's *original* intent there — the tap that woke it only
  shows up as a retained `appUrlOpen` the Cloud auth listener consumes.
  Pins are keyed by `vault.root` here, where the iPhone shell has
  `activeVaultStateKey`.
- **Durable app preferences.** WebView localStorage is evictable on some
  devices, which silently reset theme and editor settings. `src/bootstrap.ts`
  mirrors `zen:prefs:v2` into native Capacitor Preferences on every write,
  restores it before app-core loads (the dynamic `import('./main')` preserves
  the module-eval ordering the inline index.html seed script relies on), and
  re-applies the theme attributes pre-paint.
- **Two storage tiers.** Default: app-scoped storage (above) — with a
  one-time boot probe (`initVaultsRoot`) that falls back to internal app
  storage (`Directory.Data`) on devices where `getExternalFilesDir` is
  unusable (custom ROMs / restricted profiles crashed at first launch with
  "Missing parent directory", issue #2); the chosen root is persisted so it
  never flips between launches. Advanced: the
  **SAF external-folder tier** (spec 03) — "Choose Folder…" in the New Vault
  sheet opens `ACTION_OPEN_DOCUMENT_TREE` (`FolderPickerPlugin.java`; the
  persisted tree-URI permission is the "bookmark", surviving reboots), and
  every file op on a `content://` root routes through `SafFsPlugin.java`
  (`DocumentsContract` child queries with a documentId cache — one IPC per
  directory listing, NOT per-file DocumentFile resolution) because Capacitor
  Filesystem cannot address tree URIs. This is the tier that enables
  Syncthing/FolderSync cross-device workflows. iCloud stays iOS-only;
  `icloud.ts` is kept (inert) to minimize drift against the iPhone shell.
  Unlike the iPhone shell's single-bookmark slot, `folder-picker.ts` keeps a
  **registry of every picked folder** (`zn-mobile:external-vaults`, with the
  legacy single-ref key as the "current" pointer and migration seed) so any
  number of SAF folder vaults stay switchable (zennotes#584) — external-tier
  root tokens carry the bookmark URI (`zn://external-vaults/<encoded-uri>`).
  Porting this back to iOS is a known follow-up; multiple security-scoped
  bookmarks are equally legal there.
- **SAF performance (measured, Pixel 7 AVD, 500-note vault):** ~2 ms/op on
  app storage vs ~35 ms/op over SAF (~17×). Cold open+index: ~3.3 s local vs
  ~20 s SAF; warm relaunch: ~2.6 s vs ~23 s — dominated by a per-launch
  full-body read pass (workspace/tasks restore) that every tier performs but
  only SAF makes expensive. The note-meta cache itself hits correctly on both
  tiers. Verdict: fine for small/medium vaults; for large vaults the next
  lever is batching (`readTextMany`-style plugin call or a native scan op),
  not `MANAGE_EXTERNAL_STORAGE` — revisit per spec 09 if users hit it.
- **On-disk contract is byte-compatible with desktop**: same folder layout
  (`inbox|quick|archive|trash`, `assets/`, legacy `attachements/` recognized —
  the misspelling is intentional and load-bearing), same `.zennotes/`
  metadata (vault.json, workspace.json, comments/), same naming/collision
  rules, same NoteMeta extraction regexes, `systemFolderPaths` remaps honored
  via `@zennotes/shared-domain/system-folder-paths`.
- **Share sheet → quick capture**: Android needs no app extension — a
  `text/plain` `ACTION_SEND` intent-filter on MainActivity stashes captures in
  SharedPreferences; the app-local `ShareInbox` plugin (same `jsName` and
  `drain()` contract as the Swift one) hands them to the unchanged JS side on
  launch/foreground.
- **Long-press context menus**: unlike WKWebView, the Android WebView fires a
  real `contextmenu` event on long-press, so the iOS 450ms synthesizer is
  replaced by a passive listener that only adds the haptic and swallows the
  post-lift synthetic mouse burst (without which menus close instantly).
  Inside the editor the listener instead STOPS the event (issue #8): both
  shells keep text selection native there, but on Android the real
  contextmenu would otherwise reach app-core's editor menu, which
  preventDefaults Chromium's selection action bar and opens at the finger —
  directly over the selection. Stopping propagation (never preventDefault)
  restores the native handles + action bar, including the events Chromium
  refires on selection-handle lifts and text-handle menu taps (those report
  `pointerType: 'mouse'`, so there is deliberately no mouse carve-out).
- **Editing-toolbar keyboard anchor** (issue #7): the iPhone shell anchors
  the formatting toolbar to a keyboard-top Y computed from
  `keyboardWillShow` (`--zn-kb-top`) to dodge a WKWebView stale-paint quirk.
  On Android that geometry is wrong twice over — the plugin's
  `keyboardHeight` includes the gesture-nav inset the edge-to-edge WebView
  margin already excludes, and the plugin event races the JS `resize` event
  (toolbar stuck mid-screen). Here the toolbar is viewport-bottom anchored
  (`bottom: 0` on the natively-resized viewport; lifted by `--zn-kb-height`
  under the `zn-kb-noresize` tablet mode instead of a media query, so
  landscape phones keep the docked anchor). The toolbar's dismiss button
  also blurs the editor before `Keyboard.hide()` — Android's hide is
  `hideSoftInputFromWindow` only (no `endEditing`-style focus resign like
  iOS), and a still-focused editor re-summons the keyboard.
- **The note header while typing** (issue #151): both shells hide the
  breadcrumb header while the keyboard is up only on a landscape phone
  (`max-height: 500px` and `orientation: landscape`); a portrait phone with a
  tall keyboard also drops under 500px, and the header holds core's rename
  field. Here the rule also skips a header that holds the focus
  (`:not(:focus-within)`), so renaming from the title works in landscape too;
  the iPhone shell does not have that guard yet.
- **Folders/tags discoverability pass** (Discord feedback, 2026-08-14):
  inline "New folder" row at every drawer level (also the only way to create
  NESTED folders on a phone), note long-press → Move to…/Delete action sheet
  in the drawer, a teaching Tags empty state (DOM patch — app-core is
  read-only), and an "Organize with tags and folders" welcome-note section
  whose inline #ideas seeds the Tags view. This pass is kept in parity with
  the iPhone shell.
- **TikZ** capability-gated off; workflows not offered; custom TextMate
  languages gated off; vim mode defaults off on first run — all as on iOS.
- **Desktop 2.21/2.22 features** arrive via shared source, same as the iOS
  1.4 build (both stamp upstream 2.22.0): in-progress task state (`- [/]`,
  set via long-press → Mark in progress — the long-press allowlist covers
  task rows, kanban cards, and calendar day cells), subtask rollups, archived
  notes retiring their tasks, inline mermaid while writing, text
  replacements, configurable tab size, manual kanban card order, and
  absence-aware remote reads (`@zennotes/shared-domain/remote-absence`).

## Build & run

```sh
npm install
npm run sync              # prepare pinned source + vite build + cap sync android
npx cap open android      # open in Android Studio, or:
cd android && JAVA_HOME=/opt/homebrew/opt/openjdk@21 \
  ANDROID_HOME=/opt/homebrew/share/android-commandlinetools \
  ./gradlew assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Toolchain: JDK 21 + Android SDK 36 (Capacitor 8; targetSdk 36 required by
Play from Aug 2026, minSdk 24 — Android 7.0+). `android/local.properties`
points at the SDK. Dev loop against a browser (no emulator): `npm run dev` —
Capacitor plugins are absent in a plain browser, so vault I/O won't work; use
the emulator for real testing.

`npm run upstream` verifies the package boundary and typechecks the host.

## Adopting a newer core

The shared packages are released on their own, without a desktop release. In
the desktop repo, the fix lands on `main` (bumping only the three package
versions, so `packages/app-core` can be 2.53.1 while the desktop app stays
2.53.0), then `boundary-artifact-release.yml` runs by hand on the merge
commit:

```sh
gh workflow run boundary-artifact-release.yml --repo ZenNotes/zennotes \
  -f artifact=core -f source_commit=<merge sha>
```

It builds, tests and packs the three archives and creates a **draft**
pre-release `core-<version>-core.h<hash>` with a `.tgz.json` provenance file
per archive and `release.json`. The draft is published only after a shell has
validated it. To adopt one here:

```sh
npm run core:adopt -- core-2.53.1-core.h0123456789abcdef   # add --dry-run to only verify
npm run typecheck && npm test && npm run build && npm run sync
```

`tooling/adopt-core.mjs` downloads the release with an authenticated `gh`
(drafts included), refuses it unless every archive's SHA-256 and SHA-512 match
its provenance, the package inside each archive is the one named, all source
commits agree (pass `--source <sha>` to pin the reviewed commit) and the build
came from a clean tree, then swaps the archives in `vendor/zennotes/`, rewrites
`manifest.json`, the `file:` dependencies and the README sentence above, runs
`npm install` and the boundary check. It runs no git command; review the diff
and stage `package.json`, `package-lock.json`, `vendor/zennotes` and
`README.md` by path. Finish with a debug build and an emulator pass, and keep
the previous validated set reachable in git for rollback. A package update must
not require private core imports.

Most core changes arrive for free, rebuilt and in. Vault behavior is one of
them: the shell opens its vaults through `@zennotes/portable-vault`, so a change
to how notes are written, moved, trashed or restored comes with the package
(2.96.0's restore-to-origin did). Four areas need checking by hand. Diff the
desktop repo between the old and new `sourceCommit` in
`vendor/zennotes/manifest.json` and check each:

- New `@zennotes/bridge-contract` methods: `src/bridge/mobile-bridge.ts` must
  implement them, and `npm run typecheck` fails until it does.
- Labels the shell matches by visible text: Settings sections in
  `HIDDEN_SETTINGS_SECTIONS` (`src/ui-mobile/MobileShell.tsx`) and the rows in
  `settings-sections.ts`. A renamed one comes back on phones (2.96.0 renamed
  MCP to Connectors); `settings-sections.test.ts` holds them against core.
- New core actions the phone must expose: it has no desktop sidebar or context
  menus, so a new `requestXxx` export in `@zennotes/app-core/browse` or `notes`
  needs a row in `src/ui-mobile/MobileDrawer.tsx` or `note-actions.tsx`.
- New desktop-only palette commands: add their titles to the hide lists in
  `src/ui-mobile/MobileShell.tsx`, and `palette-hidden-commands.test.ts` holds
  the phone list against core's titles.

Android's WebView fires `contextmenu` on a long press and iOS does not, so a new
right-click menu works here without a shell change while the iPhone shell needs
its `LONG_PRESS_SURFACES` extended. A walk on Android alone will not catch that.

To try an unreleased fix before it is released, build the candidate locally in
the desktop checkout (`node tooling/scripts/prepare-boundary-release.mjs core
--allow-dirty`, output under `dist/boundary-release/core-<version>/`) and
adopt it with `ZEN_ALLOW_DIRTY_CORE=1 npm run core:adopt -- --from <that
directory>`. Such a set is for the emulator only: the boundary check refuses
it without the override, and it must never be committed.

## Boot-order gotcha (load-bearing)

Prefs seeding + theme attributes live in an **inline classic `<script>` in
index.html**, not a module: the app-core store reads
`localStorage['zen:prefs:v2']` at module-evaluation time, and Rollup chunk
hoisting (manualChunks) runs the store chunk before any entry-chunk module —
an imported "bootstrap.ts" silently ran too late on fresh installs.

## Boot-path chunking (load-bearing)

There is deliberately **no manualChunks rule for mermaid/cytoscape/dagre**
(upstream 2.20 finding): naming that chunk hoisted it into the entry's static
graph, so every cold start fetched and evaluated ~2.5MB of diagram code (plus
vendor-markdown, which it imports) before a note was even open. Left to
Rollup, mermaid splits into async per-diagram chunks fetched the first time a
diagram renders. Same idea: `/@xyflow/` is excluded from the `vendor-react`
substring match so React Flow stays inside the never-loaded WorkflowsView
chunk. Check `dist/index.html`'s modulepreloads after touching the config —
the entry must not statically import mermaid, markdown, or highlight chunks.

## ZenNotes Cloud

On-device and SAF vaults can connect to the optional ZenNotes Cloud service
from Settings → Cloud. The mobile bridge stores the account token in Android
secure storage, links or creates a cloud vault, runs the shared offline-first
sync engine, and exposes backups, note-level restore, publishing, and
automatic sync on app foreground and local changes. Local vaults, SAF folders,
and self-hosted workspaces continue to work without an account or subscription.
Files larger than the 5 MiB inline limit use Cloud's signed object-storage
upload flow. `DirectUploadPlugin` streams decoded bytes without loading a
second binary copy, works back to minSdk 24, rejects redirects and unsafe URLs,
and never receives the Cloud account token.

Settings → Cloud → Sync in the background (on by default, per device) lets a
sync finish after you leave the app: Android keeps a backgrounded app running
for a few seconds before its cached-app freezer stops it, WebView included,
which is enough for that final sync (`src/bridge/background-sync.ts`, no
native code). Nothing runs on a timer while the app is away. A WorkManager job
every 15 minutes was tried against real Cloud: it fired on schedule, but a job
unfreezes the app's process and not the WebView renderer the sync engine runs
in, so the sync never ran. Changes from other devices arrive when the app
opens. With the setting off, leaving stops Cloud requests at once, as before.

## Release verification

Pull requests and `main` run bridge tests, strict filesystem tests, a
pinned-source typecheck, production dependency audits for both repositories,
a Capacitor sync, native unit tests, Android lint, debug assembly, and an
emulator launch smoke test. Dependabot opens weekly npm, Gradle, and GitHub
Actions updates.

The scheduled `Cloud direct-upload E2E` workflow verifies the deployed API,
signed object upload, completion, manifest, and cleanup with a deterministic
6 MiB file. Configure these repository secrets before enabling it:

- `ZENNOTES_CLOUD_E2E_BASE_URL` — the HTTPS production or staging origin.
- `ZENNOTES_CLOUD_E2E_TOKEN` — a dedicated active-device token with
  `sync:read` and `sync:write`, Cloud Sync access, and room for one temporary
  vault. Rotate it independently from human accounts.

## Not yet built

- **SAF read batching** — a `readTextMany`/native-scan plugin op to make
  large external vaults fast (see the performance note above)
- Quick-capture home-screen widget / app shortcuts
- Store distribution work (signing config, Play listing — spec 08)
- **iPhone-shell parity for the 2026-08-20 feedback pass** — the Atlas touch
  shim, the About GitHub links island, the single-Done settings treatment,
  and the editor toolbar's Find-in-note + Strikethrough buttons are
  Android-first and still need porting to `../zennotesiphone`
  (`useSystemBackClose` is Android-only: iOS has no system back gesture).
  Underline stayed out on purpose: ZenNotes markdown has no underline
  construct on any platform — an upstream schema decision, not a shell one.

For device-level package checks, see [native boundary validation](docs/native-boundary-validation.md).
