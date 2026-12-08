# Homefield game alerts

## For people using Homefield

Open **Settings → Game alerts** and tap **Turn on phone notifications**, or
just turn on an alert for a team or game. Allow notifications when asked.
That's it: there is no address, code or account to enter.

On iPhone, first add Homefield to the Home Screen (Safari → Share → Add to
Home Screen) and open it from that icon. iOS only allows Lock Screen
notifications for web apps opened that way.

Scores are checked about once a minute. The first check records the current
score, so you aren't alerted about plays that already happened. AHL alerts
aren't available. Quick changes between checks can be combined or missed.

**Turn off** removes your phone from the service. Your alert choices stay on
the phone and keep working in the app while it's open.

## How sign-up works (no password)

The app has the alert service's address built in
([`src/config/alerts.ts`](../src/config/alerts.ts)). A phone signs up in one
step:

1. The app asks the browser for a push subscription for this service.
2. The service sends that subscription an encrypted confirmation push with a
   single-use proof. Only the installation that subscribed can decrypt it.
3. The app's service worker shows the notification and hands the proof back to
   the page, which sends it to the service. The phone is enrolled and gets its
   own token, saved only on that phone.

There is nothing to guess or share, so the service needs no pairing code. It
also only:

- accepts sign-ups from the published site (`APP_ORIGINS`);
- sends to the browser push services (Apple, Google, Mozilla, Microsoft);
- keeps up to 30 phones, which fits the Workers Free plan's request limit
  (see below); and
- lets each phone change only its own alerts, using its token.

The address is not a secret. Seeing it in the app's code lets nobody do
anything except sign up their own phone from the published site.

## For the site owner: one-time setup

The service is one Cloudflare Worker on the **Workers Free** plan ($0). It is
already deployed from the private `homefield-alerts` repository, which mirrors
this folder: every push to its `main` branch redeploys it.

1. Copy the Worker's address: Cloudflare dashboard → **Workers & Pages** →
   `homefield-alerts`. It looks like
   `https://homefield-alerts.<your-subdomain>.workers.dev`. Opening it shows
   `{"service":"homefield-alerts","version":"4"}`.
2. Put it in `BUILT_IN` in [`src/config/alerts.ts`](../src/config/alerts.ts)
   (or build with `VITE_ALERTS_URL=…`), rebuild and publish the site.
3. The `PAIRING_CODE` secret is no longer used. Delete it from the Worker's
   **Settings → Variables and Secrets** whenever you like.

If the site moves to a new address, change `DEFAULT_ORIGINS` at the top of
`worker.js` (or add `"vars": { "APP_ORIGINS": "https://new.site" }` to
`wrangler.jsonc`) and redeploy. Variables added only in the dashboard are
replaced by the next deploy.

To deploy a fresh copy instead, run `npx wrangler deploy` in this folder with
your own Cloudflare account. No secrets are needed.

## Limits and storage

- **Free plan:** a Worker run may make 50 outgoing requests. Each minute the
  service fetches each followed league's scoreboard once, however many phones
  follow it (at most 11 leagues), and sends one push per alert. With 30 phones
  that fits comfortably. Alerts over the limit wait for the next minute. When
  the service is full, new sign-ups are told to try again later.
- **Stored in a SQLite Durable Object:** each phone's push subscription,
  chosen alerts and recent game state, plus the service's own signing keys.
  No names, emails or accounts.
- Phones that uninstall Homefield or block notifications are removed
  automatically the next time an alert to them is rejected.
- To retire the service, delete the Worker and its storage.
