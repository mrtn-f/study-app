/** line icons on a 24 × 24 grid (stroke = currentColor) */
const PATHS: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  cap: 'M2 9l10-5 10 5-10 5z M6 11.5V17c3 2.5 9 2.5 12 0v-5.5 M22 9v6',
  lens: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13 M15.5 15.5l5 5 M8 10.5h5 M10.5 8v5',
  lang: 'M3 5h10 M8 3v2c0 5-3 8-5 9 M5 9c1 3 4 5 7 6 M12 21l5-11 5 11 M14 17h6',
  talk: 'M3 4h18v11H3z M12 15v5 M8 20h8 M7 11l3-3 3 2 4-3',
  mix: 'M3 5a2 2 0 0 1 2-2h5v7H3z M14 3h5a2 2 0 0 1 2 2v5h-7z M3 14h7v7H5a2 2 0 0 1-2-2z M17.5 14v7 M14 17.5h7',
  flag: 'M6 21V4 M6 4h12l-3 4 3 4H6',
  folder: 'M3 6h7l2 2h9v11H3z',
  page: 'M6 3h9l4 4v14H6z M9 12h7 M9 16h5',
  cards: 'M3 6h14v14H3z M7 3h12a2 2 0 0 1 2 2v12',
  chart: 'M4 20V11 M10 20V4 M16 20v-6 M21 20H3',
  quiz: 'M3 7.5l2.2 2.2L9.5 5 M13 7.5h8 M6.2 13.7a3 3 0 1 0 0 6a3 3 0 1 0 0-6 M13 16.7h8',
  settings:
    'M12.2 2h-.4a2 2 0 0 0-2 2v.2a2 2 0 0 1-1 1.7l-.4.3a2 2 0 0 1-2 0l-.2-.1a2 2 0 0 0-2.7.7l-.2.4a2 2 0 0 0 .7 2.7l.2.1a2 2 0 0 1 1 1.7v.6a2 2 0 0 1-1 1.7l-.2.1a2 2 0 0 0-.7 2.7l.2.4a2 2 0 0 0 2.7.7l.2-.1a2 2 0 0 1 2 0l.4.3a2 2 0 0 1 1 1.7v.2a2 2 0 0 0 2 2h.4a2 2 0 0 0 2-2v-.2a2 2 0 0 1 1-1.7l.4-.3a2 2 0 0 1 2 0l.2.1a2 2 0 0 0 2.7-.7l.2-.4a2 2 0 0 0-.7-2.7l-.2-.1a2 2 0 0 1-1-1.7v-.6a2 2 0 0 1 1-1.7l.2-.1a2 2 0 0 0 .7-2.7l-.2-.4a2 2 0 0 0-2.7-.7l-.2.1a2 2 0 0 1-2 0l-.4-.3a2 2 0 0 1-1-1.7V4a2 2 0 0 0-2-2z M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M20 20l-3.5-3.5',
  plus: 'M12 5v14 M5 12h14',
  calendar: 'M3 5h18v16H3z M3 10h18 M8 3v4 M16 3v4',
  x: 'M6 6l12 12 M18 6 6 18',
  splitRight: 'M3 4h18v16H3z M12 4v16',
  splitDown: 'M3 4h18v16H3z M3 12h18',
  float: 'M3 4h18v16H3z M12 11h7v7h-7z',
  dock: 'M3 4h18v16H3z M14 4v16 M7 10l3 2-3 2',
  chevronLeft: 'M15 5l-7 7 7 7',
  arrowLeft: 'M19 12H5 M11 6l-6 6 6 6',
  chevronRight: 'M9 5l7 7-7 7',
  chevronDown: 'M5 9l7 7 7-7',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 16v4h16v-4',
  expand: 'M14 4h6v6 M20 4l-7 7 M10 20H4v-6 M4 20l7-7',
  download: 'M12 4v12 M7 11l5 5 5-5 M4 20h16',
  print: 'M7 9V3h10v6 M7 17H4v-8h16v8h-3 M7 14h10v7H7z',
  star: 'M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.9z',
  sparkle: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z M19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z',
  book: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16z M14 6l4 4',
  comment: 'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5z M8.5 8.5h7 M8.5 11.5h4.5',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  pdf: 'M6 3h9l4 4v14H6z M9 13h1.5a1.5 1.5 0 0 0 0-3H9v6 M14 10v6',
  image: 'M3 5h18v14H3z M8 10a1.5 1.5 0 1 0 0-.01 M21 16l-5-5-9 8',
  file: 'M6 3h9l4 4v14H6z M15 3v4h4',
  pen: 'M4 20l4-1L19 8l-3-3L5 16z',
  marker: 'M9 15l-4 5h6l2-2 M9 15l7-11 4 3-7 11z',
  eraser: 'M8 20h12 M5 15l9-9 5 5-8 8H8z',
  cursor: 'M5 4l5.5 15 2.2-6.3L19 10.5z',
  hand: 'M8 13V5a1.5 1.5 0 0 1 3 0v6 M11 11V4a1.5 1.5 0 0 1 3 0v7 M14 11V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-3l-2-4a1.5 1.5 0 0 1 2.5-1.5L8 13',
  check: 'M5 12l5 5 9-10',
  pin: 'M9 4h6 M10 4v6l-3 4h10l-3-4V4 M12 14v7',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18 M12 7v5l3 2',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3 M5.5 11h13v9.5h-13z',
  copy: 'M8 8h12v12H8z M16 8V4H4v12h4',
  folderPlus: 'M3 6h6l2 2h10v11H3z M12 11v6 M9 14h6',
  play: 'M7 4l13 8-13 8z',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6',
  columns: 'M3 4h18v16H3z M9 4v16 M15 4v16',
  sidebar: 'M3 5h18v14H3z M9 5v14',
  menu: 'M4 7h16 M4 12h16 M4 17h16',
  outline: 'M4 4h9 M6.5 4v14.5H11 M6.5 11.5H11 M14 11.5h6 M14 18.5h6',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  wand: 'M5 19L17 7 M15 5l4 4 M8 4v2 M4 8h2 M18 14v2 M14 18h2',
  undo: 'M9 14L4 9l5-5 M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'M15 14l5-5-5-5 M20 9H10a6 6 0 0 0 0 12h3',
  notebook: 'M6 3h12v18H6z M9 3v18 M4 7h3 M4 12h3 M4 17h3 M12 8h4',
  text: 'M5 6V4h14v2 M12 4v16 M9 20h6',
  lasso: 'M12 5c5 0 8 2 8 5s-3 5-8 5-8-2-8-5 3-5 8-5z M7 14c-1 2 0 4 2 5',
  layers: 'M12 3l9 5-9 5-9-5z M3 13l9 5 9-5',
  camera: 'M4 7h4l2-3h4l2 3h4v13H4z M12 10a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7',
  zoomIn: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M20 20l-3.5-3.5 M11 8v6 M8 11h6',
  zoomOut: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14 M20 20l-3.5-3.5 M8 11h6',
  shapes: 'M3 12h9v9H3z M16.5 3a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9',
  laser: 'M15 9a2.5 2.5 0 1 0 0 .01 M3 21l9-9 M15 3v2 M21 9h-2 M19.2 4.8l-1.4 1.4 M19.2 13.2l-1.4-1.4',
  sliders: 'M4 7h10 M18 7h2 M4 17h4 M12 17h8 M16 5v4 M10 15v4',
  palette: 'M12 3a9 9 0 1 0 0 18c1.5 0 2-1 2-2s-1-1.5-1-2.5 1-1.5 2-1.5h2a4 4 0 0 0 4-4c0-4.5-4-8-9-8z M7.5 11h.01 M10 7h.01 M15 7.5h.01',
  scissors: 'M6 6m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M6 18m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M8.5 7.5L20 18 M8.5 16.5L20 6',
  cutLoop: 'M6 6m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M6 18m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M8.5 7.5l5 4.5-5 4.5 M16.5 5.2a7 7 0 0 1 3.4 3 M21 12a7 7 0 0 1-1 3.8 M17 18.6a7 7 0 0 1-2 .8',
  boxDash: 'M4 8V5.5A1.5 1.5 0 0 1 5.5 4H8 M16 4h2.5A1.5 1.5 0 0 1 20 5.5V8 M20 16v2.5a1.5 1.5 0 0 1-1.5 1.5H16 M8 20H5.5A1.5 1.5 0 0 1 4 18.5V16 M11 4h2 M11 20h2 M4 11v2 M20 11v2',
  loop: 'M12 4c5 0 8.5 3 8.5 7s-3.5 7-8 7-8.5-2.5-8.5-6.5S6 5.5 9 5 M6 17l-1.5 3.5',
  circle: 'M12 12m-8 0a8 8 0 1 0 16 0a8 8 0 1 0-16 0',
  help: 'M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M9.5 9.5a2.5 2.5 0 1 1 3.7 2.2c-.8.45-1.2 1-1.2 1.8 M12 16.8h.01',
  paste: 'M9 4h6v3H9z M7 5H5v16h14V5h-2',
  rotate: 'M20 12a8 8 0 1 1-2.3-5.6 M20 4v5h-5',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z M5.5 11a6.5 6.5 0 0 0 13 0 M12 17.5V21',
  squeeze: 'M4 12h16 M12 2.5v6 M9 6l3 3 3-3 M12 21.5v-6 M9 18l3-3 3 3',
  moon: 'M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z',
  pause: 'M8 5v14 M16 5v14',
  mute: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4z M16 9.5l5 5 M21 9.5l-5 5',
  sound: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4z M15.5 9a4 4 0 0 1 0 6 M18 6.5a7.5 7.5 0 0 1 0 11',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, stroke = 1.8, className }: { name: IconName | string; size?: number; stroke?: number; className?: string }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name] ?? PATHS.file} />
    </svg>
  );
}

export const itemIcon = (kind: string) => (kind === 'note' ? 'page' : kind === 'pdf' ? 'pdf' : kind === 'image' ? 'image' : kind === 'notebook' ? 'notebook' : 'file');
