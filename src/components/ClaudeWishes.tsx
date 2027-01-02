/*
 * Questions and quizzes asked for on the iPad / iPhone, and what study projects have written for their lectures (lib/wishes.ts),
 * mounted once in App.
 *   On the Mac: answers the waiting ones, one after the other, as soon as they have synced here and Claude is available.
 *   On the iPad / iPhone: says when an answer has arrived.
 */
import { useEffect, useRef } from 'react';
import type { ClaudeWish, Dataset } from '../types';
import { useStore } from '../store';
import { api, type ClaudeStatus } from '../lib/api';
import { historyFor } from '../lib/asks';
import { imageSrc } from '../lib/markdown';
import { pictureData } from '../lib/pictureData';
import { answerWish, dropWish, failWish, savedTurns, targetExists } from '../lib/wishes';
import { writeWish } from '../lib/quizJobs';
import { writeMadeWish, writtenId } from '../lib/writerJobs';
import { writeAcrossWish, writeCardsWish } from '../lib/projectJobs';
import { useNav } from '../nav';
import { answerLibraryWish } from '../lib/libraryJobs';
import { openLibraryAsk } from './LibraryAsk';
import { DEMO } from '../demo';
import { NATIVE } from '../native/platform';
import { askPayload } from './AskClaude';
import { toast } from './Toast';

const RETRY = 60_000;

async function answer(d: Dataset, w: ClaudeWish): Promise<(d: Dataset) => Dataset> {
  if (w.quiz) return writeWish(d, w);
  if (w.write) return writeMadeWish(d, w);
  if (w.across) return writeAcrossWish(d, w);
  if (w.cards) return writeCardsWish(d, w);
  if (w.library) return answerLibraryWish(d, w);
  const a = w.ask!;
  if (!targetExists(d, a.target)) return (x) => dropWish(x, w.id);
  const image = a.cm?.pic ? { ...(await pictureData(imageSrc(a.cm.pic))), name: a.picture ?? '' } : undefined;
  const json = await askPayload(d, { target: a.target, quote: a.quote, page: a.page, image: image && { src: '', name: a.picture } }, a.question, !!a.withDocs, image, historyFor(savedTurns(d, a.target, a.saveAs)));
  const r = await api<{ answer: string }>('/api/claude/ask', { method: 'POST', json });
  return (x) => answerWish(x, w, r.answer);
}

export function ClaudeWishes() {
  const { data, update, loaded, offline, demo } = useStore();
  const nav = useNav();
  const now = useRef(data);
  now.current = data;
  const waiting = (data.wishes ?? []).filter((w) => !w.error);
  const next = waiting[0]?.id;
  const busy = useRef(false);
  const works = !NATIVE && loaded && !offline && !demo;

  useEffect(() => {
    if (!works || !next) return;
    const go = async () => {
      if (busy.current) return;
      busy.current = true;
      try {
        // the browser preview has stand-ins for what is asked here
        if (!DEMO && !(await api<ClaudeStatus>('/api/claude/status')).available) return;
        // one after the other, whatever arrives meanwhile
        const tried = new Set<string>();
        for (;;) {
          // a question somebody waits for goes before the texts of a project
          const left = (now.current.wishes ?? []).filter((x) => !x.error && !tried.has(x.id));
          const w = left.find((x) => !x.project) ?? left[0];
          if (!w) break;
          tried.add(w.id);
          let change: (d: Dataset) => Dataset;
          try {
            change = await answer(now.current, w);
          } catch (e) {
            change = (d) => failWish(d, w.id, (e as Error).message);
          }
          update(change);
          // the next text builds on this one (a quiz on the new flashcards), and the page may not have drawn itself again yet
          now.current = change(now.current);
        }
      } catch {
        /* no answer from the server: again in a minute */
      } finally {
        busy.current = false;
      }
    };
    void go();
    const t = window.setInterval(() => void go(), RETRY);
    return () => window.clearInterval(t);
  }, [works, next, update]);

  // on the device: an answer that came back while something else was open
  const before = useRef<ClaudeWish[]>([]);
  useEffect(() => {
    const old = before.current;
    before.current = data.wishes ?? [];
    if (!NATIVE) return;
    for (const w of old) {
      if (w.project) continue; // the project's page shows them
      const still = before.current.find((x) => x.id === w.id);
      if (still) {
        const name = w.quiz?.title ?? w.write?.title;
        if (still.error && !w.error) toast(`Claude couldn’t ${name ? `write “${name}”` : 'answer'}: ${still.error}`);
      } else if (w.library) {
        if (data.libraryAsks?.some((x) => x.id === w.library!.saveAs && x.a)) toast('Claude answered your question', { label: 'Open', run: () => openLibraryAsk() });
      } else if (w.write) {
        const id = writtenId(w);
        if (data.items.some((i) => i.id === id && i.made)) toast(`“${w.write.title}” is ready`, { label: 'Open', run: () => nav.openItem(id) });
      } else if (w.quiz && data.quizSets.some((z) => z.id === quizIdOf(w))) toast(`Quiz “${data.quizSets.find((z) => z.id === quizIdOf(w))!.title}” is ready`);
      else if (w.ask && savedTurns(data, w.ask.target, w.ask.saveAs).some((t) => t.q === w.ask!.question)) toast(`Claude answered “${w.ask.question.slice(0, 60)}${w.ask.question.length > 60 ? '…' : ''}”`);
    }
  }, [data]);
  return null;
}

const quizIdOf = (w: ClaudeWish) => `quiz_${w.id}`;
