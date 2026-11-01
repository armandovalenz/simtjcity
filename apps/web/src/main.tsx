import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

// Placeholder root component. web-shell-auth replaces it with the app shell in src/app/.
function ScaffoldPlaceholder() {
  return <main>SimTJ City</main>;
}

const container = document.getElementById('root');
if (container === null) {
  throw new Error('Missing #root element in index.html');
}

createRoot(container).render(
  <StrictMode>
    <ScaffoldPlaceholder />
  </StrictMode>,
);
