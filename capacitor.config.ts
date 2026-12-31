import type { CapacitorConfig } from '@capacitor/cli';

/*
 * MyStudy for iPad and iPhone (Capacitor): the same React UI in a native shell, built with VITE_NATIVE=1 into
 * dist-ios/. There is no local server on the device: src/native/ answers the app's /api calls on the device itself
 * (data + files in the app's sandbox) and syncs with the Azure backend when a connection code is set.
 * Build + open in Xcode: npm run ios:open   ·   details: docs/IOS_APP.md
 */
const config: CapacitorConfig = {
  appId: 'app.mystudy.personal186389', // must be unique for Apple's free signing; change it if Xcode says it's taken
  appName: 'MyStudy',
  webDir: 'dist-ios',
  ios: {
    contentInset: 'never', // safe areas are handled in CSS (env(safe-area-inset-*))
    backgroundColor: '#0f1020',
    scrollEnabled: false, // pages scroll inside; no rubber-banding of the whole web view
  },
  plugins: {
    Keyboard: { resize: 'none' }, // it lies over the app (src/native/keyboard.ts keeps the text in sight)
  },
};

export default config;
