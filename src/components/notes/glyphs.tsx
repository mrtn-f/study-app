/** fine line symbols for the Notes insert menu, share menu and format bar (48 × 48 grid, stroke = currentColor) */
const G: Record<string, string> = {
  code: 'M17 15 8 24l9 9 M31 15l9 9-9 9 M27 11l-6 26',
  math: 'M34 10H14l12 14-12 14h20',
  inlineMath: 'M6 26h4l5 10 7-26h20 M28 20l10 12 M38 20 28 32',
  image: 'M8 10h32v28H8z M8 32l10-10 8 8 5-5 9 9 M31 18a3 3 0 1 0 .01 0',
  diagram: 'M15 7h14v9H15z M6 29h14v9H6z M24 29h14v9H24z M22 16v6 M13 29v-7h18v7',
  video: 'M6 10h32v24H6z M19 16.5l9 5.5-9 5.5z',
  gallery: 'M7 9h15v13H7z M26 9h15v13H26z M7 26h15v13H7z M26 26h15v13H26z M7 19l5-4 5 4 M26 36l5-4 5 4',
  float: 'M6 14h20v20H6z M6 28l6-6 5 5 3-3 6 6 M32 10l10 0 0 10 M42 10 30 22 M34 30h8 M34 36h8',
  draw: 'M10 38c6-1 8-6 12-10s9-8 9-13-6-5-8 0 2 12 7 15 7 7 8 8 M30 38h8',
  table: 'M8 10h32v28H8z M8 19h32 M8 28h32 M19 10v28 M30 10v28',
  todo: 'M8 12h9v9H8z M10 16.5l2 2 4-4 M23 16.5h17 M8 27h9v9H8z M23 31.5h17',
  quote: 'M12 30c0-7 3-11 8-13 M12 30a4 4 0 1 0 8 0a4 4 0 1 0-8 0 M28 30c0-7 3-11 8-13 M28 30a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
  divider: 'M6 24h36 M14 16h20 M14 32h20',
  linegen: 'M8 12h22 M8 20h16 M7 29h34v10H7z M36 32v3h-6 M32 33l-2 2 2 2',
  link: 'M20 28a7 7 0 0 0 10 0l6-6a7 7 0 0 0-10-10l-2 2 M28 20a7 7 0 0 0-10 0l-6 6a7 7 0 0 0 10 10l2-2',
  callout: 'M8 10h32v22H22l-8 7v-7H8z M24 16v7 M24 27v.5',
  library: 'M8 10h8v28H8z M18 10h8v28h-8z M29 12l7-2 6 26-7 2z',
  clipboard: 'M16 10h16v6H16z M12 13H9v27h30V13h-3 M16 25h16 M16 31h10',
  export: 'M24 8v20 M16 16l8-8 8 8 M10 26v12h28V26',
  pdf: 'M12 6h17l9 9v27H12z M29 6v9h9 M17 33h14 M17 27h14',
  whatsapp: 'M24 7a17 17 0 0 0-14.6 25.7L7 41l8.5-2.3A17 17 0 1 0 24 7z M18 17c0 7 6 13 13 13l2-3-4-2-2 2c-2-1-4-3-5-5l2-2-2-4z',
  mail: 'M7 12h34v24H7z M7 13l17 13 17-13',
  share: 'M24 6v24 M16 14l8-8 8 8 M14 22h-4v20h28V22h-4',
  message: 'M8 10h32v22H20l-8 7v-7H8z M15 19h18 M15 25h12',
};

export function Glyph({ name, size = 30, stroke = 1.6 }: { name: string; size?: number; stroke?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth={stroke * 2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={G[name] ?? G.callout} />
    </svg>
  );
}
