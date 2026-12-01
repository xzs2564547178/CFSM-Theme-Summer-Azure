/* Summer Azure v2 — built 2026-12-01T07:03:49Z */
(function(){
'use strict';

/* ===== v2.js ===== */
/* ============================================================
   Summer Azure v2 · CF-Server-Monitor 主题
   只读 /api/config 与 /api/servers
   ============================================================ */

const ONLINE_WINDOW = 300000;
const SKIN_KEY = "cfsm-azure-skin";

const S = {
  config: null,
  servers: [],
  stats: null,
  sys: null,
  kw: "",
  group: "all",
  sort: "default",
  view: "card",
  activeId: null,
  fetchedAt: Date.now(),
  pollTimer: null,
  clockTimer: null,
};

/* ---------------- utils ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const esc = (v) =>
  String(v ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );

function bytes(n, digits = 1) {
  n = Number(n) || 0;
  if (n < 1024) return n.toFixed(0) + " B";
  const u = ["KB", "MB", "GB", "TB", "PB"];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < u.length - 1);
  return n.toFixed(n >= 100 ? 0 : digits) + " " + u[i];
}

const speed = (bps) => bytes(bps, bps >= 1048576 ? 1 : 0) + "/s";

function mem(mb) {
  mb = Number(mb) || 0;
  return mb >= 1024 ? (mb / 1024).toFixed(1) + " GB" : mb.toFixed(0) + " MB";
}

const diskGB = (mb) => {
  const g = (Number(mb) || 0) / 1024;
  return g >= 1024 ? (g / 1024).toFixed(1) + " TB" : g.toFixed(g >= 100 ? 0 : 1) + " GB";
};

const pctOf = (a, b) => (b ? Math.min(100, (Number(a) / Number(b)) * 100) : 0);
const clamp = (v) => Math.min(100, Math.max(0, Number(v) || 0));

/* ---------------- units ---------------- */

/** traffic_limit 后台存的是 GB 数值字符串，空串=不限 */
function parseLimit(raw) {
  if (raw === null || raw === undefined || raw === "") return 0;
  const s = String(raw).trim();
  if (/^[\d.]+$/.test(s)) {
    const g = parseFloat(s);
    return isFinite(g) && g > 0 ? g * 1024 ** 3 : 0;
  }
  const m = s.match(/^([\d.]+)\s*([KMGT]?)i?B?$/i);
  if (!m) return 0;
  const v = parseFloat(m[1]);
  if (!isFinite(v)) return 0;
  const u = (m[2] || "").toUpperCase();
  return v * (({ "": 1024 ** 3, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 })[u] || 1);
}

const limitLabel = (b) => (b ? bytes(b, 0) : "");

const CYCLE = { month: "月", quarter: "季", year: "年", half_year: "半年" };

function priceText(s) {
  if (!s.price) return "";
  const cur = s.currency || "¥";
  const n = Number(s.price);
  const p = isFinite(n) ? (n % 1 === 0 ? n : n.toFixed(2)) : s.price;
  return `${cur}${p}/${CYCLE[s.billing_cycle] || "月"}`;
}

function daysLeft(d) {
  if (!d) return null;
  const t = Date.parse(d + "T00:00:00");
  return isFinite(t) ? Math.ceil((t - Date.now()) / 86400000) : null;
}

function uptime(ts) {
  const t = Number(ts) || 0;
  if (!t) return "";
  let s = Math.max(0, (S.fetchedAt - t) / 1000);
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

const FLAG = (code) => {
  const c = String(code || "").toUpperCase().trim();
  return /^[A-Z]{2}$/.test(c)
    ? String.fromCodePoint(...[...c].map((x) => 0x1f1e6 + x.charCodeAt(0) - 65))
    : "";
};

const isOn = (s) => {
  const ts = Number(s.last_updated || s.timestamp || 0);
  return ts > 0 && S.fetchedAt - ts < ONLINE_WINDOW;
};

const cleanName = (n) =>
  String(n || "未命名").replace(/^[\p{Extended_Pictographic}\s]+/u, "").trim() || n;

/** 从 ping[] 窗口取某序列 */
function series(s, key) {
  const out = [];
  for (const p of Array.isArray(s.ping) ? s.ping : []) {
    const v = p && p[key];
    if (typeof v === "number" && v > 0) out.push(v);
  }
  if (!out.length) {
    const f = Number(s[`ping_${key}`]);
    if (isFinite(f) && f > 0) out.push(f);
  }
  return out;
}

const lastOf = (arr) => (arr.length ? arr[arr.length - 1] : 0);

/* ---------------- data ---------------- */

async function getJSON(url) {
  const r = await fetch(url, {
    headers: { accept: "application/json" },
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.json();
}

async function loadAll() {
  const [cfg, sv] = await Promise.all([
    getJSON("/api/config").catch(() => null),
    getJSON("/api/servers"),
  ]);
  if (cfg) S.config = cfg;
  S.servers = Array.isArray(sv.servers) ? sv.servers : [];
  S.stats = sv.stats || {};
  S.sys = sv.sysConfig || {};
  S.fetchedAt = Date.now();
}


/* ===== render.js ===== */
/* ---------------- render: overview ---------------- */

const WEEK = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MON = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

function totals() {
  const L = S.servers;
  const t = { online: 0, cpu: 0, cores: 0, ramT: 0, ramU: 0, diskT: 0, diskU: 0 };
  for (const s of L) {
    if (isOn(s)) t.online++;
    t.cpu += Number(s.cpu) || 0;
    t.cores += Number(s.cpu_cores) || 0;
    t.ramT += Number(s.ram_total) || 0;
    t.ramU += Number(s.ram_used) || 0;
    t.diskT += Number(s.disk_total) || 0;
    t.diskU += Number(s.disk_used) || 0;
  }
  t.total = L.length;
  t.cpuAvg = L.length ? t.cpu / L.length : 0;
  return t;
}

function clockCard() {
  const t = totals();
  const now = new Date();
  const date = `${WEEK[now.getDay()]} · ${MON[now.getMonth()]} ${String(now.getDate()).padStart(2, "0")}`;
  const title = S.config?.site_title || "Server Monitor";
  return `
  <article class="card clock-card fade-in">
    <div class="clock-top">
      <div class="clock-top-l">
        <span class="clock-badge">01</span>
        <span class="clock-date">${date}</span>
      </div>
      <span class="clock-site">${esc(title)}</span>
    </div>
    <div class="clock-main">
      <div class="clock-time" id="clockTime">
        <span id="hh">--</span><span class="clock-colon" id="c1">:</span><span id="mm">--</span>
      </div>
      <div style="display:flex;align-items:center;gap:8px">
        <span class="clock-sec" id="ss">: --</span>
        <span class="live-pill ${t.online ? "" : "is-off"}"><i></i>LIVE</span>
      </div>
    </div>
    <label class="clock-search">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path>
      </svg>
      <input id="kw" type="search" placeholder="筛选节点名称、地区或标签…" value="${esc(S.kw)}" />
      <kbd class="kbd">/</kbd>
    </label>
  </article>`;
}

function hudCard() {
  const t = totals();
  const st = S.stats || {};
  const ramP = pctOf(t.ramU, t.ramT);
  const diskP = pctOf(t.diskU, t.diskT);
  const cls =
    t.online === t.total && t.total ? "" : t.online ? "is-warn" : "is-bad";
  return `
  <article class="card hud-card fade-in">
    <div class="hud-top">
      <div class="hud-title">
        <span class="hud-dot ${t.online ? "" : "is-off"}"></span>
        <span class="hud-name">MATRIX HUD</span>
        <span class="hud-cores">· ${t.cores || "—"} vCPU</span>
      </div>
      <span class="hud-online ${cls}">${t.online} / ${t.total} ONLINE</span>
    </div>

    <div class="hud-grid">
      <div class="hud-cell">
        <div class="hud-label">NODES</div>
        <div class="hud-big">${t.online}<small>/ ${t.total}</small></div>
        <div class="hud-mini-bar"><i style="width:${t.total ? (t.online / t.total) * 100 : 0}%"></i></div>
      </div>
      <div class="hud-cell">
        <div class="hud-label">LIVE IO</div>
        <div class="hud-line">↑ ${speed(st.globalSpeedOut || 0)}</div>
        <div class="hud-line is-sub">↓ ${speed(st.globalSpeedIn || 0)}</div>
      </div>
      <div class="hud-cell">
        <div class="hud-label">TRAFFIC</div>
        <div class="hud-line">↑ ${bytes(st.globalNetTx || 0)}</div>
        <div class="hud-line is-sub">↓ ${bytes(st.globalNetRx || 0)}</div>
      </div>
    </div>

    <div class="hud-foot">
      <span>总内存 <strong>${mem(t.ramT)}</strong><span class="sep">/</span>${ramP.toFixed(0)}%</span>
      <span>总存储 <strong>${diskGB(t.diskT)}</strong><span class="sep">/</span>${diskP.toFixed(0)}%</span>
    </div>
  </article>`;
}

const pcSrc = () =>
  `/assets/postcard-${document.documentElement.dataset.skin === "night" ? "night" : "day"}.svg`;

function postCard() {
  const t = totals();
  return `
  <button class="postcard fade-in" id="postcard" type="button" aria-label="查看明信片">
    <img id="pcImg" src="${pcSrc()}" alt="盛夏晴空" />
    <span class="pc-flare"></span>
    <span class="pc-badge">AZURE // ${String(t.total).padStart(2, "0")}</span>
    <span class="pc-foot">
      <span class="pc-meta">${t.online}/${t.total}<span style="opacity:.6">|</span>赏图</span>
      <span class="pc-btn">全屏</span>
    </span>
  </button>`;
}

function overview() {
  return `<section class="overview">${clockCard()}${hudCard()}${postCard()}</section>`;
}

/* ---------------- render: node card ---------------- */

function latencyTiles(s) {
  const sys = S.sys || {};
  const set = [
    { k: "ct", label: sys.custom_ct_name || "电信" },
    { k: "cu", label: sys.custom_cu_name || "联通" },
    { k: "cm", label: sys.custom_cm_name || "移动" },
  ];
  if (sys.custom_bd_name) set.push({ k: "bd", label: sys.custom_bd_name });
  for (let i = 1; i <= 4; i++) {
    if (series(s, `node_${i}`).length) {
      set.push({ k: `node_${i}`, label: sys[`node_${i}_name`] || `N${i}` });
    }
  }

  const tiles = set
    .map(({ k, label }) => {
      const ser = series(s, k);
      const ms = lastOf(ser);
      const loss = Number(s[`loss_${k}`]) || 0;
      return { label, ms, loss, dead: !ms };
    })
    .filter((x) => x.ms || set.length <= 4)
    .slice(0, 6);

  if (!tiles.length) return "";
  const html = tiles
    .map((t) => {
      const warn = t.ms > 200 || t.loss > 5;
      const cls = t.dead ? "is-dead" : warn ? "is-warn" : "";
      return `
      <div class="tile ${cls}">
        <div class="tile-top">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.label)}</span>
          <span class="loss">${t.loss > 0 ? t.loss.toFixed(t.loss < 10 ? 1 : 0) + "%" : "0%"}</span>
        </div>
        <div class="tile-bot">
          <span class="tile-ms">${t.dead ? "—" : t.ms.toFixed(0) + "ms"}</span>
        </div>
      </div>`;
    })
    .join("");
  return `<div class="n-latency">${html}</div>`;
}

function chipsOf(s) {
  const out = [];
  const tags = String(s.tags || "")
    .split(/[,，\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  tags.slice(0, 2).forEach((t) => out.push({ t, c: "is-accent" }));

  const lim = parseLimit(s.traffic_limit);
  if (lim) out.push({ t: limitLabel(lim), c: "" });
  if (s.server_group) out.push({ t: s.server_group, c: "" });

  const p = priceText(s);
  if (p && S.sys?.show_price !== false) out.push({ t: p, c: "is-price" });

  const d = daysLeft(s.expire_date);
  if (d !== null && S.sys?.show_expire !== false) {
    out.push({ t: `剩${d}天`, c: d <= 7 ? "is-bad" : d <= 30 ? "is-warn" : "" });
  }
  return out
    .map((x) => `<span class="chip ${x.c}">${esc(x.t)}</span>`)
    .join("");
}

function nodeCard(s) {
  const on = isOn(s);
  const cpu = clamp(s.cpu);
  const ram = clamp(pctOf(s.ram_used, s.ram_total));
  const dsk = clamp(pctOf(s.disk_used, s.disk_total));
  const lim = parseLimit(s.traffic_limit);
  const used = (Number(s.net_rx_monthly) || 0) + (Number(s.net_tx_monthly) || 0);
  const tp = lim ? clamp((used / lim) * 100) : 0;
  const up = uptime(s.boot_time);
  const meta = [
    s.cpu_cores ? `${s.cpu_cores} C` : "",
    s.ram_total ? mem(s.ram_total) : "",
    s.disk_total ? diskGB(s.disk_total) : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return `
  <article class="card node ${on ? "" : "is-offline"} fade-in" data-id="${esc(s.id)}">
    <div class="n-head">
      <div class="n-head-l">
        <div class="n-title">
          <span class="n-flag">${FLAG(s.region) || "·"}</span>
          <span class="n-name">${esc(cleanName(s.name))}</span>
        </div>
        <div class="n-sub">${esc(meta || s.os || "")}</div>
      </div>
      <span class="n-uptime ${on ? "" : "is-off"}"><i></i>${on ? up || "在线" : "离线"}</span>
    </div>

    <div class="n-chips">${chipsOf(s)}</div>

    <div class="n-metrics">
      <div>
        <div class="n-metric-label"><span>CPU</span><b>${cpu.toFixed(0)}%</b></div>
        <div class="track"><i style="width:${cpu}%"></i></div>
      </div>
      <div>
        <div class="n-metric-label"><span>RAM</span><b>${ram.toFixed(0)}%</b></div>
        <div class="track is-ram"><i style="width:${ram}%"></i></div>
      </div>
      <div>
        <div class="n-metric-label"><span>DSK</span><b>${dsk.toFixed(0)}%</b></div>
        <div class="track ${dsk > 85 ? "is-warn" : ""}"><i style="width:${dsk}%"></i></div>
      </div>
    </div>

    <div class="n-net">
      <span>↑ <b>${speed(s.net_out_speed)}</b></span>
      <span>↓ <b>${speed(s.net_in_speed)}</b></span>
    </div>

    <div>
      <div class="n-traffic-row">
        <span>${bytes(used)}${lim ? " / " + limitLabel(lim) + " (" + tp.toFixed(0) + "%)" : " / 不限"}</span>
        <span class="reset">${s.reset_day ? s.reset_day + "日重置" : ""}</span>
      </div>
      <div class="track is-thin ${tp > 85 ? "is-warn" : ""}"><i style="width:${lim ? tp : 0}%"></i></div>
    </div>

    ${latencyTiles(s)}
  </article>`;
}


/* ===== shell.js ===== */
/* ---------------- shell & render ---------------- */

function skinName() {
  return document.documentElement.dataset.skin === "night" ? "night" : "day";
}

function applySkin(k) {
  document.documentElement.dataset.skin = k === "night" ? "night" : "day";
  const t = totals();
  const id = String(t.total).padStart(2, "0");
  for (const el of $$("#skinBtn, #skinBtnM")) {
    el.textContent = k === "night" ? "☀" : "🌙";
    el.title = k === "night" ? "切换至盛夏晴空" : "切换至仲夏星夜";
    el.setAttribute("aria-label", el.title);
  }
  for (const el of $$("#railLogo, #mLogo")) el.textContent = id;
  const img = $("#pcImg");
  if (img) img.src = pcSrc();
  const lb = $("#lbImg");
  if (lb) lb.src = pcSrc();
  const bar = $("#lbBar");
  if (bar) bar.textContent = `SUMMER AZURE // ${k === "night" ? "NIGHT" : "DAY"}`;
}

function initSkin() {
  let k = null;
  try {
    k = localStorage.getItem(SKIN_KEY);
  } catch (_) {}
  if (!k) {
    const p = S.config?.preferred_theme;
    k = p === "dark" ? "night" : p === "light" ? "day" : matchMedia("(prefers-color-scheme: dark)").matches ? "night" : "day";
  }
  document.documentElement.dataset.skin = k === "night" ? "night" : "day";
}

/* ---------------- filtering ---------------- */

function groups() {
  const m = new Map();
  for (const s of S.servers) {
    const g = s.server_group || "未分组";
    m.set(g, (m.get(g) || 0) + 1);
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function visible() {
  const kw = S.kw.trim().toLowerCase();
  let list = S.servers.slice();

  if (S.group !== "all") {
    list = list.filter((s) => (s.server_group || "未分组") === S.group);
  }
  if (kw) {
    list = list.filter((s) =>
      [s.name, s.server_group, s.tags, s.region, s.os, s.cpu_info]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(kw)
    );
  }

  const on = (s) => (isOn(s) ? 0 : 1);
  if (S.sort === "name") {
    list.sort((a, b) => String(a.name).localeCompare(String(b.name), "zh"));
  } else if (S.sort === "cpu") {
    list.sort((a, b) => (Number(b.cpu) || 0) - (Number(a.cpu) || 0));
  } else if (S.sort === "traffic") {
    const u = (s) => (Number(s.net_rx_monthly) || 0) + (Number(s.net_tx_monthly) || 0);
    list.sort((a, b) => u(b) - u(a));
  } else if (S.sort === "expire") {
    const d = (s) => daysLeft(s.expire_date) ?? 99999;
    list.sort((a, b) => d(a) - d(b));
  } else {
    list.sort((a, b) => on(a) - on(b) || (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0));
  }
  return list;
}

/* ---------------- chrome ---------------- */

function rail() {
  const t = totals();
  const id = String(t.total).padStart(2, "0");
  return `
  <aside class="rail">
    <div class="rail-top">
      <div class="logo" id="railLogo">${id}</div>
      <div class="rail-vertical">AZURE // MATRIX</div>
    </div>
    <div class="rail-gap"></div>
    <div class="rail-mid">
      <button class="rail-btn" id="refreshBtn" type="button" title="刷新数据">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <path d="M21 12a9 9 0 1 1-3-6.7"></path><path d="M21 4v5h-5"></path>
        </svg>
      </button>
      <button class="rail-btn" id="skinBtn" type="button" title="切换皮肤">🌙</button>
      <a class="rail-btn" href="/admin#/admin" title="管理后台">⚙</a>
    </div>
  </aside>`;
}

function mobileHeader() {
  const t = totals();
  const id = String(t.total).padStart(2, "0");
  const title = S.config?.site_title || "Server Monitor";
  return `
  <header class="mheader">
    <div class="mheader-in">
      <div class="mheader-brand">
        <span class="mheader-logo" id="mLogo">${id}</span>
        <span class="mheader-title">${esc(title)}</span>
      </div>
      <div class="mheader-actions">
        <button class="rail-btn" id="refreshBtnM" type="button" aria-label="刷新">⟳</button>
        <button class="rail-btn" id="skinBtnM" type="button" aria-label="切换皮肤">🌙</button>
        <a class="rail-btn" href="/admin#/admin" aria-label="管理后台">⚙</a>
      </div>
    </div>
  </header>`;
}

function nav() {
  const gs = groups();
  const total = S.servers.length;
  const segs = [{ k: "all", label: `全部节点 (${total})` }].concat(
    gs.map(([g, n]) => ({ k: g, label: `${g} (${n})` }))
  );
  const sorts = [
    ["default", "默认"],
    ["name", "名称"],
    ["cpu", "CPU"],
    ["traffic", "流量"],
    ["expire", "到期"],
  ];
  return `
  <nav class="nav">
    <div class="seg">
      ${segs
        .map(
          (x) =>
            `<button class="seg-btn ${S.group === x.k ? "is-active" : ""}" data-group="${esc(x.k)}" type="button">${esc(x.label)}</button>`
        )
        .join("")}
    </div>
    <div class="nav-right">
      <span class="nav-count" id="navCount"></span>
      <div class="mini-seg">
        ${sorts
          .map(
            ([k, label]) =>
              `<button class="${S.sort === k ? "is-active" : ""}" data-sort="${k}" type="button">${label}</button>`
          )
          .join("")}
      </div>
    </div>
  </nav>`;
}

function listSection() {
  const list = visible();
  const body = list.length
    ? list.map(nodeCard).join("")
    : `<div class="empty">没有匹配的节点</div>`;

  return `
  <section>
    <div class="sec-head">
      <h2 class="sec-title">NODES</h2>
      <span class="sec-sub">${list.length} / ${S.servers.length}</span>
      <span class="sec-line"></span>
    </div>
    <div class="nodes" id="nodes">${body}</div>
  </section>`;
}

function footer() {
  const v = S.config?.version || "";
  return `
  <footer class="footer">
    <span>${esc(S.config?.site_title || "Server Monitor")} · SUMMER AZURE · ${esc(v)}</span>
    <span>点任意节点查看完整指标 · <a href="/admin#/admin">管理后台</a></span>
  </footer>`;
}

function shell() {
  return `
  <div class="shell">
    ${rail()}
    <div class="page">
      ${mobileHeader()}
      <div class="wrap">
        ${overview()}
        ${nav()}
        ${listSection()}
        ${footer()}
      </div>
    </div>
    <div class="mask" id="mask"></div>
    <aside class="sheet" id="sheet" role="dialog" aria-modal="true" aria-label="节点详情"></aside>
    <div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="明信片">
      <div class="lb-bar">
        <span id="lbBar">SUMMER AZURE</span>
        <span class="spacer"></span>
        <button class="lb-close" id="lbClose" type="button">返回监控 · ESC</button>
      </div>
      <img id="lbImg" src="${pcSrc()}" alt="盛夏晴空" />
    </div>
  </div>`;
}


/* ===== app.js ===== */
/* ---------------- detail sheet ---------------- */

function sheetHTML(s) {
  const on = isOn(s);
  const cpu = clamp(s.cpu);
  const ram = clamp(pctOf(s.ram_used, s.ram_total));
  const dsk = clamp(pctOf(s.disk_used, s.disk_total));
  const swap = clamp(pctOf(s.swap_used, s.swap_total));
  const lim = parseLimit(s.traffic_limit);
  const used = (Number(s.net_rx_monthly) || 0) + (Number(s.net_tx_monthly) || 0);
  const tp = lim ? clamp((used / lim) * 100) : 0;
  const d = daysLeft(s.expire_date);
  const up = uptime(s.boot_time);

  return `
  <div class="sheet-head">
    <h3>${esc(cleanName(s.name))}</h3>
    <span class="live-pill ${on ? "" : "is-off"}"><i></i>${on ? "在线" : "离线"}</span>
    <button class="sheet-x" id="sheetX" type="button" aria-label="关闭">✕</button>
  </div>
  <div class="sheet-body">
    <div class="mgrid">
      <div class="mini">
        <span class="blk-label">CPU</span>
        <span class="v">${cpu.toFixed(1)}%</span>
        <div class="track"><i style="width:${cpu}%"></i></div>
      </div>
      <div class="mini">
        <span class="blk-label">LOAD AVG</span>
        <span class="v sm">${esc(s.load_avg || "—")}</span>
      </div>
      <div class="mini">
        <span class="blk-label">RAM</span>
        <span class="v sm">${mem(s.ram_used)} / ${mem(s.ram_total)}</span>
        <div class="track is-ram"><i style="width:${ram}%"></i></div>
      </div>
      <div class="mini">
        <span class="blk-label">DISK</span>
        <span class="v sm">${diskGB(s.disk_used)} / ${diskGB(s.disk_total)}</span>
        <div class="track ${dsk > 85 ? "is-warn" : ""}"><i style="width:${dsk}%"></i></div>
      </div>
    </div>

    <div class="blk">
      <span class="blk-label">NETWORK</span>
      <div class="kv"><span class="k">实时上行</span><span class="v">${speed(s.net_out_speed)}</span></div>
      <div class="kv"><span class="k">实时下行</span><span class="v">${speed(s.net_in_speed)}</span></div>
      <div class="kv"><span class="k">累计上行</span><span class="v">${bytes(s.net_tx)}</span></div>
      <div class="kv"><span class="k">累计下行</span><span class="v">${bytes(s.net_rx)}</span></div>
      <div class="kv"><span class="k">本月流量</span><span class="v">${bytes(used)}${lim ? " / " + limitLabel(lim) : ""}</span></div>
      ${lim ? `<div class="track ${tp > 85 ? "is-warn" : ""}"><i style="width:${tp}%"></i></div>` : ""}
    </div>

    <div class="blk">
      <span class="blk-label">BILLING</span>
      <div class="kv"><span class="k">价格</span><span class="v">${esc(priceText(s) || "—")}</span></div>
      <div class="kv"><span class="k">到期日</span><span class="v">${esc(s.expire_date || "—")}</span></div>
      ${d === null ? "" : `<div class="kv"><span class="k">剩余</span><span class="v" style="color:${d <= 7 ? "var(--coral)" : d <= 30 ? "var(--sun)" : "inherit"}">${d} 天</span></div>`}
      <div class="kv"><span class="k">分组</span><span class="v">${esc(s.server_group || "—")}</span></div>
      <div class="kv"><span class="k">流量重置</span><span class="v">${s.reset_day ? s.reset_day + " 日" : "—"}</span></div>
    </div>

    <div class="blk">
      <span class="blk-label">SYSTEM</span>
      <div class="kv"><span class="k">系统</span><span class="v sans">${esc(s.os || "—")}</span></div>
      <div class="kv"><span class="k">内核</span><span class="v">${esc(s.kernel_version || "—")}</span></div>
      <div class="kv"><span class="k">架构</span><span class="v">${esc(s.arch || "—")}</span></div>
      <div class="kv"><span class="k">CPU</span><span class="v sans">${esc(s.cpu_info || "—")}</span></div>
      <div class="kv"><span class="k">核心</span><span class="v">${s.cpu_cores || "—"}</span></div>
      <div class="kv"><span class="k">进程</span><span class="v">${s.processes ?? "—"}</span></div>
      <div class="kv"><span class="k">TCP / UDP</span><span class="v">${s.tcp_conn ?? 0} / ${s.udp_conn ?? 0}</span></div>
      <div class="kv"><span class="k">Swap</span><span class="v">${mem(s.swap_used)} / ${mem(s.swap_total)}</span></div>
      ${swap > 0 ? `<div class="track is-thin"><i style="width:${swap}%"></i></div>` : ""}
      <div class="kv"><span class="k">运行时长</span><span class="v">${up || "—"}</span></div>
      <div class="kv"><span class="k">探针版本</span><span class="v">${esc(s.agent_version || "—")}</span></div>
      <div class="kv"><span class="k">最后上报</span><span class="v">${s.last_updated ? new Date(Number(s.last_updated)).toLocaleString("zh-CN", { hour12: false }) : "—"}</span></div>
    </div>

    ${latencyTiles(s) ? `<div class="blk"><span class="blk-label">LATENCY</span>${latencyTiles(s)}</div>` : ""}
  </div>`;
}

function openSheet(id) {
  const s = S.servers.find((x) => x.id === id);
  if (!s) return;
  S.activeId = id;
  const sheet = $("#sheet");
  if (!sheet) return;
  sheet.innerHTML = sheetHTML(s);
  $("#sheetX")?.addEventListener("click", closeSheet);
  $("#mask")?.classList.add("is-open");
  sheet.classList.add("is-open");
  document.body.style.overflow = "hidden";
}

function closeSheet() {
  S.activeId = null;
  $("#mask")?.classList.remove("is-open");
  $("#sheet")?.classList.remove("is-open");
  document.body.style.overflow = "";
}

/* ---------------- lightbox ---------------- */

function openLB() {
  const lb = $("#lightbox");
  if (!lb) return;
  const img = $("#lbImg");
  if (img) img.src = pcSrc();
  lb.classList.add("is-open");
  document.body.style.overflow = "hidden";
}

function closeLB() {
  $("#lightbox")?.classList.remove("is-open");
  document.body.style.overflow = "";
}

/* ---------------- clock ---------------- */

let colonFlip = false;
function tickClock() {
  const n = new Date();
  const set = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.textContent = v;
  };
  set("hh", String(n.getHours()).padStart(2, "0"));
  set("mm", String(n.getMinutes()).padStart(2, "0"));
  set("ss", ": " + String(n.getSeconds()).padStart(2, "0"));
  colonFlip = !colonFlip;
  document.getElementById("c1")?.classList.toggle("is-dim", colonFlip);
}

function startClock() {
  tickClock();
  if (!S.clockTimer) S.clockTimer = setInterval(tickClock, 1000);
}

/* ---------------- mount ---------------- */

function mount() {
  const app = $("#app");
  if (!app) return;
  app.className = "";
  app.innerHTML = shell();

  applySkin(document.documentElement.dataset.skin);
  startClock();
  bind();
  updateCount();
}

function updateCount() {
  const el = $("#navCount");
  if (!el) return;
  const v = visible().length;
  el.textContent = `${v} 台`;
}

function bind() {
  const app = $("#app");

  app.addEventListener("click", (e) => {
    const g = e.target.closest("[data-group]");
    if (g) {
      S.group = g.dataset.group;
      for (const b of $$(".seg-btn")) b.classList.toggle("is-active", b === g);
      refreshList();
      return;
    }

    const st = e.target.closest("[data-sort]");
    if (st) {
      S.sort = st.dataset.sort;
      for (const b of $$("[data-sort]")) b.classList.toggle("is-active", b === st);
      refreshList();
      return;
    }

    if (e.target.closest("#refreshBtn, #refreshBtnM")) {
      refreshList(true);
      return;
    }

    if (e.target.closest("#skinBtn, #skinBtnM")) {
      const next = skinName() === "night" ? "day" : "night";
      applySkin(next);
      try {
        localStorage.setItem(SKIN_KEY, next);
      } catch (_) {}
      return;
    }

    const card = e.target.closest(".node");
    if (card && card.dataset.id) {
      openSheet(card.dataset.id);
      return;
    }

    if (e.target.closest("#postcard") || e.target.closest("#pcBtn")) {
      openLB();
    }
  });

  $("#mask")?.addEventListener("click", closeSheet);
  $("#lbClose")?.addEventListener("click", closeLB);
  $("#lightbox")?.addEventListener("click", (e) => {
    if (e.target.id === "lightbox") closeLB();
  });

  $("#kw")?.addEventListener("input", (e) => {
    S.kw = e.target.value;
    refreshList();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if ($("#lightbox")?.classList.contains("is-open")) closeLB();
      else if ($("#sheet")?.classList.contains("is-open")) closeSheet();
      return;
    }
    if (e.key === "/" && document.activeElement?.tagName !== "INPUT") {
      e.preventDefault();
      $("#kw")?.focus();
    }
  });
}

/** 只重绘节点区，避免输入时丢焦点 */
function refreshList(hard = false) {
  if (hard) {
    loadAll()
      .then(() => rerenderAll())
      .catch((err) => console.warn("[azure]", err));
    return;
  }
  const host = $("#nodes");
  if (!host) return;
  const sec = host.closest("section");
  const html = listSection();
  const tmp = document.createElement("div");
  tmp.innerHTML = html;
  const fresh = tmp.querySelector("#nodes");
  const head = tmp.querySelector(".sec-head");
  if (fresh) host.replaceWith(fresh);
  const oldHead = sec?.querySelector(".sec-head");
  if (head && oldHead) oldHead.replaceWith(head);
  updateCount();
}

function rerenderAll() {
  const y = window.scrollY;
  mount();
  window.scrollTo(0, y);
  if (S.activeId) openSheet(S.activeId);
}

/* ---------------- boot ---------------- */

async function boot() {
  try {
    await loadAll();
  } catch (err) {
    const app = $("#app");
    if (app) {
      app.className = "";
      app.innerHTML = `<div class="boot"><div class="boot-inner">
        <p class="boot-text">数据加载失败</p>
        <p class="boot-text" style="opacity:.7;font-size:11px">${esc(err?.message || err)}</p>
        <button class="pc-btn" style="background:var(--surface-muted);color:var(--ink);border-color:var(--hairline)" onclick="location.reload()">重试</button>
      </div></div>`;
    }
    return;
  }

  initSkin();
  mount();

  const iv = Math.max(5, Number(S.config?.theme_options?.dataUpdateInterval) || 10);
  S.pollTimer = setInterval(() => {
    if (document.hidden) return;
    loadAll()
      .then(() => {
        updateLive();
      })
      .catch((e) => console.warn("[azure] poll", e));
  }, iv * 1000);

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      loadAll().then(updateLive).catch(() => {});
    }
  });
}

/** 轮询后只更新数值区（轻量，避免整页闪） */
function updateLive() {
  const t = totals();
  const on = $("#hudOnline");
  if (on) {
    on.textContent = `${t.online} / ${t.total} ONLINE`;
    on.className = "hud-online " + (t.online === t.total && t.total ? "" : t.online ? "is-warn" : "is-bad");
  }
  const host = $("#nodes");
  if (host) {
    const tmp = document.createElement("div");
    tmp.innerHTML = listSection();
    const fresh = tmp.querySelector("#nodes");
    if (fresh) host.replaceWith(fresh);
  }
  updateCount();
}

document.addEventListener("DOMContentLoaded", boot);

})();
