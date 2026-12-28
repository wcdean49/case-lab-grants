# Case Lab grant and fellowship trackers, literature radar, career tracker and lab hub

Four private sites from this one repo and one Cloudflare Worker:

- **https://grants.williamdeanbtc.com**: grants Lindsay Case could apply for, with deadlines, grant scores, status, owners, notes, amounts awarded, and her current funding.
- **https://fellowships.williamdeanbtc.com**: fellowships lab members (postdocs, grad students, technicians, undergrads) could apply for, with who each is for, citizenship rules, deadlines, scores, status, owners, notes, and the fellowships people hold now.

- **https://radar.williamdeanbtc.com**: the literature radar. Every Monday morning it pulls new PubMed papers and bioRxiv preprints on Lindsay's topics and from the labs she follows, ranks a top ten with one-line summaries, picks three for journal club, lists new papers citing her work and her own new papers, and follows preprints until a journal publishes them. A shared reading list keeps journal club picks and presenters. The Monday email gets a radar section.

- **https://career.williamdeanbtc.com**: Lindsay's living CV and promotion tracker. Her papers (PubMed) and citations (NIH iCite) update by themselves; countdowns to promotion, the tenure packet (due July 2028) and MIT's tenure decision (May 2029); alerts such as no senior-author paper or no invited talk in a year, or an award ending before the review; a CV ready to print. Only William and Lindsay should be on its Access list (it shows her funding and promotion dates).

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

## Literature radar (radar.williamdeanbtc.com)

**One-time setup** (same as the fellowships site): Cloudflare Zero Trust → Access → Applications → Add an application → Self-hosted, domain `radar.williamdeanbtc.com`, a policy allowing the emails that may sign in (lab members are fine: the radar never shows grant or fellowship data), login method One-time PIN. Until Access is on, the Worker refuses every request to this hostname. The custom domain comes from `wrangler.jsonc` on the next deploy (if the deploy log says it couldn't add it: Worker → Settings → Domains & Routes → Add → Custom domain). Workers AI (binding `AI`) writes the summaries within the free daily allowance; if it's unavailable the radar uses a sentence from each abstract instead.

**How it runs** (`src/radar.js`): the cron `*/10 9 * * *` fires six times each morning (09:00-09:50 UTC). Monday builds the new week, and later days do nothing unless Monday was missed. Each run does the next of five stages (PubMed, bioRxiv, citations, preprint follow-up, ranking and summaries), so no single run does much work. "Refresh this week" on the page runs the same stages. Sources: NCBI E-utilities (search, fetch, "cited in" links) and the bioRxiv API; no keys. Topics, labs to watch and her name are edited on the Settings tab (KV `radar:settings`); the starting values are `DEFAULT_SETTINGS` in `src/radar.js`. The Conferences tab comes from `public/radar/data/conferences.json`; the Monday grant run searches for new meetings and updates it (WEEKLY_UPDATE.md step 6c).

**Page**: `scripts/radar-body.html`, built into `public/radar/index.html` by `scripts/build.py`.

## Career tracker (career.williamdeanbtc.com)

**One-time setup:** Cloudflare Zero Trust → Access → Applications → Add an application → Self-hosted, domain `career.williamdeanbtc.com`, a policy allowing only William's and Lindsay's emails, login method One-time PIN. Until Access is on, the Worker refuses every request to this hostname. The custom domain comes from `wrangler.jsonc` on the next deploy.

**How it works** (`src/career.js`): opening the page checks PubMed (NCBI E-utilities, the same name search as the radar's Settings tab) and NIH iCite at most once a day and caches the result in KV (`career:pubs`); "Check PubMed and iCite now" forces a new check. If iCite is down it falls back to the radar's PubMed Central counts. Preprints come from Europe PMC (bioRxiv, medRxiv and others, usually listed within a day or two of posting), with the radar's bioRxiv list as a backup; anything still missing (an arXiv preprint, a post from today) can be added on the Papers tab by pasting its DOI or link, which the Worker looks up in Crossref or arXiv and saves in KV (`cp:` keys). Google Scholar isn't used: it has no API and blocks automated access. Awards and honors come from the grants site's data (`current_funding.csv`, `honors.csv` and their saved edits), read only. Talks (`ct:` keys, plus a few trips listed in `SEED_TALKS`, which edits on the page override), per-paper fixes such as "Not hers" or co-senior (`cx:` keys) and the dates and goals on the Settings tab (`career:settings`) are the only things people edit. A weekly snapshot (`career:snaps`) gives the "+N since last week" citation count. The Monday email gets a short "Career and promotion" section.

**Page**: `scripts/career-body.html`, built into `public/career/index.html` by `scripts/build.py`.

### PubMed limits and the NCBI API key (optional)
PubMed allows 3 requests a second per IP address, and Cloudflare Workers share addresses with other sites, so PubMed sometimes answers "HTTP 429" (too many requests). All PubMed calls go through `src/ncbi.js`, which spaces them out and retries. If 429 errors still show up, add a free NCBI API key: sign in at https://account.ncbi.nlm.nih.gov/settings/ (an existing Google or ORCID login works), scroll to **API Key Management**, click **Create an API Key** and copy it. Then in Cloudflare: **Workers & Pages** → `case-lab-grants` → **Settings** → **Variables and Secrets** → **Add**, type **Secret**, name `NCBI_API_KEY`, paste the key, **Deploy**. The Worker uses it for every PubMed call on all four sites. If PubMed's paper details still fail, the career site takes titles and authors from iCite and retries an hour later.

## Excel template for current funding (grants site)

Under "Current and past funding" (Tracker, Burn-down and Runway tabs): **Download Excel template** gives a real .xlsx with every row, missing Total $, Start and End on active awards highlighted yellow, and a "How to fill in" sheet. **Upload filled template** reads it back (.xlsx from Excel, Numbers or Google Sheets, or .csv), lists every change and any cell it couldn't read, and saves only on Apply. Each change is an ordinary edit (KV `c:<id>`), so it overrides the CSV like a typed cell. Rows matched by ID; a row with no ID becomes a new award; rows left out of the file aren't touched. No outside library: the page writes and reads the zip itself (`DecompressionStream`).

## Lab hub (case.williamdeanbtc.com)

One page with this week's to-dos from every site, so Lindsay opens one link instead of five: report and MIT internal deadlines, applications in progress, strong fits nobody has decided on, letters she owes, journal club, career gaps and the next funding gap. Items fall into This week, Next 30 days and Can wait; "Needs Lindsay" filters to what only she can do. Ticking an item hides it for both of you (KV `hd:<key>`, kept 120 days). Side cards show the funding runway, promotion countdowns, this week's top papers and the grant pipeline. The page only reads the other sites' data. Code: `src/hub.js`, page `scripts/hub-body.html` → `public/hub/index.html`.

**One-time setup:** Cloudflare Zero Trust → Access → Applications → Add an application → Self-hosted, domain `case.williamdeanbtc.com`, a policy allowing only William's and Lindsay's emails (it shows grant data), login method One-time PIN. Until Access is on, the Worker refuses every request to this hostname. The custom domain comes from `wrangler.jsonc` on the next deploy (if the deploy log says it couldn't add it: Worker → Settings → Domains & Routes → Add → Custom domain).

## Runway tab (grants site)

`?tab=runway`: how long current awards cover the lab's yearly budget, the gap years, and open grants whose money could start in time for each gap (deadline plus a typical lag by funder: NIH 10 months, NSF/defense/other federal 8, foundations 6, industry 4, MIT 3). Uses Total $, Start and End from the funding table; awards without a Total $ show on the timeline but don't count. The yearly budget is typed on the tab (KV `s:runway`); blank means today's level (the yearly rate of awards running now). The model is `src/runway.js`, shared by the page (inlined by build.py), the hub and the Monday email's runway line.

## Weekly update and email

- Every Monday morning a scheduled Claude run follows `WEEKLY_UPDATE.md`: it rolls past deadlines forward, searches for and fact-checks new grants, updates `public/data/opportunities.csv`, writes `public/data/weekly.json`, and pushes. The site shows the result in a "What's new this week" box.
- Mondays at 11:30 AM Eastern (16:30 UTC; 12:30 PM during daylight time) the Worker emails `weekly.json` to `ALERT_TO` in `wrangler.jsonc`, once per week.

### One-time email setup in Cloudflare
1. **Email → Email Routing** for `williamdeanbtc.com`: enable it (Cloudflare adds the DNS records), then under **Destination addresses** add each address in `ALERT_TO` and click the link in the verification email. The free plan only sends to verified addresses.
2. **Email Service / Email Sending**: onboard `williamdeanbtc.com` as a sending domain if the dashboard asks (it adds the sending DNS records).
3. To test, open the grants site and run this in the browser console: `fetch('/api/send-weekly?test=1', {method: 'POST'}).then(r => r.json()).then(console.log)`. It sends a sample email with the next 5 deadlines and shows any error. Without `?test=1` it re-sends the current week's email. Run the same command on the fellowships site (fellowships.williamdeanbtc.com) to get a fellowships test email with its next 5 deadlines.

To change who gets it, edit `ALERT_TO` (comma-separated) in `wrangler.jsonc` and push.
