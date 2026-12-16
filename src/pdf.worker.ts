/** pdf.js's worker with the polyfills it needs on older iPad / iPhone systems (see polyfills.ts) — set up in lib/pdfjs.ts */
import './polyfills';
import 'pdfjs-dist/build/pdf.worker.min.mjs';
