/* ⌘K actions for the PDF in use: lib/commands.ts sends a command, the PdfView of the focused tab runs it. */
export type PdfTool = 'select' | 'marker' | 'pen' | 'eraser' | 'area' | 'link' | 'fold';
export type PdfCommand =
  | { cmd: 'tool'; tool: PdfTool; cut?: 'box' | 'draw' }
  | { cmd: 'workspace' }
  | { cmd: 'annotations' }
  | { cmd: 'unfold' }
  | { cmd: 'add'; what: 'note' | 'file' | 'record' | 'web' | 'item' | 'paste' }
  | { cmd: 'addDoc' }
  | { cmd: 'toNote' }
  | { cmd: 'copy' }
  | { cmd: 'dock' }
  | { cmd: 'dark' }
  | { cmd: 'tour' }
  | { cmd: 'help' };

export const PDF_EVENT = 'mystudy:pdf';
export const pdfCmd = (c: PdfCommand) => void window.dispatchEvent(new CustomEvent(PDF_EVENT, { detail: c }));

/** device settings (settings.ui) */
export const AUTO_EXCERPT = 'pdf.autoExcerpt';
export const THREADS = 'pdf.threads';
export const PINCH_FOLD = 'pdf.pinchFold';
/** the tool bubble: where it lies (components/pdf/Dock.tsx), and 'pdf.dockOff' = '1' for tools in the bar at the top */
export const DOCK_AT = 'pdf.dock';
export const DOCK_OFF = 'pdf.dockOff';
/** the scissors: 'draw' = a line around it, else a box */
export const CUT_MODE = 'pdf.cut';
/** 'done' = the guided tour was taken or skipped */
export const TOUR = 'pdf.tour';
export const WS_SIZE = 'pdf.wsSize';
