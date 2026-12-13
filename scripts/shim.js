// Small runtime that gives the tracker page the same helpers it had as a
// Claude dashboard: data sources, calculated tables, redraws, URL filters,
// saving to the site's own store (/api) and file downloads.
(function () {
  const sources = {
    opportunities: { status: 'loading', data: null },
    current_funding: { status: 'loading', data: null },
    grant_status: { status: 'loading', data: null },
    current_edits: { status: 'loading', data: null },
    roster: { status: 'loading', data: null },
    roster_edits: { status: 'loading', data: null },
    log_edits: { status: 'loading', data: null },
    settings: { status: 'loading', data: null },
    honors: { status: 'ok', data: [] },
    lab: { status: 'ok', data: [] },
    fellow: { status: 'ok', data: null },
    weekly: { status: 'loading', data: null },
    nih: { status: 'loading', data: null },
  };
  const calcs = new Map();
  const draws = new Map();
  const dataHooks = [];
  const calcOut = {};

  function runCalcs() {
    calcs.forEach((def, name) => {
      const ins = def.inputs.map((n) => (sources[n] || calcOut[n] || {}));
      if (ins.some((s) => s.status === 'error')) { calcOut[name] = { status: 'error', data: null }; return; }
      if (ins.some((s) => s.status !== 'ok')) { calcOut[name] = { status: 'loading', data: null }; return; }
      try { calcOut[name] = { status: 'ok', data: def.fn(...ins.map((s) => s.data)) }; }
      catch (e) { console.error(e); calcOut[name] = { status: 'error', data: null }; }
    });
  }
  function drawOne(name) {
    const fn = draws.get(name);
    if (!fn) return;
    document.querySelectorAll(`[data-draw="${name}"]`).forEach((el) => {
      try { fn(el); } catch (e) { console.error('draw ' + name, e); }
    });
  }
  function render() {
    runCalcs();
    draws.forEach((_, name) => drawOne(name));
    dataHooks.forEach((fn) => { try { fn(); } catch (e) { console.error(e); } });
  }

  const dash = {
    colors: ['#2f6f4f', '#4f8fbf', '#c9962b', '#b25c8a'],
    data(name) { return sources[name] || calcOut[name] || { status: 'loading', data: null }; },
    calc(name, def) { calcs.set(name, def); },
    draw(name, fn) {
      if (fn) { draws.set(name, fn); runCalcs(); drawOne(name); }
      else drawOne(name);
    },
    params() { return Object.fromEntries(new URLSearchParams(location.search)); },
    setParams(patch) {
      const p = new URLSearchParams(location.search);
      Object.entries(patch).forEach(([k, v]) => { if (v == null || v === '') p.delete(k); else p.set(k, v); });
      const q = p.toString();
      history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
      render();
    },
    onData(fn) { dataHooks.push(fn); fn(); },
    // NIH records and the PubMed Central check (grants site, Reports tab).
    async loadNih(refresh) {
      try {
        const r = await fetch('/api/nih' + (refresh ? '?refresh=1' : ''), { credentials: 'same-origin', cache: 'no-store' });
        if (!r.ok) throw new Error(r.status);
        sources.nih = { status: 'ok', data: await r.json() };
      } catch (e) { console.error('nih', e); if (sources.nih.status !== 'ok') sources.nih = { status: 'error', data: null }; }
      render();
    },
  };
  window.dash = dash;

  // Saved edits: one record per grant (status, owner, next step, note, amount
  // awarded) and one per edited current-funding row.
  async function loadState() {
    try {
      const r = await fetch('/api/state', { credentials: 'same-origin', cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      const s = await r.json();
      sources.grant_status = { status: 'ok', data: s.grants || [] };
      sources.current_edits = { status: 'ok', data: s.current || [] };
      sources.roster_edits = { status: 'ok', data: s.roster || [] };
      sources.log_edits = { status: 'ok', data: s.log || [] };
      sources.settings = { status: 'ok', data: s.settings || [] };
      sources.lab = { status: 'ok', data: s.lab || [] };
      sources.fellow = { status: 'ok', data: s.fellow || null };
    } catch (e) {
      console.error('state', e);
      if (sources.grant_status.status !== 'ok') sources.grant_status = { status: 'ok', data: [] };
      if (sources.current_edits.status !== 'ok') sources.current_edits = { status: 'ok', data: [] };
      if (sources.roster_edits.status !== 'ok') sources.roster_edits = { status: 'ok', data: [] };
      if (sources.log_edits.status !== 'ok') sources.log_edits = { status: 'ok', data: [] };
      if (sources.settings.status !== 'ok') sources.settings = { status: 'ok', data: [] };
    }
  }
  async function loadCsv(name, url) {
    try {
      const r = await fetch(url, { cache: 'no-cache' });
      if (!r.ok) throw new Error(r.status);
      sources[name] = { status: 'ok', data: d3.csvParse(await r.text()) };
    } catch (e) { console.error(name, e); sources[name] = { status: 'error', data: null }; }
  }

  function upsert(list, id, row) {
    const out = (list || []).filter((r) => String(r.id) !== id);
    out.push({ ...row, id });
    return out;
  }
  const db = {
    doc(path) {
      return {
        async set(row) {
          const m = path.match(/^data\/tracker\/(grants|current|roster|log|settings)\/([^/]+)$/);
          if (!m) throw new Error('bad path');
          const [, kind, id] = m;
          const r = await fetch(`/api/${kind}/${encodeURIComponent(id)}`, {
            method: 'PUT', credentials: 'same-origin',
            headers: { 'content-type': 'application/json' }, body: JSON.stringify(row),
          });
          if (!r.ok) throw new Error('save failed ' + r.status);
          const key = { grants: 'grant_status', current: 'current_edits', roster: 'roster_edits', log: 'log_edits', settings: 'settings' }[kind];
          sources[key] = { status: 'ok', data: upsert(sources[key].data, id, row) };
          render();
        },
      };
    },
  };
  const downloads = {
    async save({ filename, data }) {
      const blob = new Blob([data], { type: /\.ics$/.test(filename) ? 'text/calendar;charset=utf-8' : 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = filename;
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
  };
  window.claude = { async use(cap) { return cap === 'db' ? db : cap === 'downloads' ? downloads : null; } };

  async function boot() {
    await Promise.all([
      loadCsv('opportunities', '/data/opportunities.csv'),
      loadCsv('current_funding', '/data/current_funding.csv'),
      document.getElementById('roster') ? loadCsv('roster', '/data/roster.csv') : Promise.resolve(),
      document.getElementById('honors') ? loadCsv('honors', '/data/honors.csv') : Promise.resolve(),
      loadState(),
      fetch('/data/weekly.json', { cache: 'no-cache' }).then((r) => r.json())
        .then((d) => { sources.weekly = { status: 'ok', data: d }; })
        .catch(() => { sources.weekly = { status: 'ok', data: {} }; }),
    ]);
    document.querySelectorAll('.dash-skeleton').forEach((el) => el.classList.remove('dash-skeleton'));
    render();
    if (document.getElementById('pmc')) dash.loadNih(false); else sources.nih = { status: 'ok', data: null };
    // Pick up other people's edits every minute.
    setInterval(async () => { if (document.hidden) return; await loadState(); render(); }, 60000);
    let w = window.innerWidth;
    window.addEventListener('resize', () => { if (Math.abs(window.innerWidth - w) > 40) { w = window.innerWidth; drawOne('timeline'); } });
  }
  window.addEventListener('DOMContentLoaded', boot);
})();
