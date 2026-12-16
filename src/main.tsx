import './demo';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles/base.css';
import './styles/designs.css';
import './styles/cards.css';
import './styles/features.css';
import { App } from './App';
import { StoreProvider } from './store';
import { WorkspaceProvider } from './workspace';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StoreProvider>
      <WorkspaceProvider>
        <App />
      </WorkspaceProvider>
    </StoreProvider>
  </StrictMode>,
);
