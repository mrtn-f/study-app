/*
 * pdf.js set up once for the whole app: its worker runs our own module (src/pdf.worker.ts), which loads the polyfills
 * before pdf.js — Safari before iOS 18.4 lacks `Iterator` helpers, and the worker has a global of its own.
 * Import pdf.js through this module.
 */
import * as pdfjs from 'pdfjs-dist';

if (typeof Worker !== 'undefined' && !pdfjs.GlobalWorkerOptions.workerPort) {
  pdfjs.GlobalWorkerOptions.workerPort = new Worker(new URL('../pdf.worker.ts', import.meta.url), { type: 'module' });
}

export { pdfjs };
