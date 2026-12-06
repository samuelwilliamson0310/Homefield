import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { LEAGUES } from '../../config/leagues';
import type { DataCategory } from '../../domain/types';
import { appOnline, resetQueries } from '../../data/query';
import { clearAll, stats } from '../../data/persist';
import { resetUsage, sessionStartedAt, usage } from '../../data/usage';
import { formatDuration, relativeAge, zoneAbbreviation } from '../../lib/time';
import { PROVIDERS } from '../../providers/registry';
import { applyUpdate, checkForUpdate, isStandalone, notificationCapabilities, swStatus, swVersion, updateReady } from '../../pwa';
import { REFRESH_PRESETS, resetSettings, settings, updateSettings, type RefreshPreset, type RefreshSettings, type ThemeMode } from '../../state/settings';
import { errorText, useTick } from '../components/Freshness';

const COMMON_ZONES: Array<[string, string]> = [
  ['America/New_York', 'Eastern'],
  ['America/Chicago', 'Central'],
  ['America/Denver', 'Mountain'],
  ['America/Phoenix', 'Arizona'],
  ['America/Los_Angeles', 'Pacific'],
  ['America/Anchorage', 'Alaska'],
  ['Pacific/Honolulu', 'Hawaii'],
  ['America/Toronto', 'Toronto'],
  ['Europe/London', 'London'],
  ['Europe/Paris', 'Central Europe'],
  ['UTC', 'UTC'],
];

const TIERS: Array<{ key: keyof RefreshSettings; label: string; help: string; options: number[] }> = [
  { key: 'favoriteLive', label: 'Favorite team playing', help: 'Score and clock via a tiny status request', options: [10_000, 15_000, 20_000, 30_000, 60_000] },
  { key: 'live', label: 'Other live games', help: 'Full scoreboard refresh', options: [30_000, 45_000, 60_000, 120_000] },
  { key: 'soon', label: 'Starting within the hour', help: '', options: [120_000, 300_000, 600_000, 900_000] },
  { key: 'upcoming', label: 'Upcoming games', help: '', options: [900_000, 1_800_000, 3_600_000, 7_200_000] },
  { key: 'news', label: 'News', help: '', options: [600_000, 900_000, 1_800_000, 3_600_000] },
  { key: 'standings', label: 'Standings re-check on revisit', help: 'Standings also refresh automatically when a game ends', options: [600_000, 1_800_000, 3_600_000, 21_600_000] },
];

const CATEGORY_LABELS: Record<DataCategory, string> = {
  scoreboard: 'Scores',
  liveState: 'Live lane',
  gameDetail: 'Game center',
  teams: 'Teams',
  teamSchedule: 'Schedules',
  standings: 'Standings',
  news: 'News',
  rankings: 'Rankings',
};

function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return <input type="checkbox" role="switch" class="switch" checked={checked} aria-label={label} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />;
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  return (
    <div class="segmented" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={value === v} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

function ProviderTest({ id }: { id: string }) {
  const [state, setState] = useState<{ ok?: boolean; ms?: number; error?: string; running?: boolean }>({});
  const provider = PROVIDERS.find((p) => p.id === id);
  if (!provider?.ping) return null;
  const run = async () => {
    setState({ running: true });
    const t = performance.now();
    try {
      await provider.ping!();
      setState({ ok: true, ms: Math.round(performance.now() - t) });
    } catch (e) {
      setState({ ok: false, error: errorText(e) });
    }
  };
  return (
    <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
      {state.ok === true ? <span class="pill pill--ok">Reachable · {state.ms} ms</span> : null}
      {state.ok === false ? <span class="pill pill--bad">{state.error}</span> : null}
      <button class="btn btn--sm" onClick={run} disabled={state.running}>
        {state.running ? 'Testing…' : 'Test'}
      </button>
    </span>
  );
}

function CacheInfo() {
  const [info, setInfo] = useState<{ entries: number; approxBytes: number } | null>(null);
  const refresh = () => void stats().then(setInfo);
  useEffect(refresh, []);
  return (
    <>
      <div class="setting">
        <div class="setting__label">
          <b>Save data on this device</b>
          <small>Instant start-up and offline access to previously loaded scores, schedules and news.</small>
        </div>
        <Toggle label="Save data on this device" checked={settings.value.persistCache} onChange={(v) => updateSettings({ persistCache: v })} />
      </div>
      <div class="setting">
        <div class="setting__label">
          <b>Saved data</b>
          <small>{info ? `${info.entries} items · about ${(info.approxBytes / 1024 / 1024).toFixed(1)} MB (oldest removed after 3 weeks)` : 'Calculating…'}</small>
        </div>
        <button
          class="btn btn--sm btn--danger"
          onClick={async () => {
            await clearAll();
            if ('caches' in window) {
              const keys = await caches.keys();
              await Promise.all(keys.filter((k) => k.startsWith('homefield-img')).map((k) => caches.delete(k)));
            }
            resetQueries();
            refresh();
          }}
        >
          Clear
        </button>
      </div>
    </>
  );
}

export function SettingsPage() {
  const s = settings.value;
  const now = useTick(5000);
  const caps = notificationCapabilities();
  const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = [...COMMON_ZONES];
  if (deviceZone && !zones.some(([z]) => z === deviceZone)) zones.unshift([deviceZone, 'This device']);
  if (!zones.some(([z]) => z === s.timeZone)) zones.unshift([s.timeZone, s.timeZone]);
  const allZones: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  const u = usage.value;
  const totalReq = Object.values(u).reduce((a, b) => a + b.requests, 0);
  const totalBytes = Object.values(u).reduce((a, b) => a + b.bytes, 0);

  const setPreset = (p: RefreshPreset) => updateSettings(p === 'custom' ? { refreshPreset: 'custom' } : { refreshPreset: p, refresh: REFRESH_PRESETS[p] });

  return (
    <>
      <div class="settings-group">
        <h2>Appearance</h2>
        <div class="list">
          <div class="setting">
            <div class="setting__label">
              <b>Theme</b>
            </div>
            <Segmented<ThemeMode> label="Theme" value={s.theme} onChange={(theme) => updateSettings({ theme })} options={[['dark', 'Dark'], ['light', 'Light'], ['system', 'Auto']]} />
          </div>
          <div class="setting">
            <div class="setting__label">
              <b>Compact images</b>
              <small>Request logos and photos resized by the CDN (about 8× less data).</small>
            </div>
            <Toggle label="Compact images" checked={s.compactImages} onChange={(v) => updateSettings({ compactImages: v })} />
          </div>
        </div>
      </div>

      <div class="settings-group">
        <h2>Date & time</h2>
        <div class="list">
          <div class="setting">
            <div class="setting__label">
              <b>Time zone</b>
              <small>Currently {zoneAbbreviation(s.timeZone)}</small>
            </div>
            <select class="select" aria-label="Time zone" value={s.timeZone} onChange={(e) => updateSettings({ timeZone: (e.target as HTMLSelectElement).value })} style={{ maxWidth: 200 }}>
              <optgroup label="Common">
                {zones.map(([z, label]) => (
                  <option key={z} value={z}>
                    {label} ({z})
                  </option>
                ))}
              </optgroup>
              {allZones.length ? (
                <optgroup label="All time zones">
                  {allZones.map((z) => (
                    <option key={`all-${z}`} value={z}>
                      {z}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </div>
          <div class="setting">
            <div class="setting__label">
              <b>Clock</b>
            </div>
            <Segmented<'12' | '24'> label="Clock" value={s.hour12 ? '12' : '24'} onChange={(v) => updateSettings({ hour12: v === '12' })} options={[['12', '12-hour'], ['24', '24-hour']]} />
          </div>
        </div>
      </div>

      <div class="settings-group">
        <h2>Live updates</h2>
        <div class="list">
          <div class="setting" style={{ flexWrap: 'wrap' }}>
            <div class="setting__label">
              <b>Refresh speed</b>
              <small>Faster updates use more data and battery.</small>
            </div>
            <Segmented<RefreshPreset>
              label="Refresh speed"
              value={s.refreshPreset}
              onChange={setPreset}
              options={[['realtime', 'Real-time'], ['balanced', 'Balanced'], ['saver', 'Saver'], ['custom', 'Custom']]}
            />
          </div>
          {TIERS.map((t) => (
            <div key={t.key} class="setting">
              <div class="setting__label">
                <b>{t.label}</b>
                {t.help ? <small>{t.help}</small> : null}
              </div>
              {s.refreshPreset === 'custom' ? (
                <select
                  class="select"
                  aria-label={t.label}
                  value={String(s.refresh[t.key])}
                  onChange={(e) => updateSettings({ refresh: { ...s.refresh, [t.key]: Number((e.target as HTMLSelectElement).value) } })}
                >
                  {[...new Set([...t.options, s.refresh[t.key]])].sort((a, b) => a - b).map((ms) => (
                    <option key={ms} value={String(ms)}>
                      every {formatDuration(ms)}
                    </option>
                  ))}
                </select>
              ) : (
                <span class="pill num">every {formatDuration(s.refresh[t.key])}</span>
              )}
            </div>
          ))}
          <div class="setting">
            <div class="setting__label">
              <b>Final scores</b>
              <small>Stop refreshing once the result is confirmed.</small>
            </div>
            <span class="pill">Automatic</span>
          </div>
          <div class="setting">
            <div class="setting__label">
              <b>Keep updating in the background</b>
              <small>Off: updates pause when the app is hidden and catch up instantly when you return. iOS suspends background web apps regardless.</small>
            </div>
            <Toggle label="Keep updating in the background" checked={s.backgroundRefresh} onChange={(v) => updateSettings({ backgroundRefresh: v })} />
          </div>
        </div>
      </div>

      <div class="settings-group">
        <h2>Data providers</h2>
        <div class="list">
          {PROVIDERS.filter((p) => p.id !== 'demo').map((p) => {
            const covered = LEAGUES.filter((l) => p.supports(l, 'scoreboard'));
            const enabled = !s.disabledProviders.includes(p.id);
            const pu = u[p.id];
            return (
              <div key={p.id} class="setting" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
                <div class="setting__label" style={{ minWidth: 220 }}>
                  <b>
                    {p.name}{' '}
                    <span class={`pill ${p.latency === 'live' ? 'pill--ok' : 'pill--warn'}`}>{p.latency === 'live' ? 'Real-time' : 'Delayed'}</span>
                  </b>
                  <small>{p.description}</small>
                  <small>Covers: {covered.map((l) => l.name).join(', ')}</small>
                  <small>
                    Data:{' '}
                    {(['scoreboard', 'liveState', 'gameDetail', 'teamSchedule', 'standings', 'news', 'rankings'] as DataCategory[])
                      .filter((c) => LEAGUES.some((l) => p.supports(l, c)) || (c === 'news' && p.supports(undefined, c)))
                      .map((c) => CATEGORY_LABELS[c])
                      .join(', ')}
                  </small>
                  <small style={{ fontStyle: 'italic' }}>{p.termsNote}</small>
                  {pu ? (
                    <small>
                      Last success {pu.lastSuccessAt ? relativeAge(pu.lastSuccessAt, now) : 'never'}
                      {pu.lastFailureAt ? ` · last failure ${relativeAge(pu.lastFailureAt, now)}` : ''}
                    </small>
                  ) : null}
                </div>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginLeft: 'auto' }}>
                  <ProviderTest id={p.id} />
                  <Toggle
                    label={`Use ${p.name}`}
                    checked={enabled}
                    onChange={(v) => updateSettings({ disabledProviders: v ? s.disabledProviders.filter((x) => x !== p.id) : [...s.disabledProviders, p.id] })}
                  />
                </div>
              </div>
            );
          })}
          <div class="setting">
            <div class="setting__label">
              <b>Demo mode</b>
              <small>Replace all data with clearly labelled fictional teams and scores. For trying the app without a connection.</small>
            </div>
            <Toggle label="Demo mode" checked={s.demoMode} onChange={(v) => updateSettings({ demoMode: v })} />
          </div>
        </div>
        <p class="help">
          Each league can use a different provider per data type, and the app falls back to cached data or another enabled provider if one fails. Paid providers are never enabled automatically.
        </p>
      </div>

      <div class="settings-group">
        <h2>Notifications</h2>
        <div class="list">
          <div class="setting" style={{ alignItems: 'flex-start' }}>
            <div class="setting__label">
              <b>Game alerts</b>
              <small>
                Planned for Phase 4. Alerts while the app is closed need a push server that watches games around the clock; ChatGPT Sites does not document background jobs or web push, and Homefield won’t add a paid
                service for it.
              </small>
              <small>
                This device: Notifications API {caps.notificationApi ? 'yes' : 'no'} · Push API {caps.pushApi ? 'yes' : 'no'} · Permission {caps.permission} · {caps.standalone ? 'installed app' : 'browser tab'}
                {caps.ios && !caps.standalone ? ' · On iPhone, web notifications require adding Homefield to the Home Screen first.' : ''}
              </small>
            </div>
            <span class="pill">Not yet</span>
          </div>
        </div>
      </div>

      <div class="settings-group">
        <h2>Data usage (this session)</h2>
        <div class="list">
          <div class="setting" style={{ display: 'block' }}>
            <dl class="kv">
              <dt>Session started</dt>
              <dd>{relativeAge(sessionStartedAt, now)}</dd>
              <dt>Requests</dt>
              <dd>{totalReq}</dd>
              <dt>Data processed</dt>
              <dd>{(totalBytes / 1024).toFixed(0)} KB (transferred compressed, typically ~5–8× smaller)</dd>
              {Object.entries(u).map(([id, x]) => (
                <Fragment key={id}>
                  <dt>{PROVIDERS.find((p) => p.id === id)?.name ?? id}</dt>
                  <dd>
                    {x.requests} req · {x.failures} failed · {(x.bytes / 1024).toFixed(0)} KB · avg {x.requests - x.failures > 0 ? Math.round(x.totalLatencyMs / (x.requests - x.failures)) : 0} ms
                  </dd>
                </Fragment>
              ))}
            </dl>
            <button class="btn btn--sm" style={{ marginTop: 10 }} onClick={resetUsage}>
              Reset counters
            </button>
          </div>
        </div>
      </div>

      <div class="settings-group">
        <h2>Offline & cache</h2>
        <div class="list">
          <CacheInfo />
          <div class="setting">
            <div class="setting__label">
              <b>App installation</b>
              <small>
                {isStandalone() ? 'Running as an installed app.' : 'In Safari, tap Share → Add to Home Screen to install.'} Offline support: {swStatus.value}
                {swVersion.value ? ` (v${swVersion.value})` : ''}
              </small>
            </div>
            {updateReady.value ? (
              <button class="btn btn--sm btn--primary" onClick={applyUpdate}>
                Update now
              </button>
            ) : (
              <button class="btn btn--sm" onClick={() => void checkForUpdate()} disabled={swStatus.value !== 'active'}>
                Check for update
              </button>
            )}
          </div>
        </div>
      </div>

      <div class="settings-group">
        <h2>Connection</h2>
        <div class="list">
          <div class="setting">
            <div class="setting__label">
              <b>Network</b>
              <small>{appOnline.value ? 'Online' : 'Offline: showing saved data'}</small>
            </div>
            <span class={`pill ${appOnline.value ? 'pill--ok' : 'pill--bad'}`}>{appOnline.value ? 'Online' : 'Offline'}</span>
          </div>
        </div>
      </div>

      <div class="settings-group">
        <h2>About</h2>
        <div class="list">
          <div class="setting" style={{ display: 'block' }}>
            <dl class="kv">
              <dt>Version</dt>
              <dd>
                {__APP_VERSION__} · built {new Date(__BUILD_TIME__).toLocaleDateString()}
              </dd>
              <dt>Monthly cost</dt>
              <dd>$0: no paid APIs or services</dd>
            </dl>
            <p class="faint" style={{ fontSize: 12, margin: '10px 0 0' }}>
              Homefield is a personal project, not affiliated with ESPN, TheSportsDB or any league. Team names and logos belong to their owners.
            </p>
            <button
              class="btn btn--sm btn--danger"
              style={{ marginTop: 12 }}
              onClick={() => {
                if (confirm('Reset all settings and favorites to defaults?')) resetSettings();
              }}
            >
              Reset all settings
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
