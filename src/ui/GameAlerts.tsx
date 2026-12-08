import type { Game } from '../domain/types';
import { gameHref, href } from '../lib/router';
import { IconBell } from './icons';
import { signal, effect } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import {
  check,
  choices,
  supports,
  gameRule,
  expiredGame,
  type Kind,
  type Rules,
  type History,
  type Notice,
} from '../../alerts/events';
import { ALERTS_URL } from '../config/alerts';
import { notificationCapabilities, swStatus } from '../pwa';
import { settings } from '../state/settings';

type Device = { url: string; token: string; synced: string };
const key = 'homefield.game-alerts.v1';
type GameNames = Record<string, string>;
function read(): { names?: GameNames; rules: Rules; device?: Device } {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null') || { rules: {} };
  } catch {
    return { rules: {} };
  }
}
const initial = read();
const rules = signal<Rules>(initial.rules);
const device = signal(initial.device);
const names = signal<GameNames>(initial.names ?? {});
const error = signal('');
const notices = signal<Notice[]>([]);
/** Phone sign-up in progress, and its last success message. */
const phoneBusy = signal(false);
const phoneNote = signal('');
const active = () => Object.keys(rules.value).length > 0;
effect(() => {
  const favorites = new Set(settings.value.favoriteTeams.map((t) => t.key));
  const keep = (k: string) => (gameRule(k) ? !expiredGame(k, Date.now()) : favorites.has(k));
  if (Object.keys(rules.value).some((k) => !keep(k)))
    rules.value = Object.fromEntries(Object.entries(rules.value).filter(([k]) => keep(k)));
  const saved = JSON.stringify({
    rules: rules.value,
    device: device.value,
    names: Object.fromEntries(Object.entries(names.value).filter(([k]) => rules.value[k])),
  });
  try {
    localStorage.setItem(key, saved);
  } catch {
    error.value = 'This device cannot save your alert preferences.';
  }
});

class ServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const MESSAGES: Record<string, string> = {
  origin: 'Phone notifications only work on the published Homefield site.',
  busy: 'Already confirming this phone. Wait a few seconds and try again.',
  full: 'Homefield’s alert service is full right now. In-app alerts still work.',
  expired: 'This phone’s notification subscription was refused. Try again.',
  proof: 'The confirmation didn’t match. Try again.',
  'unknown-device': 'This phone isn’t signed up anymore. Turn phone notifications on again.',
};

async function request(url: string, path: string, token?: string, data: object = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const response = await fetch(url + '/' + path, {
    method: 'POST',
    keepalive: path === 'save',
    redirect: 'error',
    headers,
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(18000),
  });
  if (!response.ok) {
    const code = String(((await response.json().catch(() => ({}))) as { error?: string }).error ?? response.status);
    throw new ServiceError(code, MESSAGES[code] ?? 'Could not reach Homefield’s alert service. Try again.');
  }
  return response.json();
}

/** Why phone notifications can't be offered here, or undefined when they can. */
export function phoneBlocker(): string | undefined {
  const caps = notificationCapabilities();
  if (!ALERTS_URL) return 'Phone notifications aren’t set up for this copy of Homefield. In-app alerts still work.';
  if (caps.ios && !caps.standalone)
    return 'In Safari, tap Share → Add to Home Screen, then open Homefield from that icon to get alerts on your Lock Screen.';
  if (!caps.pushApi || !caps.notificationApi || !('serviceWorker' in navigator)) return 'This browser doesn’t support push notifications.';
  if (caps.permission === 'denied') return 'Notifications are blocked. Allow Homefield in your device’s notification settings.';
  if (swStatus.value !== 'active') return 'Finishing the app update. Reopen Homefield if this continues.';
  return undefined;
}

/**
 * Waits for the confirmation push: the service worker hands its proof to the
 * page (or keeps it until asked, in case the page wasn't listening yet).
 */
function waitForProof(attempt: string, ms = 45000): { proof: Promise<string>; cancel: () => void } {
  const sw = navigator.serviceWorker;
  let stop = () => {};
  const proof = new Promise<string>((resolve, reject) => {
    const on = (e: MessageEvent) => {
      if (e.data?.type === 'PUSH_PROOF' && e.data.attempt === attempt && typeof e.data.proof === 'string') {
        stop();
        resolve(e.data.proof);
      }
    };
    const ask = setInterval(() => sw.controller?.postMessage({ type: 'GET_PROOF', attempt }), 1500);
    const timer = setTimeout(() => {
      stop();
      reject(Error('The confirmation notification didn’t arrive. Check that notifications are allowed for Homefield and try again.'));
    }, ms);
    stop = () => {
      clearInterval(ask);
      clearTimeout(timer);
      sw.removeEventListener('message', on);
    };
    sw.addEventListener('message', on);
  });
  proof.catch(() => {});
  return { proof, cancel: () => stop() };
}

/**
 * One tap: allow notifications, subscribe, confirm with an encrypted push and
 * sign this phone up with Homefield's alert service. Nothing to type.
 */
export async function enablePhoneAlerts(): Promise<boolean> {
  if (device.value) return true;
  if (phoneBusy.value || phoneBlocker()) return false;
  phoneBusy.value = true;
  phoneNote.value = '';
  error.value = '';
  let sub: PushSubscription | undefined;
  let wait: ReturnType<typeof waitForProof> | undefined;
  try {
    // Ask first, while the tap still counts as a user gesture (required on iPhone).
    if ((await Notification.requestPermission()) !== 'granted')
      throw Error('Allow notifications for Homefield in your device’s notification settings.');
    const { key } = await request(ALERTS_URL, 'public-key');
    const reg = await navigator.serviceWorker.ready;
    const old = await reg.pushManager.getSubscription();
    if (old) await old.unsubscribe();
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const json = sub.toJSON();
    const attempt = crypto.randomUUID();
    wait = waitForProof(attempt);
    await request(ALERTS_URL, 'challenge', undefined, { sub: json, attempt });
    const proof = await wait.proof;
    const prefs = rules.value;
    const { token } = await request(ALERTS_URL, 'enroll', proof, { sub: json, rules: prefs, attempt });
    device.value = { url: ALERTS_URL, token, synced: JSON.stringify(prefs) };
    phoneNote.value = 'Phone notifications are on.';
    // Replace the "Turning on…" confirmation with the result.
    void reg
      .showNotification('Homefield', { body: 'Game alerts are on for this device.', tag: 'homefield-test', icon: new URL('icons/icon-192.png', document.baseURI).href, data: { route: '#/settings' } })
      .catch(() => {});
    return true;
  } catch (e) {
    wait?.cancel();
    if (sub && !device.value) await sub.unsubscribe().catch(() => false);
    error.value = e instanceof TypeError ? 'Could not reach Homefield’s alert service. Check your connection and try again.' : e instanceof Error ? e.message : 'Try again.';
    return false;
  } finally {
    phoneBusy.value = false;
  }
}

/** Turning on a first alert also turns on phone notifications, once per visit, when this device can get them. */
let offered = false;
function offerPhone() {
  if (offered || device.value || phoneBusy.value || phoneBlocker()) return;
  offered = true;
  void enablePhoneAlerts();
}

function PhoneButton({ label = 'Turn on phone notifications' }: { label?: string }) {
  return (
    <button class="btn btn--sm btn--primary" disabled={phoneBusy.value} onClick={() => void enablePhoneAlerts()}>
      {phoneBusy.value ? 'Turning on…' : label}
    </button>
  );
}

let syncing = false;
async function sync() {
  const d = device.value;
  const next = JSON.stringify(rules.value);
  if (!d || d.synced === next || syncing) return;
  syncing = true;
  try {
    await request(d.url, 'save', d.token, { rules: rules.value });
    if (device.value === d) device.value = { ...d, synced: next };
    error.value = '';
  } catch {
    error.value = 'Phone settings haven’t synced. Previous alerts may continue. Retry when online.';
  } finally {
    syncing = false;
  }
  if (device.value !== d) void sync();
}
effect(() => {
  if (device.value && device.value.synced !== JSON.stringify(rules.value)) {
    const timer = setTimeout(sync, 450);
    return () => clearTimeout(timer);
  }
});

export function AlertBanner() {
  useEffect(() => {
    let busy = false;
    let history: History = {};
    const poll = async () => {
      if (busy || document.hidden || !navigator.onLine) return;
      if (Object.keys(rules.value).some((k) => expiredGame(k, Date.now()))) {
        rules.value = Object.fromEntries(Object.entries(rules.value).filter(([k]) => !expiredGame(k, Date.now())));
      }
      if (device.value) {
        void sync();
        return;
      }
      if (!active()) {
        history = {};
        return;
      }
      busy = true;
      try {
        await check(rules.value, history, async (n) => {
          if (!device.value && !document.hidden && active()) notices.value = [...notices.value, n];
        });
      } finally {
        busy = false;
      }
    };
    const stop = effect(() => {
      void rules.value;
      void device.value;
      void poll();
    });
    const timer = setInterval(poll, 60000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      stop();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, []);
  const n = notices.value[0];
  const dismiss = () => {
    notices.value = notices.value.slice(1);
  };
  useEffect(() => {
    if (n) {
      const timer = setTimeout(dismiss, 9000);
      return () => clearTimeout(timer);
    }
  }, [n]);
  if (!n) return null;
  return (
    <div role="status" class="game-banner">
      <a href={n.route} onClick={dismiss}>
        <b>{n.title}</b>
        <br />
        {n.body}
      </a>
      <button aria-label="Dismiss alert" onClick={dismiss}>
        ×
      </button>
    </div>
  );
}

function changeRule(id: string, values: Kind[]) {
  const updated = { ...rules.value };
  if (values.length) updated[id] = values;
  else delete updated[id];
  rules.value = updated;
  if (device.value) void sync();
  else if (values.length) offerPhone();
}

function AlertOptions({ id, live = false }: { id: string; live?: boolean }) {
  const list = (rules.value[id] ?? []).filter(k => !live || (k !== 'soon' && k !== 'start'));
  return (
    <>
      {(Object.keys(choices) as Kind[])
        .filter((k) => !live || (k !== 'soon' && k !== 'start'))
        .map((kind) => (
          <label class="setting" key={kind}>
            <span class="setting__label">{choices[kind]}</span>
            <input
              type="checkbox"
              class="switch"
              role="switch"
              checked={list.includes(kind)}
              onChange={(e) =>
                changeRule(id, e.currentTarget.checked ? [...list, kind] : list.filter((k) => k !== kind))
              }
            />
          </label>
        ))}
    </>
  );
}

export function MatchAlerts({ game }: { game: Game }) {
  const [expanded, setExpanded] = useState(false);
  const prefix = game.leagueId + ':game:' + game.id + ':';
  const start = Math.floor(Date.parse(game.date) / 1000);
  const existing = Object.keys(rules.value).find((k) => k.startsWith(prefix));
  const id = existing ?? prefix + start;
  const live = game.status.state === 'in';
  const finished = game.status.state === 'post' || game.status.completed || game.status.code === 'canceled';
  if (finished) return null;
  if (!supports(id) || settings.value.demoMode || expiredGame(id, Date.now()))
    return <p class="note">Game alerts are unavailable for this matchup.</p>;
  const on = !!existing;
  const teamOn = [game.home, game.away].some((c) => rules.value[c.team.key]?.length);
  const d = device.value;
  const pending = d && d.synced !== JSON.stringify(rules.value);
  return (
    <div class="match-alert">
      <div class="match-alert-row">
        <button
          class="match-bell"
          aria-pressed={on}
          onClick={() => {
            if (!on)
              names.value = { ...names.value, [id]: game.away.team.shortName + ' at ' + game.home.team.shortName };
            changeRule(id, on ? [] : live ? ['score', 'final'] : ['start', 'score', 'final']);
            setExpanded(!on);
          }}
        >
          <IconBell width={19} height={19} />
          {on ? 'Game alerts on' : 'Notify me'}
        </button>
        {on && (
          <button class="match-edit" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Done' : 'Customize'}
          </button>
        )}
      </div>
      {on && expanded && (
        <div class="match-options">
          <AlertOptions id={id} live={live} />
        </div>
      )}
      <div class="match-feedback" role="status">
        {error.value && pending ? (
          <>
            <span>{error.value}</span> <button onClick={() => void sync()}>Retry</button>
          </>
        ) : pending ? (
          'Saving alerts…'
        ) : on && !d ? (
          phoneBusy.value ? (
            <span>Turning on phone notifications…</span>
          ) : phoneBlocker() ? (
            <span>
              In-app only. {phoneBlocker()} <a href={href('/settings')}>Settings</a>
            </span>
          ) : (
            <span>
              {error.value ? <>{error.value} </> : 'In-app only. '}
              <button onClick={() => void enablePhoneAlerts()}>Turn on phone notifications</button>
            </span>
          )
        ) : on && notificationCapabilities().permission !== 'granted' ? (
          'Allow Homefield notifications in device settings.'
        ) : null}
        {teamOn && <span>Team alerts still apply. Matching alerts are sent once.</span>}
      </div>
    </div>
  );
}
export function GameAlerts() {
  const caps = notificationCapabilities();
  const teams = settings.value.favoriteTeams;
  const d = device.value;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    phoneNote.value = '';
    error.value = '';
    try {
      await fn();
    } catch (e) {
      error.value =
        e instanceof TypeError
          ? 'Could not reach Homefield’s alert service. Check your connection and try again.'
          : e instanceof Error
            ? e.message
            : 'Try again.';
    } finally {
      setBusy(false);
    }
  };
  const turnOff = async () => {
    if (!d) return;
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub && !(await sub.unsubscribe())) throw Error('Could not unsubscribe. Try again.');
    device.value = undefined;
    try {
      await request(d.url, 'remove', d.token);
      setMessage('Phone notifications are off. In-app alerts continue while Homefield is open.');
    } catch {
      setMessage('Phone notifications stopped on this device. The service forgets it at its next send.');
    }
  };
  const blocker = d ? undefined : phoneBlocker();
  const status = busy || phoneBusy.value ? 'Working…' : error.value || message || phoneNote.value;
  return (
    <section class="settings-group">
      <h2>Game alerts</h2>
      <div class="list">
        <div class="setting">
          <div class="setting__label">
            <b>{!active() ? 'Alerts off' : d ? 'Phone alerts' : 'In-app alerts'}</b>
            <small>
              {teams.length
                ? 'Choose alerts for each favorite. Scores are checked about once a minute.'
                : 'Tap Notify me in a game or add a team in Favorites.'}{' '}
              {!d && 'Alerts appear only while Homefield is open.'}
            </small>
          </div>
          {active() && (
            <button
              class="btn btn--sm"
              onClick={() => {
                rules.value = {};
                notices.value = [];
              }}
            >
              Turn all off
            </button>
          )}
        </div>
        {Object.keys(rules.value)
          .filter((k) => gameRule(k))
          .sort((a, b) => gameRule(a)!.start - gameRule(b)!.start)
          .map((id) => {
            const g = gameRule(id)!;
            return (
              <div class="setting" key={id}>
                <a class="setting__label" href={gameHref(g.league, g.id)}>
                  <b>{names.value[id] || g.league.toUpperCase() + ' game'}</b>
                  <small>
                    {new Date(g.start).toLocaleDateString(undefined, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                    })}{' '}
                    · Game alerts
                  </small>
                </a>
                <button class="btn btn--sm" onClick={() => changeRule(id, [])}>
                  Turn off
                </button>
              </div>
            );
          })}
        {teams.map((t) => {
          const list = rules.value[t.key] || [];
          return (
            <details key={t.key} class="alert-team">
              <summary>
                {t.logo && <img src={t.logoDark || t.logo} width="32" height="32" alt="" />}
                <b>{t.displayName}</b>
                <span>{supports(t.key) ? list.length || 'Off' : 'Unavailable'}</span>
              </summary>
              {supports(t.key) ? (
                <AlertOptions id={t.key} />
              ) : (
                <p class="help">This league has no supported live alert feed.</p>
              )}
            </details>
          );
        })}
        <div class="setting">
          <div class="setting__label">
            <b>Lock Screen notifications</b>
            {d ? (
              <>
                <small>
                  {caps.permission !== 'granted'
                    ? 'Notifications are blocked. Allow Homefield in your device’s notification settings.'
                    : d.synced === JSON.stringify(rules.value)
                      ? 'On for this device. Alerts arrive even when Homefield is closed.'
                      : 'Saving your alert choices…'}
                </small>
                <div class="alert-actions">
                  <button
                    class="btn btn--sm"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        await request(d.url, 'test', d.token);
                        setMessage('Test sent. Check your notifications.');
                      })
                    }
                  >
                    Send test
                  </button>
                  {d.synced !== JSON.stringify(rules.value) && (
                    <button class="btn btn--sm" onClick={() => void sync()}>
                      Retry sync
                    </button>
                  )}
                  <button class="btn btn--sm" disabled={busy} onClick={() => run(turnOff)}>
                    Turn off
                  </button>
                </div>
              </>
            ) : blocker ? (
              <small>{blocker}</small>
            ) : (
              <>
                <small>Get alerts even when Homefield is closed. One tap: allow notifications when asked and you’re done.</small>
                <div class="alert-actions">
                  <PhoneButton />
                </div>
              </>
            )}
            <small role="status">{status}</small>
          </div>
        </div>
      </div>
    </section>
  );
}
