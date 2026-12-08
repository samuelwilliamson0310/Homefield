/**
 * Address of Homefield's alert service: the Cloudflare Worker in `alerts/`,
 * deployed once by the site owner. It is built into the app so people only
 * tap "Turn on phone notifications"; there is nothing to type and no code.
 *
 * The address is not a secret. The service accepts sign-ups only from the
 * published site (APP_ORIGINS in alerts/worker.js), and each phone proves it
 * receives the service's pushes before it is enrolled.
 *
 * Set it here, or with VITE_ALERTS_URL at build time. Empty turns phone
 * notifications off; in-app alerts keep working.
 */
const BUILT_IN = '';

function normalize(value: string | undefined): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  try {
    const url = new URL(v);
    return url.protocol === 'https:' ? url.origin : '';
  } catch {
    return '';
  }
}

export const ALERTS_URL = normalize((import.meta.env.VITE_ALERTS_URL as string | undefined) || BUILT_IN);
