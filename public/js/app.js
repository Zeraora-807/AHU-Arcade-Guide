/* ============================================================
   舞萌机厅 · 安大龙河 — SPA 应用逻辑
   视图：机厅列表 / 人数 / 地图 / 详情 / 账户
   ============================================================ */

const state = {
  config: null,
  basePoints: [],
  arcades: [],
  filtered: [],
  selectedId: "",
  sortMode: "total",
  view: "arcade-list",
  provider: "leaflet",
  map: null,
  markers: new Map(),
  routeLayer: null,
  routeRequest: 0,
  weatherRequest: 0,
  routeMode: "walking",
  routeTargetId: "",
  subwayMap: null,
  subwayScriptPromise: null,
  subwaySearchToken: 0,
  csrf: "",
  user: null,
  comments: [],
  myComments: [],
  accountTab: "login",
  cardQuerying: false,
  hasFittedMap: false,
  announcements: []
};

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c]));

const VIEW_TITLES = {
  "arcade-list": "机厅列表",
  "people-count": "人数查询",
  "map": "地图",
  "detail": "详情",
  "account": "账户"
};

/* ---------- API ---------- */
async function apiJson(path, options = {}) {
  const { headers: customHeaders = {}, ...requestOptions } = options;
  const resp = await fetch(path, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(state.csrf ? { "X-CSRF-Token": state.csrf } : {}),
      ...customHeaders
    },
    ...requestOptions
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(humanizeApiError(data.error, data));
  return data;
}

/* ---------- Toast ---------- */
let toastTimer = null;
function toast(msg, variant = "") {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.dataset.variant = variant;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.remove("show"); el.dataset.variant = ""; }, 3000);
}

/* ---------- 工具 ---------- */
function formatDate(iso) {
  if (!iso) return "暂无";
  const d = new Date(iso);
  if (isNaN(d)) return "暂无";
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
function shortDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d)) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getMonth()+1)}-${p(d.getDate())}`;
}
function statusColor(status) {
  if (/正常|营业|可玩|open/i.test(status)) return "var(--c-ok)";
  if (/停业|关闭|维修|closed/i.test(status)) return "var(--c-err)";
  if (/待定|未知|pending/i.test(status)) return "var(--c-warn)";
  return "var(--c-tx-3)";
}
function selectedArcade() {
  return state.arcades.find((a) => a.id === state.selectedId);
}

/* ---------- 视图切换 ---------- */
function setView(view) {
  if (!VIEW_TITLES[view]) view = "arcade-list";
  state.view = view;
  document.querySelectorAll(".view").forEach((v) => {
    v.classList.toggle("active", v.dataset.view === view);
  });
  document.querySelectorAll("#nav [data-nav]").forEach((n) => {
    n.dataset.act = n.dataset.nav === view ? "true" : "false";
  });
  $("pageTitle").textContent = VIEW_TITLES[view];
  if (view === "map") {
    if (!state.map) initMap();
    setTimeout(refreshMapSize, 50);
    setTimeout(refreshMapSize, 300);
    setTimeout(refreshMapSize, 800);
  }
  if (view === "detail") renderDetail();
  if (view === "account") renderAccount();
  if (view === "people-count") {
    if (state.selectedId && state.selectedId !== $("peopleSelect").value) $("peopleSearch").value = "";
    renderPeopleSelect();
  }
}

function routeModeName(mode) {
  return ({ walking: "步行", riding: "骑行", driving: "驾车", transit: "公交" })[mode] || "步行";
}

function formatRouteDistance(distance) {
  const meters = Number(distance);
  if (!Number.isFinite(meters)) return "距离未知";
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} 公里` : `${Math.round(meters)} 米`;
}

function openNavigation(arcadeId = state.selectedId) {
  const arcade = state.arcades.find((item) => item.id === arcadeId);
  if (!arcade) return;
  state.selectedId = arcade.id;
  resetRoute();
  state.routeTargetId = arcade.id;
  $("routePanel").hidden = false;
  $("subwayPanel").hidden = true;
  $("routeOrigin").textContent = `从${selectedBasePoint()?.name || "所选校区"}前往`;
  $("routeTargetName").textContent = arcade.name;
  $("routeSummary").textContent = `选择${routeModeName(state.routeMode)}后开始导航`;
  $("routeSteps").innerHTML = `<div class="route-steps-empty">路线规划后显示详细走法</div>`;
  setView("map");
}

function closeRoutePanel() {
  $("routePanel").hidden = true;
  resetRoute();
}

function resetRoute() {
  state.routeRequest++;
  $("routeStartBtn").disabled = false;
  $("routeSteps").textContent = "";
  if (state.routeLayer && state.map) {
    if (state.provider === "leaflet") state.map.removeLayer(state.routeLayer);
    else state.map.removeOverlay(state.routeLayer);
    state.routeLayer = null;
  }
}

async function requestRoute() {
  const arcade = state.arcades.find((item) => item.id === state.routeTargetId);
  if (!arcade) return;
  const home = state.config?.home || { lat: 31.84671, lng: 117.24924 };
  resetRoute();
  const request = state.routeRequest;
  $("routeStartBtn").disabled = true;
  $("routeSummary").textContent = `正在规划${routeModeName(state.routeMode)}路线…`;
  try {
    const query = new URLSearchParams({
      origin: `${home.lng},${home.lat}`,
      destination: `${arcade.lng},${arcade.lat}`,
      mode: state.routeMode
    });
    const route = await apiJson(`/api/route?${query}`, { headers: {} });
    if (request !== state.routeRequest) return;
    drawRoute(route);
    $("routeSummary").textContent = `${routeModeName(state.routeMode)} · ${formatRouteDistance(route.distance)} · ${Math.ceil(Number(route.duration || 0) / 60)} 分钟${route.cached ? " · 缓存" : ""}`;
    renderRouteSteps(route.steps);
  } catch (error) {
    if (request !== state.routeRequest) return;
    $("routeSummary").textContent = humanizeApiError(error.message) || "路线规划失败";
  } finally {
    if (request === state.routeRequest) $("routeStartBtn").disabled = false;
  }
}

function renderRouteSteps(steps) {
  const el = $("routeSteps");
  if (!el) return;
  const list = Array.isArray(steps) ? steps.filter((step) => step?.instruction) : [];
  if (!list.length) {
    el.innerHTML = `<div class="route-steps-empty">暂无详细路段说明，请按照地图路线前进</div>`;
    return;
  }
  el.innerHTML = list.map((step, index) => `
    <div class="route-step">
      <span class="route-step-index">${index + 1}</span>
      <div class="route-step-body">
        <div class="route-step-instruction">${esc(step.instruction)}</div>
        ${Number(step.distance) > 0 ? `<div class="route-step-distance">${formatRouteDistance(step.distance)}</div>` : ""}
      </div>
    </div>
  `).join("");
}

function drawRoute(route) {
  const polyline = Array.isArray(route.polyline) ? route.polyline : [];
  if (!state.map || polyline.length < 2) return;
  if (state.routeLayer) {
    if (state.provider === "leaflet") state.map.removeLayer(state.routeLayer);
    else state.map.removeOverlay(state.routeLayer);
  }
  if (state.provider === "leaflet") {
    state.routeLayer = L.polyline(polyline, { color: "#6b8cae", weight: 5, opacity: 0.85 }).addTo(state.map);
    state.map.fitBounds(state.routeLayer.getBounds().pad(0.15));
  } else {
    state.routeLayer = new window.BMap.Polyline(polyline.map(([lat, lng]) => new window.BMap.Point(lng, lat)), { strokeColor: "#6b8cae", strokeWeight: 5, strokeOpacity: 0.85 });
    state.map.addOverlay(state.routeLayer);
    state.map.setViewport(state.routeLayer.getPath());
  }
}

function loadSubwayScript(ak) {
  if (window.BMapSub) return Promise.resolve(window.BMapSub);
  if (state.subwayScriptPromise) return state.subwayScriptPromise;
  state.subwayScriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `https://api.map.baidu.com/api?type=subway&v=1.0&ak=${encodeURIComponent(ak)}`;
    script.onload = () => window.BMapSub ? resolve(window.BMapSub) : reject(new Error("地铁图加载失败"));
    script.onerror = () => reject(new Error("地铁图加载失败"));
    document.head.appendChild(script);
  });
  return state.subwayScriptPromise;
}

async function openSubwayMap() {
  const panel = $("subwayPanel");
  panel.hidden = false;
  closeRoutePanel();
  const ak = state.config?.baiduMapAk;
  if (!ak) {
    $("subwayMap").textContent = "请先配置百度地图 AK";
    return;
  }
  try {
    const BMapSub = await loadSubwayScript(ak);
    if (!state.subwayMap) {
      const city = BMapSub.SubwayCitiesList.find((item) => item.name === "合肥");
      if (!city) throw new Error("暂未找到合肥地铁数据");
      state.subwayMap = new BMapSub.Subway("subwayMap", city.citycode);
      state.subwayMap.setZoom(0.5);
    }
  } catch (error) {
    $("subwayMap").textContent = humanizeApiError(error.message);
  }
}

/* ---------- 会话 ---------- */
async function loadSession() {
  try {
    const s = await apiJson("/api/session", { headers: {} });
    state.csrf = s.csrf || "";
    state.user = s.user || null;
  } catch {
    state.csrf = "";
    state.user = null;
  }
}

async function loadBasePoints() {
  try {
    state.basePoints = await apiJson("/api/base-points", { headers: {} });
  } catch {
    state.basePoints = [{ id: "longhe", name: "龙河校区", lat: 31.846709, lng: 117.249242, isDefault: true }];
  }
}

function selectedBasePoint() {
  return state.basePoints.find((point) => point.id === state.user?.basePointId)
    || state.basePoints.find((point) => point.id === "longhe")
    || state.basePoints[0]
    || state.config?.home;
}

function syncUserBasePoint() {
  const point = selectedBasePoint();
  if (!point || !state.config) return;
  const home = state.config.home;
  if (home?.lat !== point.lat || home?.lng !== point.lng) closeRoutePanel();
  state.config.home = { lat: point.lat, lng: point.lng };
}

/* ---------- 配置 ---------- */
async function loadConfig() {
  try {
    state.config = await apiJson("/api/config", { headers: {} });
    state.provider = state.config.mapProvider === "baidu" ? "baidu" : "leaflet";
  } catch {
    state.config = { home: { lat: 31.8536, lng: 117.2594 }, registration: { enabled: true } };
  }
}

/* ---------- 机厅列表 ---------- */
let arcadeRequest = 0;
async function loadArcades() {
  const request = ++arcadeRequest;
  try {
    const list = await apiJson("/api/arcades", { headers: {} });
    if (request !== arcadeRequest) return false;
    if (!Array.isArray(list)) throw new Error("invalid_arcades");
    state.arcades = list;
  } catch (e) {
    if (request !== arcadeRequest) return false;
    if (!state.arcades.length) $("arcadeList").textContent = "加载机厅失败，请刷新重试";
    toast("加载机厅失败");
    return false;
  }
  applySort();
  renderArcadeList();
  if (state.view === "people-count") renderPeopleSelect();
  if (state.map) renderMarkers();
  return true;
}

function applySort() {
  const list = [...state.arcades];
  if (state.sortMode === "distance") {
    list.sort((a, b) => {
      const da = Number(a.distanceKm ?? 999);
      const db = Number(b.distanceKm ?? 999);
      return da - db;
    });
  } else {
    const field = ({ total: "cardCount", mai: "maiCardCount", chu: "chuCardCount" })[state.sortMode] || "cardCount";
    list.sort((a, b) => (Number(b[field]) || 0) - (Number(a[field]) || 0));
  }
  state.filtered = list;
}

function sortValue(arcade) {
  if (state.sortMode === "distance") return Number(arcade.distanceKm ?? 999);
  const field = ({ total: "cardCount", mai: "maiCardCount", chu: "chuCardCount" })[state.sortMode] || "cardCount";
  return Number(arcade[field]) || 0;
}

function renderArcadeList() {
  const el = $("arcadeList");
  const total = $("arcadeTotal");
  if (total) total.textContent = `共${state.filtered.length}家`;
  if (!el) return;
  if (!state.filtered.length) {
    el.innerHTML = `<div class="card p3 tc t2">暂无机厅数据</div>`;
    return;
  }
  const numbers = state.filtered.map(sortValue);
  const min = Math.min(...numbers), max = Math.max(...numbers, min + 1);
  el.innerHTML = state.filtered.map((a, i) => {
    const ratio = max > min ? (numbers[i] - min) / (max - min) : 0.5;
    const hue = state.sortMode === "distance" ? 210 - ratio * 170 : 135 - ratio * 115;
    const color = `hsl(${hue} 30% 64%)`;
    const count = a.cardCount === undefined || a.cardCount < 0
      ? "暂无人数"
      : `总 ${Number(a.cardCount || 0)} · 舞萌 ${Number(a.maiCardCount || 0)} · 中二 ${Number(a.chuCardCount || 0)}`;
    const sc = statusColor(a.status);
    return `
      <div class="card a-card" data-id="${esc(a.id)}">
        <div class="cblk" style="background:${color};min-height:48px"></div>
        <div class="f1" style="min-width:0">
          <div class="f jcb aic">
            <span class="tl" style="font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.name)}</span>
            <span class="f aic g2" style="font-size:11px;color:${sc};flex-shrink:0">
              <span class="dot" style="background:${sc}"></span>${esc(a.status)}
            </span>
          </div>
          <div class="t3 mt1" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.address)}</div>
          <div class="f aic g2 mt1">
            <span class="t3">${count}</span>
            ${a.distance ? `<span class="t3">·</span><span class="t3">${esc(a.distance)}</span>` : ""}
          </div>
        </div>
      </div>`;
  }).join("");
  el.querySelectorAll("[data-id]").forEach((card) => {
    card.addEventListener("click", () => {
      state.selectedId = card.dataset.id;
      setView("detail");
    });
  });
}

/* ---------- 人数查询 ---------- */
function renderPeopleSelect() {
  const sel = $("peopleSelect");
  const search = $("peopleSearch");
  const q = search.value.trim().toLowerCase();
  const list = state.arcades.filter((a) => a.kind !== "other" && a.name?.trim()
    && (!q || `${a.name} ${a.address || ""}`.toLowerCase().includes(q)));
  sel.disabled = !list.length;
  sel.innerHTML = list.length
    ? list.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")
    : `<option value="">${q ? "未找到匹配的机厅" : "暂无机厅"}</option>`;
  const selected = list.find((a) => a.id === state.selectedId) || list[0];
  sel.value = selected?.id || "";
  selectPeopleArcade(sel.value);
}

function selectPeopleArcade(id) {
  if ($("peopleSelect").dataset.previousId !== id) {
    $("peopleCntInp").value = "";
    $("peopleMsg").textContent = "";
    $("peopleSelect").dataset.previousId = id;
  }
  state.selectedId = id;
  updatePeopleInfo();
  syncPeopleControls();
}

function syncPeopleControls() {
  const disabled = state.cardQuerying || !$("peopleSelect").value;
  for (const id of ["peopleQueryBtn", "peopleSubmitBtn", "peopleCntInp", "peopleCountType"]) {
    $(id).disabled = disabled;
  }
  $("peopleQueryAllBtn").disabled = state.cardQuerying;
}

function applyCardResult(id, result) {
  const arcade = state.arcades.find((item) => item.id === id);
  if (!arcade) return;
  Object.assign(arcade, {
    cardCount: result.cardCount,
    maiCardCount: result.maiCardCount,
    chuCardCount: result.chuCardCount,
    cardUpdatedAt: result.cachedAtIso
  });
  applySort();
  renderArcadeList();
  if (state.selectedId === id) updatePeopleInfo();
}

function updatePeopleInfo() {
  const a = selectedArcade();
  if (!a) {
    $("peopleName").textContent = "请选择机厅";
    $("peopleStatus").style.display = "none";
    $("peopleDist").textContent = "—";
    $("peopleKm").textContent = "—";
    $("peopleMac").textContent = "—";
    $("peoplePrice").textContent = "—";
    $("peopleCnt").textContent = "—";
    $("peopleCnt").style.color = "var(--c-tx-3)";
    $("peopleCntDot").style.left = "0";
    $("peopleCntDot").style.background = "var(--c-tx-3)";
    $("peopleTime").textContent = "暂无数据";
    return;
  }
  $("peopleName").textContent = a.name;
  const sc = statusColor(a.status);
  $("peopleStatus").style.display = "flex";
  $("peopleStatus").style.color = sc;
  $("peopleStatus").querySelector(".dot").style.background = sc;
  $("peopleStatus").innerHTML = `<span class="dot" style="background:${sc}"></span>${esc(a.status)}`;
  $("peopleDist").textContent = a.district || "—";
  $("peopleKm").textContent = a.distance || "—";
  $("peopleMac").textContent = a.machines ? `${a.machines}台` : "—";
  $("peoplePrice").textContent = a.price || "—";

  const cnt = Number(a.cardCount);
  if (a.cardCount !== undefined && cnt >= 0) {
    $("peopleCnt").textContent = cnt;
    $("peopleCnt").style.color = cnt === 0 ? "var(--c-ok)" : cnt <= 4 ? "var(--c-ok)" : cnt <= 8 ? "var(--c-warn)" : "var(--c-err)";
    $("peopleCntDot").style.background = $("peopleCnt").style.color;
    const pct = Math.min(100, (cnt / 12) * 100);
    $("peopleCntDot").style.left = `${pct}%`;
    $("peopleTime").textContent = a.cardUpdatedAt ? `更新于 ${formatDate(a.cardUpdatedAt)}` : "已查询";
  } else {
    $("peopleCnt").textContent = "—";
    $("peopleCnt").style.color = "var(--c-tx-3)";
    $("peopleCntDot").style.left = "0";
    $("peopleCntDot").style.background = "var(--c-tx-3)";
    $("peopleTime").textContent = "暂无数据";
  }
}

async function queryCardCount() {
  const a = selectedArcade();
  if (!a) { toast("请先选择机厅"); return; }
  if (!state.user) { toast("请先登录"); setView("account"); return; }
  if (state.cardQuerying) return;
  state.cardQuerying = true;
  syncPeopleControls();
  $("peopleMsg").textContent = "正在查询实时人数…";
  try {
    const r = await apiJson(`/api/arcades/${encodeURIComponent(a.id)}/card`, { method: "POST", body: "{}" });
    applyCardResult(a.id, r);
    if (state.selectedId !== a.id) return;
    const box = $("peopleInfoCard")?.querySelector(".cnt-box");
    if (box) { box.classList.remove("flash"); void box.offsetWidth; box.classList.add("flash"); }
    $("peopleMsg").textContent = `舞萌 ${r.maiCardCount||0} · 中二 ${r.chuCardCount||0}（${r.cached ? "缓存" : "实时"}）`;
    toast("人数已更新");
  } catch (e) {
    if (state.selectedId === a.id) $("peopleMsg").textContent = humanizeApiError(e.message);
    toast(humanizeApiError(e.message));
  } finally {
    state.cardQuerying = false;
    syncPeopleControls();
  }
}

async function queryAllCardCount() {
  if (!state.user) { toast("请先登录"); setView("account"); return; }
  if (state.cardQuerying) return;
  state.cardQuerying = true;
  syncPeopleControls();
  $("peopleMsg").textContent = "正在查询所有机厅人数…";
  try {
    const result = await apiJson("/api/arcades/cards/query", { method: "POST", body: "{}" });
    if (!await loadArcades()) {
      $("peopleMsg").textContent = "查询完成，但机厅列表刷新失败";
      return;
    }
    $("peopleMsg").textContent = result.cached ? "已使用10分钟内缓存的人数数据" : "所有机厅人数查询完成";
    toast(result.cached ? "已使用缓存人数" : "所有机厅人数已更新");
  } catch (error) {
    $("peopleMsg").textContent = humanizeApiError(error.message);
    toast(humanizeApiError(error.message));
  } finally {
    state.cardQuerying = false;
    syncPeopleControls();
  }
}

async function submitPeopleCount() {
  const inp = $("peopleCntInp");
  const type = $("peopleCountType")?.value || "total";
  const v = inp.valueAsNumber;
  if (!Number.isSafeInteger(v) || v < 0 || v > 999) { toast("请输入 0-999 之间的整数人数"); return; }
  const a = selectedArcade();
  if (!a) { toast("请先选择机厅"); return; }
  if (!state.user) { toast("请先登录"); setView("account"); return; }
  if (state.cardQuerying) return;

  state.cardQuerying = true;
  syncPeopleControls();
  $("peopleMsg").textContent = "正在提交人数更新…";
  try {
    const r = await apiJson(`/api/arcades/${encodeURIComponent(a.id)}/card`, {
      method: "PUT",
      body: JSON.stringify({ type, count: v })
    });
    applyCardResult(a.id, r);
    if (state.selectedId !== a.id) {
      toast(`${a.name} 人数更新成功`);
      return;
    }
    $("peopleMsg").textContent = `已更新${type === "total" ? "总人数" : type === "mai" ? "舞萌" : "中二节奏"}：${v}`;
    if (inp) inp.value = "";
    toast("人数更新成功");
  } catch (e) {
    if (state.selectedId === a.id) $("peopleMsg").textContent = humanizeApiError(e.message);
    toast(humanizeApiError(e.message));
  } finally {
    state.cardQuerying = false;
    syncPeopleControls();
  }
}

/* ---------- 地图 ---------- */
function initMap() {
  if (state.provider === "baidu" && state.config?.baiduMapAk) {
    initBaiduMap();
  } else {
    initLeaflet();
  }
}

function loadBaiduScript(ak) {
  if (window.BMap) return Promise.resolve(window.BMap);
  return new Promise((resolve, reject) => {
    const cb = `initBaiduMap_${Date.now()}`;
    window[cb] = () => { delete window[cb]; resolve(window.BMap); };
    const s = document.createElement("script");
    s.src = `https://api.map.baidu.com/api?v=3.0&ak=${encodeURIComponent(ak)}&callback=${cb}`;
    s.async = true;
    s.onerror = () => reject(new Error("百度地图脚本加载失败"));
    document.head.appendChild(s);
  });
}

async function initBaiduMap() {
  const el = $("map");
  if (!el || state.map) return;
  const home = state.config?.home || { lat: 31.8536, lng: 117.2594 };
  try {
    await loadBaiduScript(state.config.baiduMapAk);
  } catch (e) {
    toast("百度地图加载失败，使用 OpenStreetMap");
    state.provider = "leaflet";
    initLeaflet();
    return;
  }
  state.map = new BMap.Map(el, { enableMapClick: false });
  state.map.centerAndZoom(new BMap.Point(home.lng, home.lat), 16);
  state.map.enableScrollWheelZoom();
  state.map.enableDragging();
  state.map.enableDoubleClickZoom();
  state.map.enablePinchToZoom();
  renderMarkers();
}

function initLeaflet() {
  const el = $("map");
  if (!el || state.map) return;
  const home = state.config?.home || { lat: 31.8536, lng: 117.2594 };
  state.map = L.map(el, {
    center: [home.lat, home.lng],
    zoom: 16,
    zoomControl: false,
    attributionControl: true
  });
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "© OpenStreetMap"
  }).addTo(state.map);
  state.map.attributionControl.setPrefix("");
  renderMarkers();
}

function refreshMapSize() {
  if (!state.map) return;
  if (state.provider === "leaflet" && state.map.invalidateSize) {
    state.map.invalidateSize({ animate: false, pan: false });
  } else if (state.provider === "baidu" && typeof state.map.checkResize === "function") {
    state.map.checkResize();
  }
}

function renderMarkers() {
  if (!state.map) return;
  if (state.provider === "leaflet") renderLeafletMarkers();
  else if (state.provider === "baidu") renderBaiduMarkers();
}

function renderLeafletMarkers() {
  state.markers.forEach((m) => m.remove());
  state.markers.clear();

  state.arcades.forEach((a) => {
    if (!Number.isFinite(a.lat) || !Number.isFinite(a.lng)) return;
    const isBase = a.status === "基准点" || a.id === "ahu-longhe";
    const isSel = a.id === state.selectedId;
    const icon = L.divIcon({
      className: "arcade-marker",
      html: `<div class="arcade-pin ${isBase ? "base" : ""} ${isSel ? "selected" : ""}">${isBase ? '<span>★</span>' : (a.cardCount > 0 ? a.cardCount : "")}</div>`,
      iconSize: [isSel ? 26 : 24, isSel ? 26 : 24],
      iconAnchor: [isSel ? 13 : 12, isSel ? 13 : 12]
    });
    const m = L.marker([a.lat, a.lng], { icon }).addTo(state.map);
    m.bindPopup(`<div style="font-weight:700;margin-bottom:4px">${esc(a.name)}</div><div style="font-size:11px;color:#6B7684">${esc(a.address)}</div>${a.cardCount >= 0 ? `<div style="margin-top:4px;color:#6B8CAE;font-weight:700">当前 ${a.cardCount} 人</div>` : ""}`, { closeButton: false });
    m.on("click", () => {
      state.selectedId = a.id;
      showMapPeek(a);
    });
    state.markers.set(a.id, m);
  });

  if (!state.hasFittedMap && state.arcades.length > 1) {
    const pts = state.arcades.filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lng)).map((a) => [a.lat, a.lng]);
    if (pts.length > 1) {
      state.map.fitBounds(L.latLngBounds(pts).pad(0.2), { animate: false });
      state.hasFittedMap = true;
    }
  }
}

function renderBaiduMarkers() {
  state.markers.forEach((m) => state.map.removeOverlay(m));
  state.markers.clear();
  const BMap = window.BMap;

  state.arcades.forEach((a) => {
    if (!Number.isFinite(a.lat) || !Number.isFinite(a.lng)) return;
    const isBase = a.status === "基准点" || a.id === "ahu-longhe";
    const isSel = a.id === state.selectedId;
    const pt = new BMap.Point(a.lng, a.lat);
    const html = `<div class="arcade-pin ${isBase ? "base" : ""} ${isSel ? "selected" : ""}">${isBase ? '<span>★</span>' : (a.cardCount > 0 ? a.cardCount : "")}</div>`;
    const icon = new BMap.Icon(
      "data:image/svg+xml," + encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24'></svg>`),
      new BMap.Size(24, 24)
    );
    const m = new BMap.Marker(pt, { icon });
    state.map.addOverlay(m);
    const info = `<div style="font-weight:700;margin-bottom:4px">${esc(a.name)}</div><div style="font-size:11px;color:#6B7684">${esc(a.address)}</div>${a.cardCount >= 0 ? `<div style="margin-top:4px;color:#6B8CAE;font-weight:700">当前 ${a.cardCount} 人</div>` : ""}`;
    const infoWin = new BMap.InfoWindow(info);
    m.addEventListener("click", () => {
      state.selectedId = a.id;
      state.map.openInfoWindow(infoWin, pt);
      showMapPeek(a);
    });
    state.markers.set(a.id, m);
  });

  if (!state.hasFittedMap && state.arcades.length > 1) {
    const pts = state.arcades.filter((a) => Number.isFinite(a.lat) && Number.isFinite(a.lng)).map((a) => new BMap.Point(a.lng, a.lat));
    if (pts.length > 1) {
      const view = state.map.getViewport(pts);
      state.map.centerAndZoom(view.center, view.zoom);
      state.hasFittedMap = true;
    }
  }
}

function showMapPeek(a) {
  const peek = $("mapPeek");
  if (!peek) return;
  peek.style.display = "flex";
  $("mapPeekName").textContent = a.name;
  const cnt = a.cardCount >= 0 ? `当前 ${a.cardCount} 人` : (a.address || "点击查看详情");
  $("mapPeekMeta").textContent = cnt;
  $("mapPeekLink").onclick = () => setView("detail");
}

function mapZoom(delta) {
  if (!state.map) return;
  if (state.provider === "leaflet") {
    state.map.setZoom(state.map.getZoom() + delta);
  } else if (state.provider === "baidu") {
    state.map.setZoom(state.map.getZoom() + delta);
  }
}
function mapLocate() {
  if (!state.map) return;
  const home = state.config?.home || { lat: 31.8536, lng: 117.2594 };
  if (state.provider === "leaflet") {
    state.map.setView([home.lat, home.lng], 16);
  } else if (state.provider === "baidu") {
    state.map.centerAndZoom(new window.BMap.Point(home.lng, home.lat), 16);
  }
}

/* ---------- 详情 ---------- */
function renderDetail() {
  const a = selectedArcade();
  $("detailUpdateBtn").disabled = !a || a.kind === "other";
  state.weatherRequest++;
  $("detailWeatherBtn").disabled = false;
  $("detailWeatherBtn").textContent = "查询天气";
  const imgPh = $("detailImg");
  if (!a) {
    if (imgPh) imgPh.style.display = "flex";
    $("detailName").textContent = "请选择机厅";
    $("detailStatus").style.display = "none";
    $("detailGrid").innerHTML = "";
    $("detailTags").innerHTML = "";
    $("detailNoteCard").style.display = "none";
    $("detailWeatherCard").style.display = "none";
    $("detailCommentCount").textContent = "(0)";
    $("detailCommentList").innerHTML = `<p class="t3 tc">请在列表中选择机厅</p>`;
    $("detailCommentForm").innerHTML = "";
    return;
  }
  if (imgPh) {
    imgPh.style.display = "flex";
    imgPh.innerHTML = a.image
      ? `<img src="${esc(a.image)}" alt="${esc(a.name)}图片">`
      : `<span class="icon" style="width:40px;height:40px"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></span><span style="font-size:12px">机厅图片</span>`;
  }

  $("detailName").textContent = a.name;
  const sc = statusColor(a.status);
  $("detailStatus").style.display = "flex";
  $("detailStatus").style.color = sc;
  $("detailStatus").innerHTML = `<span class="dot" style="background:${sc}"></span>${esc(a.status)}`;

  $("detailGrid").innerHTML = `
    <div class="cell"><label>地址</label><div>${esc(a.address)}</div></div>
    <div class="cell"><label>区域</label><div>${esc(a.district || "—")}</div></div>
    <div class="cell"><label>距离</label><div>${esc(a.distance || "—")}</div></div>
    <div class="cell"><label>机台</label><div>${a.machines ? a.machines + "台" : "—"}</div></div>
    <div class="cell"><label>价格</label><div>${esc(a.price || "—")}</div></div>
    <div class="cell"><label>营业时间</label><div>${esc(a.hours || "—")}</div></div>
    <div class="cell"><label>最近地铁站</label><div id="detailSubway">查询中…</div></div>
    <div class="cell"><label>更新时间</label><div>${a.updatedAt ? formatDate(a.updatedAt) : "—"}</div></div>
    <div class="cell"><label>当前人数</label><div style="color:${a.cardCount > 0 ? "var(--c-err)" : "var(--c-tx)"};font-size:18px;font-weight:700">${a.cardCount >= 0 ? a.cardCount + "人" : "—"}</div></div>
  `;

  loadNearestSubway(a);
  $("detailWeatherCard").style.display = "block";
  $("detailWeather").innerHTML = `<div class="t3">点击“查询天气”获取实时天气和未来预报</div>`;
  $("detailWeatherBtn").onclick = () => loadWeather(a);

  $("detailTags").innerHTML = (a.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join("");

  if (a.note) {
    $("detailNoteCard").style.display = "block";
    $("detailNote").textContent = a.note;
  } else {
    $("detailNoteCard").style.display = "none";
  }

  loadComments(a.id);
  renderCommentForm();
}

function subwayDistanceMeters(from, to) {
  const rad = (value) => value * Math.PI / 180;
  const earth = 6371000;
  const dLat = rad(to.lat - from.lat);
  const dLng = rad(to.lng - from.lng);
  const lat1 = rad(from.lat);
  const lat2 = rad(to.lat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.sqrt(h));
}

async function loadNearestSubway(arcade) {
  const target = $("detailSubway");
  if (!target) return;
  const token = ++state.subwaySearchToken;
  const ak = state.config?.baiduMapAk;
  if (!ak) {
    target.textContent = "需配置百度地图 AK";
    return;
  }
  try {
    const BMap = await loadBaiduScript(ak);
    if (token !== state.subwaySearchToken || !$("detailSubway")) return;
    const search = new BMap.LocalSearch("合肥市", {
      pageCapacity: 10,
      onSearchComplete(results) {
        if (token !== state.subwaySearchToken) return;
        const poi = results?.getPoi?.(0);
        if (!poi?.point) {
          target.textContent = "未找到附近地铁站";
          return;
        }
        const distance = subwayDistanceMeters({ lat: arcade.lat, lng: arcade.lng }, { lat: poi.point.lat, lng: poi.point.lng });
        target.innerHTML = `${esc(poi.title || "地铁站")}<span class="t3 subway-distance">${formatRouteDistance(distance)}</span>`;
      }
    });
    search.searchNearby("地铁站", new BMap.Point(arcade.lng, arcade.lat), 5000);
  } catch {
    target.textContent = "地铁站信息加载失败";
  }
}

async function loadWeather(arcade) {
  const card = $("detailWeatherCard");
  const target = $("detailWeather");
  if (!card || !target) return;
  card.style.display = "block";
  const button = $("detailWeatherBtn");
  const request = ++state.weatherRequest;
  button.disabled = true; button.textContent = "查询中…";
  target.innerHTML = `<div class="t3">正在查询天气…</div>`;
  try {
    const weather = await apiJson(`/api/weather?arcadeId=${encodeURIComponent(arcade.id)}`, { headers: {} });
    if (arcade.id !== state.selectedId || request !== state.weatherRequest) return;
    const now = weather.now;
    if (!now) throw new Error("weather_failed");
    const hours = (weather.forecastHours || []).map((item) => `
      <div class="weather-hour"><span>${esc(String(item.data_time || "").slice(11, 16) || "—")}</span><span>${esc(item.text || "未知")}</span><strong>${esc(item.temp_fc ?? "—")}℃</strong><span>${esc(item.wind_dir || "")} ${esc(item.wind_class || "")}</span></div>
    `).join("");
    const forecasts = (weather.forecasts || []).map((item) => `${esc(item.date)} ${esc(item.text_day || item.text_night || "")} ${item.low ?? "—"}~${item.high ?? "—"}℃`).join(" · ");
    target.innerHTML = `
      <div class="weather-now"><strong>${esc(now.text || "未知天气")}</strong><span class="weather-temp">${esc(now.temp ?? "—")}℃</span></div>
      <div class="t3 mt1">体感 ${esc(now.feels_like ?? "—")}℃ · ${esc(now.wind_dir || "")} ${esc(now.wind_class || "")}${now.rh == null ? "" : ` · 湿度 ${esc(now.rh)}%`}</div>
      ${hours ? `<div class="weather-hours mt2">${hours}</div>` : ""}
      ${forecasts ? `<div class="weather-forecast t3 mt2">${forecasts}</div>` : ""}`;
    showWeatherNotice(weather);
  } catch (error) {
    if (arcade.id !== state.selectedId || request !== state.weatherRequest) return;
    target.innerHTML = `<div class="t3">${esc(humanizeApiError(error.message))}</div>`;
  } finally {
    if (request === state.weatherRequest) { button.disabled = false; button.textContent = "重新查询"; }
  }
}

function showWeatherNotice(weather) {
  const now = weather.now || {};
  const alerts = Array.isArray(weather.alerts) ? weather.alerts : [];
  const text = [now.text, ...(weather.forecastHours || []).map((item) => item.text)].filter(Boolean).join(" ");
  const temp = Number(now.temp);
  const precipitation = Number(now.prec_1h);
  const wind = `${now.wind_class || ""} ${now.wind_dir || ""}`;
  const bad = alerts.length > 0 || /暴雨|大暴雨|特大暴雨|暴雪|大雪|冰雹|雷暴|台风|大风/.test(text + wind)
    || precipitation >= 10 || temp >= 35 || temp <= 0 || /[89]级/.test(wind);
  if (bad) {
    const reason = alerts[0]?.description || alerts[0]?.title || now.text || "天气状况较差";
    toast(`天气提醒：${reason}，出行请注意安全。`);
    return;
  }
  const good = /晴|少云|多云/.test(String(now.text || "")) && temp >= 15 && temp <= 30 && precipitation < 1 && !/大风/.test(wind);
  if (good) toast("天气晴朗，适合出勤前往机厅。", "weather-good");
}

function closeAnnouncementModal() {
  $("announcementModal")?.remove();
}

function showAnnouncementModal(announcement) {
  closeAnnouncementModal();
  const modal = document.createElement("div");
  modal.id = "announcementModal";
  modal.className = "announcement-modal";
  modal.innerHTML = `
    <div class="announcement-dialog" role="dialog" aria-modal="true" aria-labelledby="announcementTitle">
      <div class="f jcb aic mb2"><h2 id="announcementTitle">${esc(announcement.title)}</h2><span class="announcement-badge">公告</span></div>
      <div class="announcement-content">${esc(announcement.content)}</div>
      <div class="announcement-actions">
        <button type="button" class="btn-s" id="announcementConfirm">确定</button>
        <button type="button" class="btn-p" id="announcementNever">不再提醒</button>
      </div>
    </div>`;
  document.body.appendChild(modal);
  $("announcementConfirm").addEventListener("click", closeAnnouncementModal);
  $("announcementNever").addEventListener("click", () => {
    localStorage.setItem("anda_announcement_seen", announcement.id);
    closeAnnouncementModal();
  });
}

async function loadActiveAnnouncement() {
  try {
    const result = await apiJson("/api/announcements/active", { headers: {} });
    const announcement = result.announcement;
    if (announcement && localStorage.getItem("anda_announcement_seen") !== announcement.id) {
      showAnnouncementModal(announcement);
    }
  } catch {
    // An announcement should never prevent the main site from loading.
  }
}

async function loadAnnouncementHistory() {
  try {
    const result = await apiJson("/api/announcements/history", { headers: {} });
    state.announcements = Array.isArray(result.announcements) ? result.announcements : [];
  } catch {
    state.announcements = [];
  }
}

/* ---------- 评论 ---------- */
let commentRequest = 0;
async function loadComments(arcadeId) {
  const request = ++commentRequest;
  $("detailCommentCount").textContent = "";
  $("detailCommentList").textContent = "评论加载中…";
  try {
    const list = await apiJson(`/api/comments?arcadeId=${encodeURIComponent(arcadeId)}`, { headers: {} });
    if (request !== commentRequest || arcadeId !== state.selectedId) return;
    state.comments = list;
    $("detailCommentCount").textContent = `(${list.length})`;
    $("detailCommentList").innerHTML = list.length ? list.map((c) => `
      <div class="cmt">
        <div class="cmt-head">
          <span class="tb cp" style="font-weight:700">${esc(c.author)}</span>
          <span class="t3">${shortDate(c.createdAt)}</span>
        </div>
        ${c.rating ? `<div class="cmt-rating">${"★".repeat(Number(c.rating)||0)}</div>` : ""}
        <p class="cmt-body">${esc(c.content)}</p>
      </div>`).join("") : `<p class="t3 tc">还没有评论，快来抢沙发</p>`;
  } catch {
    if (request !== commentRequest || arcadeId !== state.selectedId) return;
    state.comments = [];
    $("detailCommentList").innerHTML = `<p class="t3 tc">评论加载失败</p>`;
  }
}

function renderCommentForm() {
  const el = $("detailCommentForm");
  if (!el) return;
  if (!state.user) {
    el.innerHTML = `<p class="cmt-login-note">登录后可以发表评论</p>`;
    return;
  }
  el.innerHTML = `
    <div class="cmt-form">
      <div class="rating-row" id="ratingRow">
        ${[1,2,3,4,5].map((n) => `<span class="star" data-r="${n}">★</span>`).join("")}
      </div>
      <textarea id="cmtText" placeholder="写下你的体验..." maxlength="360"></textarea>
      <div class="f g2 mt2">
        <button class="btn-p" id="cmtSubmit" style="flex:0 0 auto">发表评论</button>
      </div>
    </div>`;
  let rating = 5;
  el.querySelectorAll(".star").forEach((s) => {
    s.addEventListener("click", () => {
      rating = Number(s.dataset.r);
      el.querySelectorAll(".star").forEach((x) => x.classList.toggle("active", Number(x.dataset.r) <= rating));
    });
    s.classList.add("active");
  });
  $("cmtSubmit").addEventListener("click", async () => {
    const input = $("cmtText");
    const text = input.value.trim();
    if (text.length < 2) { toast("评论至少 2 个字"); return; }
    const btn = $("cmtSubmit");
    btn.disabled = true;
    btn.textContent = "发表中…";
    try {
      await apiJson("/api/comments", {
        method: "POST",
        body: JSON.stringify({ arcadeId: state.selectedId, rating, content: text })
      });
      toast("评论已发表");
      if (input !== $("cmtText")) return;
      if (input.value.trim() === text) input.value = "";
      await loadComments(state.selectedId);
    } catch (e) {
      toast(humanizeApiError(e.message));
    } finally {
      btn.disabled = false;
      btn.textContent = "发表评论";
    }
  });
}

/* ---------- 账户 ---------- */
async function renderAccount() {
  const el = $("accountView");
  if (!el) return;
  if (state.user) {
    await loadMyComments();
    await loadAnnouncementHistory();
    el.innerHTML = profileHtml();
    bindProfileEvents();
  } else {
    el.innerHTML = authHtml(state.accountTab);
    bindAuthEvents();
  }
}

function announcementHistoryHtml() {
  const list = state.announcements || [];
  return `
    <div class="card p3">
      <div class="f jcb aic mb3">
        <h3 class="tl">历史公告 <span class="t3" style="font-weight:400">(${list.length})</span></h3>
      </div>
      ${list.length ? list.slice(0, 20).map((item) => `
        <article class="announcement-history-item">
          <div class="f jcb aic"><strong>${esc(item.title)}</strong><span class="t3">${shortDate(item.createdAt)}</span></div>
          <p>${esc(item.content)}</p>
        </article>`).join("") : `<p class="t3 tc">暂无公告</p>`}
    </div>`;
}

function profileHtml() {
  const u = state.user;
  const cmts = state.myComments || [];
  const initial = (u.username || "?").slice(0, 2).toUpperCase();
  const avHtml = u.avatar && u.avatar !== "/logo.png" ? `<img src="${esc(u.avatar)}" alt="">` : initial;
  return `
    <div class="card p4">
      <div class="f aic g3">
        <div class="av">${avHtml}</div>
        <div class="f1" style="min-width:0">
          <div class="f aic g2 mb2">
            <span class="tl">${esc(u.username)}</span>
          </div>
          <span class="tag">
            <span class="icon w3 h3"><svg viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg></span>
            ${esc(u.role || "用户")}
          </span>
          ${u.email ? `<div class="t3 mt2">${esc(u.email)}</div>` : ""}
          <div class="t3 mt1">加入于 ${shortDate(u.createdAt)}</div>
        </div>
      </div>
      <div class="stat-row">
        <div class="stat"><div class="num">${cmts.length}</div><div class="lb">评论</div></div>
        <div class="stat"><div class="num">—</div><div class="lb">贡献</div></div>
        <div class="stat"><div class="num">—</div><div class="lb">获赞</div></div>
      </div>
    </div>

    <div class="card p3">
      <div class="f jcb aic mb3">
        <h3 class="tl">我的评论 <span class="t3" style="font-weight:400">(${cmts.length})</span></h3>
      </div>
      ${cmts.length ? cmts.slice(0, 5).map((c) => `
        <div class="cmt">
          <div class="cmt-head">
            <span class="tb cp" style="font-weight:700">${esc(c.arcadeName)}</span>
            <span class="t3">${shortDate(c.createdAt)}</span>
          </div>
          <p class="cmt-body">${esc(c.content)}</p>
        </div>`).join("") : `<p class="t3 tc">还没有评论</p>`}
    </div>

    ${announcementHistoryHtml()}

    <div class="card ovh">
      <div class="set-row base-point-setting">
        <span class="si">⌖</span>
        <span class="tb f1">我的校区</span>
        <select id="basePointSelect" class="account-select" aria-label="选择所在校区">
          ${state.basePoints.map((point) => `<option value="${esc(point.id)}" ${point.id === (u.basePointId || "longhe") ? "selected" : ""}>${esc(point.name)}</option>`).join("")}
        </select>
      </div>
      <div class="set-row" id="setAvatar">
        <span class="si"><span class="icon w4 h4"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span></span>
        <span class="tb f1">修改头像</span>
        <span class="icon w4 h4 chv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></span>
      </div>
      <div class="set-row" id="setAbout">
        <span class="si"><span class="icon w4 h4"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg></span></span>
        <span class="tb f1">关于我们</span>
        <span class="icon w4 h4 chv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></span>
      </div>
    </div>

    <button class="btn-lo" id="btnLogout">
      <span class="icon w4 h4"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg></span>
      退出登录
    </button>`;
}

function authHtml(tab) {
  const regEnabled = state.config?.registration?.enabled !== false;
  return `
    <div class="acc-tabs">
      <button class="acc-tab" data-act="${tab === "login" ? "true" : "false"}" data-tab="login">登录</button>
      <button class="acc-tab" data-act="${tab === "register" ? "true" : "false"}" data-tab="register" ${regEnabled ? "" : "disabled"}>注册</button>
    </div>
    <div class="acc-msg" id="accMsg"></div>
    ${tab === "login" ? loginFormHtml() : regFormHtml(regEnabled)}`;
}

function loginFormHtml() {
  return `
    <form class="acc-form" id="loginForm">
      <label><span>账号</span><input class="inp" name="username" autocomplete="username" required></label>
      <label><span>密码</span><input class="inp" name="password" type="password" autocomplete="current-password" required></label>
      <button type="submit" class="submit-btn">登录</button>
    </form>`;
}

function regFormHtml(enabled) {
  return `
    <form class="acc-form" id="regForm">
      <label><span>新账号</span><input class="inp" name="username" autocomplete="username" ${enabled ? "" : "disabled"} required></label>
      <label><span>QQ邮箱</span><input class="inp" name="email" type="email" placeholder="QQ号@qq.com" pattern="[1-9][0-9]{4,11}@qq\\.com" ${enabled ? "" : "disabled"} required></label>
      <label><span>密码</span><input class="inp" name="password" type="password" autocomplete="new-password" ${enabled ? "" : "disabled"} required></label>
      <div class="code-row">
        <input class="inp" name="code" inputmode="numeric" maxlength="6" placeholder="验证码" ${enabled ? "" : "disabled"}>
        <button type="button" id="sendCodeBtn" ${enabled ? "" : "disabled"}>发送验证码</button>
      </div>
      <button type="submit" class="submit-btn" ${enabled ? "" : "disabled"}>绑定并注册</button>
    </form>
    ${!enabled ? `<p class="t3 tc mt2">当前已关闭注册</p>` : ""}`;
}

function bindAuthEvents() {
  const el = $("accountView");
  el.querySelectorAll(".acc-tab").forEach((t) => {
    t.addEventListener("click", () => {
      if (t.disabled) return;
      state.accountTab = t.dataset.tab;
      renderAccount();
    });
  });
  const lf = $("loginForm");
  if (lf) lf.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(lf);
    const btn = lf.querySelector(".submit-btn");
    btn.disabled = true; btn.textContent = "登录中…";
    try {
      const r = await apiJson("/api/login", { method: "POST", body: JSON.stringify({ username: f.get("username"), password: f.get("password") }) });
      state.csrf = r.csrf; state.user = r.user;
      syncUserBasePoint();
      await loadArcades();
      toast("登录成功");
      renderAccount();
    } catch (err) {
      $("accMsg").textContent = humanizeApiError(err.message);
    } finally {
      btn.disabled = false; btn.textContent = "登录";
    }
  });
  const rf = $("regForm");
  if (rf) rf.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(rf);
    const btn = rf.querySelector(".submit-btn");
    btn.disabled = true; btn.textContent = "注册中…";
    try {
      const r = await apiJson("/api/register", { method: "POST", body: JSON.stringify({ username: f.get("username"), email: f.get("email"), password: f.get("password"), code: f.get("code") }) });
      state.csrf = r.csrf; state.user = r.user;
      syncUserBasePoint();
      await loadArcades();
      toast("注册成功");
      renderAccount();
    } catch (err) {
      $("accMsg").textContent = humanizeApiError(err.message);
    } finally {
      btn.disabled = false; btn.textContent = "绑定并注册";
    }
  });
  const sc = $("sendCodeBtn");
  if (sc) sc.addEventListener("click", async () => {
    const email = $("regForm").elements.email.value.trim();
    if (!email) { $("accMsg").textContent = "请先填写邮箱"; return; }
    sc.disabled = true; sc.textContent = "发送中…";
    try {
      await apiJson("/api/register-code", { method: "POST", body: JSON.stringify({ email }) });
      $("accMsg").textContent = "验证码已发送至邮箱";
      let n = 60;
      const t = setInterval(() => { sc.textContent = `${n}s`; if (n-- <= 0) { clearInterval(t); sc.disabled = false; sc.textContent = "发送验证码"; } }, 1000);
    } catch (err) {
      $("accMsg").textContent = humanizeApiError(err.message);
      sc.disabled = false; sc.textContent = "发送验证码";
    }
  });
}

function bindProfileEvents() {
  const el = $("accountView");
  const logout = $("btnLogout");
  if (logout) logout.addEventListener("click", async () => {
    try {
      await apiJson("/api/logout", { method: "POST", body: "{}" });
    } catch {
      toast("退出失败，请重试");
      return;
    }
    state.user = null; state.csrf = ""; state.myComments = [];
    syncUserBasePoint();
    await loadArcades();
    toast("已退出登录");
    state.accountTab = "login";
    renderAccount();
  });
  const setAv = $("setAvatar");
  if (setAv) setAv.addEventListener("click", () => {
    const url = prompt("请输入头像 URL：", state.user.avatar || "/logo.png");
    if (url === null) return;
    updateAvatar(url.trim() || "/logo.png");
  });
  const basePointSelect = $("basePointSelect");
  if (basePointSelect) basePointSelect.addEventListener("change", () => updateBasePoint(basePointSelect.value));
  const setAbout = $("setAbout");
  if (setAbout) setAbout.addEventListener("click", () => {
    toast("作者：Genarch");
  });
}

async function updateBasePoint(basePointId) {
  try {
    const user = await apiJson("/api/me", { method: "PUT", body: JSON.stringify({ basePointId }) });
    state.user = user;
    syncUserBasePoint();
    await loadArcades();
    toast(`已切换至${selectedBasePoint()?.name || "所选校区"}`);
    renderAccount();
  } catch (error) {
    toast(humanizeApiError(error.message));
  }
}

async function updateAvatar(avatar) {
  try {
    const u = await apiJson("/api/me", { method: "PUT", body: JSON.stringify({ avatar }) });
    state.user = u;
    toast("头像已更新");
    renderAccount();
  } catch (e) { toast(humanizeApiError(e.message)); }
}

async function loadMyComments() {
  if (!state.user) { state.myComments = []; return; }
  try {
    state.myComments = await apiJson("/api/me/comments", { headers: {} });
  } catch {
    state.myComments = [];
  }
}

/* ---------- 导航绑定 ---------- */
function bindNav() {
  document.querySelectorAll("#nav [data-nav]").forEach((n) => {
    n.addEventListener("click", (e) => {
      e.preventDefault();
      setView(n.dataset.nav);
    });
  });
}

/* ---------- 人数视图绑定 ---------- */
function bindPeopleView() {
  const sel = $("peopleSelect");
  sel.addEventListener("change", () => selectPeopleArcade(sel.value));
  const search = $("peopleSearch");
  search.addEventListener("input", renderPeopleSelect);
  const searchBtn = $("peopleSearchBtn");
  if (searchBtn) searchBtn.addEventListener("click", () => {
    search?.dispatchEvent(new Event("input"));
  });
  const submit = $("peopleSubmitBtn");
  if (submit) submit.addEventListener("click", submitPeopleCount);
  const query = $("peopleQueryBtn");
  if (query) query.addEventListener("click", queryCardCount);
  const queryAll = $("peopleQueryAllBtn");
  if (queryAll) queryAll.addEventListener("click", queryAllCardCount);
  const detailUpdate = $("detailUpdateBtn");
  if (detailUpdate) detailUpdate.addEventListener("click", () => {
    setView("people-count");
  });
  const detailNav = $("detailNavBtn");
  if (detailNav) detailNav.addEventListener("click", () => {
    openNavigation(state.selectedId);
  });
}

/* ---------- 排序绑定 ---------- */
function bindSort() {
  $("sortToggle")?.querySelectorAll(".stb").forEach((b) => {
    b.addEventListener("click", () => {
      state.sortMode = b.dataset.sort;
      $("sortToggle").querySelectorAll(".stb").forEach((x) => x.dataset.act = x === b ? "true" : "false");
      applySort();
      renderArcadeList();
    });
  });
}

/* ---------- 地图控件绑定 ---------- */
function bindMapControls() {
  $("mapZoomIn")?.addEventListener("click", () => mapZoom(1));
  $("mapZoomOut")?.addEventListener("click", () => mapZoom(-1));
  $("mapLocate")?.addEventListener("click", mapLocate);
  $("subwayMapBtn")?.addEventListener("click", openSubwayMap);
  $("subwayCloseBtn")?.addEventListener("click", () => { $("subwayPanel").hidden = true; });
  $("routeCloseBtn")?.addEventListener("click", closeRoutePanel);
  $("routeStartBtn")?.addEventListener("click", requestRoute);
  $("routeModes")?.querySelectorAll("[data-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      if (state.routeMode === button.dataset.mode) return;
      resetRoute();
      state.routeMode = button.dataset.mode;
      $("routeModes").querySelectorAll("[data-mode]").forEach((item) => item.classList.toggle("active", item === button));
      $("routeSummary").textContent = `选择${routeModeName(state.routeMode)}后开始导航`;
    });
  });
}

/* ---------- 启动 ---------- */
async function init() {
  setView("arcade-list");
  $("arcadeList").textContent = "正在加载机厅…";
  $("arcadeList").inert = true;
  void loadActiveAnnouncement();
  await Promise.all([loadConfig(), loadBasePoints(), loadSession(), loadArcades()]);
  syncUserBasePoint();
  bindNav();
  bindSort();
  bindPeopleView();
  bindMapControls();
  $("arcadeList").inert = false;
}

document.addEventListener("DOMContentLoaded", init);
