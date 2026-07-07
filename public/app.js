const state = {
  config: null,
  arcades: [],
  filtered: [],
  selectedId: "",
  filter: "\u5168\u90e8",
  query: "",
  provider: "leaflet",
  map: null,
  markers: new Map(),
  baiduPoints: new Map(),
  baiduHomePoint: null,
  routeLayer: null,
  routeMode: "walking",
  mobileView: "list",
  liveWatchId: null,
  liveMarker: null,
  liveAccuracyLayer: null,
  livePosition: null,
  liveFollowing: false,
  home: { lat: 31.8536, lng: 117.2594 },
  csrf: "",
  user: null,
  comments: new Map()
};

const hefeiBounds = [[31.45, 116.75], [32.15, 117.85]];
const listEl = document.querySelector("#arcadeList");
const detailEl = document.querySelector("#detail");
const filtersEl = document.querySelector("#filters");
const searchInput = document.querySelector("#searchInput");
const mobileNavEl = document.querySelector(".mobile-nav");
const mobileViewTitleEl = document.querySelector("#mobileViewTitle");
const mobileViewEyebrowEl = document.querySelector("#mobileViewEyebrow");
const mobileJumpBtnEl = document.querySelector("#mobileJumpBtn");
const mobileMapPeekEl = document.querySelector("#mobileMapPeek");
const mobileMapPeekTitleEl = document.querySelector("#mobileMapPeekTitle");
const mobileMapPeekMetaEl = document.querySelector("#mobileMapPeekMeta");
const mobileAccountMount = document.querySelector("#mobileAccountMount");

const labels = {
  all: "\u5168\u90e8",
  route: "\u8def\u7ebf",
  details: "\u8be6\u60c5",
  noArcade: "\u8bf7\u9009\u62e9\u4e00\u4e2a\u673a\u5385\u3002",
  loadingRoute: "\u6b63\u5728\u89c4\u5212\u8def\u7ebf...",
  routePrompt: "\u9009\u62e9\u51fa\u884c\u65b9\u5f0f\u540e\uff0c\u70b9\u51fb\u67e5\u8be2\u8def\u7ebf\u3002",
  routeFailed: "\u8def\u7ebf\u83b7\u53d6\u5931\u8d25\uff0c\u53ef\u5148\u4f7f\u7528\u5916\u90e8\u5bfc\u822a\u3002"
};

function statusClass(status) {
  return /\u6b63\u5e38|\u8425\u4e1a|\u53ef\u73a9/.test(status) ? "ok" : "";
}

function navLinks(item) {
  const q = encodeURIComponent(item.address || item.name);
  return [
    `<a href="https://map.baidu.com/search/${q}/@${item.lng},${item.lat},17z" target="_blank" rel="noopener">\u767e\u5ea6\u5730\u56fe</a>`,
    `<a href="https://map.baidu.com/dir/\u5b89\u5fbd\u5927\u5b66\u9f99\u6cb3\u6821\u533a/${q}" target="_blank" rel="noopener">\u767e\u5ea6\u5bfc\u822a</a>`
  ].join("");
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
  if (!response.ok) throw new Error(data.error || labels.requestFailed || "\u8bf7\u6c42\u5931\u8d25");
  return data;
}

async function loadSession() {
  try {
    const session = await apiJson("/api/session", { headers: {} });
    state.csrf = session.csrf || "";
    state.user = session.user || null;
  } catch {
    state.csrf = "";
    state.user = null;
  }
  if (mobileAccountMount && typeof createAccountApp === "function" && !mobileAccountMount.dataset.ready) {
    mobileAccountMount.dataset.ready = "1";
    createAccountApp(mobileAccountMount, { compact: true });
  }
}

function home() {
  return [state.home.lat, state.home.lng];
}

function homeLngLat() {
  return [state.home.lng, state.home.lat];
}

function updateMobileChrome() {
  const item = selectedArcade();
  const current = {
    list: {
      title: "\u673a\u5385\u5217\u8868",
      eyebrow: "\u5b89\u5fbd\u5927\u5b66\u9f99\u6cb3\u6821\u533a\u5468\u8fb9",
      action: item ? "\u770b\u5730\u56fe" : "\u7b49\u5f85\u9009\u62e9",
      target: item ? "map" : ""
    },
    map: {
      title: "\u5730\u56fe\u5bfc\u89c8",
      eyebrow: item ? item.name : "\u5b89\u5fbd\u5927\u5b66\u9f99\u6cb3\u6821\u533a",
      action: item ? "\u770b\u8be6\u60c5" : "\u770b\u5217\u8868",
      target: item ? "detail" : "list"
    },
    detail: {
      title: item ? item.name : "\u673a\u5385\u8be6\u60c5",
      eyebrow: item ? (item.distance || item.district || "\u5df2\u9009\u673a\u5385") : "\u5df2\u9009\u673a\u5385",
      action: "\u770b\u5730\u56fe",
      target: "map"
    },
    user: {
      title: "\u7528\u6237\u4e2d\u5fc3",
      eyebrow: state.user ? state.user.username : "\u767b\u5f55 / \u6ce8\u518c",
      action: "\u770b\u5217\u8868",
      target: "list"
    }
  }[state.mobileView] || {};

  if (mobileViewTitleEl) mobileViewTitleEl.textContent = current.title || "\u5b89\u5927\u821e\u840c";
  if (mobileViewEyebrowEl) mobileViewEyebrowEl.textContent = current.eyebrow || "\u5b89\u5fbd\u5927\u5b66\u9f99\u6cb3\u6821\u533a";
  if (mobileJumpBtnEl) {
    mobileJumpBtnEl.textContent = current.action || "\u770b\u5730\u56fe";
    mobileJumpBtnEl.dataset.targetView = current.target || "";
    mobileJumpBtnEl.disabled = !current.target;
  }
  if (mobileMapPeekEl) {
    const hidden = !isMobileLayout() || state.mobileView !== "map" || !item;
    mobileMapPeekEl.classList.toggle("hidden", hidden);
    if (!hidden) {
      mobileMapPeekTitleEl.textContent = item.name;
      mobileMapPeekMetaEl.textContent = item.distance || item.address || "\u70b9\u51fb\u67e5\u770b\u8be6\u60c5";
    }
  }
}

function renderFilters() {
  const districts = [labels.all, ...new Set(state.arcades.map((item) => item.district).filter(Boolean))];
  filtersEl.innerHTML = districts.map((name) => (
    `<button class="chip ${state.filter === name ? "active" : ""}" type="button" data-filter="${escapeHtml(name)}">${escapeHtml(name)}</button>`
  )).join("");
}

function applyFilter() {
  const query = state.query.trim().toLowerCase();
  state.filtered = state.arcades.filter((item) => {
    const inFilter = state.filter === labels.all || item.district === state.filter;
    const haystack = [item.name, item.address, item.district, item.status, ...(item.tags || [])].join(" ").toLowerCase();
    return inFilter && (!query || haystack.includes(query));
  });
  if (!state.filtered.some((item) => item.id === state.selectedId)) {
    state.selectedId = state.filtered[0]?.id || "";
  }
  renderList();
  renderMarkers();
  renderDetail();
}

function isMobileLayout() {
  return window.matchMedia("(max-width: 900px)").matches;
}

function setMobileView(view) {
  state.mobileView = ["list", "map", "detail", "user"].includes(view) ? view : "list";
  document.body.dataset.mobileView = state.mobileView;
  mobileNavEl?.querySelectorAll("[data-mobile-view]").forEach((button) => {
    button.classList.toggle("active", button.dataset.mobileView === state.mobileView);
  });
  if (state.mobileView === "map") {
    scheduleMapResize();
  }
  updateMobileChrome();
}

function refreshMapSize() {
  if (!state.map) return;

  const mapElement = document.querySelector("#map");

  if (!mapElement) return;

  const rect = mapElement.getBoundingClientRect();

  if (rect.width <= 0 || rect.height <= 0) {
    return;
  }

  if (state.provider === "leaflet") {
    state.map.invalidateSize({
      animate: false,
      pan: false
    });

    return;
  }

  if (
    state.provider === "baidu" &&
    typeof state.map.checkResize === "function"
  ) {
    state.map.checkResize();
  }
}

function scheduleMapResize() {
  window.requestAnimationFrame(refreshMapSize);

  window.setTimeout(refreshMapSize, 100);
  window.setTimeout(refreshMapSize, 300);
  window.setTimeout(refreshMapSize, 800);
}

function initStaticMap() {
  state.provider = "static";
  const mapEl = document.querySelector("#map");
  if (mapEl) {
    mapEl.innerHTML = `
      <div class="map-fallback">
        <strong>\u5730\u56fe\u670d\u52a1\u6682\u65f6\u672a\u52a0\u8f7d</strong>
        <span>\u673a\u5385\u5217\u8868\u3001\u8be6\u60c5\u548c\u8def\u7ebf\u67e5\u8be2\u4ecd\u53ef\u4f7f\u7528\u3002</span>
      </div>
    `;
  }
  state.map = { static: true };
}

function renderList() {
  listEl.innerHTML = state.filtered.map((item) => `
    <button class="arcade-card ${item.id === state.selectedId ? "active" : ""}" type="button" data-id="${escapeHtml(item.id)}">
      <div class="card-top">
        <h3>${escapeHtml(item.name)}</h3>
        <span class="status ${statusClass(item.status)}">${escapeHtml(item.status)}</span>
      </div>
      <p class="meta">${escapeHtml(item.distance || item.district || "")}</p>
      <p>${escapeHtml(item.address)}</p>
    </button>
  `).join("") || `<p class="meta">\u6ca1\u6709\u5339\u914d\u7684\u673a\u5385\u3002</p>`;
}

function renderDetail() {
  const item = selectedArcade();
  if (!item) {
    detailEl.innerHTML = `<p class="meta">${labels.noArcade}</p>`;
    return;
  }
  detailEl.innerHTML = `
    <div class="detail-title">
      <div>
        <h2>${escapeHtml(item.name)}</h2>
        <p class="meta">${escapeHtml(item.address)}</p>
      </div>
      <span class="status ${statusClass(item.status)}">${escapeHtml(item.status)}</span>
    </div>
    <div class="detail-grid">
      <div class="metric"><span>\u533a\u57df</span><strong>${escapeHtml(item.district || "\u672a\u586b\u5199")}</strong></div>
      <div class="metric"><span>\u8ddd\u79bb</span><strong>${escapeHtml(item.distance || "\u672a\u586b\u5199")}</strong></div>
      <div class="metric"><span>\u673a\u53f0</span><strong>${Number(item.machines || 0)} \u53f0</strong></div>
      <div class="metric"><span>\u4ef7\u683c</span><strong>${escapeHtml(item.price || "\u4ee5\u73b0\u573a\u4e3a\u51c6")}</strong></div>
    </div>
    <div class="tabs">
      <button class="tab active" type="button" data-view="route">${labels.route}</button>
      <button class="tab" type="button" data-view="info">${labels.details}</button>
    </div>
    <section class="route-panel" id="routePanel">
      <p class="route-limit">${routeLimitText()}</p>
      <div class="route-modes">
        ${routeModeButton("walking", "\u6b65\u884c")}
        ${routeModeButton("riding", "\u9a91\u884c")}
        ${routeModeButton("transit", "\u516c\u4ea4")}
        ${routeModeButton("driving", "\u9a7e\u8f66")}
      </div>
      <div class="route-actions">
        <button class="primary-route" type="button" data-route-search>\u67e5\u8be2\u8def\u7ebf</button>
        <button class="follow-button ${canLiveFollow() ? "" : "hidden"}" type="button" data-follow-toggle>${state.liveFollowing ? "\u505c\u6b62\u8ddf\u968f" : "\u8ddf\u968f\u5b9a\u4f4d"}</button>
      </div>
      <div class="route-result" id="routeResult">${labels.routePrompt}</div>
    </section>
    <section class="info-panel hidden" id="infoPanel">
      <p><strong>\u8425\u4e1a\u65f6\u95f4\uff1a</strong>${escapeHtml(item.hours || "\u4ee5\u73b0\u573a\u4e3a\u51c6")}</p>
      <p><strong>\u5907\u6ce8\uff1a</strong>${escapeHtml(item.note || "\u6682\u65e0\u5907\u6ce8")}</p>
      <div class="tags">${(item.tags || []).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("")}</div>
    </section>
    <section class="comments-panel" id="commentsPanel">
      ${renderComments(item)}
    </section>
    <div class="detail-actions">${navLinks(item)}</div>
  `;
  focusMarker(item);
  updateMobileChrome();
  loadComments(item.id);
}

function routeModeButton(mode, text) {
  return `<button class="mode ${state.routeMode === mode ? "active" : ""}" type="button" data-mode="${mode}">${text}</button>`;
}

function routeLimitText() {
  const seconds = state.user
    ? Number(state.config?.routeLimit?.authenticatedCooldownSeconds || 60)
    : Number(state.config?.routeLimit?.cooldownSeconds || 90);
  return `\u8def\u7ebf\u67e5\u8be2\u9650\u5236\uff1a\u5f53\u524d\u8d26\u53f7\u51b7\u5374 ${seconds} \u79d2\uff0c\u540c IP 1 \u5c0f\u65f6\u6700\u591a 10 \u6b21\u3002\u547d\u4e2d\u7f13\u5b58\u4e0d\u6d88\u8017\u51b7\u5374\uff1b\u5b89\u5927\u9f99\u6cb3\u6821\u533a 1km \u5185\u8d77\u70b9\u4f1a\u81ea\u52a8\u5f52\u4e00\u5230\u6821\u5185\u57fa\u51c6\u70b9\u3002`;
}

function renderComments(item) {
  const comments = state.comments.get(item.id) || [];
  const list = comments.length
    ? comments.map((comment) => `
      <article class="comment-item">
        <div><strong>${escapeHtml(comment.author)}</strong><span>${"\u2605".repeat(Number(comment.rating || 5))}</span></div>
        <p>${escapeHtml(comment.content)}</p>
        <time>${escapeHtml(formatDate(comment.createdAt))}</time>
      </article>
    `).join("")
    : `<p class="meta">\u6682\u65e0\u8bc4\u8bba\u3002</p>`;
  const form = state.user ? `
    <form class="comment-form" data-comment-form>
      <label>
        <span>\u8bc4\u5206</span>
        <select name="rating">
          <option value="5">5</option>
          <option value="4">4</option>
          <option value="3">3</option>
          <option value="2">2</option>
          <option value="1">1</option>
        </select>
      </label>
      <label>
        <span>\u8bc4\u8bba</span>
        <textarea name="content" rows="3" maxlength="360" placeholder="\u8bf4\u8bf4\u673a\u51b5\u3001\u6392\u961f\u6216\u5230\u8fbe\u4f53\u9a8c"></textarea>
      </label>
      <button type="submit">\u53d1\u8868\u8bc4\u8bba</button>
      <p class="form-message" data-comment-message></p>
    </form>
  ` : `<p class="comment-login-note">\u767b\u5f55\u540e\u53ef\u53d1\u8868\u8bc4\u8bba\u3002</p>`;
  return `
    <div class="comments-head">
      <strong>\u673a\u5385\u8bc4\u8bba</strong>
      <span>${comments.length} \u6761</span>
    </div>
    ${form}
    <div class="comment-list" data-comment-list>${list}</div>
  `;
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

async function loadComments(arcadeId) {
  try {
    const comments = await apiJson(`/api/comments?arcadeId=${encodeURIComponent(arcadeId)}`, { headers: {} });
    state.comments.set(arcadeId, comments);
    const item = selectedArcade();
    if (item?.id === arcadeId) {
      const panel = document.querySelector("#commentsPanel");
      if (panel) panel.innerHTML = renderComments(item);
    }
  } catch {
    // Comments are non-critical for the map.
  }
}

function selectedArcade() {
  return state.arcades.find((entry) => entry.id === state.selectedId);
}

function canLiveFollow() {
  return ["walking", "riding"].includes(state.routeMode);
}

function loadBaiduMap(ak) {
  return new Promise((resolve, reject) => {
    const callbackName = `initBaiduMap_${Date.now()}`;
    const timer = window.setTimeout(() => {
      delete window[callbackName];
      reject(new Error("baidu_timeout"));
    }, 6000);
    window[callbackName] = () => {
      window.clearTimeout(timer);
      delete window[callbackName];
      resolve();
    };
    const script = document.createElement("script");
    script.src = `https://api.map.baidu.com/api?v=3.0&ak=${encodeURIComponent(ak)}&callback=${callbackName}`;
    script.async = true;
    script.onerror = () => {
      window.clearTimeout(timer);
      delete window[callbackName];
      reject(new Error("baidu_load_failed"));
    };
    document.head.appendChild(script);
  });
}

function baiduApi() {
  return window.BMapGL || window.BMap;
}

async function initMap() {
  state.config = await fetch("/api/config", { credentials: "same-origin" }).then((res) => res.json()).catch(() => ({}));
  if (Number.isFinite(state.config?.home?.lat) && Number.isFinite(state.config?.home?.lng)) {
    state.home = { lat: Number(state.config.home.lat), lng: Number(state.config.home.lng) };
  }
  if (state.config.baiduMapAk) {
    try {
      await loadBaiduMap(state.config.baiduMapAk);
      state.provider = "baidu";
      const api = baiduApi();
      state.map = new api.Map("map");

      state.map.centerAndZoom(
        new api.Point(
          homeLngLat()[0],
          homeLngLat()[1]
        ),
        13
      );

      state.map.enableScrollWheelZoom(true);

      addBaiduControls();

      scheduleMapResize();

      return;
    } catch {
      state.provider = "leaflet";
    }
  }
  if (!window.L) {
    initStaticMap();
    return;
  }
  state.map = L.map("map", {
    zoomControl: false,
    maxBounds: hefeiBounds,
    maxBoundsViscosity: 1,
    minZoom: 10
  }).setView(home(), 13);
  L.control.zoom({ position: "bottomright" }).addTo(state.map);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap"
  }).addTo(state.map);
  state.map.setMaxBounds(hefeiBounds);
  scheduleMapResize();
}

function addBaiduControls() {
  const api = baiduApi();
  [
    () => api.NavigationControl ? new api.NavigationControl() : new api.ZoomControl(),
    () => new api.ScaleControl({ anchor: BMAP_ANCHOR_BOTTOM_LEFT }),
    () => new api.MapTypeControl()
  ].forEach((createControl) => {
    try {
      state.map.addControl(createControl());
    } catch {
      // Some Baidu GL builds omit optional controls.
    }
  });
}

function baiduSourceCoordType() {
  const type = String(state.config?.coordinateType || "wgs84").toLowerCase();
  if (type === "gcj02") return 3;
  if (type === "bd09ll" || type === "bd09") return 5;
  return 1;
}

function translateBaiduBatch(points, fromType) {
  const api = baiduApi();
  if (fromType === 5 || !api.Convertor) return Promise.resolve(points);
  return new Promise((resolve) => {
    const convertor = new api.Convertor();
    convertor.translate(points, fromType, 5, (result) => {
      resolve(result?.status === 0 && result.points?.length ? result.points : points);
    });
  });
}

async function prepareBaiduPoints() {
  if (state.provider !== "baidu") return;
  const fromType = baiduSourceCoordType();
  const entries = [
    { id: "__home", lng: homeLngLat()[0], lat: homeLngLat()[1] },
    ...state.arcades.map((item) => ({ id: item.id, lng: item.lng, lat: item.lat }))
  ];
  state.baiduPoints.clear();
  for (let index = 0; index < entries.length; index += 10) {
    const batch = entries.slice(index, index + 10);
    const api = baiduApi();
    const rawPoints = batch.map((item) => new api.Point(item.lng, item.lat));
    const points = await translateBaiduBatch(rawPoints, fromType);
    batch.forEach((item, offset) => {
      if (item.id === "__home") state.baiduHomePoint = points[offset];
      else state.baiduPoints.set(item.id, points[offset]);
    });
  }
  if (state.baiduHomePoint) state.map.centerAndZoom(state.baiduHomePoint, 13);
}

function baiduPointFor(item) {
  const api = baiduApi();
  return state.baiduPoints.get(item.id) || new api.Point(item.lng, item.lat);
}

function baiduHome() {
  const api = baiduApi();
  return state.baiduHomePoint || new api.Point(homeLngLat()[0], homeLngLat()[1]);
}

function arcadeIcon(item) {
  const isBase = Number(item.machines || 0) === 0;
  return L.divIcon({
    className: "",
    html: isBase
      ? `<span class="map-pin base"><b>\u5b89</b></span>`
      : `<span class="map-pin logo-pin"><img src="/logo.png" alt=""></span>`,
    iconSize: [42, 42],
    iconAnchor: [21, 38],
    popupAnchor: [0, -34]
  });
}

function clearMarkers() {
  state.markers.forEach((marker) => {
    if (state.provider === "baidu") state.map.removeOverlay(marker);
    else marker.remove();
  });
  state.markers.clear();
}

function renderMarkers() {
  if (!state.map) return;
  if (state.provider === "static") return;
  clearMarkers();
  state.filtered.forEach((item) => {
    if (state.provider === "baidu") {
      const api = baiduApi();
      const point = baiduPointFor(item);
      const isBase = Number(item.machines || 0) === 0;
      const marker = isBase
        ? new api.Marker(point)
        : new api.Marker(point, { icon: new api.Icon("/logo.png", new api.Size(34, 34)) });
      marker.addEventListener("click", () => selectArcade(item.id));
      state.map.addOverlay(marker);
      if (isBase) {
        const label = new api.Label("\u5b89", { offset: new api.Size(20, -10) });
        label.setStyle({ color: "#2446a6", border: "0", background: "transparent", fontWeight: "700" });
        marker.setLabel(label);
      }
      state.markers.set(item.id, marker);
    } else {
      const marker = L.marker([item.lat, item.lng], { icon: arcadeIcon(item) }).addTo(state.map);
      marker.bindPopup(`<strong>${escapeHtml(item.name)}</strong><br>${escapeHtml(item.status)}`);
      marker.on("click", () => selectArcade(item.id));
      state.markers.set(item.id, marker);
    }
  });
  fitVisibleMarkers();
}

function fitVisibleMarkers() {
  if (state.provider === "static") return;
  if (state.filtered.length <= 1) return;
  if (state.provider === "baidu") {
    const points = state.filtered.map(baiduPointFor);
    state.map.setViewport(points, { margins: [60, 60, 60, 60] });
  } else {
    const bounds = L.latLngBounds(state.filtered.map((item) => [item.lat, item.lng]));
    state.map.fitBounds(bounds.pad(0.18));
  }
}

function focusMarker(item) {
  if (!state.map) return;
  if (state.provider === "static") return;
  if (state.provider === "baidu") {
    state.map.centerAndZoom(baiduPointFor(item), 15);
  } else {
    state.map.setView([item.lat, item.lng], 15, { animate: true });
    const marker = state.markers.get(item.id);
    if (marker) marker.openPopup();
  }
}

function clearRouteLayer() {
  if (!state.routeLayer) return;
  if (state.provider === "static") {
    state.routeLayer = null;
    return;
  }
  if (state.provider === "baidu") state.map.removeOverlay(state.routeLayer);
  else state.routeLayer.remove();
  state.routeLayer = null;
}

function clearLiveMarker() {
  if (state.provider === "static") {
    state.liveMarker = null;
    state.liveAccuracyLayer = null;
    return;
  }
  if (state.liveMarker) {
    if (state.provider === "baidu") state.map.removeOverlay(state.liveMarker);
    else state.liveMarker.remove();
    state.liveMarker = null;
  }
  if (state.liveAccuracyLayer) {
    if (state.provider === "baidu") state.map.removeOverlay(state.liveAccuracyLayer);
    else state.liveAccuracyLayer.remove();
    state.liveAccuracyLayer = null;
  }
}

function drawRoute(route, item) {
  clearRouteLayer();
  const polyline = route.polyline?.length ? route.polyline : [home(), [item.lat, item.lng]];
  if (state.provider === "static") return;
  if (state.provider === "baidu") {
    const api = baiduApi();
    const points = route.provider === "baidu" && route.polylineCoordType === "bd09ll" && polyline.length
      ? polyline.map(([lat, lng]) => new api.Point(lng, lat))
      : [baiduHome(), baiduPointFor(item)];
    state.routeLayer = new api.Polyline(points, {
      strokeColor: "#2446a6",
      strokeWeight: 6,
      strokeOpacity: 0.86
    });
    state.map.addOverlay(state.routeLayer);
    state.map.setViewport(points, { margins: [70, 70, 70, 70] });
  } else {
    state.routeLayer = L.polyline(polyline, { color: "#2f79ff", weight: 6, opacity: 0.82 }).addTo(state.map);
    state.map.fitBounds(state.routeLayer.getBounds().pad(0.22));
  }
}

async function loadRoute(item) {
  const resultEl = document.querySelector("#routeResult");
  if (!resultEl || !item) return;
  resultEl.textContent = labels.loadingRoute;
  try {
    const origin = routeOrigin();
    const params = new URLSearchParams({
      mode: state.routeMode,
      origin: `${origin.lng},${origin.lat}`,
      destination: `${item.lng},${item.lat}`
    });
    const response = await fetch(`/api/route?${params}`, { credentials: "same-origin" });
    const route = await response.json();
    if (response.status === 429) {
      const seconds = Number(route.retryAfter || response.headers.get("Retry-After") || 60);
      const retryAt = route.retryAt ? new Date(route.retryAt) : new Date(Date.now() + seconds * 1000);
      resultEl.innerHTML = `<p>\u67e5\u8be2\u8fc7\u4e8e\u9891\u7e41\uff0c\u8bf7\u7b49\u5f85 ${formatWait(seconds)} \u540e\u518d\u8bd5\u3002</p><p class="next-query">\u4e0b\u6b21\u53ef\u67e5\u8be2\u65f6\u95f4\uff1a${formatClock(retryAt)}</p>`;
      return;
    }
    if (!response.ok) throw new Error(route.error || "route_failed");
    drawRoute(route, item);
    resultEl.innerHTML = renderRouteResult(route);
  } catch {
    resultEl.innerHTML = `<p>${labels.routeFailed}</p>`;
  }
}

function routeOrigin() {
  if (canLiveFollow() && state.livePosition) {
    return { lng: state.livePosition.lng, lat: state.livePosition.lat };
  }
  return { lng: homeLngLat()[0], lat: homeLngLat()[1] };
}

function updateRoutePrompt(message = labels.routePrompt) {
  const resultEl = document.querySelector("#routeResult");
  if (resultEl) resultEl.textContent = message;
}

function toggleLiveFollow() {
  if (state.liveFollowing) {
    stopLiveFollow();
    renderDetail();
    return;
  }
  startLiveFollow();
}

function startLiveFollow() {
  const resultEl = document.querySelector("#routeResult");
  if (!canLiveFollow()) {
    updateRoutePrompt("\u8ddf\u968f\u5b9a\u4f4d\u4ec5\u652f\u6301\u6b65\u884c\u548c\u9a91\u884c\u6a21\u5f0f\u3002");
    return;
  }
  if (!navigator.geolocation) {
    updateRoutePrompt("\u5f53\u524d\u6d4f\u89c8\u5668\u4e0d\u652f\u6301\u5b9a\u4f4d\u3002");
    return;
  }
  if (resultEl) resultEl.textContent = "\u6b63\u5728\u83b7\u53d6\u4f60\u7684\u4f4d\u7f6e...";
  state.liveFollowing = true;
  state.liveWatchId = navigator.geolocation.watchPosition(
    (position) => handleLivePosition(position),
    (error) => {
      state.liveFollowing = false;
      updateRoutePrompt(error.code === 1 ? "\u5b9a\u4f4d\u6743\u9650\u88ab\u62d2\u7edd\uff0c\u8bf7\u5728\u6d4f\u89c8\u5668\u4e2d\u5141\u8bb8\u5b9a\u4f4d\u3002" : "\u5b9a\u4f4d\u5931\u8d25\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5\u3002");
      renderDetail();
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 }
  );
  renderDetail();
}

function stopLiveFollow() {
  if (state.liveWatchId !== null) {
    navigator.geolocation.clearWatch(state.liveWatchId);
    state.liveWatchId = null;
  }
  state.liveFollowing = false;
}

async function handleLivePosition(position) {
  state.livePosition = {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    accuracy: position.coords.accuracy || 0
  };
  await updateLiveMarker();
  updateRoutePrompt("\u5df2\u5f00\u542f\u8ddf\u968f\u5b9a\u4f4d\uff0c\u70b9\u51fb\u67e5\u8be2\u8def\u7ebf\u53ef\u4ee5\u4ece\u5f53\u524d\u4f4d\u7f6e\u51fa\u53d1\u3002");
}

async function updateLiveMarker() {
  if (!state.map || !state.livePosition) return;
  clearLiveMarker();
  if (state.provider === "baidu") {
    const api = baiduApi();
    const [point] = await translateBaiduBatch([new api.Point(state.livePosition.lng, state.livePosition.lat)], 1);
    state.liveMarker = new api.Marker(point);
    state.liveAccuracyLayer = new api.Circle(point, Math.max(8, state.livePosition.accuracy), {
      strokeColor: "#24b8c4",
      strokeOpacity: 0.7,
      strokeWeight: 2,
      fillColor: "#24b8c4",
      fillOpacity: 0.18
    });
    state.map.addOverlay(state.liveAccuracyLayer);
    state.map.addOverlay(state.liveMarker);
    if (state.liveFollowing) state.map.centerAndZoom(point, 17);
  } else {
    const latLng = [state.livePosition.lat, state.livePosition.lng];
    state.liveAccuracyLayer = L.circle(latLng, {
      radius: Math.max(8, state.livePosition.accuracy),
      color: "#24b8c4",
      weight: 2,
      fillColor: "#24b8c4",
      fillOpacity: 0.18
    }).addTo(state.map);
    state.liveMarker = L.circleMarker(latLng, {
      radius: 8,
      color: "#fff",
      weight: 3,
      fillColor: "#24b8c4",
      fillOpacity: 1
    }).addTo(state.map);
    if (state.liveFollowing) state.map.setView(latLng, 17, { animate: true });
  }
}

function formatWait(seconds) {
  const value = Math.max(1, Math.ceil(Number(seconds) || 1));
  if (value < 60) return `${value} \u79d2`;
  const minutes = Math.floor(value / 60);
  const rest = value % 60;
  return rest ? `${minutes} \u5206 ${rest} \u79d2` : `${minutes} \u5206\u949f`;
}

function formatClock(date) {
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

function renderRouteResult(route) {
  const distanceKm = (Number(route.distance || 0) / 1000).toFixed(1);
  const minutes = Math.max(1, Math.round(Number(route.duration || 0) / 60));
  const provider = route.provider === "baidu" ? "\u767e\u5ea6\u8def\u7ebf" : "\u672c\u5730\u4f30\u7b97";
  const steps = (route.steps || []).slice(0, 6).map((step) => `<li>${escapeHtml(step.instruction)}${step.distance ? ` <span>${Math.round(step.distance)}m</span>` : ""}</li>`).join("");
  const badges = [
    route.cached ? "\u5df2\u547d\u4e2d\u7f13\u5b58" : "\u65b0\u8def\u7ebf",
    route.originNormalized ? "\u8d77\u70b9\u5df2\u5f52\u4e00\u5230\u9f99\u6cb3\u6821\u533a" : ""
  ].filter(Boolean).map((item) => `<span>${item}</span>`).join("");
  return `
    <div class="route-badges">${badges}</div>
    <div class="route-summary">
      <div><span>\u8ddd\u79bb</span><strong>${distanceKm} km</strong></div>
      <div><span>\u9884\u4f30</span><strong>${minutes} min</strong></div>
      <div><span>\u6765\u6e90</span><strong>${provider}</strong></div>
    </div>
    <ol class="route-steps">${steps || `<li>\u6682\u65e0\u5206\u6bb5\u8bf4\u660e</li>`}</ol>
  `;
}

function selectArcade(id) {
  state.selectedId = id;
  renderList();
  renderDetail();
  if (isMobileLayout()) setMobileView("detail");
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#039;"
  })[char]);
}

async function loadArcades() {
  const response = await fetch("/api/arcades", { credentials: "same-origin" });
  state.arcades = await response.json();
  await prepareBaiduPoints();
  state.selectedId = state.arcades.find((item) => item.machines > 0)?.id || state.arcades[0]?.id || "";
  renderFilters();
  applyFilter();
  updateMobileChrome();
}

filtersEl.addEventListener("click", (event) => {
  const button = event.target.closest("[data-filter]");
  if (!button) return;
  state.filter = button.dataset.filter;
  renderFilters();
  applyFilter();
});

listEl.addEventListener("click", (event) => {
  const button = event.target.closest("[data-id]");
  if (!button) return;
  selectArcade(button.dataset.id);
});

detailEl.addEventListener("click", (event) => {
  const modeButton = event.target.closest("[data-mode]");
  if (modeButton) {
    state.routeMode = modeButton.dataset.mode;
    if (!canLiveFollow()) stopLiveFollow();
    clearRouteLayer();
    renderDetail();
    return;
  }
  if (event.target.closest("[data-route-search]")) {
    loadRoute(selectedArcade());
    return;
  }
  if (event.target.closest("[data-follow-toggle]")) {
    toggleLiveFollow();
    return;
  }
  const tab = event.target.closest("[data-view]");
  if (!tab) return;
  detailEl.querySelectorAll(".tab").forEach((button) => button.classList.toggle("active", button === tab));
  detailEl.querySelector("#routePanel")?.classList.toggle("hidden", tab.dataset.view !== "route");
  detailEl.querySelector("#infoPanel")?.classList.toggle("hidden", tab.dataset.view !== "info");
});

detailEl.addEventListener("submit", async (event) => {
  const form = event.target.closest("[data-comment-form]");
  if (!form) return;
  event.preventDefault();
  const item = selectedArcade();
  const messageEl = form.querySelector("[data-comment-message]");
  if (!item) return;
  if (messageEl) messageEl.textContent = "\u6b63\u5728\u5ba1\u6838...";
  const data = new FormData(form);
  try {
    await apiJson("/api/comments", {
      method: "POST",
      body: JSON.stringify({
        arcadeId: item.id,
        rating: data.get("rating"),
        content: data.get("content")
      })
    });
    form.reset();
    if (messageEl) messageEl.textContent = "\u5df2\u53d1\u5e03\u3002";
    await loadComments(item.id);
  } catch (error) {
    if (messageEl) messageEl.textContent = error.message;
  }
});

mobileNavEl?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-mobile-view]");
  if (!button) return;
  setMobileView(button.dataset.mobileView);
});

searchInput.addEventListener("input", (event) => {
  state.query = event.target.value;
  applyFilter();
});

document.querySelector("#locateBtn").addEventListener("click", () => {
  if (state.provider === "static") return;
  if (state.provider === "baidu") state.map.centerAndZoom(baiduHome(), 14);
  else state.map.setView(home(), 14, { animate: true });
});

mobileJumpBtnEl?.addEventListener("click", () => {
  if (mobileJumpBtnEl.dataset.targetView) setMobileView(mobileJumpBtnEl.dataset.targetView);
});

mobileMapPeekEl?.addEventListener("click", () => {
  if (selectedArcade()) setMobileView("detail");
});

const mapContainerElement =
  document.querySelector("#map");

const mapWrapperElement =
  document.querySelector(".map-wrap");

let mapResizeObserver = null;

if (
  "ResizeObserver" in window &&
  mapWrapperElement
) {
  mapResizeObserver = new ResizeObserver(() => {
    window.requestAnimationFrame(
      refreshMapSize
    );
  });

  mapResizeObserver.observe(
    mapWrapperElement
  );
}

window.addEventListener(
  "load",
  scheduleMapResize
);

if (document.fonts?.ready) {
  document.fonts.ready
    .then(scheduleMapResize)
    .catch(() => {});
}

window.addEventListener("resize", () => {
  if (!isMobileLayout()) {
    delete document.body.dataset.mobileView;
    setTimeout(refreshMapSize, 120);
    updateMobileChrome();
    return;
  }
  setMobileView(state.mobileView);
});

initMap()
  .then(loadSession)
  .then(loadArcades)
  .then(() => {
    scheduleMapResize();

    if (isMobileLayout()) {
      setMobileView(state.mobileView);
    }
  })
  .catch((error) => {
    console.error(
      "[Anda] 页面初始化失败：",
      error
    );

    detailEl.innerHTML =
      '<p class="meta">' +
      "数据加载失败，请打开浏览器控制台查看原因。" +
      "</p>";
  });
