/* Demo data: a few vocabulary and fact sets with four months of made-up reviews, so the shelves and the stats of the
   Flashcards page have something to show. The same every time (seeded), relative to `now`. */
import type { Card, Deck, DeckGroup, ReviewLog } from '../types';
import { uid } from './ids';
import { schedule, type Grade } from './srs';

const TRAVEL = 'the ticket=el billete|the platform=el andén|the luggage=el equipaje|the departure=la salida|the arrival=la llegada|the delay=el retraso|the passport=el pasaporte|the key=la llave|the bill=la cuenta|the corner=la esquina|the bridge=el puente|the beach=la playa|on the left=a la izquierda|on the right=a la derecha|straight ahead=todo recto|far away=lejos|nearby=cerca|the shop window=el escaparate|to rent=alquilar|to get lost=perderse|to board=embarcar|the traffic light=el semáforo';
const HOUSE = 'the kitchen=la cocina|the roof=el tejado|the drawer=el cajón|the carpet=la alfombra|the curtain=la cortina|the mirror=el espejo|the stairs=la escalera|the tap=el grifo|the blanket=la manta|the pillow=la almohada|the shelf=el estante|the ceiling=el techo';
const CELLS = 'Makes ATP in the cell=the mitochondrion|Builds proteins=the ribosome|Packs and ships proteins=the Golgi apparatus|Breaks down waste=the lysosome|Holds the DNA=the nucleus|Controls what enters the cell=the membrane|Stores water in plant cells=the vacuole|Folds new proteins=the rough ER|Gives the cell its shape=the cytoskeleton|Makes lipids=the smooth ER';
const DETS = 'det(AB)=det(A) · det(B)|det of a triangular matrix=the product of the diagonal|det(A) = 0 means=A is not invertible|Swapping two rows=changes the sign of det|det(Aᵀ)=det(A)|det(cA) for an n×n matrix=cⁿ · det(A)|det(A⁻¹)=1 / det(A)|Two equal rows=det is 0';
const CAPITALS = 'Australia=Canberra|Canada=Ottawa|Turkey=Ankara|Morocco=Rabat|Switzerland=Bern|New Zealand=Wellington|Kazakhstan=Astana|Vietnam=Hanoi';

const DAY = 864e5;

export function demoHistory(now: number, g: { es: DeckGroup; bio: DeckGroup; la: DeckGroup }): { decks: Deck[]; cards: Card[]; reviews: ReviewLog[] } {
  let seed = 7;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) - 1) / 2147483646;
  const decks: Deck[] = [];
  const cards: Card[] = [];
  const reviews: ReviewLog[] = [];
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const add = (title: string, words: string, color: string, groupId: string | null, start: number, perDay: number, ease: number, inactive = false) => {
    const deck: Deck = { id: uid('d'), title, color, folderId: null, groupId, createdAt: now - start * DAY, updatedAt: now - start * DAY, origin: 'Workshop', ...(inactive ? { inactive } : {}) };
    const mine = words.split('|').map((w, i): Card => {
      const [front, back] = w.split('=');
      return { id: uid('c'), deckId: deck.id, type: 'basic', front, back, createdAt: now - start * DAY + i, updatedAt: now - start * DAY + i, srs: { due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0 } } as Card;
    });
    const hard = mine.map(() => rnd() * 0.3);
    // inactive sets were put away six weeks ago
    for (let d = start; d >= (inactive ? 42 : 0); d--) {
      const from = midnight - d * DAY;
      if (d > 5 && rnd() < 0.24) continue;
      const hour = [8, 8, 13, 17, 20, 21][Math.floor(rnd() * 6)];
      let at = d ? from + (hour + rnd()) * 36e5 : now - 40 * 6e4;
      let fresh = perDay;
      mine.forEach((c, i) => {
        const isNew = !c.srs.last;
        if (isNew ? fresh-- <= 0 : c.srs.due > from + DAY) return;
        // some of today's cards are still waiting
        if (!d && (isNew || rnd() < 0.7)) return;
        for (let tries = 0; tries < 3; tries++) {
          at += 9000 + rnd() * 14000;
          const p = isNew && !tries ? 0.45 : ease - hard[i] - (hour > 19 ? 0.07 : 0) + Math.min(0.1, (start - d) / 900);
          const grade: Grade = rnd() > p ? 1 : rnd() < 0.14 ? 2 : rnd() < 0.86 ? 3 : 4;
          c.srs = schedule(c.srs, grade, at);
          c.seenAt ??= at;
          reviews.push({ cardId: c.id, deckId: deck.id, at, grade });
          if (grade > 1) break;
        }
      });
    }
    decks.push(deck);
    cards.push(...mine);
  };
  add('Travel words', TRAVEL, '#e9a05a', g.es.id, 112, 1, 0.98);
  add('House and home', HOUSE, '#f5c26b', g.es.id, 60, 1, 0.9);
  add('Parts of the cell', CELLS, '#7fd1a8', g.bio.id, 84, 1, 0.97);
  add('Determinants', DETS, '#8fb8ff', g.la.id, 45, 1, 0.86);
  add('Capitals', CAPITALS, '#9ec9d9', null, 120, 1, 0.95, true);
  return { decks, cards, reviews: reviews.sort((a, b) => a.at - b.at) };
}
