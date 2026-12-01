import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { GhostMark, Scenery } from './Scenery.js';
import './styles.css';
import './spooky.css';
import { cssVariables } from './theme.js';

const style = document.createElement('style');
style.textContent = cssVariables();
document.head.append(style);

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <a className="skip-link" href="#main">
      Skip to results
    </a>
    <Scenery />
    <header className="site-header">
      <h1>
        <GhostMark /> Link Necromancer
      </h1>
      <p>Finds dead and zombie links, finds where they went, and proves the replacement.</p>
    </header>
    <App />
  </StrictMode>,
);
