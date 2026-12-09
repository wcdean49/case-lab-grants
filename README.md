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
| `public/fellowships/fellowship-deadlines.ics` | Calendar file of upcoming fellowship deadlines (built from the CSV) |
| `public/data/opportunities.csv` | The grant list. The weekly update replaces this file |
| `public/data/current_funding.csv` | Her current and past awards (starting rows) |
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

## Updating the fellowship list
Edit `public/fellowships/data/opportunities.csv` (same columns), run `python3 scripts/build.py` to rebuild the calendar file, and push.

## Updating the grant list
Replace `public/data/opportunities.csv` (same columns) and push. To change the page itself, edit the files in `scripts/`, run `python3 scripts/build.py`, and push.
