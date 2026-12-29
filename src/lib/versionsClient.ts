/* A note's earlier versions, as the window asks for them: from /api/versions, in demo mode from memory. */
import type { Item } from '../types';
import { api } from './api';
import { demoKeepState, demoVersionList } from './demoVersions';
import { demoState } from './demoData';
import { infos, type NoteState, type Version, type VersionInfo } from './versions';

export async function loadVersions(item: Item): Promise<VersionInfo[]> {
  if (demoState.on) return infos(demoVersionList(item, item.id));
  return (await api<{ versions: VersionInfo[] }>(`/api/versions/${item.id}`)).versions;
}
export async function loadVersion(item: Item, id: string): Promise<Version> {
  if (demoState.on) return demoVersionList(item, item.id).find((v) => v.id === id)!;
  return api<Version>(`/api/versions/${item.id}/${id}`);
}
export async function keepVersion(item: Item, state: NoteState) {
  if (demoState.on) return demoKeepState(item, item.id, state);
  await api(`/api/versions/${item.id}`, { method: 'POST', json: state });
}
