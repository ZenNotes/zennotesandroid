import type { CapacitorConfig } from '@capacitor/cli'
import { KeyboardResize } from '@capacitor/keyboard'

const config: CapacitorConfig = {
  appId: 'md.zennotes',
  appName: 'ZenNotes',
  webDir: 'dist',
  android: {
    backgroundColor: '#1d2021',
    // Native debug logging duplicates complete plugin payloads, including
    // attachment base64 and credentials, and can exhaust Android's heap.
    loggingBehavior: 'none'
  },
  plugins: {
    Keyboard: {
      resize: KeyboardResize.Native,
      resizeOnFullScreen: true
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#1d2021',
      overlaysWebView: false
    },
    SystemBars: {
      // Capacitor 9 moved the default to 'native'. MainActivity's keyboard
      // inset fix (neutralizeDoubleKeyboardInset) is written against the
      // 'css' handling, so the app keeps it by name.
      insetsHandling: 'css'
    },
    SplashScreen: {
      launchAutoHide: true,
      // Capacitor 9 dropped the default fade to 0; keep the 200 ms the app shipped with.
      launchFadeOutDuration: 200,
      // MainActivity owns the compat launch splash, before the theme changes.
      launchShowDuration: 0,
      backgroundColor: '#1d2021'
    }
  }
}

export default config
