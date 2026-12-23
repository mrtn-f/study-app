/* ⌘K actions for the PDF in use: lib/commands.ts sends a command, the PdfView of the focused tab runs it. */
export type PdfTool = 'select' | 'marker' | 'pen' | 'eraser' | 'area' | 'link' | 'fold';
export type PdfCommand =
  | { cmd: 'tool'; tool: PdfTool }
  | { cmd: 'workspace' }
  | { cmd: 'annotations' }
  | { cmd: 'unfold' }
  | { cmd: 'add'; what: 'note' | 'file' | 'record' | 'web' | 'item' }
  | { cmd: 'addDoc' }
  | { cmd: 'toNote' };

export const PDF_EVENT = 'mystudy:pdf';
export const pdfCmd = (c: PdfCommand) => void window.dispatchEvent(new CustomEvent(PDF_EVENT, { detail: c }));

/** device settings (settings.ui) */
export const AUTO_EXCERPT = 'pdf.autoExcerpt';
export const THREADS = 'pdf.threads';
export const PINCH_FOLD = 'pdf.pinchFold';
export const WS_SIZE = 'pdf.wsSize';
