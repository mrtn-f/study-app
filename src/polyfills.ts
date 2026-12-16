/*
 * Loaded first (main.tsx). pdf.js uses `Iterator` helpers and `Promise.withResolvers`, which Safari only has from
 * iOS / iPadOS 18.4 and 17.4 — without these the iPad / iPhone app on an older system stops before it draws anything.
 * core-js only fills what is missing, so newer systems and the Mac app are unaffected.
 */
import 'core-js/actual/iterator';
import 'core-js/actual/promise/with-resolvers';
import 'core-js/actual/array/find-last';
import 'core-js/actual/array/at';
import 'core-js/actual/structured-clone';
