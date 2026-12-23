/* Demo data: the PDF reading with highlights, a comment on two places, and a filled workspace (views/PdfView.tsx). */
import type { Excerpt, InkStroke, Item, LinkEnd, PageRect, WsLink } from '../types';
import { CARD_COLORS, LINK_COLORS, MARK_COLORS, WS_H, WS_W } from './pdfWorkspace';

export const SLIDES_TITLE = 'Photosynthesis slides.pdf';
export const SLIDES: string[][] = [
  ['Photosynthesis', 'Biology - week 6'],
  ['Rate of photosynthesis', 'Rises with light until the enzymes are busy.', 'More CO2 raises the plateau.', 'Too warm: the enzymes stop working.'],
  ['Remember for the exam', 'Oxygen comes from water, not from CO2.', 'Light reactions: thylakoid. Calvin cycle: stroma.'],
];

const PIC = 'file-demo-chloroplast';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 250" font-family="Helvetica,Arial,sans-serif" font-size="14"><rect width="400" height="250" fill="#fbfdf8"/><ellipse cx="200" cy="132" rx="178" ry="92" fill="#cfe9b8" stroke="#4c8a3f" stroke-width="4"/><ellipse cx="200" cy="132" rx="164" ry="79" fill="#e4f4d4" stroke="#7fb56b" stroke-width="2"/>${[90, 170, 250, 318]
  .map((x, i) => Array.from({ length: i === 3 ? 4 : 5 }, (_, k) => `<rect x="${x - 27}" y="${98 + k * 14}" width="54" height="11" rx="5.5" fill="#4e9b4a"/>`).join(''))
  .join('')}<path d="M117 118h26M197 146h26M277 132h14" stroke="#4e9b4a" stroke-width="5"/><g fill="#24402a"><text x="150" y="196">stroma</text><text x="226" y="30">thylakoid</text></g><path d="M252 36L250 94" stroke="#24402a" stroke-width="1.5"/></svg>`;
/** files with fixed ids, so the browser preview still has them after a reload */
export const SAMPLE_FILES: Record<string, string> = { [PIC]: `data:image/svg+xml;base64,${btoa(svg)}` };

/** a hand-drawn line in canvas px */
const line = (color: string, pts: [number, number][]): InkStroke => ({ tool: 'pen', color, width: 0.0009, pts: pts.map(([x, y]) => [+(x / WS_W).toFixed(5), +(y / WS_H).toFixed(5), 0.5]) });

export function annotatedReading(reading: Item, slides: Item, note: Item, now: number): Item {
  const [yellow, green, blue, pink] = MARK_COLORS;
  const m = (id: string, page: number, rects: PageRect[], text: string, color: string) => ({ id: `demo-m-${id}`, page, rects, text, color, createdAt: now - 4e6 });
  const marks = [
    m('place', 1, [[0.1076, 0.2922, 0.352, 0.0154]], 'In plants it takes place in the chloroplasts', yellow),
    m('split', 2, [[0.4539, 0.1793, 0.3637, 0.0154]], 'To replace them, water is split (photolysis):', blue),
    m('atp', 2, [[0.2491, 0.3147, 0.618, 0.0154]], 'The proton gradient drives the enzyme ATP synthase, which makes ATP.', green),
    m('rubisco', 3, [[0.2161, 0.2019, 0.5982, 0.0154]], 'the enzyme RuBisCO attaches CO2 to ribulose bisphosphate (RuBP).', pink),
  ];
  const from = (id: string) => {
    const k = marks.find((x) => x.id === `demo-m-${id}`)!;
    return { markId: k.id, page: k.page, rects: k.rects, text: k.text };
  };
  const c = (id: string, x: number, y: number, more: Partial<Excerpt> & Pick<Excerpt, 'kind'>): Excerpt => ({ id: `demo-x-${id}`, text: '', color: CARD_COLORS[5], createdAt: now - 3.5e6, x, y, ...more });
  const excerpts = [
    c('split', 0, 0, { kind: 'excerpt', group: 'demo-g-light', color: CARD_COLORS[2], ...from('split') }),
    c('atp', 0, 1, { kind: 'excerpt', group: 'demo-g-light', color: CARD_COLORS[1], ...from('atp'), note: 'Like a turbine: H⁺ flows through and turns it.' }),
    c('pic', 28, 24, { kind: 'image', fileId: PIC, mime: 'image/svg+xml', ratio: 0.625, w: 250, note: 'My sketch from the lecture' }),
    c('oxygen', 320, 60, { kind: 'excerpt', doc: slides.id, page: 3, rects: [[0.0998, 0.283, 0.4222, 0.036]], color: CARD_COLORS[0], text: 'Oxygen comes from water, not from CO2.', w: 250 }),
    c('rubisco', 32, 590, { kind: 'excerpt', color: CARD_COLORS[3], ...from('rubisco'), w: 256 }),
    c('why', 340, 610, { kind: 'note', text: '**Exam question?**\nWhy is RuBisCO so slow, and what do C4 plants do about it?', w: 238 }),
    c('web', 32, 760, { kind: 'link', url: 'https://en.wikipedia.org/wiki/Calvin_cycle', text: 'Calvin cycle', w: 256 }),
    c('note', 340, 770, { kind: 'link', itemId: note.id, text: note.title, w: 238 }),
  ];
  const l = (id: string, a: LinkEnd, b: LinkEnd, color: string, label?: string): WsLink => ({ id: `demo-l-${id}`, a, b, color, label });
  return {
    ...reading,
    lastOpenedAt: now - 5e5,
    marks,
    excerpts,
    wsGroups: [{ id: 'demo-g-light', title: 'Light reactions', x: 24, y: 272 }],
    wsLinks: [
      l('sacs', { card: 'demo-x-pic' }, { page: 1, x: 0.1076, y: 0.3373, rects: [[0.1076, 0.3373, 0.2137, 0.0154]], text: 'sacs float: the thylakoids.' }, LINK_COLORS[3]),
      l('why', { card: 'demo-x-rubisco' }, { card: 'demo-x-why' }, LINK_COLORS[1], 'why?'),
      l('used', { page: 2, x: 0.5563, y: 0.3824, rects: [[0.1076, 0.3824, 0.4487, 0.0154]], text: 'Products of the light reactions: ATP, NADPH and O2.' }, { page: 3, x: 0.5822, y: 0.2245, rects: [[0.2354, 0.2245, 0.3468, 0.0154]], text: 'ATP and NADPH from the light reactions' }, LINK_COLORS[0], 'used here'),
    ],
    wsInk: [line('#d6453d', [[60, 712], [92, 707], [128, 712], [162, 706], [204, 711], [246, 705]])],
    wsDocs: [slides.id],
    comments: [
      {
        id: 'demo-cm-energy',
        quote: 'Products of the light reactions: ATP, NADPH and O2.',
        page: 2,
        rects: [[0.1076, 0.3824, 0.4487, 0.0154]],
        spots: [{ page: 3, rects: [[0.2354, 0.2245, 0.3468, 0.0154]], quote: 'ATP and NADPH from the light reactions' }],
        text: 'These two passages belong together: what one stage makes, the other one uses.',
        createdAt: now - 3e6,
      },
    ],
  };
}
