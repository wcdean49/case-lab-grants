# Weekly grant update (instructions for the scheduled Claude run)

Run once a week, early Monday Eastern time. Goal: keep `public/data/opportunities.csv`
current, write `public/data/weekly.json`, and push to `main`. The site's Worker emails
`weekly.json` on Monday at 16:30 UTC (11:30 AM Eastern). Saved statuses, owners, notes and amounts live in
Cloudflare KV and are never touched by this run.

## Who it's for
Lindsay Case, MIT Biology assistant professor (started early 2021; PhD UNC 2014).
Lab: membrane receptor signaling, receptor clustering, biomolecular condensates,
focal adhesion / integrin mechanotransduction, kinase condensates, glioblastoma receptor project.
Already holds (exclude): NIH DP2 New Innovator (GM149549), NSF CAREER, AFOSR YIP and an AFOSR grant,
ARPA-H, Searle Scholar. Applying to HHMI Freeman Hrabowski. DP2 counts as an R01-equivalent.
She is no longer an NIH early-stage investigator (use established-investigator MIRA, PAR-26-121).

## Steps
1. **Roll forward past deadlines.** For each row whose `deadline_date` is before today:
   check the funder page for the next cycle. If found, update `next_deadline` (always write
   full dates with a 4-digit year, e.g. "Feb 5, 2027"), `deadline_date` (YYYY-MM-DD) and
   `date_status` (`confirmed` or `expected`). If no next cycle is known, leave the row as is
   (the site shows it under "Expired grants"). List each rolled row in `rolled_forward`.
   Grants marked "Rejected, will try again" on the site are reapply targets: finding their
   next cycle matters most.
2. **Search for new grants** in small batches (web fetches are limited to about 100 an hour):
   her science keywords (condensates, phase separation, receptor clustering, mechanobiology,
   integrin, kinase signaling, glioblastoma, cell biophysics); funders of her peers;
   MIT limited-submission pages and the Koch Institute; NIH Guide new notices (NIGMS, NCI, NIBIB);
   NSF MCB/PoLS/CMMI; NSF X-Labs (step 2b); private foundations and disease charities for early/mid-career faculty.
2b. **Check NSF X-Labs every week** (William asked for this Dec 27, 2026):
   https://www.nsf.gov/funding/initiatives/nsf-x-labs. Look for new topics, changed deadlines and
   selections. Add a row for a topic only if it could use her science (proteins, cells, imaging,
   biophysics, biomaterials), with id `nsf_xlabs_<topic>`; the AI, quantum and computing topics
   don't fit. X-Labs fund independent full-time teams, not single labs: an organization can lead
   two proposals per topic, and key people must be full-time by Phase 1 unless NSF
   agrees otherwise. Say so in the row. MIT reportedly is "not allowing X-Lab proposals" (New York Times,
   Dec 26, 2026), so rate any X-Labs row Low and leave `limited` blank (`yes` only if MIT starts an internal call) unless MIT's position has
   changed; look for a public MIT statement. Also check whether NIH
   has opened its own X-Labs (bill H.R. 6572, introduced Dec 2025, not law as of the last check).
3. **Fact-check every new row on the funder's own page** before adding it: eligibility for her
   career stage, amount, deadline, limited submission. Skip anything she's ineligible for.
4. **Add new rows** to the CSV with every column filled (see the header):
   `id` (short, unique, lowercase_with_underscores), `category` / `category_short` (reuse
   existing values), `opportunity`, `link`, `amount`, `length`, `next_deadline`, `deadline_date`,
   `date_status`, `effort`, `effort_level` (Low/Medium/High/Varies), `fit`, `fit_level`
   (Strong/Good/Medium/Needs an angle/Low), `new_in_sweep` = `yes` for new rows (clear it on rows
   added in earlier weeks), `verification` = "Verified <Mon D, YYYY>", `confidence` (0-100),
   `total_usd` (whole-award estimate, digits only, blank if unknown), `how_to_apply`, `eligibility`.
   `limited` = `yes` when MIT can send only a set number of applications or must nominate (blank
   otherwise), and `internal_deadline` (YYYY-MM-DD) once MIT posts its internal date (blank until then;
   the site estimates 10 weeks before `deadline_date`). Each week, check MIT's Funding Opportunities
   portal, the research development office's limited-submission calendar and MIT's fellowships offices
   for posted internal dates and fill them in on existing `limited` rows too.
   Never change an existing row's `id`: saved statuses are keyed by it.
5. **Update or remove** rows whose funder page now says closed for good, changed amount, or
   ineligible. List them in `changed` / `removed` with a one-line reason.
6. **Write `public/data/weekly.json`:**
   ```json
   {"week": "YYYY-MM-DD (this Monday)", "generated_at": "ISO time",
    "summary": "One or two plain sentences.",
    "new": [{"opportunity": "...", "link": "https://...", "detail": "Due Mar 3, 2027 · $450K · Good fit"}],
    "changed": [{"opportunity": "...", "link": "...", "detail": "what changed"}],
    "rolled_forward": [{"opportunity": "...", "link": "...", "detail": "next deadline Feb 5, 2027"}],
    "removed": [{"opportunity": "...", "detail": "why"}]}
   ```
   Always write it, even with empty lists, so the email says "no new grants this week".
   Also add `"claude_science": [...]` (see step 6b), an empty list if nothing qualifies.
6b. **What's new in Claude Science** (Lindsay uses it for figures, structures and literature).
   Before overwriting `weekly.json`, read last week's `generated_at`; look only for changes
   announced after it. Check: https://claude.com/docs/claude-science/changelog.md (desktop app,
   ends Dec 16, 2026), the Claude Science in Claude pages listed under "Claude Science" in
   https://claude.com/docs/llms.txt, https://www.anthropic.com/news and https://claude.com/blog.
   Keep at most 3 items, and only ones that matter to a biology lab on a Team plan: new or removed
   connectors and skills (biology databases, structures, literature, imaging, single cell),
   figure or notebook features, lab sharing, running on lab computers, pricing or access, and
   dates she must act by. Skip bug fixes, admin-only and Windows-only items. Each item:
   `{"title": "Short name", "link": "https://... (the source page)", "detail": "One plain sentence on what she can now do."}`.
   An empty list means the email leaves the section out.
6c. **Conferences for the literature radar** (the Conferences tab on radar.williamdeanbtc.com).
   Update `public/radar/data/conferences.json`. William asked for a search for new meetings
   every week (Dec 28, 2026), not only updates to the ones listed.
   - **Search for new meetings** in the next 12 months on Lindsay's topics (condensates and phase
     separation, membrane and kinase signaling, integrin adhesion and talin, actin,
     mechanobiology, glioblastoma signaling). Start with FocalPlane's list
     (https://focalplane.biologists.com/cell-biology-events/), which covers most Gordon, EMBO,
     Keystone, FASEB and Company of Biologists meetings, then run a few web searches by topic, and
     check Cold Spring Harbor, ASCB, the Biophysical Society and the Protein Society.
   - **Recheck listed meetings**: fill in deadlines that were blank and correct changed dates.
     Take dates from the meeting's own page. Gordon pages (www.grc.org) read back empty
     in the web fetch tool, but `curl -sL -A "Mozilla/5.0"` gets the full page with "Applications for
     this meeting must be submitted by ...". If that fails too, use a listing site such as
     world-wide.org and say so in `note`.
   - Each item: `{"name", "link" (the meeting's own page), "start", "end" (YYYY-MM-DD), "place",
     "next_deadline" (YYYY-MM-DD of the next application or abstract deadline, blank if not found),
     "deadline_label" ("Apply by" or "Abstracts due"), "why" (a few words on the match with her
     topics), "added" (the date you first listed it; never change it, the page shows "New" for two
     weeks), "note" (optional, one or two sentences)}`. Skip meetings whose deadline passed before
     you found them. Keep listed meetings until they end, even after their deadline passes; then drop
     them. At most 25 items, closest matches first when choosing. Set `"updated"` to today.
   - Lab members can see this site: never mention her own travel, grants or fellowships here.
   The radar Worker builds everything else by itself, so nothing else is needed for it.
7. Check the CSV parses with the same columns, then commit
   ("Weekly grant update YYYY-MM-DD") and push to `main`. Cloudflare redeploys automatically.
