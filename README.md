# Case Lab grant and fellowship trackers

Two private sites from this one repo and one Cloudflare Worker:

- **https://grants.williamdeanbtc.com**: grants Lindsay Case could apply for, with deadlines, grant scores, status, owners, notes, amounts awarded, and her current funding.
- **https://fellowships.williamdeanbtc.com**: fellowships lab members (postdocs, grad students, technicians, undergrads) could apply for, with who each is for, citizenship rules, deadlines, scores, status, owners, notes, and the fellowships people hold now.

Each site has its own Cloudflare Access list, its own pages and its own saved edits; neither can see the other's.

## What's here

| Path | What it is |
| --- | --- |
| `public/index.html` | The grants page (built by `scripts/build.py`; don't edit by hand) |
| `public/fellowships/index.html` | The fellowships page (built by `scripts/build.py`; don't edit by hand) |
| `public/fellowships/data/opportunities.csv` | The fellowship list |
| `public/fellowships/data/current_funding.csv` | Fellowships lab members hold now (starting rows) |
| `public/data/opportunities.csv` | The grant list. The weekly update replaces this file |
| `public/data/current_funding.csv` | Her current and past awards (starting rows) |
| `src/report-rules.js` | Reporting rules for current awards (NIH, NSF, AFOSR, ARPA-H, foundations). The Worker uses it for the Monday email and `scripts/build.py` copies it into the grants page for the Reports tab |
| `src/worker.js` | Picks the site by hostname and saves shared edits (status, owner, next step, notes, amount awarded, current-funding cells) in Cloudflare KV |
| `scripts/tracker-body.html`, `scripts/shim.js`, `scripts/theme.css` | Sources for the pages. `scripts/make_fellowships_body.py` makes the fellowships page from the grants page, so both keep the same design and features |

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

## Adding the fellowships site (one time, after the grants site works)
1. **Cloudflare Access first:** Zero Trust → Access → Applications → Add an application → Self-hosted. Domain `fellowships.williamdeanbtc.com`, a policy that allows the emails of Lindsay, you and the lab members you choose, login method One-time PIN. Save. (Until Access is on, the Worker refuses every request to this hostname.)
2. Merge this change into `main`. The next deploy adds the custom domain `fellowships.williamdeanbtc.com` from `wrangler.jsonc`. If the deploy log says it couldn't add the domain, add it in the Worker under **Settings → Domains & Routes → Add → Custom domain**.

## Weekly fellowship update
A scheduled Claude run follows `WEEKLY_FELLOWSHIPS.md` early every Monday and updates `public/fellowships/data/`. The Monday email covers grants and fellowships together.

### Letting the weekly search read the roster (one time)
1. Cloudflare dashboard → **Zero Trust** → **Access** → **Service credentials** → **Service Tokens** → **Create Service Token**. Name it `Claude weekly search`; pick a duration (Non-expiring, or 1 year with a reminder). Copy the **Client ID** and **Client Secret** (the secret is shown once).
2. **Access** → **Applications** → the `fellowships.williamdeanbtc.com` app → **Policies** → **Add a policy**: name `Weekly search`, Action **Service Auth**, Include **Service Token** → `Claude weekly search`. Save.
3. In Claude, the project's cloud environment settings → **Network secrets**: add two for host `fellowships.williamdeanbtc.com`, header `CF-Access-Client-Id` (the Client ID) and header `CF-Access-Client-Secret` (the Client Secret). Claude never sees the values; the network layer adds them to requests to that host.

The run then reads `GET /api/roster-profile` (roster without names or notes).

## Updating the fellowship list
Edit `public/fellowships/data/opportunities.csv` (same columns) and push. `python3 scripts/make_ics.py <csv> <out.ics>` writes a standalone calendar file if you want one outside the site.

## Updating the grant list
Replace `public/data/opportunities.csv` (same columns) and push. To change the page itself, edit the files in `scripts/`, run `python3 scripts/build.py`, and push.

## Reports tab (grants site)
- **Awards and their reporting rules**: Start, End and a report schedule for each award (picked from the funder unless changed).
- **Report deadlines**: dates from `src/report-rules.js`, marked Estimate until someone types the real date, which then shows as Confirmed. Ticking Done saves for everyone. Items due in the next 60 days, or past due and not ticked, go in Needs attention and the Monday email.
- **NIH public access**: `GET /api/nih` asks NIH RePORTER (her NIH projects and the papers NIH links to them) and PubMed (her MIT papers since 2021) once a day and caches the answer in KV (`cache:nih`). Papers that are NIH-funded and have no PMCID are flagged on the page and in the Monday email. The PubMed search and PI name are `PUBMED_TERM` and `NIH_PI` in `src/worker.js`.

## Weekly update and email

- Every Monday morning a scheduled Claude run follows `WEEKLY_UPDATE.md`: it rolls past deadlines forward, searches for and fact-checks new grants, updates `public/data/opportunities.csv`, writes `public/data/weekly.json`, and pushes. The site shows the result in a "What's new this week" box.
- Mondays at 11:30 AM Eastern (16:30 UTC; 12:30 PM during daylight time) the Worker emails `weekly.json` to `ALERT_TO` in `wrangler.jsonc`, once per week.

### One-time email setup in Cloudflare
1. **Email → Email Routing** for `williamdeanbtc.com`: enable it (Cloudflare adds the DNS records), then under **Destination addresses** add each address in `ALERT_TO` and click the link in the verification email. The free plan only sends to verified addresses.
2. **Email Service / Email Sending**: onboard `williamdeanbtc.com` as a sending domain if the dashboard asks (it adds the sending DNS records).
3. To test, open the grants site and run this in the browser console: `fetch('/api/send-weekly?test=1', {method: 'POST'}).then(r => r.json()).then(console.log)`. It sends a sample email with the next 5 deadlines and shows any error. Without `?test=1` it re-sends the current week's email. Run the same command on the fellowships site (fellowships.williamdeanbtc.com) to get a fellowships test email with its next 5 deadlines.

To change who gets it, edit `ALERT_TO` (comma-separated) in `wrangler.jsonc` and push.
