import './shared/a11y/tokens.css';
import './shared/a11y/base.css';
import { bootstrap } from './app/bootstrap';

const container = document.getElementById('root');
if (container === null) {
  throw new Error('Missing #root element in index.html');
}

// `bootstrap()` loads Runtime_Config, builds the app handles and renders the routes, or only the
// Config_Error_Page when the config is invalid (Requirements 13.1, 13.3).
void bootstrap(container);
