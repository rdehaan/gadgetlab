import { lazy, StrictMode, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
const Playground = lazy(() => import('./Playground').then((m) => ({ default: m.Playground })));
import { Workbench } from './wb/Workbench';
import { readFragment } from './fragment';
import { initTheme } from './theme';
import './fonts.css';
import './styles.css';
import './wb/workbench.css';
import './wb/canvas/canvas.css';

/** `#playground` opens the milestone-0 ASP playground; anything else the workbench. */
function Root() {
  const [playground, setPlayground] = useState(() => readFragment().has('playground'));
  useEffect(() => {
    const on = () => setPlayground(readFragment().has('playground'));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return playground ? (
    <Suspense fallback={null}>
      <Playground />
    </Suspense>
  ) : (
    <Workbench />
  );
}

// Offline use (spec §10): browsers allow a service worker on https and on localhost.
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('./sw.js').catch(() => undefined);
}

initTheme();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
