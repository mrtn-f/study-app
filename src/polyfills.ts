/*
 * Loaded first (main.tsx). pdf.js uses `Iterator` helpers and `Promise.withResolvers`, which Safari only has from
 * iOS / iPadOS 18.4 and 17.4 — without these the iPad / iPhone app on an older system stops before it draws anything.
 * core-js only fills what is missing, so newer systems keep their own versions.
 */
import 'core-js/actual/iterator';
import 'core-js/actual/promise/with-resolvers';
import 'core-js/actual/array/find-last';
import 'core-js/actual/array/at';
import 'core-js/actual/structured-clone';
// pdf.js 6 also uses these newer ones: without getOrInsertComputed every page stays white in the Mac app (Electron 38 =
// Chrome 140) and on older iPads; sumPrecise / Uint8Array base64 + hex / Promise.try are used while loading documents
import 'core-js/actual/map/get-or-insert';
import 'core-js/actual/map/get-or-insert-computed';
import 'core-js/actual/weak-map/get-or-insert';
import 'core-js/actual/weak-map/get-or-insert-computed';
import 'core-js/actual/math/sum-precise';
import 'core-js/actual/typed-array/from-base64';
import 'core-js/actual/typed-array/to-base64';
import 'core-js/actual/typed-array/from-hex';
import 'core-js/actual/typed-array/to-hex';
import 'core-js/actual/promise/try';
