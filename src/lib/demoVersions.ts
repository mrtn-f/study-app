/*
 * Demo mode and the browser demo keep versions in memory only. One sample note ("Photosynthesis") comes with two earlier
 * texts, worked out from its text the first time they are asked for.
 */
import type { Item } from '../types';
import { keep, stateOf, type NoteState, type Version } from './versions';

const kept = new Map<string, Version[]>();

function samples(i: Item, now: number): Version[] {
  const s = stateOf(i);
  const short = s.content.split('\n## Calvin cycle')[0].replace('Water is split, ATP and NADPH are made, O₂ is released.', 'Water is split.').replace(/\n*$/, '\n');
  const before = s.content.replace('ATP and NADPH are made', 'ATP is made').replace(/==\{green\}RuBisCO==/, 'RuBisCO');
  const at = (ago: number, content: string, by: Version['by'], n: number): Version => ({ id: `demo${n}`, at: now - ago, kept: now - ago + 60_000, by, title: s.title, autoTitle: s.autoTitle, content });
  return [at(26 * 3_600_000, short, 'you', 1), at(3_600_000, before, 'claude', 2)];
}

export function demoVersionList(item: Item | undefined, id: string, now = Date.now()): Version[] {
  let list = kept.get(id);
  if (!list) kept.set(id, (list = item?.kind === 'note' && item.title === 'Photosynthesis' ? samples(item, now) : []));
  return list;
}

export function demoKeepState(item: Item | undefined, id: string, state: NoteState) {
  const list = keep(demoVersionList(item, id), state, 'restore', Date.now());
  if (list) kept.set(id, list);
}
