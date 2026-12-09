import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app/App';
import { initFieldTheme } from '@/lib/theme';
import '@/styles/tokens.css';
import '@/styles/global.css';
import '@/styles/field-shell.css';

initFieldTheme();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Root element #root not found in document.');
}

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
