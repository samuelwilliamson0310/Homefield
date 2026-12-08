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
const active = () => Object.keys(rules.value).length > 0;
const deploy =
  'https://deploy.workers.cloudflare.com/?url=https://github.com/samuelwilliamson0310/Homefield/tree/main/alerts';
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

async function request(url: string, path: string, token: string, data: object = {}) {
  const response = await fetch(url + '/' + path, {
    method: 'POST',
    keepalive: path === 'save',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(18000),
  });
  if (!response.ok)
    throw Error(
      response.status === 401
        ? 'Check your pairing code or reconnect this device.'
        : response.status === 503
          ? 'Set a private pairing code of at least 12 characters in Cloudflare.'
          : response.status === 410
            ? 'This subscription expired. Disconnect and reconnect.'
            : 'Could not send the alert. Check the service and try again.',
    );
  return response.json();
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
          <span>
            In-app only. <a href={href('/settings')}>Set up phone alerts</a>
          </span>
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
  const [url, setUrl] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    error.value = '';
    try {
      await fn();
    } catch (e) {
      error.value =
        e instanceof TypeError
          ? 'Could not connect. Check the Worker URL and your connection.'
          : e instanceof Error
            ? e.message
            : 'Try again.';
    } finally {
      setBusy(false);
    }
  };
  const connect = async () => {
    const origin = new URL(url.trim()).origin;
    if (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(origin))
      throw Error('Enter the HTTPS address ending in .workers.dev.');
    if ((await Notification.requestPermission()) !== 'granted')
      throw Error('Allow notifications for Homefield in your device settings.');
    const { key: publicKey } = await request(origin, 'key', code.trim());
    const reg = await navigator.serviceWorker.ready;
    const old = await reg.pushManager.getSubscription();
    if (old) await old.unsubscribe();
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
    try {
      const prefs = rules.value;
      const { token } = await request(origin, 'connect', code.trim(), { sub, rules: prefs });
      device.value = { url: origin, token, synced: JSON.stringify(prefs) };
      setCode('');
      setMessage('Test sent. Look for a Homefield notification.');
    } catch (e) {
      await sub.unsubscribe();
      throw e;
    }
  };
  const disconnect = async () => {
    if (!d) return;
    const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub && !(await sub.unsubscribe())) throw Error('Could not unsubscribe. Try again.');
    device.value = undefined;
    try {
      await request(d.url, 'remove', d.token);
    } catch {
      setMessage('Phone alerts stopped locally. The service may retain this expired subscription until the next send.');
    }
  };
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
                    ? 'Notifications are blocked. Allow Homefield in Settings.'
                    : d.synced === JSON.stringify(rules.value)
                      ? 'Connected on this device'
                      : 'Sync pending'}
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
                  <button class="btn btn--sm" disabled={busy} onClick={() => run(disconnect)}>
                    Disconnect
                  </button>
                </div>
              </>
            ) : caps.ios && !caps.standalone ? (
              <small>
                In Safari, tap Share → Add to Home Screen. Open Homefield from that icon to enable phone alerts.
              </small>
            ) : !caps.pushApi || !caps.notificationApi ? (
              <small>This browser doesn’t support push notifications.</small>
            ) : (
              <details class="alert-setup">
                <summary>Set up background alerts</summary>
                <small>
                  Deploy your own score checker on Cloudflare. Choose a unique pairing code of at least 12 characters.
                  The service stores your push subscription and alert choices.
                </small>
                <a href={deploy} target="_blank" rel="noreferrer">
                  Set up on Cloudflare ↗
                </a>
                <input
                  aria-label="Worker URL"
                  placeholder="https://…workers.dev"
                  type="url"
                  value={url}
                  onInput={(e) => setUrl(e.currentTarget.value)}
                />
                <input
                  aria-label="Pairing code"
                  placeholder="Pairing code"
                  type="password"
                  value={code}
                  onInput={(e) => setCode(e.currentTarget.value)}
                />
                <button
                  class="btn"
                  disabled={busy || !url || code.trim().length < 12 || swStatus.value !== 'active'}
                  onClick={() => run(connect)}
                >
                  Connect &amp; send test
                </button>
                {swStatus.value !== 'active' && (
                  <small>Waiting for the app update. Reopen Homefield if this continues.</small>
                )}
              </details>
            )}
            <small role="status">{busy ? 'Working…' : error.value || message}</small>
          </div>
        </div>
      </div>
    </section>
  );
}
