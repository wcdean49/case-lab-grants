// NCBI E-utilities (PubMed) with polite pacing and retries.
//
// NCBI allows 3 requests a second per IP address without an API key, and
// Cloudflare Workers share outgoing addresses with other sites, so PubMed can
// answer 429 (too many requests) even when this Worker sends few. Every PubMed
// call from the grants, radar and career code goes through ncbiFetch, which:
//   - spaces calls from this Worker (400 ms apart; 120 ms with a key)
//   - retries 429 and 5xx answers up to 3 times (about 7 seconds in all), waiting longer each time
//   - adds the API key when the NCBI_API_KEY secret is set (then the limit is
//     10 a second for the key, not shared with anyone else on the address)
let KEY = '';
let last = 0;
export function setNcbiKey(k) { KEY = String(k || '').trim(); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function ncbiFetch(url, init = {}) {
  let u = String(url);
  let body = init.body;
  if (KEY) {
    if (body instanceof URLSearchParams) { body = new URLSearchParams(body); body.set('api_key', KEY); }
    else u += (u.includes('?') ? '&' : '?') + 'api_key=' + encodeURIComponent(KEY);
  }
  let r;
  for (let a = 0; a < 4; a++) {
    const wait = last + (KEY ? 120 : 400) - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    r = await fetch(u, { ...init, body });
    if (r.status !== 429 && r.status < 500) return r;
    if (a === 3) break;
    const ra = Number(r.headers.get('retry-after'));
    await sleep(ra > 0 ? Math.min(ra * 1000, 10000) : 1000 * 2 ** a + Math.random() * 400);
  }
  return r;
}
