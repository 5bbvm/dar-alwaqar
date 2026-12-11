// The web entry (D-100): starts the session check at once, then mounts the app.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, startSession } from './app/app.tsx';
import { createServices } from './app/bootstrap.ts';
import './ui/tokens.css';

const root = document.getElementById('app');
if (root !== null) {
  const services = createServices(window);
  void startSession(services);
  createRoot(root).render(
    <StrictMode>
      <App services={services} />
    </StrictMode>,
  );
}
