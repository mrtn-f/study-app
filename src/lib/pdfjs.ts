/*
 * pdf.js set up once for the whole app: its worker runs our own module (src/pdf.worker.ts), which loads the polyfills
 * before pdf.js — Safari before iOS 18.4 lacks `Iterator` helpers, and the worker has a global of its own.
 * Import pdf.js through this module.
 * Every document shares that one worker, so getDocument is told to use it: otherwise pdf.js takes the worker for the
 * document's own, and closing one PDF ends the worker under every other open one (they stay blank).
 */
import * as lib from 'pdfjs-dist';

if (typeof Worker !== 'undefined' && !lib.GlobalWorkerOptions.workerPort) {
  lib.GlobalWorkerOptions.workerPort = new Worker(new URL('../pdf.worker.ts', import.meta.url), { type: 'module' });
}

let shared: lib.PDFWorker | undefined;
const getDocument = (src: { url?: string; data?: Uint8Array | ArrayBuffer }) => {
  const port = lib.GlobalWorkerOptions.workerPort;
  if (port && !shared) shared = lib.PDFWorker.create({ port });
  return lib.getDocument({ ...src, worker: shared });
};

export const pdfjs = { ...lib, getDocument };
// the class is also used as a type (pdfjs.TextLayer)
export declare namespace pdfjs {
  type TextLayer = lib.TextLayer;
}
