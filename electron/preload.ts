import { contextBridge, ipcRenderer } from 'electron';

/*
 * The page tells the window whether something isn't saved yet (src/store.tsx), so closing waits only then (main.ts). `pdf` makes a PDF of
 * a web page it built (a printed note), which a browser can only do through its print window. `pick` and `read`: files and folders chosen in one window (pick.ts).
 */
contextBridge.exposeInMainWorld('mystudyShell', { unsaved: (on: boolean) => ipcRenderer.send('unsaved', !!on), pdf: (html: string): Promise<Uint8Array> => ipcRenderer.invoke('pdf', String(html)), pick: () => ipcRenderer.invoke('pick'), read: (full: string): Promise<Uint8Array> => ipcRenderer.invoke('pick-read', String(full)) });
