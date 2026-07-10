// 全局主控：状态、视图切换、机厅列表（排序+色块）、详情（导航+更新人数）、地图、评论
// 与 maij.js 通过 window.MaijApp 共享状态

const state = {
  config: null,
  arcades: [],
  selectedId: "",
  sort: "count",            // "count" | "distance"
  counts: new Map(),        // arcadeId → { cardCount, updateTime, cached }
  view: "arcades",
  csrf: "",
  user: null,
  comments: new Map(),      // arcadeId → []
  routeMode: "walking",
  map: null,
  markers: new Map(),
  routeLayer: null,
  detailTab: "route"
};

const homeOrigin = { lat: 31.8536, lng: 117.2594 };
const hefeiBounds = [[31.45, 116.75], [32.15, 117.85]];

const $ = (sel) => document.querySelector(sel);
const rowsEl = $("#arcadeRows");
const detailEl = $("#detail");
const dockEl = $(".dock");

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#039;"
  })[c]);
}

async function apiJson(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(state.csrf ? { "X-CSRF-Token": state.csrf } : {}),
      ...(options.headers || {})
    },
    ...options
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "请求失败");
  return data;
}

// 莫兰迪色块：人数排序 红(多)→绿(少)；距离排序 红(远)→蓝(近)
function countSwatch(count) {
  const c = Number(count || 0);
  const max = 16;
  const t = Math.min(1, c / max);
  return mixColor("#9bbfa0", "#c98a8a", t);  // 绿→红
}
function distanceSwatch(km) {
  const t = Math.min(1, Number(km || 0) / 30);
  return mixColor("#8aa5c9", "#c98a8a", t);  // 蓝→红
}
function mixColor(hexA, hexB, t) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const r = Math.round(a.r + (b.r - a.r) * t);
  const g = Math.round(a.g + (b.g - a.g) * t);
  const bl = Math.round(a.b + (b.b - a.b) * t);
  return `rgb(${r}, ${g}, ${bl})`;
}
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function setView(view) {
  state.view = ["arcades", "people", "map", "detail", "account"].includes(view) ? view : "arcades";
  document.body.dataset.view = state.view;
  dockEl.querySelectorAll(".dock-item").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.view === state.view);
  });
  if (state.view === "map") {
    setTimeout(refreshMapSize, 60);
    setTimeout(refreshMapSize, 260);
  }
  if (state.view === "people" && window.MaijApp?.renderPeople) window.MaijApp.renderPeople();
  if (state.view === "account" && window.MaijApp?.renderAccount) window.MaijApp.renderAccount();
}

function selectedArcade() {
  return state.arcades.find((a) => a.id === state.selectedId);
}

// ===== 机厅列表 =====
function renderArcadeRows() {
  if (!state.arcades.length) {
    rowsEl.innerHTML = `<p class="my-empty">暂无机厅数据。</p>`;
    return;
  }
  const rows = state.arcades
    .filter((a) => Number(a.machines || 0) > 0 || a.id !== "ahu-longhe")
    .map((a) => {
      const c = state.counts.get(a.id);
      const count = c?.cardCount ?? null;
      const dist = a.distanceKm;
      return { a, count, dist };
    });

  if (state.sort === "count") {
    rows.sort((x, y) => (y.count ?? -1) - (x.count ?? -1));
  } else {
    rows.sort((x, y) => (x.dist ?? 1e9) - (y.dist ?? 1e9));
  }

  rowsEl.innerHTML = rows.map(({ a, count, dist }) => {
    const swatch = state.sort === "count"
      ? countSwatch(count)
      : distanceSwatch(dist);
    const tail = state.sort === "count"
      ? `<strong>${count ?? "—"}</strong><span>人</span>`
      : `<strong>${dist != null ? dist.toFixed(1) : "—"}</strong><span>km</span>`;
    return `
      <button class="arcade-row ${a.id === state.selectedId ? "selected" : ""}" type="button" data-id="${escapeHtml(a.id)}">
        <span class="swatch" style="background:${swatch}"></span>
        <span class="arcade-info">
          <span class="arcade-name">${escapeHtml(a.name)}</span>
          <span class="arcade-sub">${escapeHtml(a.district || a.address || "")}</span>
        </span>
        <span class="arcade-tail">${tail}</span>
      </button>
    `;
  }).join("");
}

// ===== 详情页 =====
function renderDetail() {
  const item = selectedArcade();
  if (!item) {
    detailEl.innerHTML = `<p class="my-empty">请在「机厅」页选择一个机厅。</p>`;
    return;
  }
  const c = state.counts.get(item.id);
  const fav = state.favorites?.has(item.id) ? "已收藏" : "收藏";
  detailEl.innerHTML = `
    <div class="detail-card">
      <div class="detail-title">
        <div>
          <h2>${escapeHtml(item.name)}</h2>
          <p class="detail-addr">${escapeHtml(item.address)}</p>
        </div>
        <span class="status-pill">${escapeHtml(item.status || "机厅")}</span>
      </div>
      <div class="detail-actions">
        <button class="btn-primary" type="button" data-action="route">导航</button>
        <button class="btn-outline" type="button" data-action="update-count">更新人数</button>
        <button class="btn-outline" type="button" data-action="favorite">${fav}</button>
      </div>
      <div class="detail-grid">
        <div class="metric"><span>当前人数</span><strong>${c?.cardCount ?? "—"}</strong></div>
        <div class="metric"><span>直线距离</span><strong>${item.distanceKm != null ? item.distanceKm.toFixed(2) + " km" : "—"}</strong></div>
        <div class="metric"><span>机台</span><strong>${Number(item.machines || 0)} 台</strong></div>
        <div class="metric"><span>区域</span><strong>${escapeHtml(item.district || "—")}</strong></div>
      </div>
      <div class="tabs">
        <button class="tab ${state.detailTab === "route" ? "active" : ""}" type="button" data-tab="route">路线</button>
        <button class="tab ${state.detailTab === "info" ? "active" : ""}" type="button" data-tab="info">信息</button>
        <button class="tab ${state.detailTab === "comments" ? "active" : ""}" type="button" data-tab="comments">评论</button>
      </div>
      <section class="${state.detailTab === "route" ? "" : "hidden"}" id="routePanel">
        <div class="route-modes">
          ${["walking", "riding", "transit", "driving"].map((m) => `<button class="mode ${state.routeMode === m ? "active" : ""}" type="button" data-mode="${m}">${{walking:"步行",riding:"骑行",transit:"公交",driving:"驾车"}[m]}</button>`).join("")}
        </div>
        <button class="btn-primary" type="button" data-route-search style="width:100%;height:40px;margin-bottom:10px">查询路线</button>
        <div class="route-result" id="routeResult">选择出行方式后点击查询路线。</div>
      </section>
      <section class="info-panel ${state.detailTab === "info" ? "" : "hidden"}" id="infoPanel">
        <p><strong>营业时间：</strong>${escapeHtml(item.hours || "以现场为准")}</p>
        <p><strong>价格：</strong>${escapeHtml(item.price || "以现场为准")}</p>
        <p><strong>备注：</strong>${escapeHtml(item.note || "暂无备注")}</p>
        <div class="tags">${(item.tags || []).map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join("")}</div>
      </section>
      <section class="comments-panel ${state.detailTab === "comments" ? "" : "hidden"}" id="commentsPanel">
        ${renderComments(item)}
      </section>
    </div>
  `;
  if (state.detailTab === "comments") loadComments(item.id);
}

function renderComments(item) {
  const comments = state.comments.get(item.id) || [];
  const list = comments.length ? comments.map((c) => `
    <article class="comment-item">
      <div class="ci-head"><strong>${escapeHtml(c.author)}</strong><span>${"★".repeat(Number(c.rating || 5))}</span></div>
      <p>${escapeHtml(c.content)}</p>
      <time>${escapeHtml(formatDate(c.createdAt))}</time>
    </article>
  `).join("") : `<p class="my-empty">暂无评论。</p>`;
  const form = state.user ? `
    <form class="comment-form" data-comment-form>
      <select name="rating"><option value="5">5 星</option><option value="4">4</option><option value="3">3</option><option value="2">2</option><option value="1">1</option></select>
      <textarea name="content" rows="2" maxlength="360" placeholder="说说机况、排队或到达体验"></textarea>
      <button type="submit">发表评论</button>
    </form>
  ` : `<p class="comment-login-note">登录后可发表评论。</p>`;
  return `
    <div class="comments-head"><strong>机厅评论</strong><span>${comments.length} 条</span></div>
    ${form}
    <div class="comment-list">${list}</div>
  `;
}

function formatDate(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

async function loadComments(arcadeId) {
  try {
    const comments = await apiJson(`/api/comments?arcadeId=${encodeURIComponent(arcadeId)}`, { headers: {} });
    state.comments.set(arcadeId, comments);
    const item = selectedArcade();
    if (item?.id === arcadeId && state.detailTab === "comments") {
      $("#commentsPanel").innerHTML = renderComments(item);
    }
  } catch {
    // 非关键
  }
}

// ===== 地图 =====
function initMap() {
  if (!window.L) return;
  state.map = L.map("map", {
    zoomControl: false,
    maxBounds: hefeiBounds,
    maxBoundsViscosity: 1,
    minZoom: 10
  }).setView([homeOrigin.lat, homeOrigin.lng], 13);
  L.control.zoom({ position: "bottomright" }).addTo(state.map);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: "&copy; OpenStreetMap"
  }).addTo(state.map);
}

function renderMarkers() {
  if (!state.map) return;
  state.markers.forEach((m) => m.remove());
  state.markers.clear();
  state.arcades.forEach((a) => {
    if (!Number.isFinite(a.lat) || !Number.isFinite(a.lng)) return;
    const isBase = a.id === "ahu-longhe" || Number(a.machines || 0) === 0;
    const icon = L.divIcon({
      className: "",
      html: `<span class="map-pin ${isBase ? "base" : ""}">${isBase ? "安" : "♪"}</span>`,
      iconSize: [30, 30],
      iconAnchor: [15, 15]
    });
    const marker = L.marker([a.lat, a.lng], { icon }).addTo(state.map);
    marker.bindPopup(`<strong>${escapeHtml(a.name)}</strong>`);
    marker.on("click", () => { selectArcade(a.id); });
    state.markers.set(a.id, marker);
  });
}

function refreshMapSize() {
  if (state.map) state.map.invalidateSize({ animate: false, pan: false });
}

// ===== 路线 =====
async function loadRoute() {
  const item = selectedArcade();
  const resultEl = $("#routeResult");
  if (!item || !resultEl) return;
  resultEl.innerHTML = `<span class="spinner"></span> 正在规划路线...`;
  try {
    const params = new URLSearchParams({
      mode: state.routeMode,
      origin: `${homeOrigin.lng},${homeOrigin.lat}`,
      destination: `${item.lng},${item.lat}`
    });
    const response = await fetch(`/api/route?${params}`, { credentials: "same-origin" });
    const route = await response.json();
    if (response.status === 429) {
      const sec = Number(route.retryAfter || 60);
      resultEl.innerHTML = `查询过于频繁，请等待 ${sec} 秒后再试。`;
      return;
    }
    if (!response.ok) throw new Error(route.error || "route_failed");
    drawRoute(route, item);
    resultEl.innerHTML = renderRouteResult(route);
  } catch {
    resultEl.innerHTML = `路线获取失败，可先使用外部导航。`;
  }
}

function drawRoute(route, item) {
  if (state.routeLayer) { state.routeLayer.remove(); state.routeLayer = null; }
  const polyline = route.polyline?.length ? route.polyline : [[homeOrigin.lat, homeOrigin.lng], [item.lat, item.lng]];
  state.routeLayer = L.polyline(polyline, { color: "#6b8cae", weight: 6, opacity: 0.8 }).addTo(state.map);
  state.map.fitBounds(state.routeLayer.getBounds().pad(0.22));
}

function renderRouteResult(route) {
  const km = (Number(route.distance || 0) / 1000).toFixed(1);
  const min = Math.max(1, Math.round(Number(route.duration || 0) / 60));
  const steps = (route.steps || []).slice(0, 6).map((s) => `<li>${escapeHtml(s.instruction)}${s.distance ? ` <span>${Math.round(s.distance)}m</span>` : ""}</li>`).join("");
  return `
    <div class="route-summary">
      <div><span>距离</span><strong>${km} km</strong></div>
      <div><span>预估</span><strong>${min} min</strong></div>
      <div><span>来源</span><strong>${route.provider === "baidu" ? "百度" : "估算"}</strong></div>
    </div>
    <ol class="route-steps">${steps || "<li>暂无分段说明</li>"}</ol>
  `;
}

// ===== 选择机厅 / 更新人数入口 =====
function selectArcade(id) {
  state.selectedId = id;
  renderArcadeRows();
  renderDetail();
  if (state.view === "arcades") setView("detail");
  if (window.MaijApp?.onSelectArcade) window.MaijApp.onSelectArcade(id);
}

// 从详情页"更新人数"跳转到人数页
function jumpToUpdateCount() {
  if (window.MaijApp?.focusArcade) window.MaijApp.focusArcade(state.selectedId);
  setView("people");
}

// ===== 收藏 =====
async function toggleFavorite() {
  const item = selectedArcade();
  if (!item || !state.user) return;
  try {
    if (state.favorites?.has(item.id)) {
      await apiJson(`/api/favorites?arcadeId=${encodeURIComponent(item.id)}`, { method: "DELETE", body: "{}" });
      state.favorites.delete(item.id);
    } else {
      await apiJson("/api/favorites", { method: "POST", body: JSON.stringify({ arcadeId: item.id }) });
      state.favorites.add(item.id);
    }
    renderDetail();
    if (window.MaijApp?.refreshFavorites) window.MaijApp.refreshFavorites();
  } catch (e) {
    // 忽略
  }
}

// ===== 初始化 =====
async function loadSession() {
  try {
    const session = await apiJson("/api/session", { headers: {} });
    state.csrf = session.csrf || "";
    state.user = session.user || null;
  } catch {
    state.csrf = "";
    state.user = null;
  }
}

async function loadConfig() {
  state.config = await fetch("/api/config", { credentials: "same-origin" }).then((r) => r.json()).catch(() => ({}));
  if (Number.isFinite(state.config?.home?.lat)) {
    homeOrigin.lat = Number(state.config.home.lat);
    homeOrigin.lng = Number(state.config.home.lng);
  }
}

async function loadArcades() {
  state.arcades = await fetch("/api/arcades", { credentials: "same-origin" }).then((r) => r.json());
  state.selectedId = state.arcades.find((a) => Number(a.machines || 0) > 0)?.id || state.arcades[0]?.id || "";
  renderArcadeRows();
  renderMarkers();
  renderDetail();
}

async function loadFavorites() {
  if (!state.user) { state.favorites = new Set(); return; }
  try {
    const favs = await apiJson("/api/favorites", { headers: {} });
    state.favorites = new Set(favs.map((f) => f.arcadeId));
  } catch {
    state.favorites = new Set();
  }
}

// 账户组件登录/登出后同步主应用会话与收藏，并刷新相关视图
async function reloadSession() {
  await loadSession();
  await loadFavorites();
  renderArcadeRows();
  renderDetail();
  if (window.MaijApp?.refreshFavorites) window.MaijApp.refreshFavorites();
}

// ===== 事件绑定 =====
dockEl.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-view]");
  if (btn) setView(btn.dataset.view);
});

rowsEl.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-id]");
  if (btn) selectArcade(btn.dataset.id);
});

document.querySelector(".sort-toggle").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-sort]");
  if (!btn) return;
  state.sort = btn.dataset.sort;
  document.querySelectorAll(".sort-btn").forEach((b) => b.classList.toggle("active", b === btn));
  renderArcadeRows();
});

detailEl.addEventListener("click", (e) => {
  const action = e.target.closest("[data-action]");
  if (action) {
    if (action.dataset.action === "route") { state.detailTab = "route"; renderDetail(); }
    if (action.dataset.action === "update-count") jumpToUpdateCount();
    if (action.dataset.action === "favorite") toggleFavorite();
    return;
  }
  const tab = e.target.closest("[data-tab]");
  if (tab) { state.detailTab = tab.dataset.tab; renderDetail(); return; }
  const mode = e.target.closest("[data-mode]");
  if (mode) { state.routeMode = mode.dataset.mode; renderDetail(); return; }
  if (e.target.closest("[data-route-search]")) { loadRoute(); return; }
});

detailEl.addEventListener("submit", async (e) => {
  const form = e.target.closest("[data-comment-form]");
  if (!form) return;
  e.preventDefault();
  const item = selectedArcade();
  if (!item) return;
  const data = new FormData(form);
  try {
    await apiJson("/api/comments", {
      method: "POST",
      body: JSON.stringify({ arcadeId: item.id, rating: data.get("rating"), content: data.get("content") })
    });
    form.reset();
    await loadComments(item.id);
  } catch {
    // 忽略
  }
});

$("#locateBtn").addEventListener("click", () => {
  if (state.map) state.map.setView([homeOrigin.lat, homeOrigin.lng], 14, { animate: true });
});

// 暴露给 maij.js / account.js（合并而非覆盖，保留 maij.js 先注入的方法）
window.MaijApp = Object.assign(window.MaijApp || (window.MaijApp = {}), {
  state,
  apiJson,
  escapeHtml,
  formatDate,
  setView,
  selectArcade,
  selectedArcade,
  renderArcadeRows,
  renderDetail,
  refreshMapSize,
  reloadSession,
  homeOrigin
});

// 启动
(async () => {
  try {
    await loadConfig();
    initMap();
    await loadSession();
    await loadArcades();
    await loadFavorites();
    refreshMapSize();
    if (window.MaijApp?.init) window.MaijApp.init();
    if (window.MaijApp?.renderAccount) window.MaijApp.renderAccount();
  } catch (err) {
    console.error("[App] 初始化失败:", err);
    rowsEl.innerHTML = `<p class="error-box">数据加载失败，请刷新重试。</p>`;
  }
})();
