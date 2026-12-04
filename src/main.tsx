import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

import App from './App';
import { loadAuth } from '@/lib/auth-client';
import { seedTheme } from '@/lib/theme';
import './index.css';

// Ahead of render, so the provider's initial read finds the key.
seedTheme();

// Matches vite's `base`, so the app works when mounted under a path prefix.
const basename = import.meta.env.BASE_URL.replace(/\/$/, '');

// Resolves whether a console is hosting us before anything renders, which is
// what lets `auth()` be read synchronously while an e-signature is collected.
// It never rejects: standalone, there simply is no client (lib/auth-client.ts).
void loadAuth().then(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <BrowserRouter basename={basename || undefined}>
        <App />
      </BrowserRouter>
    </React.StrictMode>,
  );
});
