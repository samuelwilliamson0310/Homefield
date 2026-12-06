/**
 * Date/time helpers. All user-facing formatting goes through the user's chosen
 * time zone (default America/New_York) and clock (default 12-hour).
 *
 * "Date keys" are YYYYMMDD strings. ESPN groups games into days using US
 * Eastern time, so provider date keys are computed in that zone.
 */

export const PROVIDER_DAY_ZONE = 'America/New_York';

const partsCache = new Map<string, Intl.DateTimeFormat>();
function dtf(timeZone: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = timeZone + JSON.stringify(opts);
  let f = partsCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone, ...opts });
    partsCache.set(key, f);
  }
  return f;
}

export function dateKeyInZone(date: Date, timeZone: string): string {
  const parts = dtf(timeZone, { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}${get('month')}${get('day')}`;
}

export function todayKey(timeZone: string, now: Date = new Date()): string {
  return dateKeyInZone(now, timeZone);
}

/** Parse YYYYMMDD into a UTC-noon Date (safe for day arithmetic across DST). */
export function keyToDate(key: string): Date {
  const y = Number(key.slice(0, 4));
  const m = Number(key.slice(4, 6));
  const d = Number(key.slice(6, 8));
  return new Date(Date.UTC(y, m - 1, d, 12));
}

export function addDays(key: string, days: number): string {
  const d = keyToDate(key);
  d.setUTCDate(d.getUTCDate() + days);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function isValidDateKey(key: string | undefined): key is string {
  return !!key && /^\d{8}$/.test(key) && !Number.isNaN(keyToDate(key).getTime());
}

/** "Sun, Dec 6" for a date key (no zone shift: the key already names the day). */
export function formatDateKey(key: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }): string {
  return dtf('UTC', opts).format(keyToDate(key));
}

export function formatTime(iso: string, timeZone: string, hour12: boolean): string {
  return dtf(timeZone, { hour: 'numeric', minute: '2-digit', hour12 }).format(new Date(iso));
}

export function formatDateTime(iso: string, timeZone: string, hour12: boolean): string {
  return dtf(timeZone, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12 }).format(new Date(iso));
}

export function formatShortDate(iso: string, timeZone: string): string {
  return dtf(timeZone, { month: 'short', day: 'numeric' }).format(new Date(iso));
}

export function formatWeekdayDate(iso: string, timeZone: string): string {
  return dtf(timeZone, { weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(iso));
}

export function zoneAbbreviation(timeZone: string, at: Date = new Date()): string {
  const parts = dtf(timeZone, { timeZoneName: 'short', hour: 'numeric' }).formatToParts(at);
  return parts.find((p) => p.type === 'timeZoneName')?.value ?? timeZone;
}

/** "just now", "12s ago", "4m ago", "2h ago", "Dec 3". */
export function relativeAge(timestamp: number, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - timestamp) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return dtf('UTC', { month: 'short', day: 'numeric' }).format(new Date(timestamp));
}

/** "in 25 min", "in 3 hr", "Tomorrow", for upcoming starts. */
export function relativeStart(iso: string, now: number = Date.now()): string {
  const diff = new Date(iso).getTime() - now;
  if (diff <= 0) return 'now';
  const min = Math.round(diff / 60_000);
  if (min < 60) return `in ${min} min`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `in ${hr} hr`;
  const days = Math.round(hr / 24);
  return days === 1 ? 'in 1 day' : `in ${days} days`;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms)) return 'off';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.round(m / 60)} hr`;
}
