import { contextBridge, ipcRenderer } from 'electron';

/* The page tells the window whether something isn't saved yet (src/store.tsx), so closing waits only then (main.ts). */
contextBridge.exposeInMainWorld('mystudyShell', { unsaved: (on: boolean) => ipcRenderer.send('unsaved', !!on) });
