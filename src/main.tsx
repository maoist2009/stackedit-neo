import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Clean up any poisoned v1-v3 caches and manage Service Worker safely
if ('caches' in window) {
  caches.keys().then((keys) => {
    keys.forEach((key) => {
      if (
        key.startsWith('stackedit-vditor-') ||
        key === 'stackedit-pwa-v3' ||
        key === 'stackedit-pwa-v4'
      ) {
        caches.delete(key);
      }
    });
  });
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    if (import.meta.env.DEV) {
      // Unregister stale SW in Vite dev mode so module HMR/dev files are never served stale
      navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((reg) => reg.unregister());
      });
    } else {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          reg.update().catch(() => {});
        })
        .catch((err) => {
          console.warn('PWA ServiceWorker registration failed:', err);
        });
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
