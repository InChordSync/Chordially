import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { followSystemTheme } from './lib/theme';
import { createAppRouter } from './router';
import 'katex/dist/katex.min.css';
import '@chordially/design-system/tokens.css';
import '@chordially/design-system/components.css';
import '@chordially/design-system/patterns.css';
import './styles/staff.css';

followSystemTheme();
const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <App router={createAppRouter()} />
  </StrictMode>,
);
