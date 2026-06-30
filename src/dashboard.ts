/**
 * Self-contained usage dashboard. A single HTML page (no build step, no external
 * assets) that polls `GET /api/usage` and renders the in-memory telemetry store:
 * search volume, top queries, most-discovered resources (reuse signal), the type
 * breakdown, and zero-result "gap" queries that hint at missing capabilities.
 */
export function dashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>ARD Catalog — Usage Dashboard</title>
<style>
  :root { color-scheme: light dark; --bg:#0d1117; --card:#161b22; --fg:#e6edf3; --muted:#8b949e; --accent:#2f81f7; --good:#3fb950; --warn:#d29922; --bad:#f85149; --border:#30363d; }
  * { box-sizing: border-box; }
  body { margin:0; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif; background:var(--bg); color:var(--fg); }
  header { padding:20px 24px; border-bottom:1px solid var(--border); display:flex; align-items:baseline; gap:16px; flex-wrap:wrap; }
  header h1 { font-size:18px; margin:0; font-weight:600; }
  header .sub { color:var(--muted); font-size:13px; }
  header .live { margin-left:auto; color:var(--muted); font-size:12px; }
  main { padding:24px; max-width:1200px; margin:0 auto; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(260px,1fr)); gap:16px; }
  .card { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:16px; }
  .card h2 { font-size:13px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); margin:0 0 12px; font-weight:600; }
  .stat { font-size:30px; font-weight:700; }
  .stat small { font-size:13px; color:var(--muted); font-weight:400; }
  .kpis { display:grid; grid-template-columns:repeat(auto-fit,minmax(150px,1fr)); gap:16px; margin-bottom:16px; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  td, th { text-align:left; padding:6px 4px; border-bottom:1px solid var(--border); vertical-align:top; }
  th { color:var(--muted); font-weight:600; }
  td.num, th.num { text-align:right; font-variant-numeric:tabular-nums; }
  .pill { display:inline-block; padding:1px 8px; border-radius:999px; font-size:11px; background:#1f6feb22; color:var(--accent); border:1px solid #1f6feb55; }
  .bars { display:flex; align-items:flex-end; gap:2px; height:70px; }
  .bars .bar { flex:1; background:var(--accent); border-radius:2px 2px 0 0; min-height:2px; opacity:.85; }
  .muted { color:var(--muted); }
  .bad { color:var(--bad); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; }
  .empty { color:var(--muted); font-style:italic; padding:8px 0; }
  a { color:var(--accent); }
</style>
</head>
<body>
<header>
  <h1>ARD Catalog — Usage Dashboard</h1>
  <span class="sub">Discovery-endpoint telemetry · also streamed to Log Analytics</span>
  <span class="live" id="live">connecting…</span>
</header>
<main>
  <div class="kpis">
    <div class="card"><h2>Searches</h2><div class="stat" id="k-searches">–</div></div>
    <div class="card"><h2>Total requests</h2><div class="stat" id="k-requests">–</div></div>
    <div class="card"><h2>Zero-result searches</h2><div class="stat" id="k-zero">–</div></div>
    <div class="card"><h2>Uptime</h2><div class="stat" id="k-uptime">–</div></div>
  </div>

  <div class="card" style="margin-bottom:16px;">
    <h2>Search volume — last 30 min</h2>
    <div class="bars" id="volume"></div>
  </div>

  <div class="grid">
    <div class="card">
      <h2>Most-discovered resources <span class="muted">(reuse signal)</span></h2>
      <table><thead><tr><th>Resource</th><th>Type</th><th class="num">Hits</th></tr></thead>
      <tbody id="discovered"></tbody></table>
    </div>
    <div class="card">
      <h2>Top queries</h2>
      <table><thead><tr><th>Query</th><th class="num">Count</th></tr></thead>
      <tbody id="queries"></tbody></table>
    </div>
    <div class="card">
      <h2>Zero-result queries <span class="muted">(capability gaps)</span></h2>
      <table><thead><tr><th>Query</th><th class="num">Count</th></tr></thead>
      <tbody id="zero"></tbody></table>
    </div>
    <div class="card">
      <h2>Discovery by resource type</h2>
      <table><thead><tr><th>Media type</th><th class="num">Hits</th></tr></thead>
      <tbody id="types"></tbody></table>
    </div>
    <div class="card" style="grid-column:1/-1;">
      <h2>Recent searches</h2>
      <table><thead><tr><th>When</th><th>Query</th><th class="num">Results</th><th class="num">Top score</th></tr></thead>
      <tbody id="recent"></tbody></table>
    </div>
  </div>
</main>
<script>
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const fmtUptime = (s) => { const h=Math.floor(s/3600), m=Math.floor((s%3600)/60), sec=s%60; return (h?h+'h ':'')+(m?m+'m ':'')+sec+'s'; };
const rows = (tbody, items, render) => {
  tbody.innerHTML = items.length ? items.map(render).join('') : '<tr><td colspan="4" class="empty">No data yet — run some searches.</td></tr>';
};
async function refresh() {
  try {
    const r = await fetch('api/usage', { cache:'no-store' });
    const d = await r.json();
    document.getElementById('k-searches').textContent = d.totals.searches;
    document.getElementById('k-requests').textContent = d.totals.requests;
    document.getElementById('k-zero').innerHTML = d.totals.zeroResultSearches + ' <small>of ' + d.totals.searches + '</small>';
    document.getElementById('k-uptime').innerHTML = '<small>' + fmtUptime(d.uptimeSeconds) + '</small>';

    const max = Math.max(1, ...d.volumeByMinute.map(v => v.count));
    document.getElementById('volume').innerHTML = d.volumeByMinute
      .map(v => '<div class="bar" style="height:' + Math.round(v.count/max*100) + '%" title="' + esc(v.minute) + ' — ' + v.count + '"></div>').join('');

    rows(document.getElementById('discovered'), d.mostDiscovered,
      x => '<tr><td>' + esc(x.displayName) + '<br><code class="muted">' + esc(x.identifier) + '</code></td><td><span class="pill">' + esc(x.type.replace('application/','')) + '</span></td><td class="num">' + x.count + '</td></tr>');
    rows(document.getElementById('queries'), d.topQueries,
      x => '<tr><td>' + esc(x.text) + '</td><td class="num">' + x.count + '</td></tr>');
    rows(document.getElementById('zero'), d.zeroResultQueries,
      x => '<tr><td class="bad">' + esc(x.text) + '</td><td class="num">' + x.count + '</td></tr>');
    rows(document.getElementById('types'), d.typeBreakdown,
      x => '<tr><td><code>' + esc(x.type) + '</code></td><td class="num">' + x.count + '</td></tr>');
    rows(document.getElementById('recent'), d.recentSearches,
      x => '<tr><td class="muted">' + esc(x.ts.slice(11,19)) + '</td><td>' + esc(x.text) + '</td><td class="num">' + x.resultCount + '</td><td class="num">' + (x.topScore ?? '–') + '</td></tr>');

    document.getElementById('live').textContent = 'live · updated ' + new Date().toLocaleTimeString();
  } catch (e) {
    document.getElementById('live').textContent = 'disconnected';
  }
}
refresh();
setInterval(refresh, 3000);
</script>
</body>
</html>`;
}
