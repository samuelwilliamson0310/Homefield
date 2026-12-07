import { signal } from '@preact/signals';

export type SwStatus = 'unsupported' | 'disabled' | 'registering' | 'active' | 'error';

export const swStatus = signal<SwStatus>('registering');
export const swVersion = signal<string | undefined>(undefined);
export const updateReady = signal(false);
let waiting: ServiceWorker | null = null;

/** Running as an installed home-screen app (iOS Safari or standard display-mode). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export interface NotificationCapabilities {
  notificationApi: boolean;
  pushApi: boolean;
  permission: NotificationPermission | 'unsupported';
  standalone: boolean;
  ios: boolean;
}

export function notificationCapabilities(): NotificationCapabilities {
  const notificationApi = typeof Notification !== 'undefined';
  return {
    notificationApi,
    pushApi: typeof window !== 'undefined' && 'PushManager' in window,
    permission: notificationApi ? Notification.permission : 'unsupported',
    standalone: isStandalone(),
    ios: isIos(),
  };
}

function track(reg: ServiceWorkerRegistration): void {
  const onWaiting = (sw: ServiceWorker | null) => {
    if (sw && navigator.serviceWorker.controller) {
      waiting = sw;
      updateReady.value = true;
    }
  };
  onWaiting(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const sw = reg.installing;
    sw?.addEventListener('statechange', () => {
      if (sw.state === 'installed') onWaiting(sw);
    });
  });
}

export async function registerServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator)) {
    swStatus.value = 'unsupported';
    return;
  }
  if (!import.meta.env.PROD) {
    swStatus.value = 'disabled';
    return;
  }
  try {
    const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    track(reg);
    await navigator.serviceWorker.ready;
    swStatus.value = 'active';
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'VERSION') swVersion.value = e.data.version;
      if (e.data?.type === 'OPEN_ALERT') location.hash = e.data.route;
    });
    navigator.serviceWorker.controller?.postMessage({ type: 'GET_VERSION' });
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading) return;
      reloading = true;
      location.reload();
    });
    // Check for a new version when the app returns to the foreground (at most hourly).
    let lastCheck = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - lastCheck > 3600_000) {
        lastCheck = Date.now();
        void reg.update();
      }
    });
  } catch {
    swStatus.value = 'error';
  }
}

export function applyUpdate(): void {
  waiting?.postMessage({ type: 'SKIP_WAITING' });
}

export async function checkForUpdate(): Promise<void> {
  const reg = await navigator.serviceWorker?.getRegistration();
  await reg?.update();
}
