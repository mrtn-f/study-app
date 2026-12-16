/** short random ids (time-ordered prefix, so two devices never collide in practice) */
export function uid(prefix = ''): string {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/** heading → anchor slug used by notes and card sources ("Satz 4.5 – Determinante" → "satz-4-5-determinante") */
export function slugify(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9À-ɏͰ-Ͽ]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** headings of a markdown text, with their slugs (duplicates get -2, -3 …) */
export function headingsOf(md: string): { level: number; text: string; slug: string; line: number }[] {
  const out: { level: number; text: string; slug: string; line: number }[] = [];
  const seen = new Map<string, number>();
  let fence = false;
  md.split('\n').forEach((line, i) => {
    if (/^\s*```/.test(line)) fence = !fence;
    if (fence) return;
    const m = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (!m) return;
    const base = slugify(m[2]) || 'section';
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    out.push({ level: m[1].length, text: m[2], slug: n === 1 ? base : `${base}-${n}`, line: i });
  });
  return out;
}

export const DAY = 86_400_000;
export const todayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const startOfDay = (t = Date.now()) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
