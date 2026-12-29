/*
 * Connector tools for earlier versions of notes (rules: src/lib/versions.ts, files: server/versions.ts). This process
 * writes as 'claude', so every change made with any tool keeps the text as it was before.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { readData, update } from '../server/store';
import { keepState, setWriter, versionList } from '../server/versions';
import { applyState, BY_LABEL, infos, sameState, stateOf, whenLabel } from '../src/lib/versions';
import type { Dataset, Item } from '../src/types';

export function registerVersionTools(server: McpServer, find: (d: Dataset, ref: string) => Item | undefined, text: (t: string) => { content: { type: 'text'; text: string }[] }) {
  setWriter('claude');
  const note = (d: Dataset, ref: string) => {
    const i = find(d, ref);
    return i?.kind === 'note' ? i : undefined;
  };
  const none = (ref: string) => text(`No note called "${ref}". Use study_overview to see the titles.`);

  server.registerTool(
    'notes_versions',
    { description: 'List the earlier versions of a note (newest first): when the text was written, what replaced it, its length and first words. MyStudy keeps them on this Mac by itself.', inputSchema: { note: z.string().describe('Title or id') } },
    async (a) => {
      const i = note(readData(), a.note);
      if (!i) return none(a.note);
      const list = infos(versionList(i.id));
      if (!list.length) return text(`No earlier versions of "${i.title}" yet.`);
      return text(`Earlier versions of "${i.title}" (${i.id}):\n${list.map((v) => `- ${v.id} · ${whenLabel(v.at, Date.now(), true)}${BY_LABEL[v.by] ? ` · ${BY_LABEL[v.by]}` : ''} · ${v.length} characters · “${v.words}”`).join('\n')}`);
    },
  );

  server.registerTool(
    'notes_version_read',
    { description: 'Read one earlier version of a note (title and Markdown), by the version id from notes_versions.', inputSchema: { note: z.string(), version: z.string() } },
    async (a) => {
      const i = note(readData(), a.note);
      if (!i) return none(a.note);
      const v = versionList(i.id).find((x) => x.id === a.version);
      if (!v) return text(`No version "${a.version}" of "${i.title}". Use notes_versions.`);
      return text(`# ${v.title} (as written ${whenLabel(v.at, Date.now(), true)})\n\n${v.content}`);
    },
  );

  server.registerTool(
    'notes_version_restore',
    { description: 'Put a note back to an earlier version (title, text, free pictures and drawing). The present text is kept as a version first, so this can be undone by restoring that one. Only when the user asks for it.', inputSchema: { note: z.string(), version: z.string() } },
    async (a) => {
      let msg = '';
      update((d) => {
        const i = note(d, a.note);
        if (!i) return void (msg = `No note called "${a.note}". Use study_overview to see the titles.`);
        const v = versionList(i.id).find((x) => x.id === a.version);
        if (!v) return void (msg = `No version "${a.version}" of "${i.title}". Use notes_versions.`);
        if (sameState(v, stateOf(i))) return void (msg = `"${i.title}" already reads like that version.`);
        keepState(i.id, stateOf(i), 'claude'); // if the present text can't be kept, this throws and nothing changes
        msg = `"${v.title}" is back to the version written ${whenLabel(v.at, Date.now(), true)}. The text it replaced is the newest entry of notes_versions.`;
        return { ...d, items: d.items.map((x) => (x.id === i.id ? applyState(x, v) : x)) };
      });
      return text(msg);
    },
  );
}
