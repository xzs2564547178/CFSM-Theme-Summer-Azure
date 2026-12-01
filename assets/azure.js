/* ============================================================
   Summer Azure · CF-Server-Monitor 主题
   纯静态前端：只读 /api/config 与 /api/servers
   ============================================================ */

const ONLINE_WINDOW = 300000; // 5 分钟
const SKIN_KEY = "cfsm-azure-skin";

const VIEW_KEY = "cfsm-azure-view";

const state = {
  config: null,
  servers: [],
  stats: null,
  sys: null,
  keyword: "",
  group: "",
  view: "card",
  timer: null,
  clockTimer: null,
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

function shortName(name) {
  return String(name || "未命名").replace(/^[\p{Extended_Pictographic}\s]+/u, "").trim() || name;
}

/** 运行时长：boot_time 为毫秒时间戳 */
function fmtUptime(bootTime) {
  const t = Number(bootTime) || 0;
  if (!t) return "";
  let sec = Math.max(0, Math.floor((state.fetchedAt - t) / 1000));
  const d = Math.floor(sec / 86400);
  sec -= d * 86400;
  const h = Math.floor(sec / 3600);
  sec -= h * 3600;
  const m = Math.floor(sec / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** 流量重置：reset_day 为每月重置日，返回 {label, days} */
function resetInfo(s) {
  const day = Number(s.reset_day) || 0;
  if (!day || day < 1 || day > 31) return null;
  const now = new Date(state.fetchedAt);
  const y = now.getFullYear();
  const mo = now.getMonth();
  let next = new Date(y, mo, day);
  if (next <= now) next = new Date(y, mo + 1, day);
  const days = Math.ceil((next - now) / 86400000);
  return { label: `${day}日重置`, days };
}

function loadAvg1(s) {
  const v = parseFloat(String(s.load_avg || "").trim().split(/\s+/)[0]);
  return isFinite(v) ? v : null;
}

/** 明信片插画：原创简笔海景 SVG（天空 / 太阳 / 云 / 海） */
function postcardArt(cls) {
  return `
  <svg class="${cls}" viewBox="0 0 400 225" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="pcSky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#7ec8ff"/>
        <stop offset="0.55" stop-color="#bfe6ff"/>
        <stop offset="1" stop-color="#eafaff"/>
      </linearGradient>
      <linearGradient id="pcSea" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#2fb9c9"/>
        <stop offset="1" stop-color="#1a7cf2"/>
      </linearGradient>
    </defs>
    <rect width="400" height="150" fill="url(#pcSky)"/>
    <circle cx="322" cy="46" r="24" fill="#ffd76e"/>
    <circle cx="322" cy="46" r="34" fill="#ffd76e" opacity="0.25"/>
    <g fill="#ffffff" opacity="0.92">
      <ellipse cx="86" cy="44" rx="34" ry="11"/>
      <ellipse cx="112" cy="38" rx="24" ry="9"/>
      <ellipse cx="238" cy="66" rx="28" ry="9"/>
      <ellipse cx="258" cy="60" rx="18" ry="7"/>
    </g>
    <rect y="150" width="400" height="75" fill="url(#pcSea)"/>
    <g stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" opacity="0.55">
      <path d="M28 172h44"/><path d="M96 190h58"/><path d="M196 168h40"/>
      <path d="M272 196h64"/><path d="M52 208h36"/><path d="M318 178h30"/>
    </g>
    <path d="M0 150 Q 60 142 130 149 T 270 149 T 400 148 V225 H0 Z" fill="#ffffff" opacity="0.16"/>
    <g fill="none" stroke="#0d253d" stroke-width="2" stroke-linecap="round" opacity="0.65">
      <path d="M168 36q6-6 12 0q6-6 12 0"/>
      <path d="M202 26q5-5 10 0q5-5 10 0"/>
    </g>
  </svg>`;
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

const WEEKDAY = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

function tickClock() {
  const t = $("#clockTime");
  if (!t) return;
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, "0");
  t.textContent = `${p2(now.getHours())}:${p2(now.getMinutes())}:${p2(now.getSeconds())}`;
  const d = $("#clockDate");
  if (d) d.textContent = `${WEEKDAY[now.getDay()]} · ${MONTHS[now.getMonth()]} ${p2(now.getDate())}`;
}

function renderBanner() {
  const list = state.servers;
  const online = list.filter(isOnline).length;
  const total = list.length;
  const st = state.stats || {};

  let ramTotal = 0,
    diskTotal = 0,
    vcpu = 0;
  list.forEach((s) => {
    ramTotal += Number(s.ram_total) || 0;
    diskTotal += Number(s.disk_total) || 0;
    vcpu += Number(s.cpu_cores) || 0;
  });

  const title = state.config?.site_title || "Server Monitor";
  const skinName = document.documentElement.dataset.skin === "night" ? "仲夏星夜" : "盛夏晴空";

  return `
  <section class="banner fade-in">
    <article class="card bn-clock">
      <div class="bn-clock-top">
        <span class="kpi-label">${esc(title)} · Summer Azure</span>
        <span class="pill ${online === total && total ? "is-ok" : online ? "is-warn" : "is-bad"}">${online}/${total} ONLINE</span>
      </div>
      <div class="bn-clock-time num" id="clockTime">--:--:--</div>
      <div class="bn-clock-date num" id="clockDate">—</div>
      <div class="bn-clock-sub">
        <span class="hud-dot ${online ? "" : "is-off"}"></span>
        <span>LIVE · ${esc(skinName)}</span>
      </div>
    </article>

    <article class="card bn-hud">
      <div class="bn-hud-head">
        <span class="kpi-label">Matrix HUD</span>
        <span class="bn-hud-online num">${vcpu} vCPU · ${online}/${total} ONLINE</span>
      </div>
      <div class="bn-hud-grid">
        <div class="bn-cell">
          <span class="kpi-label">LIVE IO</span>
          <span class="bn-cell-v num">↑ ${speed(st.globalSpeedOut || 0)}</span>
          <span class="bn-cell-v num">↓ ${speed(st.globalSpeedIn || 0)}</span>
        </div>
        <div class="bn-cell">
          <span class="kpi-label">TRAFFIC</span>
          <span class="bn-cell-v num">↑ ${bytes(st.globalNetTx || 0, 1)}</span>
          <span class="bn-cell-v num">↓ ${bytes(st.globalNetRx || 0, 1)}</span>
        </div>
        <div class="bn-cell">
          <span class="kpi-label">MEMORY</span>
          <span class="bn-cell-v num">${memoryMB(ramTotal)}</span>
        </div>
        <div class="bn-cell">
          <span class="kpi-label">STORAGE</span>
          <span class="bn-cell-v num">${bytes(diskTotal * 1024 * 1024, 0)}</span>
        </div>
      </div>
    </article>

    <article class="card bn-post">
      ${postcardArt("bn-post-art")}
      <div class="bn-post-meta">
        <span class="bn-post-tag">AZURE//01</span>
        <span class="bn-post-count num">${online}/${total}</span>
      </div>
      <div class="bn-post-foot">
        <span>Summer Azure Postcard</span>
        <button class="bn-post-btn" id="postcardBtn" type="button">赏图</button>
      </div>
    </article>
  </section>`;
}

function renderFooter() {
  const total = state.servers.length;
  const online = state.servers.filter(isOnline).length;
  const title = state.config?.site_title || "Server Monitor";
  const ver = state.config?.version || "";
  return `
  <footer class="site-foot">
    <span>${esc(title)} · CFSM MONITOR · SUMMER AZURE</span>
    <span class="site-foot-r num">${online}/${total} ONLINE${ver ? " · v" + esc(ver) : ""}</span>
    <span class="site-foot-hint">点击任意节点查看历史负载与 Ping 延迟曲线</span>
  </footer>`;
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
          <span class="avg">${series.length > 1 ? "均" + avg.toFixed(0) : ""}</span>
          <span class="loss ${lossNum > 5 ? "is-warn" : ""}">${lossNum > 0 ? lossNum.toFixed(1) + "%" : "—"}</span>
        </div>`;
    })
    .filter(Boolean);

  const nodeRows = [];
  for (let i = 1; i <= 4; i++) {
    const series = pingSeries(s, `node_${i}`);
    if (!series.length) continue;
    const name = sys[`node_${i}_name`] || `Node ${i}`;
    const last = series[series.length - 1];
    const avgN = series.reduce((a, b) => a + b, 0) / series.length;
    const lossN = Number(s[`loss_node_${i}`]) || 0;
    nodeRows.push(`
      <div class="ping-row">
        <span class="carrier">${esc(name)}</span>
        ${spark(series, last > 220)}
        <span class="ms ${last > 220 ? "is-warn" : ""}">${last.toFixed(0)}<i>ms</i></span>
        <span class="avg">${series.length > 1 ? "均" + avgN.toFixed(0) : ""}</span>
        <span class="loss ${lossN > 5 ? "is-warn" : ""}">${lossN > 0 ? lossN.toFixed(1) + "%" : "—"}</span>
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

  const up = fmtUptime(s.boot_time);
  const ld = loadAvg1(s);
  const rst = resetInfo(s);
  const metaBits = [];
  if (up) metaBits.push(`运行 ${up}`);
  if (ld !== null) metaBits.push(`Load ${ld.toFixed(2)}`);
  if (s.server_group) metaBits.push(esc(s.server_group));

  return `
  <article class="card node fade-in" data-id="${esc(s.id)}">
    <div class="node-head">
      <div class="node-flag">${flag || "•"}</div>
      <div class="node-titles">
        <div class="node-name">${esc(name)}</div>
        <div class="node-sub">${esc(subBits.join(" · ") || s.os || "")}</div>
      </div>
      <span class="node-state ${online ? "is-on" : "is-off"}"><i></i>${online ? "在线" : "离线"}</span>
    </div>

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

    ${metaBits.length ? `<div class="node-meta">${metaBits.join(" · ")}</div>` : ""}

    <div class="node-io">
      <span>↑ <b>${speed(s.net_out_speed)}</b></span>
      <span>↓ <b>${speed(s.net_in_speed)}</b></span>
      <span class="spacer"></span>
      <span>RAM <b>${memoryMB(s.ram_used)}/${memoryMB(s.ram_total)}</b></span>
      <span>DSK <b>${bytes((s.disk_used || 0) * 1024 * 1024, 0)}/${bytes((s.disk_total || 0) * 1024 * 1024, 0)}</b></span>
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
    ${rst ? `<div class="traffic-reset">${esc(rst.label)} · 还有 ${rst.days} 天</div>` : ""}

    ${pingRows(s)}

    <div class="node-foot">
      <span>${esc(priceText(s))}</span>
      ${s.expire_date ? `<span>到期 ${esc(s.expire_date)}</span>` : ""}
      <span class="spacer"></span>
      ${
        d === null
          ? ""
          : `<span class="pill ${d <= 7 ? "is-bad" : d <= 30 ? "is-warn" : ""}">剩 ${d} 天</span>`
      }
    </div>
  </article>`;
}

function visibleServers() {
  const kw = state.keyword.trim().toLowerCase();
  let list = state.servers.slice().sort((a, b) => {
    const oa = isOnline(a) ? 0 : 1;
    const ob = isOnline(b) ? 0 : 1;
    if (oa !== ob) return oa - ob;
    return (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
  });

  if (state.group) {
    list = list.filter((s) => (s.server_group || "") === state.group);
  }
  if (kw) {
    list = list.filter((s) =>
      [s.name, s.server_group, s.tags, s.region, s.os]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(kw)
    );
  }
  return list;
}

function groupChips() {
  const groups = [];
  state.servers.forEach((s) => {
    const g = s.server_group || "";
    if (g && !groups.includes(g)) groups.push(g);
  });
  if (!groups.length) return "";
  const chip = (g, label, n) =>
    `<button type="button" class="chip ${state.group === g ? "is-active" : ""}" data-group="${esc(g)}">${esc(label)}<span class="chip-n">${n}</span></button>`;
  return `<div class="chips">${chip("", "全部节点", state.servers.length)}${groups
    .map((g) => chip(g, g, state.servers.filter((s) => (s.server_group || "") === g).length))
    .join("")}</div>`;
}

function nodeRow(s) {
  const online = isOnline(s);
  const cpu = clampPct(s.cpu);
  const ramP = clampPct(pct(Number(s.ram_used) || 0, Number(s.ram_total) || 0));
  const diskP = clampPct(pct(Number(s.disk_used) || 0, Number(s.disk_total) || 0));
  const d = daysLeft(s.expire_date);
  const flag = REGION_FLAG(s.region);
  const sys = state.sys || {};
  const pingBits = ["ct", "cu", "cm"]
    .map((k) => {
      const v = Number(s[`ping_${k}`]) || 0;
      const lbl = { ct: sys.custom_ct_name || "电信", cu: sys.custom_cu_name || "联通", cm: sys.custom_cm_name || "移动" }[k];
      return v ? `${esc(lbl)} ${v.toFixed(0)}` : "";
    })
    .filter(Boolean)
    .join(" · ");

  return `
  <article class="lrow" data-id="${esc(s.id)}">
    <span class="lrow-dot ${online ? "is-on" : "is-off"}"></span>
    <span class="lrow-name">${flag || ""} ${esc(shortName(s.name))}</span>
    <span class="lrow-bars">
      <span class="lbar"><i style="width:${cpu}%"></i></span><em>${cpu.toFixed(0)}%</em>
      <span class="lbar is-ram"><i style="width:${ramP}%"></i></span><em>${ramP.toFixed(0)}%</em>
      <span class="lbar"><i style="width:${diskP}%"></i></span><em>${diskP.toFixed(0)}%</em>
    </span>
    <span class="lrow-io num">↑${speed(s.net_out_speed)} ↓${speed(s.net_in_speed)}</span>
    <span class="lrow-ping num">${esc(pingBits)}</span>
    <span class="lrow-price">${esc(priceText(s))}</span>
    ${d === null ? "" : `<span class="pill ${d <= 7 ? "is-bad" : d <= 30 ? "is-warn" : ""}">剩 ${d} 天</span>`}
  </article>`;
}

function renderNodes() {
  const list = visibleServers();

  const body = !list.length
    ? `<div class="empty">没有匹配的节点</div>`
    : state.view === "list"
      ? `<div class="node-list">${list.map(nodeRow).join("")}</div>`
      : `<div class="nodes">${list.map(nodeCard).join("")}</div>`;

  return `
  <section id="nodesSection">
    <div class="section-head">
      <h2>Nodes</h2>
      <span class="count">${list.length}/${state.servers.length}</span>
      ${groupChips()}
      <span class="section-line"></span>
      <div class="view-toggle" role="group" aria-label="视图切换">
        <button type="button" class="vt-btn ${state.view === "card" ? "is-active" : ""}" data-view="card">卡片</button>
        <button type="button" class="vt-btn ${state.view === "list" ? "is-active" : ""}" data-view="list">列表</button>
      </div>
    </div>
    ${body}
  </section>`;
}

function refreshNodesSection() {
  const old = $("#nodesSection");
  if (!old) return;
  const tmp = document.createElement("div");
  tmp.innerHTML = renderNodes();
  const fresh = tmp.querySelector("#nodesSection");
  if (!fresh) return;
  old.replaceWith(fresh);
  bindSectionControls();
  bindNodeClicks();
}

function bindSectionControls() {
  document.querySelectorAll(".chip[data-group]").forEach((el) => {
    el.addEventListener("click", () => {
      state.group = el.dataset.group || "";
      refreshNodesSection();
    });
  });
  document.querySelectorAll(".vt-btn[data-view]").forEach((el) => {
    el.addEventListener("click", () => {
      state.view = el.dataset.view === "list" ? "list" : "card";
      try {
        localStorage.setItem(VIEW_KEY, state.view);
      } catch (_) {}
      refreshNodesSection();
    });
  });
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
          ${renderBanner()}
          ${renderNodes()}
          ${renderFooter()}
        </div>
      </div>
    </div>

    <button class="backtop" id="backTop" type="button" title="回到顶部" aria-label="回到顶部">↑</button>

    <div class="post-overlay" id="postOverlay" role="dialog" aria-modal="true" aria-label="Summer Azure 明信片">
      <figure class="post-fig">
        ${postcardArt("post-art")}
        <figcaption>Summer Azure Postcard · ${esc(state.config?.site_title || "")}</figcaption>
      </figure>
    </div>

    <div class="sheet-mask" id="sheetMask"></div>
    <aside class="sheet" id="sheet" role="dialog" aria-modal="true" aria-label="节点详情"></aside>
  `;

  applySkin(document.documentElement.dataset.skin);

  const search = $("#searchInput");
  if (search) {
    search.addEventListener("input", (e) => {
      state.keyword = e.target.value;
      refreshNodesSection();
    });
  }

  tickClock();

  $("#postcardBtn")?.addEventListener("click", () => {
    $("#postOverlay")?.classList.add("is-open");
  });
  $("#postOverlay")?.addEventListener("click", () => {
    $("#postOverlay")?.classList.remove("is-open");
  });
  $("#backTop")?.addEventListener("click", () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  bindSectionControls();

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
    try {
      localStorage.setItem(SKIN_KEY, next);
    } catch (_) {}
  });

  $("#sheetMask")?.addEventListener("click", closeSheet);

  bindNodeClicks();
}

function bindNodeClicks() {
  document.querySelectorAll(".node, .lrow").forEach((el) => {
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
        ${resetInfo(s) ? `<div class="kv"><span class="k">流量重置</span><span class="v">每月 ${esc(resetInfo(s).label.replace("重置", ""))} · 还有 ${resetInfo(s).days} 天</span></div>` : ""}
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
        ${fmtUptime(s.boot_time) ? `<div class="kv"><span class="k">运行时长</span><span class="v">${esc(fmtUptime(s.boot_time))}</span></div>` : ""}
        ${s.ip_v4 ? `<div class="kv"><span class="k">IPv4</span><span class="v">${esc(s.ip_v4)}</span></div>` : ""}
        ${s.ip_v6 && s.ip_v6 !== "0" ? `<div class="kv"><span class="k">IPv6</span><span class="v">${esc(s.ip_v6)}</span></div>` : ""}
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
  try {
    if (localStorage.getItem(VIEW_KEY) === "list") state.view = "list";
  } catch (_) {}
  initSkin();
  if (!state.clockTimer) state.clockTimer = setInterval(tickClock, 1000);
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
