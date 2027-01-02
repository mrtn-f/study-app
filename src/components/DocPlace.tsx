/*
 * Below the title of a document: the study project it belongs to, then its card sets, each one click away. Also how a folder
 * is shown in the Library (`useShowFolder`, for a project and its lectures).
 */
import type { Item } from '../types';
import { useStore, useUi } from '../store';
import { useWorkspace } from '../workspace';
import { useNav } from '../nav';
import { showFolder } from '../lib/explorer';
import { growId, projectOfItem } from '../lib/projects';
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
      {p && item.id === growId(p, 'sheet') && (
        <button className="chip" title="The goals as a tree beside this text" onClick={() => nav.openStudy('project', `${p.id}#sheet`)}>
          <Icon name="outline" size={13} /> Show the tree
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

/** the Library's start page with its file explorer in this folder, or in the folder of this document */
export function useShowFolder() {
  const { data } = useStore();
  const { setUi } = useUi();
  const nav = useNav();
  const ws = useWorkspace();
  return (id: string) => showFolder({ data, setUi, nav, ws }, id);
}
