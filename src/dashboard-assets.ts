export const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Code Mode · Operations</title>
<link rel="stylesheet" href="/style.css">
<script src="/app.js" defer></script>
</head>
<body>
<header class="masthead">
  <div class="masthead-inner">
    <a class="brand" href="#overview" aria-label="Code Mode overview">
      <span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none"><path d="M12 8 5 16l7 8M20 8l7 8-7 8M18 6l-4 20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
      <span>Code Mode</span>
    </a>
    <nav aria-label="Dashboard sections">
      <a href="#overview" class="active">Overview</a>
      <a href="#directory">Tool directory</a>
      <a href="#activity">Activity</a>
    </nav>
    <div class="refresh"><span class="status-dot" id="refresh-dot"></span><span id="refresh">Connecting</span></div>
  </div>
</header>
<main>
  <section id="overview" class="intro">
    <div class="breadcrumb">Local workspace <span>/</span> Operations</div>
    <h1>Workspace overview</h1>
    <p>Connection health and tool usage for your Code Mode proxy.</p>
  </section>
  <section aria-labelledby="connections-heading">
    <div class="section-heading"><h2 id="connections-heading">Connections</h2><span class="section-note">Upstream providers</span></div>
    <div id="providers" class="providers"></div>
  </section>
  <div class="insights">
    <section class="panel usage" aria-labelledby="usage-heading">
      <div class="panel-heading"><div><h2 id="usage-heading">Tool call volume</h2><p>Upstream calls by hour</p></div><span class="period">Last 24 hours</span></div>
      <div id="chart" class="chart" role="img" aria-label="Hourly tool calls over the last 24 hours"></div>
      <div class="chart-footer"><div class="legend"><span><i class="ado-dot"></i>Azure DevOps</span><span><i class="git-dot"></i>GitHub</span></div><span class="chart-time">24h ago → Now</span></div>
    </section>
    <section class="panel totals" aria-labelledby="totals-heading">
      <div class="panel-heading"><div><h2 id="totals-heading">Usage summary</h2><p>Last 24 hours</p></div></div>
      <div id="metrics"></div>
    </section>
  </div>
  <section id="directory" class="directory" aria-labelledby="directory-heading">
    <div class="section-heading directory-heading"><div><h2 id="directory-heading">Tool directory</h2><p>Available upstream tools and their access policy.</p></div><span class="count" id="tool-count">0 tools</span></div>
    <div class="filters">
      <label class="sr" for="search">Search tools</label><input id="search" type="search" placeholder="Search tools or descriptions">
      <label class="sr" for="filter">Provider</label><select id="filter"><option value="all">All providers</option><option value="ado">Azure DevOps</option><option value="github">GitHub</option></select>
    </div>
    <div class="table-wrap"><table class="tools-table"><thead><tr><th>Tool</th><th>Provider</th><th>Access</th><th>Description</th></tr></thead><tbody id="tools"></tbody></table></div>
  </section>
  <section id="activity" class="directory" aria-labelledby="activity-heading">
    <div class="section-heading directory-heading"><div><h2 id="activity-heading">Recent activity</h2><p>Latest recorded proxy and upstream events.</p></div><span class="count">Latest 50</span></div>
    <div class="table-wrap"><table><thead><tr><th>Time</th><th>Event</th><th>Provider</th><th>Tool</th><th>Duration</th><th>State</th></tr></thead><tbody id="events"></tbody></table></div>
  </section>
  <footer><span>Code Mode</span><span>Local, read-only dashboard</span></footer>
</main>
</body>
</html>`;

export const css = `
:root{color-scheme:light;--bg:#f7f7f4;--surface:#fff;--ink:#202824;--muted:#626c65;--line:#dcded7;--soft:#eff1eb;--green:#276b50;--green-soft:#e8f3eb;--amber:#876016;--red:#a33c35;--blue:#627b91}
*{box-sizing:border-box}
html{scroll-behavior:smooth;scroll-padding-top:78px}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 "Segoe UI",system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased}
a{color:inherit;text-decoration:none}
h1,h2,p{margin:0}
h1{font-size:clamp(30px,3.3vw,42px);line-height:1.13;letter-spacing:-.055em;font-weight:650}
h2{font-size:19px;line-height:1.3;letter-spacing:-.035em;font-weight:650}
.masthead{background:var(--surface);border-bottom:1px solid var(--line);position:sticky;top:0;z-index:2}
.masthead-inner{max-width:1280px;margin:auto;min-height:62px;padding:0 32px;display:flex;align-items:center;gap:36px}
.brand{display:inline-flex;align-items:center;gap:10px;font-weight:700;font-size:17px;letter-spacing:-.045em;white-space:nowrap}
.brand-mark{display:grid;place-items:center;width:32px;height:32px;border-radius:7px;background:var(--ink);color:white}
.brand-mark svg{width:23px;height:23px}
nav{display:flex;align-self:stretch;gap:22px}
nav a{display:flex;align-items:center;color:var(--muted);border-bottom:2px solid transparent;font-weight:550;white-space:nowrap}
nav a:hover,nav a.active{color:var(--green)}
nav a.active{border-color:var(--green)}
.refresh{margin-left:auto;display:flex;align-items:center;gap:8px;color:var(--muted);font-size:12px;white-space:nowrap}
.status-dot{width:8px;height:8px;border-radius:50%;background:#929a91;flex:none}
.status-dot.live{background:var(--green)}
.status-dot.warn{background:var(--red)}
main{max-width:1280px;margin:auto;padding:0 32px 24px}
.intro{padding:28px 0 24px}
.breadcrumb{color:var(--muted);font-size:12px;font-weight:550;margin-bottom:9px}
.breadcrumb span{padding:0 5px;color:#929a91}
.intro p,.directory-heading p,.panel-heading p{color:var(--muted);margin-top:5px}
.intro p{font-size:15px}
.section-heading,.panel-heading{display:flex;justify-content:space-between;align-items:center;gap:12px}
.section-heading{margin-bottom:12px}
.section-note,.period,.count{color:var(--muted);font-size:12px}
.providers{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.provider,.panel,.directory{background:var(--surface);border:1px solid var(--line);border-radius:10px}
.provider{padding:16px 18px}
.provider-head{display:flex;align-items:center;gap:11px}
.provider-icon{display:grid;place-items:center;width:35px;height:35px;flex:none;border:1px solid var(--line);border-radius:7px;background:var(--soft);font-size:11px;font-weight:750;letter-spacing:-.04em;color:var(--ink)}
.provider-name{font-size:16px;font-weight:650;letter-spacing:-.025em}
.provider-mode{font-size:12px;color:var(--muted)}
.badge{margin-left:auto;display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:20px;font-size:12px;font-weight:600;background:var(--soft);color:var(--muted);white-space:nowrap}
.badge:before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}
.badge.connected{color:var(--green);background:var(--green-soft)}
.badge.degraded{color:var(--red);background:#faece9}
.badge.connecting{color:var(--amber);background:#f8f1df}
.provider-meta{border-top:1px solid var(--line);margin-top:13px;padding-top:11px;display:flex;gap:8px 18px;flex-wrap:wrap;color:var(--muted);font-size:12px}
.provider-meta strong{font-weight:600;color:var(--ink)}
.provider-detail{font-size:12px;color:var(--muted);margin-top:8px}
.insights{display:grid;grid-template-columns:minmax(0,2fr) minmax(230px,.8fr);gap:12px;margin:16px 0 24px}
.panel{padding:17px 18px;min-width:0}
.panel-heading p{font-size:12px;margin-top:2px}
.period,.count{border:1px solid var(--line);background:var(--bg);border-radius:6px;padding:3px 8px;white-space:nowrap}
.chart{position:relative;height:102px;margin-top:13px;background:repeating-linear-gradient(to top,var(--line) 0,var(--line) 1px,transparent 1px,transparent 25px)}
.chart svg{display:block;width:100%;height:100%}
.chart-empty{position:absolute;inset:0;display:grid;place-items:center;color:var(--muted);font-size:12px}
.chart-empty span{background:var(--surface);padding:3px 9px;border-radius:4px}
.chart-footer,.legend{display:flex;align-items:center;gap:13px}
.chart-footer{justify-content:space-between;margin-top:9px;color:var(--muted);font-size:11px}
.legend i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:5px}
.ado-dot{background:var(--green)}.git-dot{background:var(--blue)}
#metrics{margin-top:9px}
.metric{display:flex;align-items:baseline;justify-content:space-between;gap:8px;padding:9px 0;border-bottom:1px solid var(--line);color:var(--muted);font-size:13px}
.metric:last-child{border-bottom:0;padding-bottom:0}
.metric strong{font-size:21px;font-weight:650;letter-spacing:-.04em;color:var(--ink);font-variant-numeric:tabular-nums}
.directory{padding:18px;margin-top:14px;scroll-margin-top:76px}
.directory-heading{margin-bottom:14px}
.directory-heading p{font-size:13px;margin-top:2px}
.filters{display:flex;gap:8px;margin-bottom:12px}
input,select{font:inherit;color:var(--ink);background:var(--surface);border:1px solid #cdd1c8;border-radius:6px;padding:8px 11px;min-height:38px}
input{width:min(360px,100%);min-width:0}
input::placeholder{color:#707970}
select{cursor:pointer}
input:focus-visible,select:focus-visible,a:focus-visible{outline:2px solid var(--green);outline-offset:2px}
.table-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:7px}
table{border-collapse:collapse;width:100%;text-align:left;font-size:13px}
th{background:var(--soft);color:var(--muted);font-size:11px;font-weight:650;white-space:nowrap}
th,td{padding:9px 12px;border-bottom:1px solid var(--line);vertical-align:top}
tbody tr:last-child td{border-bottom:0}
tbody tr:hover{background:#f7f8f4}
td{color:var(--muted)}
td code{font:550 12px/1.5 ui-monospace,Consolas,monospace;color:var(--ink);overflow-wrap:anywhere}
.tools-table td:nth-child(1){width:25%}
.tools-table td:nth-child(2),.tools-table td:nth-child(3){white-space:nowrap}
.access{display:inline-block;border:1px solid var(--line);border-radius:4px;padding:1px 6px;font-size:11px;color:var(--muted)}
.access.read,.good{color:var(--green)}
.bad{color:var(--red)}
.empty{padding:15px;color:var(--muted)}
footer{display:flex;justify-content:space-between;color:var(--muted);font-size:12px;padding:18px 0 0}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0)}
@media(max-width:760px){
 .masthead-inner{padding:0 16px;gap:16px;flex-wrap:wrap;min-height:58px}
 nav{order:3;width:100%;gap:20px;height:38px}
 .refresh{font-size:11px}
 main{padding:0 16px 20px}
 .intro{padding:22px 0 18px}
 .providers,.insights{grid-template-columns:1fr}
 .insights{margin-bottom:18px}
 .directory{padding:13px}
 html{scroll-padding-top:110px}
}
@media(max-width:420px){.filters{flex-direction:column}.filters input{width:100%}.section-note{display:none}.chart-time{display:none}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
`;

export const app = `
const byId = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
};
const label = p => p === "ado" ? "Azure DevOps" : p === "github" ? "GitHub" : "Proxy";
const time = value => value ? new Date(value).toLocaleString() : "—";
const shortTime = value => value ? new Date(value).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"}) : "—";
let inventory = [], inventoryKey = "";
function renderProviders(providers) {
  byId("providers").replaceChildren(...providers.map(p => {
    const card = el("article", "provider");
    const head = el("div", "provider-head");
    const identity = el("div");
    const mode = p.mode === "unconfigured" ? "No connection configured" : p.mode === "fixture" ? "Test fixture" : p.mode + " connection";
    const status = p.mode === "unconfigured" ? "Not configured" : p.mode === "fixture" ? "Simulated" : p.status.charAt(0).toUpperCase() + p.status.slice(1);
    identity.append(el("div", "provider-name", label(p.provider)), el("div", "provider-mode", mode));
    head.append(el("span", "provider-icon", p.provider === "ado" ? "ADO" : "GH"), identity,
      el("span", "badge " + (p.mode === "fixture" ? "disabled" : p.status), status));
    const meta = el("div", "provider-meta");
    const count = el("span"); count.append(el("strong", "", p.toolCount), " tools");
    meta.append(count, el("span", "", "Probe: " + (p.probe === "api" ? "API" : "MCP")),
      el("span", "", "Checked: " + shortTime(p.lastChecked)));
    if (p.lastSuccess) meta.title = "Last healthy: " + time(p.lastSuccess) + " · Checked: " + time(p.lastChecked);
    card.append(head, meta);
    if (p.detail && p.status !== "connected") card.append(el("p", "provider-detail", p.detail));
    return card;
  }));
}
function renderMetrics(stats, tools) {
  byId("metrics").replaceChildren(...[
    ["Tool calls", stats.calls], ["Failed calls", stats.failures], ["Available tools", tools.length]
  ].map(pair => {
    const row = el("div", "metric");
    row.append(el("span", "", pair[0]), el("strong", "", Number(pair[1]).toLocaleString()));
    return row;
  }));
}
function renderTools() {
  const query = byId("search").value.trim().toLowerCase(), filter = byId("filter").value;
  const filtered = inventory.filter(t => (filter === "all" || t.provider === filter) &&
    (t.name + " " + t.description).toLowerCase().includes(query));
  byId("tool-count").textContent = filtered.length + " of " + inventory.length + " tools";
  const rows = filtered.map(t => {
    const row = el("tr"), name = el("td"), access = el("td");
    name.append(el("code", "", t.name));
    access.append(el("span", "access " + (t.policy === "read" ? "read" : ""), t.policy === "read" ? "Read" : "Restricted"));
    row.append(name, el("td", "", label(t.provider)), access, el("td", "", t.description || "No description provided."));
    return row;
  });
  if (!rows.length) rows.push(emptyRow(4, "No matching tools."));
  byId("tools").replaceChildren(...rows);
}
function emptyRow(columns, message) {
  const row = el("tr"), cell = el("td", "empty", message);
  cell.colSpan = columns; row.append(cell); return row;
}
function renderChart(rows) {
  const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 720 100");
  svg.setAttribute("preserveAspectRatio", "none");
  const bins = Array.from({length:24}, (_, i) => ({
    hour:new Date(Date.now() - (23 - i) * 3600000).toISOString().slice(0,13), ado:0, github:0
  }));
  for (const r of rows) {
    const bin = bins.find(b => b.hour === r.hour);
    if (bin && (r.provider === "ado" || r.provider === "github")) bin[r.provider] += r.calls;
  }
  const max = Math.max(1, ...bins.map(b => b.ado + b.github));
  bins.forEach((b, i) => {
    let y = 100;
    for (const [key, color] of [["ado","#276b50"],["github","#627b91"]]) {
      const height = b[key] / max * 94;
      if (!height) continue;
      y -= height;
      const rect = document.createElementNS(ns, "rect");
      for (const [k,v] of Object.entries({x:i*30+5,y,width:20,height,fill:color,rx:2})) rect.setAttribute(k,String(v));
      const title = document.createElementNS(ns, "title");
      title.textContent = b.hour + " UTC · " + b.ado + " ADO · " + b.github + " GitHub";
      rect.append(title); svg.append(rect);
    }
  });
  const chart = byId("chart");
  chart.replaceChildren(svg);
  if (!bins.some(b => b.ado || b.github)) {
    const empty = el("div", "chart-empty");
    empty.append(el("span", "", "No calls in the last 24 hours"));
    chart.append(empty);
  }
}
function renderEvents(events) {
  const rows = events.map(e => {
    const row = el("tr");
    if (e.executionId) row.title = "Execution " + e.executionId;
    const state = e.ok === 0 ? "Failed" : e.mutated === 1 ? "Write dispatched" :
      e.dryRun === 1 ? "Dry run" : e.ok === 1 ? "OK" : e.status || "—";
    for (const value of [time(e.time), e.event.replaceAll("_"," "), label(e.provider),
      e.tool || "—", e.durationMs == null ? "—" : e.durationMs + " ms"]) row.append(el("td", "", value));
    row.append(el("td", state === "Failed" || state === "degraded" ? "bad" : state === "OK" || state === "connected" ? "good" : "", state));
    return row;
  });
  if (!rows.length) rows.push(emptyRow(6, "No activity recorded yet."));
  byId("events").replaceChildren(...rows);
}
async function refresh() {
  try {
    const response = await fetch("/api/overview", {cache:"no-store"});
    if (!response.ok) throw new Error("Unavailable");
    const data = await response.json();
    renderProviders(data.providers); renderMetrics(data.stats, data.tools);
    renderChart(data.stats.hours); renderEvents(data.events);
    const key = JSON.stringify(data.tools);
    if (key !== inventoryKey) { inventory = data.tools; inventoryKey = key; renderTools(); }
    byId("refresh").textContent = data.storage === "degraded" ? "Storage degraded" : "Updated " + shortTime(new Date());
    byId("refresh-dot").className = "status-dot " + (data.storage === "degraded" ? "warn" : "live");
  } catch {
    byId("refresh").textContent = "Refresh unavailable";
    byId("refresh-dot").className = "status-dot warn";
  }
}
byId("search").addEventListener("input", renderTools);
byId("filter").addEventListener("change", renderTools);
function updateNav() {
  const hash = location.hash || "#overview";
  document.querySelectorAll("nav a").forEach(a => {
    a.classList.toggle("active", a.getAttribute("href") === hash);
    if (a.getAttribute("href") === hash) a.setAttribute("aria-current","location");
    else a.removeAttribute("aria-current");
  });
}
window.addEventListener("hashchange", updateNav);
updateNav(); refresh(); setInterval(refresh, 10000);
`;

