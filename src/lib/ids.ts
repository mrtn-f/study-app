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

/** now, the same answer for everything asked within a twentieth of a second: a page that counts 200 sets then needs one look at the library */
let lastNow = 0;
export const aboutNow = () => {
  const t = Date.now();
  return t >= lastNow && t - lastNow < 50 ? lastNow : (lastNow = t);
};

/** flashcard days start at 3 am: a review at 1 am still belongs to the day before */
export const DAY_STARTS_AT = 3;
/** local midnight of the flashcard day a time falls in; `plus` = that many days later */
export const studyDay = (t = Date.now(), plus = 0) => {
  const d = new Date(t);
  if (d.getHours() < DAY_STARTS_AT) d.setDate(d.getDate() - 1);
  d.setDate(d.getDate() + plus);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
/** when that flashcard day begins (3 am) */
export const studyDayStart = (t = Date.now(), plus = 0) => new Date(studyDay(t, plus)).setHours(DAY_STARTS_AT);
