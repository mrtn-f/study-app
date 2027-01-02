/*
 * "Ask your library": a question across all documents and cards, answered with the places it came from
 * (lib/libraryJobs.ts). `openLibraryAsk(question?)` from anywhere (⌘K); <LibraryAskHost/> is mounted in App.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { LibraryAsk } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { api, type ClaudeStatus } from '../lib/api';
import { timeAgo } from '../lib/actions';
import { renderMarkdown } from '../lib/markdown';
import { anchorOf } from '../lib/libraryAsk';
import { askLibrary, libraryJobs, removeLibraryAsk } from '../lib/libraryJobs';
import { failWish } from '../lib/wishes';
import { DEMO } from '../demo';
import { ClaudeMark } from './AskClaude';
import { confirmDialog } from './Confirm';
import { findAt } from './FindBar';
import { editCardIn } from './Workshop';
import { toast } from './Toast';
import { Icon } from './Icon';
import '../styles/ask.css';
import '../styles/libraryAsk.css';

let show: ((q?: string) => void) | null = null;
export const openLibraryAsk = (q?: string) => show?.(q);

/** the conversation on screen, kept while the window is closed (a click on a source closes it) */
let thread: string[] = [];

export function LibraryAskHost() {
  const [open, setOpen] = useState(false);
  const [ids, setIds] = useState<string[]>(thread);
  thread = ids;
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<ClaudeStatus | null>(null);
  // "Try again" after the server couldn't be reached: ask it for its status once more
  const [looked, setLooked] = useState(0);
  const { data, update } = useStore();
  const nav = useNav();
  const running = useSyncExternalStore(libraryJobs.subscribe, libraryJobs.list);
  const live = useRef({ data, open });
  live.current = { data, open };
  const input = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);

  const ask = (question: string, after: string[]) => {
    const history = after.flatMap((id) => live.current.data.libraryAsks?.find((x) => x.id === id && x.a) ?? []).map(({ q, a }) => ({ q, a }));
    const id = askLibrary(live.current.data, update, question, history, (done) => {
      if (!live.current.open) toast('Claude answered your question', { label: 'Open', run: () => (setIds([done]), setOpen(true)) });
    });
    setIds([...after, id]);
    setQ('');
  };
  useEffect(() => {
    show = (question) => {
      setOpen(true);
      // from the search: a new conversation with what was typed
      if (question) {
        setIds([]);
        setQ(question);
      }
    };
    return () => {
      show = null;
    };
  }, []);
  useEffect(() => {
    if (!open) return;
    api<ClaudeStatus>('/api/claude/status')
      .then(setStatus)
      .catch(() => setStatus({ available: false, hasKey: false, reason: 'Could not reach the MyStudy server.' }));
    input.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.confirm-back')) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open, looked]);

  const saved = data.libraryAsks ?? [];
  const turns = ids.flatMap((id) => {
    const a = saved.find((x) => x.id === id);
    const r = running.find((x) => x.id === id);
    return a || r ? [{ id, a, r }] : [];
  });
  const busy = turns.some((t) => t.r && !t.r.error);
  const can = DEMO || !!status?.available || !!status?.queue;
  useEffect(() => {
    // the newest question in view
    const el = body.current?.querySelector('.la-turn:last-child');
    el?.scrollIntoView({ block: 'nearest' });
  }, [turns.length, open]);

  if (!open) return null;

  const openSource = (s: LibraryAsk['sources'][number]) => {
    const item = data.items.find((i) => i.id === s.itemId);
    if (s.cardId) {
      const card = data.cards.find((c) => c.id === s.cardId);
      if (!card) return toast('That card is gone');
      editCardIn.v = card.id;
      nav.openWorkshop({ panel: 'sets', deckId: card.deckId });
    } else if (item) {
      nav.openItem(item.id, item.kind === 'pdf' ? `p${s.page ?? 1}` : anchorOf(item.content ?? '', s.quote));
      // the first words of the sentence, marked like a search hit
      findAt({ itemId: item.id, query: s.quote.split(' ').slice(0, 5).join(' '), page: s.page, k: 0, before: '', after: '' });
    } else return toast('That document is gone');
    setOpen(false);
  };
  const remove = async (a: LibraryAsk) => {
    if (await confirmDialog({ title: 'Delete this question?', body: a.q, ok: 'Delete', danger: true })) update((d) => removeLibraryAsk(d, a.id));
  };
  const send = () => q.trim() && !busy && can && ask(q.trim(), turns.filter((t) => t.a?.a).map((t) => t.id));
  const follow = turns.length > 0;

  const field = (
    <form
      className={`ask-form ${follow ? 'follow' : ''}`}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <textarea
        ref={input}
        autoFocus
        value={q}
        readOnly={busy}
        rows={Math.min(4, Math.max(1, q.split('\n').length))}
        placeholder={follow ? 'Ask a follow-up…' : 'What do you want to know?'}
        aria-label="Your question"
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
          e.stopPropagation();
          if (e.key === 'Escape') setOpen(false);
        }}
      />
      <button className="ask-send" type="submit" disabled={!q.trim() || busy || !can} aria-label="Ask" title="Ask  ↵">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M12 19V5 M6 11l6-6 6 6" />
        </svg>
      </button>
    </form>
  );

  return createPortal(
    <div className="modal-back la-back" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="modal la-win" role="dialog" aria-label="Ask your library">
        <div className="ask-head">
          {follow && (
            <button className="icon-btn" aria-label="All questions" title="All questions" onClick={() => setIds([])}>
              <Icon name="chevronLeft" size={16} />
            </button>
          )}
          <ClaudeMark size={17} />
          <b>Ask your library</b>
          <button className="ask-x" onClick={() => setOpen(false)} aria-label="Close" title="Close  Esc">
            ×
          </button>
        </div>
        {!follow && field}
        {!DEMO && status && !status.available && (
          <p className={status.queue ? 'muted small la-why' : 'cq-warn la-why'}>
            {status.reason}
            {!status.queue && (
              <button className="btn small" onClick={() => setLooked((n) => n + 1)}>
                Try again
              </button>
            )}
          </p>
        )}
        <div className="la-body" ref={body}>
          {follow
            ? turns.map(({ id, a, r }) => {
                const wish = data.wishes?.find((w) => w.library?.saveAs === id);
                return (
                  <section key={id} className="la-turn">
                    <p className="ask-asked">{a?.q ?? r?.q}</p>
                    {a?.a ? (
                      <Answer ask={a} onSource={openSource} />
                    ) : r?.error || wish?.error ? (
                      <>
                        <p className="ask-err">{r?.error ?? wish?.error}</p>
                        <button
                          className="btn small"
                          onClick={() => {
                            if (wish) return update((d) => failWish(d, wish.id, undefined));
                            libraryJobs.dismiss(id);
                            ask(r!.q, ids.filter((x) => x !== id));
                          }}
                        >
                          Try again
                        </button>
                      </>
                    ) : r ? (
                      <p className="ask-wait" aria-live="polite">
                        <span className="ask-word">{r.step}</span>
                        <span className="ask-dots" aria-hidden>
                          <i />
                          <i />
                          <i />
                        </span>
                      </p>
                    ) : (
                      <p className="ask-queued">
                        <b>Waits for your Mac.</b> It is answered as soon as MyStudy is open there.
                      </p>
                    )}
                  </section>
                );
              })
            : (running.length > 0 || saved.length > 0) && (
                <ul className="la-list">
                  {running.map((r) => (
                    <li key={r.id}>
                      <button className="la-old" onClick={() => setIds([r.id])}>
                        <span>{r.q}</span>
                        <small>{r.error ? 'Failed' : r.step}</small>
                      </button>
                    </li>
                  ))}
                  {[...saved].reverse().map((a) => (
                    <li key={a.id}>
                      <button className="la-old" onClick={() => setIds([a.id])}>
                        <span>{a.q}</span>
                        <small>{a.a ? timeAgo(a.at) : 'Waits for your Mac'}</small>
                      </button>
                      <button className="icon-btn" aria-label={`Delete “${a.q}”`} title="Delete" onClick={() => void remove(a)}>
                        <Icon name="trash" size={14} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
        </div>
        {follow && field}
      </div>
    </div>,
    document.body,
  );
}

/** the answer's HTML with every [n] outside code and formulas as a button */
function cited(a: string, known: Set<number>): string {
  const doc = new DOMParser().parseFromString(`<body>${renderMarkdown(a)}</body>`, 'text/html');
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const t of texts) {
    if (t.parentElement?.closest('code, pre, .katex')) continue;
    const parts = t.data.split(/\[(\d+)\]/);
    if (parts.length < 2) continue;
    t.replaceWith(
      ...parts.map((p, i) => {
        if (!(i % 2) || !known.has(Number(p))) return doc.createTextNode(i % 2 ? `[${p}]` : p);
        const b = doc.createElement('button');
        b.type = 'button';
        b.className = 'la-cite';
        b.dataset.n = p;
        b.textContent = p;
        return b;
      }),
    );
  }
  return doc.body.innerHTML;
}

function Answer({ ask, onSource }: { ask: LibraryAsk; onSource: (s: LibraryAsk['sources'][number]) => void }) {
  const html = useMemo(() => cited(ask.a, new Set(ask.sources.map((s) => s.n))), [ask.a, ask.sources]);
  return (
    <>
      <div
        className="md ask-answer"
        dangerouslySetInnerHTML={{ __html: html }}
        onClick={(e) => {
          const n = (e.target as HTMLElement).closest<HTMLElement>('.la-cite')?.dataset.n;
          const s = ask.sources.find((x) => String(x.n) === n);
          if (s) onSource(s);
        }}
      />
      {ask.sources.length > 0 && (
        <ol className="la-sources">
          {ask.sources.map((s) => (
            <li key={s.n}>
              <button onClick={() => onSource(s)}>
                <i>{s.n}</i>
                <span>
                  <b>
                    {s.title}
                    {s.cardId ? ' · Card' : s.page ? ` · p. ${s.page}` : ''}
                  </b>
                  <small>{s.quote}</small>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
