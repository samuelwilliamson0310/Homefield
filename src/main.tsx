import { AlertBanner } from './ui/GameAlerts';
import { effect } from '@preact/signals';
import { render } from 'preact';
import { App } from './app';
import { prune } from './data/persist';
import { backgroundRefresh, installLifecycle, rescheduleAll } from './data/query';
import { registerServiceWorker } from './pwa';
import { settings } from './state/settings';
import { installTheme } from './ui/theme';
import './styles/app.css';

installTheme();
installLifecycle();

// Keep the scheduler in step with settings: the background-refresh switch and
// any change to refresh intervals or favorites re-plans every active query.
let first = true;
effect(() => {
  const s = settings.value;
  backgroundRefresh.value = s.backgroundRefresh;
  if (first) {
    first = false;
    return;
  }
  queueMicrotask(rescheduleAll);
});

render(<><App /><AlertBanner /></>, document.getElementById('app')!);

void registerServiceWorker();
// Drop persisted cache entries older than the retention window, after first paint.
setTimeout(() => void prune(), 4000);
