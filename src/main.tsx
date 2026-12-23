import './polyfills';
import './demo';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles/base.css';
import './styles/designs.css';
import './styles/themes.css';
import './styles/cards.css';
import './styles/features.css';
import './styles/ink.css';
import './styles/pdf.css';
import { App } from './App';
import { StoreProvider } from './store';
import { WorkspaceProvider } from './workspace';

import { NATIVE } from './native/platform';

// iPad / iPhone: answer the app's /api calls on the device before anything loads (src/native/)
const ready = NATIVE ? import('./native/boot').then((m) => m.bootNative()) : Promise.resolve();

void ready.then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StoreProvider>
      <WorkspaceProvider>
        <App />
      </WorkspaceProvider>
    </StoreProvider>
  </StrictMode>,
));
