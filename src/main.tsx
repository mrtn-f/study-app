import './polyfills';
import './demo';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles/fonts.css';
import './styles/base.css';
import './styles/designs.css';
import './styles/themes.css';
import './styles/cards.css';
import './styles/features.css';
import './styles/ink.css';
import './styles/pdf.css';
import './styles/mermaid.css';
import './lib/mermaid';
import { App } from './App';
import { StoreProvider } from './store';
import { WorkspaceProvider } from './workspace';

import { NATIVE } from './native/platform';

// iPad / iPhone: answer the app's /api calls on the device before anything loads (src/native/)
const ready = NATIVE ? import('./native/boot').then((m) => m.bootNative()) : Promise.resolve();

// libraries that aren't part of the start are fetched once the app is up, so their first use doesn't wait
const preload = () => void import('jszip').catch(() => {});
if ('requestIdleCallback' in window) requestIdleCallback(preload, { timeout: 5000 });
else setTimeout(preload, 2000); // Safari

void ready.then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {/* the stroke of Prism's icons (themes.css) */}
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
      <linearGradient id="irid" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#8fd8ff" />
        <stop offset="0.35" stopColor="#ffffff" />
        <stop offset="0.62" stopColor="#ffb36b" />
        <stop offset="1" stopColor="#8f9cff" />
      </linearGradient>
    </svg>
    <StoreProvider>
      <WorkspaceProvider>
        <App />
      </WorkspaceProvider>
    </StoreProvider>
  </StrictMode>,
));
