# Homefield game alerts

Open Homefield from your iPhone Home Screen and choose **Settings → Game alerts**. Expand a favorite and turn on the alerts you want. The app checks supported ESPN scoreboards about once a minute while visible. AHL is unavailable. Quick changes between checks can be combined or missed.

## Optional Lock Screen setup

1. [Deploy the score checker to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/samuelwilliamson0310/Homefield/tree/main/alerts). Sign into your own Cloudflare and GitHub accounts. Use the Workers Free plan and confirm the new repository and Worker.
2. Set the secret named `PAIRING_CODE` to a new random password of at least 12 characters. If the installer skips this, go to your Worker → Settings → Variables and Secrets → Add → Secret, save and deploy. Never commit this password.
3. Copy the HTTPS Worker address ending in `.workers.dev`. In Homefield, open **Settings → Game alerts → Set up background alerts**. Enter the address and code. Tap **Connect & send test**, allow notifications and check for the test on your phone.
4. Choose alerts for each team. The test verifies the push channel. Actual alerts depend on the schedule trigger and availability of the unofficial ESPN feed. The first check establishes a baseline, so old scores are skipped.

The Worker stores your subscription, selected teams, recent game state and signing keys in a SQLite Durable Object. Homefield saves a per-device token locally. Use **Disconnect** before clearing app data to remove that device and resume in-app alerts. Delete the Worker and its storage to retire the service. Free-tier limits apply.
