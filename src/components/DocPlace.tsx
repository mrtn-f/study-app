/*
 * Below the title of a document: the study project it belongs to, then its card sets, each one click away. Also how a folder
 * is shown in the Library (`useShowFolder`, for a project and its lectures).
 */
import type { Item } from '../types';
import { useStore } from '../store';
import { useNav } from '../nav';
import { revealInNavigator } from '../lib/explorer';
import { projectOfItem } from '../lib/projects';
import { Icon } from './Icon';

export function DocPlace({ item }: { item: Item }) {
  const { data } = useStore();
  const nav = useNav();
  const p = projectOfItem(data, item);
  const decks = data.decks.filter((d) => d.sourceItemId === item.id || data.cards.some((c) => c.deckId === d.id && c.source?.itemId === item.id));
  if (!p && !decks.length) return null;
  return (
    <div className="chips dp">
      {p && (
        <button className="chip" title={`Go to the project ${p.title}`} onClick={() => nav.openStudy('project', p.id)}>
          <Icon name="layers" size={13} /> {p.title}
        </button>
      )}
      {decks.map((d) => (
        <button key={d.id} className="chip" title={`Go to the card set ${d.title}`} onClick={() => nav.openWorkshop({ deckId: d.id })}>
          <Icon name="cards" size={13} /> {d.title}
        </button>
      ))}
    </div>
  );
}

/** the Library with this folder open in the navigator, and its file in it */
export function useShowFolder() {
  const nav = useNav();
  return (id: string) => {
    nav.go('library');
    window.setTimeout(() => revealInNavigator(id, true), 60);
  };
}
