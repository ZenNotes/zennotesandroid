/**
 * ZenNotes Android shell: install the mobile ZenBridge, open (or create) the
 * on-device vault, then mount the shared app-core UI — the same contract
 * apps/web/src/main.tsx follows, plus the mobile-only affordances layered in
 * ui-mobile/.
 *
 * Prefs/theme pre-boot lives in an inline script in index.html — it MUST run
 * before the app-core store module evaluates, and Rollup chunk hoisting makes
 * module import order unreliable for that.
 */
import { App as CapApp } from '@capacitor/app'
import { Keyboard, KeyboardResize } from '@capacitor/keyboard'
import { installMobileEditorHost } from './ui-mobile/editor-host'
import { renderZenNotesApp } from '@zennotes/app-core/main'
import {
  installMobileBridge,
  installMobileHost,
  loadNativeAppVersion,
  bootVault,
  mobileBackgroundSyncHost
} from './bridge/mobile-bridge'
import { installBackgroundSync } from './bridge/background-sync'
import { installSystemBarTheme } from './bridge/system-bar-theme'
import { configureMobileCloudAuth } from '@zennotes/portable-vault/cloud-auth'
import { maybeRunFirstRunOnboarding } from './ui-mobile/Onboarding'
import { installWidgetPublisher } from './bridge/widgets'
import { installDeepLinks } from './ui-mobile/deep-links'
import { offerPendingShares } from './ui-mobile/share-chooser'
import { mountMobileShell } from './ui-mobile/MobileShell'
import { installHomeGuard } from './ui-mobile/nav'
import { refreshVault } from './ui-mobile/refresh'
import { isPhoneViewport, watchPhoneClass } from './viewport'
import { waitAtBoot } from './boot-wait'
import { KeyboardLift } from './ui-mobile/keyboard-lift'
import './ui-mobile/mobile.css'

function wireKeyboard(): void {
  const html = document.documentElement
  // Tablets: hardware keyboards / the floating mini-keyboard still report a
  // "keyboard frame", and Native resize would shrink the WebView leaving a
  // black band where no keyboard is. Don't resize there — the toolbar lifts
  // by --zn-kb-height in CSS instead, gated on the zn-kb-noresize class set
  // below. Phones keep Native resize (the soft keyboard is the
  // norm and resizing keeps the caret visible); the toolbar docks with
  // bottom: 0 on the shrunk viewport — the keyboard's top edge. Unlike the
  // iPhone shell, nothing is computed from keyboardWillShow's geometry: on
  // Android the reported keyboardHeight includes the gesture-nav inset the
  // edge-to-edge WebView margin already excludes, and the plugin event races
  // the JS resize event, so any derived keyboard-top Y is unreliable
  // (issue #7's mid-screen toolbar).
  const applyResizeMode = (isPhone: boolean): void => {
    html.classList.toggle('zn-kb-noresize', !isPhone)
    void Keyboard.setResizeMode({
      mode: isPhone ? KeyboardResize.Native : KeyboardResize.None
    }).catch(() => {})
  }
  // Phone-ness is smallestWidth-based, so rotating never flips it (issue #12);
  // watchPhoneClass also publishes the same decision to CSS, so the resize mode
  // and the rules that assume it can't drift apart the way the old
  // innerWidth-at-boot check did.
  watchPhoneClass(applyResizeMode)
  applyResizeMode(isPhoneViewport())
  // The tablet lift: only the part of the keyboard the viewport has not
  // already given up, since the Android plugin cannot actually turn the
  // resize off (keyboard-lift.ts). Phones never read it.
  const lift = new KeyboardLift(window.innerWidth, window.innerHeight)
  const setLift = (px: number): void => html.style.setProperty('--zn-kb-height', `${px}px`)
  window.addEventListener('resize', () => setLift(lift.resized(window.innerWidth, window.innerHeight)))
  void Keyboard.addListener('keyboardWillShow', (info) => {
    html.classList.add('zn-kb-open')
    setLift(lift.shown(info.keyboardHeight, window.innerHeight))
  }).catch(() => {})
  void Keyboard.addListener('keyboardDidShow', (info) => {
    setLift(lift.shown(info.keyboardHeight, window.innerHeight))
  }).catch(() => {})
  void Keyboard.addListener('keyboardWillHide', () => {
    html.classList.remove('zn-kb-open')
    setLift(lift.hidden())
  }).catch(() => {})
}

function wireForegroundRescan(): void {
  void CapApp.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) return
    // Shared with the drawer's pull-to-refresh (refresh.ts): pull down
    // anything iCloud evicted/changed while backgrounded, offer shared
    // captures, then rescan so the UI catches up.
    void refreshVault()
  }).catch(() => {})
}

async function boot(): Promise<void> {
  // Native answers boot can do without are bounded (boot-wait.ts), so a
  // bridge call that never answers cannot leave a blank page.
  const appVersion = await loadNativeAppVersion()
  // The vault package reads its host from here on (Cloud sign-in first);
  // the bridge app-core talks to is installed right after, as before.
  installMobileHost()
  await waitAtBoot('Cloud sign-in links', configureMobileCloudAuth(appVersion))
  installMobileBridge()
  installBackgroundSync(mobileBackgroundSyncHost)
  // FIRST store subscriber, ahead of everything React mounts: the guard
  // undoes app-core's null-active-tab fallback inside the same notification
  // pass, and zustand notifies in subscription order — installed any later,
  // earlier subscribers (the drawer's auto-close on selection, for one) act
  // on the transient tab before the guard puts Home back.
  installHomeGuard()
  wireKeyboard()
  // Before onboarding, which draws in the theme too.
  installSystemBarTheme()
  wireForegroundRescan()

  // True first run: welcome + storage choice BEFORE the vault is created, so
  // notes land in the tier the user actually picked (iCloud vs. on-device).
  await maybeRunFirstRunOnboarding()
  await bootVault()

  const root = document.getElementById('root')
  if (!root) throw new Error('Renderer root element #root was not found')
  installMobileEditorHost()
  renderZenNotesApp(root)
  mountMobileShell()
  // Home Screen widgets: publish what they show, and run the links they
  // open the app with (both wait for the workspace themselves).
  installWidgetPublisher()
  installDeepLinks()
  // Shares from other apps: the sheet asks where each goes once the
  // workspace is up (#171).
  void offerPendingShares().catch(() => {})
}

void boot().catch((err) => {
  console.error('ZenNotes failed to boot', err)
  const root = document.getElementById('root')
  if (root) {
    root.innerHTML = `<div style="padding:48px 24px;font-family:-apple-system,sans-serif;color:#ddd;background:#1d2021;height:100vh;box-sizing:border-box"><h1 style="font-size:18px">ZenNotes could not open the vault</h1><p style="font-size:14px;opacity:.8">${String(
      (err as Error)?.message ?? err
    )}</p></div>`
  }
})
