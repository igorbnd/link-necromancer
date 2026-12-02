import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { Haunts } from './Haunts.js';
import { Scenery } from './Scenery.js';
import { SiteHeader } from './SiteHeader.js';
import './styles.css';
import './spooky.css';
import './haunts.css';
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
    <Haunts />
    <SiteHeader />
    <App />
  </StrictMode>,
);
