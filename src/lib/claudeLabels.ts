/*
 * "Read the labels" of a picture card: the picture and the boxes go to Claude, one label per box comes back
 * (POST /api/claude/labels, components/HideParts.tsx).
 */
import { askImages, type AskFn } from './claudePrompts';

export interface LabelsRequest {
  image: { mime: string; data: string };
  /** x, y, width, height in 0..1 of the picture */
  boxes: [number, number, number, number][];
}

export function labelsPrompt(r: LabelsRequest): { system: string; prompt: string } {
  const pct = (v: number) => Math.round(Number(v) * 1000) / 10;
  return {
    system: `You read the labels of a picture for a study app. You get a picture (attached as an image) and boxes on it.
Answer with ONLY a JSON array of strings, one per box in the same order: the words written inside that box, exactly as
they stand in the picture, without numbering. Where a box covers no words, name what it covers in a few words; where you
can't tell, use "". No commentary, no code fence.`,
    prompt: `The boxes, as percent of the picture (left, top, width, height):\n${r.boxes.map((b, i) => `${i + 1}. ${b.map(pct).join(', ')}`).join('\n')}`,
  };
}

export function parseLabels(answer: string, count: number): string[] {
  const list = JSON.parse(/\[[\s\S]*\]/.exec(answer)?.[0] ?? 'null') as unknown;
  if (!Array.isArray(list)) throw new Error('no list');
  return Array.from({ length: count }, (_, i) => (typeof list[i] === 'string' ? (list[i] as string).replace(/\s+/g, ' ').trim().slice(0, 200) : ''));
}

export async function readLabels(r: LabelsRequest, askClaude: AskFn): Promise<string[]> {
  if (!Array.isArray(r.boxes) || !r.boxes.length || r.boxes.length > 80 || !r.boxes.every((b) => Array.isArray(b) && b.length === 4)) throw new Error('No boxes to read');
  const images = askImages({ question: '', about: 'image', image: { ...r.image, name: 'picture' } });
  if (!images.length) throw new Error('That picture can’t be sent to Claude');
  const { system, prompt } = labelsPrompt(r);
  const answer = await askClaude(system, prompt, images);
  try {
    return parseLabels(answer, r.boxes.length);
  } catch {
    throw new Error('Claude’s answer could not be read. Try again.');
  }
}
