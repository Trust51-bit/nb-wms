import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.js';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';

const root = document.getElementById('radice');
if (root === null) throw new Error('Missing #radice element');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
