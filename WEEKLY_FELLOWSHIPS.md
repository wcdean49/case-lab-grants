# Weekly fellowship update (instructions for the scheduled Claude run)

Run once a week, early Monday Eastern time, before the grants update. Goal: keep
`public/fellowships/data/opportunities.csv` current, write `public/fellowships/data/weekly.json`,
and push to `main`. The Worker sends one combined grants-and-fellowships email on Monday at
16:30 UTC (11:30 AM Eastern). The lab roster, statuses, owners and notes live in Cloudflare KV
and are never touched by this run.

## Who it's for
Members of Lindsay Case's lab, MIT Biology (Building 68). The lab studies membrane receptor
signaling, receptor clustering, biomolecular condensates and phase separation, integrin and
focal adhesion mechanotransduction, kinase signaling, and cancer (including glioblastoma).
Members are postdocs, a Biology PhD student, research technicians who may apply to grad school,
and an MIT undergraduate (UROP). Some postdocs are not US citizens, so fellowships open to
visa holders matter as much as US-only ones. Each row says who it is for; the site matches people
from its roster, so cover every career stage.

## Steps
0. **Read the lab roster profile.** `curl -sS https://fellowships.williamdeanbtc.com/api/roster-profile`
   (the session's network settings add the Cloudflare Access service-token headers; never print or
   store them). It returns each person's role, PhD date, program start, US citizen or PR answer,
   current fellowship and its end date, career goal, research topic, PhD school and visa type, with no
   names. Use it to aim the search: stages and topics present, people whose PhD window or current
   fellowship ends soon, visa holders who need non-US-only awards. Search all stages anyway. In the
   CSV and weekly.json, describe matches by stage only (for example "fits a postdoc 1 year past PhD"),
   never by personal detail. If the request fails, do a broad search and say so in the summary.
1. **Roll forward past deadlines.** For each row whose `deadline_date` is before today, check the
   funder page for the next cycle. If found, update `next_deadline` (full dates with a 4-digit year),
   `deadline_date` (YYYY-MM-DD) and `date_status` (`confirmed` or `estimated`). If not, leave it
   (the site shows it under "Expired fellowships"). List each rolled row in `rolled_forward`.
2. **Search for new fellowships** in small batches (web fetches are limited to about 100 an hour):
   postdoc and graduate fellowships in cell biology, biophysics, cancer and the lab's keywords;
   NIH Guide notices for F, K and transition awards (NIGMS, NCI); cancer and disease foundations;
   MIT Biology, Koch Institute, Ludwig Center and MIT postdoc pages; university fellowship lists
   (Harvard FAS, Caltech, Duke, UCLA); awards for international postdocs and for undergraduates.
3. **Fact-check every new row on the funder's own page**: career stage, citizenship, years since
   PhD, amount, deadline. Skip anything no one in a biology lab like this could hold.
4. **Add new rows** with every column filled (see the CSV header), reusing existing `category` and
   `category_short` values: `who` (career stage in a few words), `citizenship` (start with
   "US citizen or PR" or "Any" when that is the rule, so the site's filter works), `fit` / `fit_level`
   (Strong/Good/Medium/Needs an angle/Low), `effort_level` (Low/Medium/High), `new_in_sweep` = `yes`
   (clear it on rows from earlier weeks), `verification` = "Verified <Mon D, YYYY>", `confidence`,
   `total_usd` (digits only), and the matching columns: `roles` (any of postdoc;grad;tech;undergrad),
   `us_only` (yes/no), `max_phd_years` (postdocs: most years from PhD to deadline, blank if no limit),
   `grad_years` (e.g. 2-3, blank if any).
   `limited` = `yes` when MIT can send only a set number of applications or must nominate (blank
   otherwise), and `internal_deadline` (YYYY-MM-DD) once MIT posts its internal date (blank until then;
   the site estimates 10 weeks before `deadline_date`). Each week, check MIT's Funding Opportunities
   portal, the research development office's limited-submission calendar and MIT's fellowships offices
   for posted internal dates and fill them in on existing `limited` rows too.
   `per_lab` = the number of applicants or awards the funder allows per lab per round (e.g. `1` for
   the National Cancer Center), blank if no such rule.
   Never change an existing row's `id`.
5. **Update or remove** rows whose funder page says closed for good, changed or ineligible; list them
   in `changed` / `removed` with a one-line reason.
6. **Write `public/fellowships/data/weekly.json`** with the same shape as `public/data/weekly.json`
   (`week` = this Monday's date, `generated_at`, `summary`, `new`, `changed`, `rolled_forward`,
   `removed`; `detail` like "Due Mar 3, 2027 · $210K · postdocs, any citizenship"). Always write it,
   even with empty lists.
7. Check the CSV parses with the same columns. Commit ("Weekly fellowship update YYYY-MM-DD"),
   then `git pull --rebase origin main` (the grants run pushes too) and push to `main`.
