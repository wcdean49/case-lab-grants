# Case Lab grant tracker

Private site at **https://grants.williamdeanbtc.com** listing grants Lindsay Case could apply for, with deadlines, grant scores, status, owners, notes, amounts awarded, and her current funding.

## What's here

| Path | What it is |
| --- | --- |
| `public/index.html` | The page (built by `scripts/build.py`; don't edit by hand) |
| `public/data/opportunities.csv` | The grant list. The weekly update replaces this file |
| `public/data/current_funding.csv` | Her current and past awards (starting rows) |
| `src/worker.js` | Saves shared edits (status, owner, next step, notes, amount awarded, current-funding cells) in Cloudflare KV |
| `scripts/tracker-body.html`, `scripts/shim.js`, `scripts/theme.css` | Sources for the page |

Edits people make on the site live in Cloudflare KV, not in this repo, so a weekly CSV update never wipes them.

## One-time Cloudflare setup

Do step 1 first, so the site is never open without a login.

### 1. Require a login (Cloudflare Access)
1. Cloudflare dashboard → **Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**.
2. Application domain: `grants.williamdeanbtc.com`. Session duration: e.g. 1 month.
3. Add a policy: Action **Allow**, Include **Emails** → the addresses that may sign in (yours, Lindsay's, anyone in the lab you choose).
4. Login method: **One-time PIN** (Cloudflare emails a code; no passwords to manage).
5. Save.

### 2. Connect this repo to a Worker
1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Import a repository** → GitHub → `wcdean49/case-lab-grants`.
2. Build command: leave empty. Deploy command: `npx wrangler deploy`. Branch: `main`.
3. Deploy. `wrangler.jsonc` sets the custom domain `grants.williamdeanbtc.com` and creates the KV store automatically, and turns off the public `workers.dev` address.

If the deploy log says it couldn't create the KV store: **Storage & Databases → KV → Create** a namespace named `case-lab-grants-store`, then in the Worker **Settings → Bindings** add a KV binding named `STORE` pointing to it, and redeploy.

Every push to `main` redeploys the site.

## Updating the grant list
Replace `public/data/opportunities.csv` (same columns) and push. To change the page itself, edit the files in `scripts/`, run `python3 scripts/build.py`, and push.

## Weekly update and email

- Every Monday morning a scheduled Claude run follows `WEEKLY_UPDATE.md`: it rolls past deadlines forward, searches for and fact-checks new grants, updates `public/data/opportunities.csv`, writes `public/data/weekly.json`, and pushes. The site shows the result in a "What's new this week" box.
- Mondays at 11:30 AM Eastern (16:30 UTC; 12:30 PM during daylight time) the Worker emails `weekly.json` to `ALERT_TO` in `wrangler.jsonc`, once per week.

### One-time email setup in Cloudflare
1. **Email → Email Routing** for `williamdeanbtc.com`: enable it (Cloudflare adds the DNS records), then under **Destination addresses** add each address in `ALERT_TO` and click the link in the verification email. The free plan only sends to verified addresses.
2. **Email Service / Email Sending**: onboard `williamdeanbtc.com` as a sending domain if the dashboard asks (it adds the sending DNS records).
3. To test, open the site and run this in the browser console: `fetch('/api/send-weekly', {method: 'POST'}).then(r => r.json()).then(console.log)`. It re-sends the current week's email and shows any error.

To change who gets it, edit `ALERT_TO` (comma-separated) in `wrangler.jsonc` and push.
