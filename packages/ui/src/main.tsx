import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Playground } from './Playground';
import { Workbench } from './wb/Workbench';
import { readFragment } from './fragment';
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
  return playground ? <Playground /> : <Workbench />;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
