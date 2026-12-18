/*
 * The Mac's clipboard as the app sees it natively (GET /api/clipboard/rich). A web page only gets text, HTML and a
 * PNG / TIFF from the clipboard; apps like Apple Notes, Pages or TextEdit put their pictures into RTFD attachments,
 * which never reach the page. This reads the RTFD with AppKit (osascript, JavaScript for Automation) and returns the
 * text with U+FFFC where each picture stands, plus the pictures (PNG / JPEG / GIF; anything else converted to PNG).
 * Mac only; elsewhere, or when the clipboard holds no RTFD with pictures, it returns {}.
 */
import { execFile } from 'node:child_process';

export interface RichClipboard {
  text?: string;
  images?: { at: number; name: string; mime: string; b64: string }[];
}

const JXA = String.raw`
ObjC.import('AppKit');
function png(data) {
  const img = $.NSImage.alloc.initWithData(data);
  if (img.isNil()) return $();
  const rep = $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation);
  return rep.isNil() ? $() : rep.representationUsingTypeProperties(4, $({}));
}
function run() {
  const pb = $.NSPasteboard.generalPasteboard;
  let d = pb.dataForType('com.apple.flat-rtfd');
  if (d.isNil()) d = pb.dataForType('NeXT RTFD pasteboard type');
  if (d.isNil()) return '{}';
  const s = $.NSAttributedString.alloc.initWithRTFDDocumentAttributes(d, $());
  if (s.isNil()) return '{}';
  const text = s.string.js;
  const images = [];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) !== 0xfffc) continue;
    const a = s.attributeAtIndexEffectiveRange('NSAttachment', i, $());
    if (a.isNil()) continue;
    let data = $();
    let name = '';
    const fw = a.fileWrapper;
    if (!fw.isNil() && fw.isRegularFile) {
      data = fw.regularFileContents;
      name = fw.preferredFilename.isNil() ? '' : fw.preferredFilename.js;
    } else if (!a.contents.isNil()) data = a.contents;
    else if (!a.image.isNil()) data = a.image.TIFFRepresentation;
    if (data.isNil()) continue;
    let mime = /\.png$/i.test(name) ? 'image/png' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.gif$/i.test(name) ? 'image/gif' : '';
    if (!mime) {
      data = png(data);
      if (data.isNil()) continue;
      mime = 'image/png';
    }
    images.push({ at: i, name: name, mime: mime, b64: data.base64EncodedStringWithOptions(0).js });
  }
  return JSON.stringify(images.length ? { text: text, images: images } : {});
}
`;

export function readRichClipboard(): Promise<RichClipboard> {
  if (process.platform !== 'darwin') return Promise.resolve({});
  return new Promise((res) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', JXA], { timeout: 8000, maxBuffer: 256 * 1024 * 1024 }, (err, out) => {
      if (err) return res({});
      try {
        res(JSON.parse(String(out).trim() || '{}') as RichClipboard);
      } catch {
        res({});
      }
    });
  });
}
