/*
 * Flashcards and Quizzes pages: the sets with what's due, and the review / quiz session itself. A card's
 * "Show in notes" opens the lecture note beside the card (on this page), so the session keeps going.
 */
import { useEffect, useState } from 'react';
import type { CardSource } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { deckStats, queueFor, reviewMinutes } from '../lib/derived';
import { Review } from '../components/Review';
import { Quiz } from '../components/Quiz';
import { Icon } from '../components/Icon';
import { NoteView } from '../views/NoteView';
import { PdfView } from '../views/PdfView';
import { resolveWiki, sourceAnchor } from '../components/WindowManager';
import { timeAgo } from '../lib/actions';

/** set before switching to this page to start a session at once ("Start review" on the start page) */
export const pendingSession: { v: { kind: 'review' | 'quiz'; deckId: string } | null } = { v: null };

export function PractisePage({ mode }: { mode: 'flashcards' | 'quizzes' }) {
  const { data } = useStore();
  const nav = useNav();
  const [session, setSession] = useState<{ kind: 'review' | 'quiz'; deckId: string } | null>(() => pendingSession.v);
  useEffect(() => {
    pendingSession.v = null;
  }, []);
  const [side, setSide] = useState<{ itemId: string; anchor?: string; nonce: number } | null>(null);
  const totalDue = queueFor(data, '').length;

  const onSource = (s: CardSource) => s.itemId && setSide({ itemId: s.itemId, anchor: sourceAnchor(s), nonce: Date.now() });
  const onWiki = (t: string, from?: string) => {
    const r = resolveWiki(data, t, from);
    if (r) setSide({ itemId: r.itemId, anchor: r.anchor, nonce: Date.now() });
  };

  if (session) {
    const sideItem = side ? data.items.find((i) => i.id === side.itemId) : undefined;
    return (
      <div className={`page practise session ${sideItem ? 'with-side' : ''}`}>
        <div className="session-main">
          {session.kind === 'review' ? (
            <Review key={session.deckId} deckId={session.deckId} onSource={onSource} onWiki={onWiki} onClose={() => (setSession(null), setSide(null))} />
          ) : (
            <Quiz key={session.deckId} deckId={session.deckId} onSource={onSource} onWiki={onWiki} onClose={() => (setSession(null), setSide(null))} />
          )}
        </div>
        {sideItem && (
          <aside className="session-side">
            <div className="side-head">
              <span>
                <Icon name="link" size={14} /> {sideItem.title}
              </span>
              <button className="btn small" onClick={() => nav.openItem(sideItem.id, side!.anchor)}>
                Open in Library
              </button>
              <button className="icon-btn" aria-label="Close" onClick={() => setSide(null)}>
                <Icon name="x" size={15} />
              </button>
            </div>
            <div className="side-body">
              {sideItem.kind === 'pdf' ? (
                <PdfView item={sideItem} anchor={side!.anchor} nonce={side!.nonce} active />
              ) : (
                <NoteView item={sideItem} anchor={side!.anchor} nonce={side!.nonce} onWiki={onWiki} narrow />
              )}
            </div>
          </aside>
        )}
      </div>
    );
  }

  const decks = data.decks.slice().sort((a, b) => deckStats(data, b).due - deckStats(data, a).due || b.updatedAt - a.updatedAt);
  const results = data.quizzes.filter((q) => q.answered >= q.total && q.total > 0).sort((a, b) => b.at - a.at).slice(0, 8);

  return (
    <div className={`page practise ${mode}`}>
      <header className="page-head">
        <div>
          <p className="eyebrow">{mode === 'flashcards' ? 'SPACED REPETITION' : 'TEST YOURSELF'}</p>
          <h1>{mode === 'flashcards' ? 'Flashcards' : 'Quizzes'}</h1>
        </div>
        <div className="cv-row">
          {mode === 'flashcards' && (
            <button className="btn primary big" disabled={!totalDue} onClick={() => setSession({ kind: 'review', deckId: '' })}>
              <Icon name="play" size={15} /> {totalDue ? `Review all · ${totalDue} due · ~${reviewMinutes(totalDue)} min` : 'All caught up'}
            </button>
          )}
          <button className="btn" onClick={() => nav.openWorkshop({ panel: 'sets' })}>
            <Icon name="wand" size={15} /> Flashcard Workshop
          </button>
        </div>
      </header>
      <div className="page-body">
        {!decks.length ? (
          <div className="empty-hero">
            <Icon name="cards" size={36} />
            <h2>No card sets yet</h2>
            <p>Create or import one in the Flashcard Workshop — or ask Claude to make one with the MyStudy connector.</p>
            <button className="btn primary" onClick={() => nav.openWorkshop({ panel: 'new' })}>
              Create a set
            </button>
          </div>
        ) : (
          <div className="deck-grid">
            {decks.map((deck) => {
              const s = deckStats(data, deck);
              const last = data.quizzes.filter((q) => q.deckId === deck.id && q.answered >= q.total).sort((a, b) => b.at - a.at)[0];
              return (
                <div key={deck.id} className="deck-card" style={{ ['--deck' as string]: deck.color }}>
                  <button className="deck-main" onClick={() => setSession({ kind: mode === 'flashcards' ? 'review' : 'quiz', deckId: deck.id })}>
                    <span className="deck-stripe" />
                    <b>{deck.title}</b>
                    <span className="muted">
                      {mode === 'flashcards'
                        ? `${s.due} due · ${s.total} cards · ${s.mature} learned`
                        : last
                          ? `Last quiz ${Math.round((last.correct / last.total) * 100)}% · ${timeAgo(last.at)}`
                          : `${s.total} cards · no quiz yet`}
                    </span>
                    {mode === 'flashcards' && (
                      <span className="deck-progress">
                        <span style={{ width: `${s.total ? (s.mature / s.total) * 100 : 0}%` }} />
                      </span>
                    )}
                  </button>
                  <div className="deck-actions">
                    {mode === 'flashcards' ? (
                      <button className="btn small primary" disabled={!s.due} onClick={() => setSession({ kind: 'review', deckId: deck.id })}>
                        Review {s.due || ''}
                      </button>
                    ) : null}
                    <button className={`btn small ${mode === 'quizzes' ? 'primary' : ''}`} disabled={!s.total} onClick={() => setSession({ kind: 'quiz', deckId: deck.id })}>
                      Quiz
                    </button>
                    <button
                      className="icon-btn"
                      title="Open beside your notes in the Library"
                      aria-label="Open beside notes"
                      onClick={() => nav.openTab(mode === 'flashcards' ? 'review' : 'quiz', deck.id, { where: 'right' })}
                    >
                      <Icon name="columns" size={15} />
                    </button>
                    <button className="icon-btn" title="Edit in the Workshop" aria-label="Edit" onClick={() => nav.openWorkshop({ panel: 'sets', deckId: deck.id })}>
                      <Icon name="edit" size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {mode === 'quizzes' && results.length > 0 && (
          <section className="results">
            <p className="eyebrow">RECENT RESULTS</p>
            {results.map((q) => (
              <div key={q.id} className="result-row">
                <b>{data.decks.find((d) => d.id === q.deckId)?.title ?? 'Deleted set'}</b>
                <span className="muted">{timeAgo(q.at)}</span>
                <span className="score">
                  {q.correct}/{q.total}
                </span>
              </div>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
