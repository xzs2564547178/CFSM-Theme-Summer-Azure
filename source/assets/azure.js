/* ============================================================
   Summer Azure · CF-Server-Monitor 主题
   纯静态前端：只读 /api/config 与 /api/servers
   ============================================================ */

const ONLINE_WINDOW = 300000; // 5 分钟
const SKIN_KEY = "cfsm-azure-skin";

const state = {
  config: null,
  servers: [],
  stats: null,
  sys: null,
  keyword: "",
  timer: null,
  activeId: null,
  fetchedAt: Date.now(),
};

/* ---------------- utils ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[c]);

function bytes(n, digits = 1) {
  n = Number(n) || 0;
  if (n < 1024) return n.toFixed(0) + " B";
  const units = ["KB", "MB", "GB", "TB", "PB"];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < units.length - 1);
  return n.toFixed(n >= 100 ? 0 : digits) + " " + units[i];
}

function speed(bps) {
  return bytes(bps, bps >= 1024 * 1024 ? 1 : 0) + "/s";
}

function memoryMB(mb) {
  mb = Number(mb) || 0;
  return mb >= 1024 ? (mb / 1024).toFixed(1) + " GB" : mb.toFixed(0) + " MB";
}

function pct(used, total) {
  if (!total) return 0;
  return Math.min(100, (used / total) * 100);
}

function clampPct(v) {
  v = Number(v) || 0;
  return Math.min(100, Math.max(0, v));
}

function parseLimit(str) {
  // 后台字段形如 "1000.0"，单位 GB；也兼容 "1TB" 这类带单位的写法
  if (str === null || str === undefined || str === "") return 0;
  const raw = String(str).trim();
  if (/^[\d.]+$/.test(raw)) {
    const gb = parseFloat(raw);
    return isFinite(gb) && gb > 0 ? gb * 1024 ** 3 : 0;
  }
  const m = raw.match(/^([\d.]+)\s*([KMGT]?)i?B?$/i);
  if (!m) return 0;
  const val = parseFloat(m[1]);
  if (!isFinite(val)) return 0;
  const unit = (m[2] || "").toUpperCase();
  const mult = { "": 1024 ** 3, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 }[unit] || 1;
  return val * mult;
}

function shortName(name) {
  return String(name || "未命名").replace(/^[\p{Extended_Pictographic}\s]+/u, "").trim() || name;
}

function limitLabel(limitBytes) {
  if (!limitBytes) return "";
  return bytes(limitBytes, 0);
}

function daysLeft(dateStr) {
  if (!dateStr) return null;
  const t = Date.parse(dateStr + "T00:00:00");
  if (!isFinite(t)) return null;
  return Math.ceil((t - Date.now()) / 86400000);
}

function fmtDate(dateStr) {
  if (!dateStr) return "—";
  return dateStr;
}

const CYCLE = { month: "月", quarter: "季", year: "年", half_year: "半年" };

function priceText(s) {
  if (!s.price) return "—";
  const cur = s.currency || "¥";
  const num = Number(s.price);
  const p = isFinite(num) ? (num % 1 === 0 ? num : num.toFixed(2)) : s.price;
  return `${cur}${p}/${CYCLE[s.billing_cycle] || s.billing_cycle || "月"}`;
}

const REGION_FLAG = (code) => {
  const c = String(code || "").toUpperCase().trim();
  if (!/^[A-Z]{2}$/.test(c)) return null;
  return String.fromCodePoint(
    ...[...c].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65)
  );
};

function isOnline(s) {
  const ts = Number(s.last_updated || s.timestamp || 0);
  if (!ts) return false;
  // 用采集时刻而不是当前时刻判断，避免页面停留过久后全员「离线」
  return state.fetchedAt - ts < ONLINE_WINDOW;
}

/** 从 /api/servers 的 ping 窗口里取某个运营商序列 */
function pingSeries(s, key) {
  const arr = Array.isArray(s.ping) ? s.ping : [];
  const out = [];
  for (const p of arr) {
    const v = p && p[key];
    if (typeof v === "number" && v > 0) out.push(v);
  }
  if (!out.length) {
    const fallback = Number(s[`ping_${key}`]);
    if (isFinite(fallback) && fallback > 0) out.push(fallback);
  }
  return out;
}

/** 迷你火花线 */
function spark(series, warn) {
  const pts = series.slice(-20);
  if (pts.length < 2) return `<svg class="spark" viewBox="0 0 100 20" preserveAspectRatio="none"></svg>`;
  const max = Math.max(...pts, 40);
  const min = Math.min(...pts);
  const span = Math.max(1, max - min);
  const step = 100 / (pts.length - 1);
  const d = pts
    .map((v, i) => {
      const x = (i * step).toFixed(2);
      const y = (18 - ((v - min) / span) * 14).toFixed(2);
      return `${i ? "L" : "M"}${x},${y}`;
    })
    .join(" ");
  const area = `${d} L100,20 L0,20 Z`;
  const cls = warn ? "spark is-warn" : "spark";
  return `<svg class="${cls}" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true"><path class="spark-area" d="${area}"></path><path class="spark-line" d="${d}"></path></svg>`;
}

function uptimeText(bootTs) {
  const t = Number(bootTs) || 0;
  if (!t) return "";
  let s = Math.max(0, (state.fetchedAt - t) / 1000);
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** 节点卡顶部的标签条内容 */
function nodeChips(s) {
  const chips = [];
  const rawTags = String(s.tags || "")
    .split(/[,，\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  for (const t of rawTags.slice(0, 3)) chips.push({ text: t, tone: "accent" });

  if (s.traffic_limit) chips.push({ text: limitLabel(parseLimit(s.traffic_limit)), tone: "plain" });
  if (s.server_group) chips.push({ text: s.server_group, tone: "plain" });

  return chips
    .map(
      (c) =>
        `<span class="chip ${c.tone === "accent" ? "is-accent" : ""}">${esc(c.text)}</span>`
    )
    .join("");
}

/* ---------------- skin ---------------- */

function applySkin(skin) {
  document.documentElement.dataset.skin = skin === "night" ? "night" : "day";
  const btn = $("#skinBtn");
  if (btn) {
    btn.textContent = skin === "night" ? "☀" : "🌙";
    btn.setAttribute("aria-label", skin === "night" ? "切换至盛夏晴空" : "切换至仲夏星夜");
    btn.title = btn.getAttribute("aria-label");
  }
  const board = document.querySelector(".lightbox-bar span:first-child");
  if (board) {
    board.textContent = `SUMMER AZURE // ${skin === "night" ? "NIGHT" : "DAY"}`;
  }
}

function initSkin() {
  let skin = null;
  try {
    skin = localStorage.getItem(SKIN_KEY);
  } catch (_) {}
  if (!skin) {
    const pref = state.config?.preferred_theme;
    if (pref === "dark") skin = "night";
    else if (pref === "light") skin = "day";
    else skin = matchMedia("(prefers-color-scheme: dark)").matches ? "night" : "day";
  }
  applySkin(skin);
}

/* ---------------- data ---------------- */

async function loadConfig() {
  const res = await fetch("/api/config", { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error("config " + res.status);
  state.config = await res.json();
}

async function loadServers() {
  const res = await fetch("/api/servers", {
    headers: { accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error("servers " + res.status);
  const data = await res.json();
  state.servers = Array.isArray(data.servers) ? data.servers : [];
  state.stats = data.stats || null;
  state.sys = data.sysConfig || {};
  state.fetchedAt = Date.now();
}

/* ---------------- render ---------------- */

function renderOverview() {
  const list = state.servers;
  const online = list.filter(isOnline).length;
  const total = list.length;
  const st = state.stats || {};

  let ramUsed = 0,
    ramTotal = 0,
    diskUsed = 0,
    diskTotal = 0;
  list.forEach((s) => {
    ramUsed += Number(s.ram_used) || 0;
    ramTotal += Number(s.ram_total) || 0;
    diskUsed += Number(s.disk_used) || 0;
    diskTotal += Number(s.disk_total) || 0;
  });

  const cpuAvg = list.length
    ? list.reduce((a, s) => a + (Number(s.cpu) || 0), 0) / list.length
    : 0;

  const title = state.config?.site_title || "Server Monitor";
  const idx = String(total).padStart(2, "0");

  const ramP = pct(ramUsed, ramTotal);
  const diskP = pct(diskUsed, diskTotal);

  return `
  <section class="overview fade-in">
    <article class="postcard" id="postcard" role="button" tabindex="0" aria-label="查看盛夏晴空明信片">
      <img src="/assets/postcard-${document.documentElement.dataset.skin === "night" ? "night" : "day"}.svg" alt="盛夏晴空" id="postcardImg" />
      <div class="postcard-flare"></div>
      <span class="postcard-badge">AZURE // ${String(total).padStart(2, "0")}</span>
      <span class="postcard-clock" id="postcardClock"></span>
      <div class="postcard-foot">
        <span class="postcard-title">
          <span class="t1">${esc(title)}</span>
          <span class="t2">${online}/${total} ONLINE</span>
        </span>
        <button class="postcard-btn" id="galleryBtn" type="button">赏图</button>
      </div>
    </article>

    <article class="card ov-hero">
      <div class="hero-top">
        <div style="min-width:0">
          <h1 class="hero-title">${esc(title)}</h1>
          <div class="hero-meta">
            <span class="pill ${online === total && total ? "is-ok" : online ? "is-warn" : "is-bad"}">
              ${online}/${total} ONLINE
            </span>
            <span class="pill">${total} NODES</span>
          </div>
        </div>
        <div class="rail-logo" style="width:38px;height:38px;border-radius:12px;font-size:12px">${esc(idx)}</div>
      </div>      <div class="hero-bars">
        <div class="hero-bar-row">
          <span class="lbl">AVG</span>
          <div class="bar"><i style="width:${clampPct(cpuAvg)}%"></i></div>
          <span class="val">${cpuAvg.toFixed(0)}% CPU</span>
        </div>
        <div class="hero-bar-row">
          <span class="lbl">RAM</span>
          <div class="bar is-ram"><i style="width:${clampPct(ramP)}%"></i></div>
          <span class="val">${memoryMB(ramUsed)}</span>
        </div>
        <div class="hero-bar-row">
          <span class="lbl">DSK</span>
          <div class="bar ${diskP > 85 ? "is-warn" : ""}"><i style="width:${clampPct(diskP)}%"></i></div>
          <span class="val">${bytes(diskUsed * 1024 * 1024, 0)}</span>
        </div>
      </div>
    </article>

    <article class="card ov-kpi">
      <span class="kpi-label">TRAFFIC</span>
      <div class="kpi-value num">${bytes(st.globalNetTx || 0, 1)}<small>↑</small></div>
      <div class="kpi-value num">${bytes(st.globalNetRx || 0, 1)}<small>↓</small></div>
      <span class="kpi-sub">累计上下行</span>
    </article>

    <div class="ov-split">
      <div class="card">
        <span class="kpi-label">LIVE OUT</span>
        <div class="kpi-value num" style="font-size:17px">${speed(st.globalSpeedOut || 0)}</div>
      </div>
      <div class="card">
        <span class="kpi-label">LIVE IN</span>
        <div class="kpi-value num" style="font-size:17px">${speed(st.globalSpeedIn || 0)}</div>
      </div>
      <div class="card">
        <span class="kpi-label">MEMORY</span>
        <div class="kpi-value num" style="font-size:17px">${memoryMB(ramTotal)}</div>
      </div>
      <div class="card">
        <span class="kpi-label">STORAGE</span>
        <div class="kpi-value num" style="font-size:17px">${bytes(diskTotal * 1024 * 1024, 0)}</div>
      </div>
    </div>
  </section>`;
}

function pingRows(s, opts = {}) {
  const sys = state.sys || {};
  const compact = opts.compact !== false;
  const carriers = [
    { key: "ct", label: sys.custom_ct_name || "电信" },
    { key: "cu", label: sys.custom_cu_name || "联通" },
    { key: "cm", label: sys.custom_cm_name || "移动" },
  ];
  if (sys.custom_bd_name) carriers.push({ key: "bd", label: sys.custom_bd_name });

  const rows = carriers
    .map(({ key, label }) => {
      const series = pingSeries(s, key);
      const last = series.length ? series[series.length - 1] : 0;
      if (!last) return "";
      const avg = series.reduce((a, b) => a + b, 0) / series.length;
      const lossNum = Number(s[`loss_${key}`]) || 0;
      const warn = last > 220 || lossNum > 5;
      const trend = series.length > 1 ? last - avg : 0;
      const arrow = compact && Math.abs(trend) > 5 ? (trend > 0 ? "↗" : "↘") : "";
      return `
        <div class="ping-row">
          <span class="carrier">${esc(label)}</span>
          ${spark(series, warn)}
          <span class="ms ${warn ? "is-warn" : ""}">${last.toFixed(0)}<i>ms</i>${arrow}</span>
          <span class="loss">${lossNum > 0 ? lossNum.toFixed(1) + "%" : "—"}</span>
        </div>`;
    })
    .filter(Boolean);

  const nodeRows = [];
  for (let i = 1; i <= 4; i++) {
    const series = pingSeries(s, `node_${i}`);
    if (!series.length) continue;
    const name = sys[`node_${i}_name`] || `Node ${i}`;
    const last = series[series.length - 1];
    nodeRows.push(`
      <div class="ping-row">
        <span class="carrier">${esc(name)}</span>
        ${spark(series, last > 220)}
        <span class="ms ${last > 220 ? "is-warn" : ""}">${last.toFixed(0)}<i>ms</i></span>
        <span class="loss">—</span>
      </div>`);
  }

  const all = rows.concat(nodeRows);
  if (!all.length) return "";
  return `<div class="node-ping">${all.join("")}</div>`;
}

function nodeCard(s) {
  const online = isOnline(s);
  const cpu = clampPct(s.cpu);
  const ramP = clampPct(pct(Number(s.ram_used) || 0, Number(s.ram_total) || 0));
  const diskP = clampPct(pct(Number(s.disk_used) || 0, Number(s.disk_total) || 0));

  const limit = parseLimit(s.traffic_limit);
  const used = (Number(s.net_rx_monthly) || 0) + (Number(s.net_tx_monthly) || 0);
  const trafficP = limit ? clampPct((used / limit) * 100) : 0;

  const d = daysLeft(s.expire_date);
  const flag = REGION_FLAG(s.region);
  const name = shortName(s.name);
  const subBits = [];
  if (s.cpu_cores) subBits.push(`${s.cpu_cores}C`);
  if (s.ram_total) subBits.push(memoryMB(s.ram_total));
  if (s.disk_total) subBits.push(bytes(s.disk_total * 1024 * 1024, 0));
  const up = uptimeText(s.boot_time);
  const chips = nodeChips(s);

  return `
  <article class="card node fade-in" data-id="${esc(s.id)}">
    <div class="node-head">
      <span class="node-flag" title="${esc(s.region || "")}">${flag || "•"}</span>
      <div class="node-titles">
        <div class="node-name">${esc(name)}</div>
        <div class="node-sub">${esc(subBits.join(" · ") || s.os || "")}</div>
      </div>
      <span class="node-state ${online ? "is-on" : "is-off"}"><i></i>${online ? (up ? "运行 " + up : "在线") : "离线"}</span>
    </div>

    ${chips ? `<div class="node-chips">${chips}</div>` : ""}

    <div class="node-metrics">
      <div class="node-metric">
        <span class="lbl">CPU</span>
        <div class="bar"><i style="width:${cpu}%"></i></div>
        <span class="val">${cpu.toFixed(0)}%</span>
      </div>
      <div class="node-metric">
        <span class="lbl">RAM</span>
        <div class="bar is-ram"><i style="width:${ramP}%"></i></div>
        <span class="val">${ramP.toFixed(0)}%</span>
      </div>
      <div class="node-metric">
        <span class="lbl">DSK</span>
        <div class="bar ${diskP > 85 ? "is-warn" : ""}"><i style="width:${diskP}%"></i></div>
        <span class="val">${diskP.toFixed(0)}%</span>
      </div>
    </div>

    <div class="node-io">
      <span>↑ <b>${speed(s.net_out_speed)}</b></span>
      <span>↓ <b>${speed(s.net_in_speed)}</b></span>
    </div>

    ${
      limit
        ? `<div class="node-traffic">
            <div class="traffic-top">
              <span>${bytes(used)} / ${esc(limitLabel(limit))}</span>
              <b>${trafficP.toFixed(0)}%</b>
            </div>
            <div class="bar ${trafficP > 85 ? "is-warn" : ""}"><i style="width:${trafficP}%"></i></div>
          </div>`
        : `<div class="node-traffic">
            <div class="traffic-top"><span>本月 ${bytes(used)}</span><b>不限</b></div>
            <div class="bar"><i style="width:0%"></i></div>
          </div>`
    }

    ${pingRows(s)}

    <div class="node-foot">
      <span>${esc(priceText(s))}</span>
      <span class="spacer"></span>
      ${
        d === null
          ? ""
          : `<span class="pill ${d <= 7 ? "is-bad" : d <= 30 ? "is-warn" : ""}">剩 ${d} 天</span>`
      }
    </div>
  </article>`;
}

function renderNodes() {
  const kw = state.keyword.trim().toLowerCase();
  let list = state.servers.slice().sort((a, b) => {
    const oa = isOnline(a) ? 0 : 1;
    const ob = isOnline(b) ? 0 : 1;
    if (oa !== ob) return oa - ob;
    return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
  });

  if (kw) {
    list = list.filter((s) =>
      [s.name, s.server_group, s.tags, s.region, s.os]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(kw)
    );
  }

  const body = list.length
    ? list.map(nodeCard).join("")
    : `<div class="empty">没有匹配的节点</div>`;

  return `
  <div class="section-head">
    <h2>Nodes</h2>
    <span class="count">${list.length}/${state.servers.length}</span>
    <span class="section-line"></span>
  </div>
  <div class="nodes">${body}</div>`;
}

function render() {
  const app = $("#app");
  if (!app) return;
  app.className = "";
  app.innerHTML = `
    <div class="shell">
      <aside class="rail">
        <div class="rail-logo">${esc(String(state.servers.length).padStart(2, "0"))}</div>
        <div class="rail-spacer"></div>
        <button class="rail-btn" id="refreshBtn" title="刷新数据" aria-label="刷新数据">⟳</button>
        <button class="rail-btn" id="skinBtn" title="切换皮肤" aria-label="切换皮肤">🌙</button>
        <a class="rail-btn" href="/admin#/admin" title="管理后台" aria-label="管理后台">⚙</a>
      </aside>

      <div class="main">
        <header class="topbar">
          <div class="brand">
            <span class="brand-idx">AZURE</span>
            <span class="brand-name">${esc(state.config?.site_title || "Server Monitor")}</span>
          </div>
          <label class="topbar-search">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="11" cy="11" r="7"></circle>
              <path d="m20 20-3.5-3.5"></path>
            </svg>
            <input id="searchInput" type="search" placeholder="筛选节点名称、地区或标签…" value="${esc(state.keyword)}" />
          </label>
          <div class="topbar-right">
            <div class="hud">
              <span class="hud-dot ${state.servers.some(isOnline) ? "" : "is-off"}"></span>
              <span><b>${state.servers.filter(isOnline).length}</b>/${state.servers.length}</span>
            </div>
          </div>
        </header>

        <div class="wrap">
          ${renderOverview()}
          ${renderNodes()}
        </div>
      </div>
    </div>

    <div class="sheet-mask" id="sheetMask"></div>
    <aside class="sheet" id="sheet" role="dialog" aria-modal="true" aria-label="节点详情"></aside>

    <div class="lightbox" id="lightbox" role="dialog" aria-modal="true" aria-label="赏图">
      <div class="lightbox-bar">
        <span>SUMMER AZURE // ${document.documentElement.dataset.skin === "night" ? "NIGHT" : "DAY"}</span>
        <span class="spacer"></span>
        <button class="lightbox-close" id="lightboxClose" type="button">返回监控 · ESC</button>
      </div>
      <img id="lightboxImg" src="/assets/postcard-${document.documentElement.dataset.skin === "night" ? "night" : "day"}.svg" alt="盛夏晴空" />
    </div>
  `;

  applySkin(document.documentElement.dataset.skin);

  startClock();

  const postcard = $("#postcard");
  const openGallery = (e) => {
    e?.stopPropagation?.();
    openLightbox();
  };
  postcard?.addEventListener("click", openGallery);
  postcard?.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openLightbox();
    }
  });
  $("#lightboxClose")?.addEventListener("click", closeLightbox);
  $("#lightbox")?.addEventListener("click", (e) => {
    if (e.target.id === "lightbox") closeLightbox();
  });

  const search = $("#searchInput");
  if (search) {
    search.addEventListener("input", (e) => {
      state.keyword = e.target.value;
      const nodesWrap = $(".wrap");
      if (!nodesWrap) return;
      const tmp = document.createElement("div");
      tmp.innerHTML = renderNodes();
      const old = nodesWrap.querySelector(".section-head");
      const oldNodes = nodesWrap.querySelector(".nodes");
      if (old && oldNodes) {
        const frag = tmp;
        nodesWrap.replaceChild(frag.querySelector(".section-head"), old);
        nodesWrap.replaceChild(frag.querySelector(".nodes"), oldNodes);
        bindNodeClicks();
      }
    });
  }

  $("#refreshBtn")?.addEventListener("click", (e) => {
    e.currentTarget.style.transform = "rotate(180deg)";
    refresh();
    setTimeout(() => {
      const b = $("#refreshBtn");
      if (b) b.style.transform = "";
    }, 400);
  });

  $("#skinBtn")?.addEventListener("click", () => {
    const cur = document.documentElement.dataset.skin;
    const next = cur === "night" ? "day" : "night";
    applySkin(next);
    syncPostcard();
    try {
      localStorage.setItem(SKIN_KEY, next);
    } catch (_) {}
  });

  $("#sheetMask")?.addEventListener("click", closeSheet);

  bindNodeClicks();
}

function bindNodeClicks() {
  document.querySelectorAll(".node").forEach((el) => {
    el.addEventListener("click", () => openSheet(el.dataset.id));
  });
}

/* ---------------- detail sheet ---------------- */

function openSheet(id) {
  const s = state.servers.find((x) => x.id === id);
  if (!s) return;
  state.activeId = id;

  const online = isOnline(s);
  const ramP = clampPct(pct(Number(s.ram_used) || 0, Number(s.ram_total) || 0));
  const diskP = clampPct(pct(Number(s.disk_used) || 0, Number(s.disk_total) || 0));
  const swapP = clampPct(pct(Number(s.swap_used) || 0, Number(s.swap_total) || 0));
  const d = daysLeft(s.expire_date);

  const limit = parseLimit(s.traffic_limit);
  const used = (Number(s.net_rx_monthly) || 0) + (Number(s.net_tx_monthly) || 0);
  const trafficP = limit ? clampPct((used / limit) * 100) : 0;

  const sheet = $("#sheet");
  sheet.innerHTML = `
    <div class="sheet-head">
      <h3>${esc(shortName(s.name))}</h3>
      <span class="node-state ${online ? "is-on" : "is-off"}"><i></i>${online ? "在线" : "离线"}</span>
      <button class="sheet-close" id="sheetClose" aria-label="关闭详情">✕</button>
    </div>
    <div class="sheet-body">
      <div class="mini-grid">
        <div class="mini">
          <span class="kpi-label">CPU</span>
          <span class="v num">${clampPct(s.cpu).toFixed(1)}%</span>
          <div class="bar"><i style="width:${clampPct(s.cpu)}%"></i></div>
        </div>
        <div class="mini">
          <span class="kpi-label">LOAD AVG</span>
          <span class="v num" style="font-size:12px">${esc(s.load_avg || "—")}</span>
        </div>
        <div class="mini">
          <span class="kpi-label">RAM</span>
          <span class="v num" style="font-size:13px">${memoryMB(s.ram_used)} / ${memoryMB(s.ram_total)}</span>
          <div class="bar is-ram"><i style="width:${ramP}%"></i></div>
        </div>
        <div class="mini">
          <span class="kpi-label">DISK</span>
          <span class="v num" style="font-size:13px">${bytes((s.disk_used || 0) * 1024 * 1024, 0)} / ${bytes((s.disk_total || 0) * 1024 * 1024, 0)}</span>
          <div class="bar ${diskP > 85 ? "is-warn" : ""}"><i style="width:${diskP}%"></i></div>
        </div>
      </div>

      <div class="sheet-block">
        <span class="kpi-label">NETWORK</span>
        <div class="kv"><span class="k">实时上行</span><span class="v">${speed(s.net_out_speed)}</span></div>
        <div class="kv"><span class="k">实时下行</span><span class="v">${speed(s.net_in_speed)}</span></div>
        <div class="kv"><span class="k">累计上行</span><span class="v">${bytes(s.net_tx)}</span></div>
        <div class="kv"><span class="k">累计下行</span><span class="v">${bytes(s.net_rx)}</span></div>
        <div class="kv"><span class="k">本月流量</span><span class="v">${bytes(used)}${limit ? " / " + esc(limitLabel(limit)) : ""}</span></div>
        ${
          limit
            ? `<div class="bar ${trafficP > 85 ? "is-warn" : ""}" style="margin-top:2px"><i style="width:${trafficP}%"></i></div>`
            : ""
        }
      </div>

      <div class="sheet-block">
        <span class="kpi-label">BILLING</span>
        <div class="kv"><span class="k">价格</span><span class="v">${esc(priceText(s))}</span></div>
        <div class="kv"><span class="k">到期日</span><span class="v">${esc(fmtDate(s.expire_date))}</span></div>
        ${d === null ? "" : `<div class="kv"><span class="k">剩余</span><span class="v" style="color:${d <= 7 ? "var(--coral)" : d <= 30 ? "var(--sun)" : "inherit"}">${d} 天</span></div>`}
        <div class="kv"><span class="k">分组</span><span class="v">${esc(s.server_group || "—")}</span></div>
      </div>

      <div class="sheet-block">
        <span class="kpi-label">SYSTEM</span>
        <div class="kv"><span class="k">系统</span><span class="v" style="font-family:var(--font-sans)">${esc(s.os || "—")}</span></div>
        <div class="kv"><span class="k">内核</span><span class="v">${esc(s.kernel_version || "—")}</span></div>
        <div class="kv"><span class="k">架构</span><span class="v">${esc(s.arch || "—")}</span></div>
        <div class="kv"><span class="k">CPU</span><span class="v" style="font-family:var(--font-sans)">${esc(s.cpu_info || "—")}</span></div>
        <div class="kv"><span class="k">核心</span><span class="v">${s.cpu_cores || "—"}</span></div>
        <div class="kv"><span class="k">进程</span><span class="v">${s.processes ?? "—"}</span></div>
        <div class="kv"><span class="k">TCP/UDP</span><span class="v">${s.tcp_conn ?? 0} / ${s.udp_conn ?? 0}</span></div>
        <div class="kv"><span class="k">Swap</span><span class="v">${memoryMB(s.swap_used)} / ${memoryMB(s.swap_total)}</span></div>
        ${swapP > 0 ? `<div class="bar"><i style="width:${swapP}%"></i></div>` : ""}
        <div class="kv"><span class="k">探针版本</span><span class="v">${esc(s.agent_version || "—")}</span></div>
        <div class="kv"><span class="k">最后上报</span><span class="v">${s.last_updated ? new Date(Number(s.last_updated)).toLocaleString("zh-CN", { hour12: false }) : "—"}</span></div>
      </div>

      ${pingRows(s) ? `<div class="sheet-block"><span class="kpi-label">LATENCY</span>${pingRows(s)}</div>` : ""}
    </div>
  `;

  $("#sheetClose")?.addEventListener("click", closeSheet);
  $("#sheetMask")?.classList.add("is-open");
  sheet?.classList.add("is-open");
  document.body.style.overflow = "hidden";
}

function closeSheet() {
  state.activeId = null;
  $("#sheetMask")?.classList.remove("is-open");
  $("#sheet")?.classList.remove("is-open");
  document.body.style.overflow = "";
}

/* ---------------- postcard ---------------- */

function postcardSrc() {
  const skin = document.documentElement.dataset.skin === "night" ? "night" : "day";
  return `/assets/postcard-${skin}.svg`;
}

function syncPostcard() {
  const src = postcardSrc();
  const a = $("#postcardImg");
  const b = $("#lightboxImg");
  if (a) a.src = src;
  if (b) b.src = src;
}

let clockTimer = null;
function startClock() {
  const el = $("#postcardClock");
  if (!el) return;
  const tick = () => {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    const ss = String(now.getSeconds()).padStart(2, "0");
    el.textContent = `${hh}:${mm}:${ss}`;
  };
  tick();
  if (!clockTimer) clockTimer = setInterval(tick, 1000);
}

function openLightbox() {
  const box = $("#lightbox");
  if (!box) return;
  $("#lightboxImg").src = postcardSrc();
  box.classList.add("is-open");
  document.body.style.overflow = "hidden";
}

function closeLightbox() {
  $("#lightbox")?.classList.remove("is-open");
  document.body.style.overflow = "";
}

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if ($("#lightbox")?.classList.contains("is-open")) {
    closeLightbox();
  } else if ($("#sheet")?.classList.contains("is-open")) {
    closeSheet();
  }
});

/* ---------------- loop ---------------- */

async function refresh() {
  try {
    await loadServers();
    render();
    if (state.activeId) openSheet(state.activeId);
  } catch (e) {
    console.warn("[azure] refresh failed", e);
  }
}

async function boot() {
  try {
    await loadConfig();
  } catch (e) {
    console.warn("[azure] config failed", e);
  }
  initSkin();
  try {
    await loadServers();
  } catch (e) {
    renderError(e);
    return;
  }
  render();

  const interval = Math.max(5, Number(state.config?.theme_options?.dataUpdateInterval) || 10);
  state.timer = setInterval(() => {
    if (document.hidden) return;
    loadServers()
      .then(() => {
        render();
        if (state.activeId) openSheet(state.activeId);
      })
      .catch((err) => console.warn("[azure] poll failed", err));
  }, interval * 1000);
}

function renderError(err) {
  const app = $("#app");
  if (!app) return;
  app.className = "";
  app.innerHTML = `
    <div class="boot">
      <div class="boot-inner">
        <p class="boot-text">数据加载失败</p>
        <p class="boot-text" style="opacity:.7;font-family:var(--font-mono);font-size:11px">${esc(err?.message || err)}</p>
        <button class="rail-btn" onclick="location.reload()" style="width:auto;padding:0 14px">重试</button>
      </div>
    </div>`;
}

document.addEventListener("DOMContentLoaded", boot);
