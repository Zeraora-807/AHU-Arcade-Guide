const loginForm = document.querySelector("#loginForm");
const adminAuthForm = document.querySelector(".admin-auth-form");
const loginMsg = document.querySelector("#loginMsg");
const managerPanel = document.querySelector("#managerPanel");
const listEl = document.querySelector("#arcadeAdminList");
const formEl = document.querySelector("#arcadeForm");
const arcadeWorkspaceEl = document.querySelector("#arcadeWorkspace");
const arcadeFormPaneEl = document.querySelector(".arcade-form-pane");
const backToArcadeListBtn = document.querySelector("#backToList");
const jsonTools = document.querySelector("#jsonTools");
const jsonEditor = document.querySelector("#jsonEditor");
const saveMsg = document.querySelector("#saveMsg");
const logoutBtn = document.querySelector("#logoutBtn");
const geoKeyword = document.querySelector("#geoKeyword");
const geoSearchBtn = document.querySelector("#geoSearchBtn");
const geoSearchMsg = document.querySelector("#geoSearchMsg");
const geoResults = document.querySelector("#geoResults");
const userForm = document.querySelector("#userForm");
const userList = document.querySelector("#userList");
const userMsg = document.querySelector("#userMsg");
const settingsPanel = document.querySelector("#settingsPanel");
const settingsForm = document.querySelector("#settingsForm");
const settingsMsg = document.querySelector("#settingsMsg");
const announcementForm = document.querySelector("#announcementForm");
const announcementList = document.querySelector("#announcementList");
const announcementMsg = document.querySelector("#announcementMsg");
const basePointForm = document.querySelector("#basePointForm");
const basePointList = document.querySelector("#basePointList");
const basePointMsg = document.querySelector("#basePointMsg");
const syncArcadesBtn = document.querySelector("#syncArcadesBtn");
const arcadeImageInput = document.querySelector("#arcadeImage");
const arcadeImagePreview = document.querySelector("#arcadeImagePreview");
const removeArcadeImageBtn = document.querySelector("#removeArcadeImage");

let csrfToken = "";
let arcades = [];
let users = [];
let selectedId = "";
let currentConfig = {};
let currentUser = null;
let currentSettings = null;
let baiduSearchReady = null;
let pendingArcadeImage = null;
let basePoints = [];

const text = {
  requestFailed: "\u8bf7\u6c42\u5931\u8d25",
  loggingIn: "\u6b63\u5728\u767b\u5f55...",
  saved: "\u5df2\u4fdd\u5b58\u3002",
  saving: "\u6b63\u5728\u4fdd\u5b58...",
  chooseFirst: "\u8bf7\u5148\u9009\u62e9\u6216\u65b0\u589e\u4e00\u4e2a\u673a\u5385\u3002",
  jsonApplied: "JSON \u5df2\u5e94\u7528\u5230\u8868\u5355\u3002",
  jsonSynced: "JSON \u5df2\u4ece\u8868\u5355\u540c\u6b65\u3002",
  badJson: "JSON \u683c\u5f0f\u9519\u8bef\uff1a",
  deleteConfirm: "\u786e\u5b9a\u5220\u9664\u5f53\u524d\u673a\u5385\u5417\uff1f",
  locating: "\u6b63\u5728\u8fde\u63a5\u767e\u5ea6\u68c0\u7d22...",
  searching: "\u6b63\u5728\u641c\u7d22\u4f4d\u7f6e...",
  searchEmpty: "\u8bf7\u5148\u8f93\u5165\u673a\u5385\u540d\u6216\u5730\u5740\u3002",
  searchUnavailable: "\u672a\u914d\u7f6e\u767e\u5ea6\u5730\u56fe AK\uff0c\u6682\u65f6\u65e0\u6cd5\u68c0\u7d22\u3002",
  searchNoResult: "\u6ca1\u6709\u627e\u5230\u5339\u914d\u7ed3\u679c\uff0c\u53ef\u4ee5\u6362\u4e2a\u5173\u952e\u8bcd\u8bd5\u8bd5\u3002",
  searchApplied: "\u5df2\u5c06\u4f4d\u7f6e\u56de\u586b\u5230\u8868\u5355\u3002"
};

function bd09ToGcj02(lng, lat) {
  const xPi = Math.PI * 3000.0 / 180.0;
  const x = lng - 0.0065;
  const y = lat - 0.006;
  const z = Math.sqrt(x * x + y * y) - 0.00002 * Math.sin(y * xPi);
  const theta = Math.atan2(y, x) - 0.000003 * Math.cos(x * xPi);
  return { lng: z * Math.cos(theta), lat: z * Math.sin(theta) };
}

function outOfChina(lng, lat) {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271;
}

function transformLat(lng, lat) {
  let ret = -100.0 + 2.0 * lng + 3.0 * lat + 0.2 * lat * lat + 0.1 * lng * lat + 0.2 * Math.sqrt(Math.abs(lng));
  ret += (20.0 * Math.sin(6.0 * lng * Math.PI) + 20.0 * Math.sin(2.0 * lng * Math.PI)) * 2.0 / 3.0;
  ret += (20.0 * Math.sin(lat * Math.PI) + 40.0 * Math.sin(lat / 3.0 * Math.PI)) * 2.0 / 3.0;
  ret += (160.0 * Math.sin(lat / 12.0 * Math.PI) + 320 * Math.sin(lat * Math.PI / 30.0)) * 2.0 / 3.0;
  return ret;
}

function transformLng(lng, lat) {
  let ret = 300.0 + lng + 2.0 * lat + 0.1 * lng * lng + 0.1 * lng * lat + 0.1 * Math.sqrt(Math.abs(lng));
  ret += (20.0 * Math.sin(6.0 * lng * Math.PI) + 20.0 * Math.sin(2.0 * lng * Math.PI)) * 2.0 / 3.0;
  ret += (20.0 * Math.sin(lng * Math.PI) + 40.0 * Math.sin(lng / 3.0 * Math.PI)) * 2.0 / 3.0;
  ret += (150.0 * Math.sin(lng / 12.0 * Math.PI) + 300.0 * Math.sin(lng / 30.0 * Math.PI)) * 2.0 / 3.0;
  return ret;
}

function gcj02ToWgs84(lng, lat) {
  if (outOfChina(lng, lat)) return { lng, lat };
  const a = 6378245.0;
  const ee = 0.00669342162296594323;
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = lat / 180.0 * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1 - ee * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / ((a * (1 - ee)) / (magic * sqrtMagic) * Math.PI);
  dLng = (dLng * 180.0) / (a / sqrtMagic * Math.cos(radLat) * Math.PI);
  const mgLat = lat + dLat;
  const mgLng = lng + dLng;
  return { lng: lng * 2 - mgLng, lat: lat * 2 - mgLat };
}

function convertBaiduPoint(point) {
  const coordType = String(currentConfig.coordinateType || "wgs84").toLowerCase();
  if (coordType === "bd09ll" || coordType === "bd09") {
    return { lng: point.lng, lat: point.lat };
  }
  const gcj = bd09ToGcj02(point.lng, point.lat);
  if (coordType === "gcj02") return gcj;
  return gcj02ToWgs84(gcj.lng, gcj.lat);
}

function setGeoMessage(message = "") {
  if (geoSearchMsg) geoSearchMsg.textContent = message;
}

function escapeAttr(value) {
  return String(value ?? "").replace(/"/g, "&quot;");
}

function searchSeed() {
  const name = String(formEl.elements.name?.value || "").trim();
  const address = String(formEl.elements.address?.value || "").trim();
  const keyword = String(geoKeyword?.value || "").trim();
  return keyword || [name, address].filter(Boolean).join(" ");
}

function renderGeoResults(items) {
  if (!geoResults) return;
  if (!items.length) {
    geoResults.innerHTML = "";
    geoResults.classList.add("hidden");
    return;
  }
  geoResults.innerHTML = items.map((item) => `
    <button
      class="geo-result-item"
      type="button"
      data-name="${escapeAttr(item.name)}"
      data-address="${escapeAttr(item.address)}"
      data-district="${escapeAttr(item.district)}"
      data-lat="${item.lat}"
      data-lng="${item.lng}"
    >
      <strong>${escapeHtml(item.name)}</strong>
      <span>${escapeHtml(item.address)}</span>
      <em>${Number.isFinite(Number(item.lat)) && Number.isFinite(Number(item.lng)) ? `${Number(item.lat).toFixed(6)}, ${Number(item.lng).toFixed(6)}` : "坐标待选择"}</em>
    </button>
  `).join("");
  geoResults.classList.remove("hidden");
}

function loadBaiduMap(ak) {
  if (window.BMap) return Promise.resolve(window.BMap);
  return new Promise((resolve, reject) => {
    const callbackName = `initAdminBaidu_${Date.now()}`;
    window[callbackName] = () => {
      delete window[callbackName];
      resolve(window.BMap);
    };
    const script = document.createElement("script");
    script.src = `https://api.map.baidu.com/api?v=3.0&ak=${encodeURIComponent(ak)}&callback=${callbackName}`;
    script.async = true;
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

async function ensureBaiduSearch() {
  if (baiduSearchReady) return baiduSearchReady;
  if (!currentConfig.baiduMapAk) throw new Error(text.searchUnavailable);
  baiduSearchReady = loadBaiduMap(currentConfig.baiduMapAk);
  return baiduSearchReady;
}

async function runGeoSearch() {
  const keyword = searchSeed();
  if (!keyword) {
    setGeoMessage(text.searchEmpty);
    geoKeyword?.focus();
    return;
  }
  setGeoMessage(text.locating);
  try {
    await ensureBaiduSearch();
  } catch (error) {
    setGeoMessage(humanizeApiError(error.message) || text.searchUnavailable);
    return;
  }
  setGeoMessage(text.searching);
  const query = /\u5408\u80a5/.test(keyword) ? keyword : `${keyword} \u5408\u80a5`;
  const results = await new Promise((resolve, reject) => {
    const search = new window.BMap.LocalSearch("\u5408\u80a5", {
      pageCapacity: 8,
      onSearchComplete(found) {
        if (search.getStatus() !== window.BMAP_STATUS_SUCCESS) {
          resolve([]);
          return;
        }
        const items = [];
        const count = found.getCurrentNumPois ? found.getCurrentNumPois() : 0;
        for (let index = 0; index < count; index += 1) {
          const poi = found.getPoi(index);
          if (!poi?.point) continue;
          const converted = convertBaiduPoint(poi.point);
          items.push({
            name: poi.title || keyword,
            address: poi.address || query,
            district: poi.city || "\u5408\u80a5",
            lat: Number(converted.lat),
            lng: Number(converted.lng)
          });
        }
        resolve(items);
      }
    });
    try {
      search.search(query);
    } catch (error) {
      reject(error);
    }
  }).catch(() => []);

  if (!results.length) {
    renderGeoResults([]);
    setGeoMessage(text.searchNoResult);
    return;
  }
  renderGeoResults(results);
  setGeoMessage(`\u627e\u5230 ${results.length} \u4e2a\u5019\u9009\u4f4d\u7f6e\uff0c\u70b9\u51fb\u5373\u53ef\u56de\u586b\u3002`);
}

async function loadConfig() {
  try {
    currentConfig = await fetch("/api/config", { credentials: "same-origin" }).then((res) => res.json());
  } catch {
    currentConfig = {};
  }
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(csrfToken ? { "X-CSRF-Token": csrfToken } : {}),
      ...(options.headers || {})
    },
    ...options
  });
  const data = await response.json();
  if (!response.ok) throw new Error(humanizeApiError(data.error, data));
  return data;
}

async function loadData() {
  arcades = await api("/api/arcades");
  selectedId = arcades.find((item) => Number(item.machines || 0) > 0)?.id || arcades[0]?.id || "";
  renderList();
  renderForm();
  syncJsonFromState();
}

async function loadUsers() {
  users = await api("/api/users");
  renderUsers();
}

async function loadAnnouncements() {
  const result = await api("/api/announcements");
  renderAnnouncements(result.announcements || []);
}

async function loadBasePoints() {
  basePoints = await api("/api/base-points");
  renderBasePoints();
}

function renderBasePoints() {
  if (!basePointList) return;
  basePointList.innerHTML = basePoints.map((point) => `
    <article class="announcement-admin-item">
      <div class="f jcb aic"><strong>${escapeHtml(point.name)}</strong><span>${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}</span></div>
      <p>编号：${escapeHtml(point.id)}${point.isDefault ? " · 默认基准点" : ""}</p>
      <div class="f g2">
        <button type="button" data-edit-base-point="${escapeHtml(point.id)}">编辑</button>
        <button type="button" data-delete-base-point="${escapeHtml(point.id)}" ${point.id === "longhe" ? "disabled" : ""}>删除</button>
      </div>
    </article>
  `).join("");
}

function resetBasePointForm() {
  basePointForm?.reset();
  if (basePointForm?.elements.id) basePointForm.elements.id.disabled = false;
}

function renderAnnouncements(items) {
  if (!announcementList) return;
  announcementList.innerHTML = items.map((item) => `
    <article class="announcement-admin-item">
      <div class="f jcb aic"><strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.createdAt || "")}</span></div>
      <p>${escapeHtml(item.content)}</p>
    </article>
  `).join("") || `<p class="meta">暂无公告。</p>`;
}

function renderUsers() {
  if (!userList) return;
  userList.innerHTML = users.map((user) => `
    <div class="user-item" data-user-id="${escapeHtml(user.id)}">
      <div>
        <strong>${escapeHtml(user.username)}</strong>
        <span>${escapeHtml(user.role)}${user.email ? ` / ${escapeHtml(user.email)}` : ""}</span>
      </div>
      ${user.protected
        ? `<button type="button" disabled>\u53d7\u4fdd\u62a4\u8d26\u53f7</button>`
        : `<button type="button" data-delete-user="${escapeHtml(user.id)}">\u5220\u9664</button>`}
    </div>
  `).join("") || `<p class="meta">\u6682\u65e0\u8d26\u53f7\u3002</p>`;
}

async function loadSettings() {
  if (currentUser?.role !== "contributor") {
    settingsPanel?.classList.add("hidden");
    return;
  }
  settingsPanel?.classList.remove("hidden");
  currentSettings = await api("/api/settings");
  renderSettings();
}

function renderSettings() {
  if (!settingsForm || !currentSettings) return;
  setSettingsValue("baiduMapAk", currentSettings.baiduMapAk);
  setSettingsValue("baiduRouteAk", currentSettings.baiduRouteAk);
  setSettingsValue("baiduCoordType", currentSettings.baiduCoordType);
  setSettingsValue("smtpHost", currentSettings.smtpHost);
  setSettingsValue("smtpPort", currentSettings.smtpPort);
  if (settingsForm.elements.smtpSecure) {
    settingsForm.elements.smtpSecure.checked = Boolean(currentSettings.smtpSecure);
  }
  setSettingsValue("smtpUser", currentSettings.smtpUser);
  setSettingsValue("smtpPass", currentSettings.smtpConfigured ? "********" : "");
  setSettingsValue("smtpFrom", currentSettings.smtpFrom);
  setSettingsValue("imapHost", currentSettings.imapHost);
  setSettingsValue("imapPort", currentSettings.imapPort);
  setSettingsValue("imapUser", currentSettings.imapUser);
  setSettingsValue("imapPass", currentSettings.imapConfigured ? "********" : "");
  setSettingsValue("allowedEmailDomains", (currentSettings.allowedEmailDomains || []).join(", "));
  setSettingsValue("allowedRegistrationEmails", (currentSettings.allowedRegistrationEmails || []).join("\n"));
  if (settingsForm.elements.registrationEnabled) {
    settingsForm.elements.registrationEnabled.checked = Boolean(currentSettings.registrationEnabled);
  }
}

function setSettingsValue(name, value) {
  const field = settingsForm?.elements[name];
  if (field) field.value = value ?? "";
}

function showLogin() {
  currentUser = null;
  csrfToken = "";
  loginForm.classList.remove("hidden");
  managerPanel.classList.add("hidden");
  logoutBtn.classList.add("hidden");
}

function showManager() {
  loginForm.classList.add("hidden");
  managerPanel.classList.remove("hidden");
  logoutBtn.classList.remove("hidden");
  const arcadeOnly = currentUser?.role === "admin";
  document.querySelectorAll("[data-admin-section]").forEach((item) => {
    item.classList.toggle("hidden", arcadeOnly && item.dataset.adminSection !== "arcadeForm");
  });
  if (arcadeOnly) {
    document.querySelectorAll("[data-admin-section-panel]").forEach((panel) => {
      panel.classList.toggle("admin-section-active", panel.dataset.adminSectionPanel === "arcadeForm");
    });
  }
  if (syncArcadesBtn) syncArcadesBtn.classList.toggle("hidden", arcadeOnly);
  const contributorOption = userForm?.querySelector('option[value="contributor"]');
  if (contributorOption) contributorOption.hidden = currentUser?.role !== "contributor";
}

async function loadManagerData() {
  await loadData();
  if (currentUser?.role !== "contributor") return;
  await loadUsers();
  await loadAnnouncements();
  await loadBasePoints();
  await loadSettings();
}

async function checkSession() {
  try {
    const session = await api("/api/session", { headers: {} });
    csrfToken = session.csrf;
    currentUser = session.user || null;
    if (!["admin", "contributor"].includes(currentUser?.role)) {
      throw new Error("admin_required");
    }
    showManager();
    await loadManagerData();
  } catch {
    showLogin();
  }
}

function selectedArcade() {
  return arcades.find((item) => item.id === selectedId);
}

function renderList() {
  listEl.innerHTML = arcades.map((item) => `
    <button class="admin-arcade-item ${item.id === selectedId ? "active" : ""}" type="button" data-id="${escapeHtml(item.id)}">
      <strong>${escapeHtml(item.name || "\u672a\u547d\u540d\u673a\u5385")}</strong>
      <span>${escapeHtml(item.district || "\u672a\u586b\u533a\u57df")} \u8def ${Number(item.machines || 0)} \u53f0</span>
    </button>
  `).join("") || `<p class="meta">\u8fd8\u6ca1\u6709\u673a\u5385\u3002</p>`;
}

function renderForm() {
  const item = selectedArcade();
  if (!item) {
    formEl.reset();
    saveMsg.textContent = text.chooseFirst;
    return;
  }
  saveMsg.textContent = "";
  setValue("name", item.name);
  setValue("kind", item.kind === "other" ? "other" : "arcade");
  setValue("district", item.district);
  setValue("address", item.address);
  setValue("lat", item.lat);
  setValue("lng", item.lng);
  setValue("distance", item.distance);
  setValue("machines", item.machines);
  setValue("status", item.status);
  setValue("price", item.price);
  setValue("hours", item.hours);
  setValue("tags", (item.tags || []).join(", "));
  setValue("note", item.note);
  pendingArcadeImage = null;
  renderArcadeImage(item.image || "");
  if (geoKeyword && !geoKeyword.value.trim()) {
    geoKeyword.value = [item.name, item.address].filter(Boolean).join(" ");
  }
}

function setValue(name, value) {
  const field = formEl.elements[name];
  if (field) field.value = value ?? "";
}

function setCoordinateValue(name, value) {
  const coordinate = Number(value);
  setValue(name, Number.isFinite(coordinate) ? coordinate.toFixed(6) : "");
}

function renderArcadeImage(image) {
  if (!arcadeImagePreview) return;
  arcadeImagePreview.innerHTML = image
    ? `<img src="${escapeHtml(image)}" alt="机厅图片预览">`
    : `<span>暂未添加图片</span>`;
}

function collectForm() {
  const form = new FormData(formEl);
  const coordinate = (name) => {
    const raw = String(form.get(name) ?? "").trim();
    if (!raw) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? Number(value.toFixed(6)) : null;
  };
  return {
    ...(selectedArcade() || {}),
    id: selectedId || `arcade-${Date.now()}`,
    name: String(form.get("name") || "").trim(),
    kind: form.get("kind") === "other" ? "other" : "arcade",
    district: String(form.get("district") || "").trim(),
    address: String(form.get("address") || "").trim(),
    lat: coordinate("lat"),
    lng: coordinate("lng"),
    distance: String(form.get("distance") || "").trim(),
    machines: Number(form.get("machines") || 0),
    status: String(form.get("status") || "").trim() || "\u5f85\u6838\u9a8c",
    price: String(form.get("price") || "").trim(),
    hours: String(form.get("hours") || "").trim(),
    tags: String(form.get("tags") || "").split(",").map((tag) => tag.trim()).filter(Boolean),
    note: String(form.get("note") || "").trim(),
    image: pendingArcadeImage === null ? String(selectedArcade()?.image || "") : pendingArcadeImage,
    updatedAt: new Date().toISOString()
  };
}

function bindAdminSectionNavigation() {
  const tabs = document.querySelectorAll("[data-admin-section]");
  const panels = document.querySelectorAll("[data-admin-section-panel]");
  const activate = (id) => {
    if (currentUser?.role === "admin" && id !== "arcadeForm") return;
    tabs.forEach((tab) => tab.classList.toggle("active", tab.dataset.adminSection === id));
    panels.forEach((panel) => panel.classList.toggle("admin-section-active", panel.dataset.adminSectionPanel === id));
  };
  tabs.forEach((tab) => tab.addEventListener("click", () => activate(tab.dataset.adminSection)));
  activate("arcadeForm");
}

bindAdminSectionNavigation();

function isMobileArcadeLayout() {
  return window.matchMedia("(max-width: 959px)").matches;
}

function placeArcadeFormPane() {
  if (!arcadeFormPaneEl || !arcadeWorkspaceEl) return;
  if (!isMobileArcadeLayout()) {
    if (arcadeFormPaneEl.parentElement !== arcadeWorkspaceEl) {
      arcadeWorkspaceEl.appendChild(arcadeFormPaneEl);
    }
    return;
  }
  const activeItem = listEl?.querySelector("[data-id].active");
  if (activeItem && arcadeFormPaneEl.previousElementSibling !== activeItem) {
    activeItem.insertAdjacentElement("afterend", arcadeFormPaneEl);
  }
}

function openMobileArcadeEditor() {
  if (!arcadeFormPaneEl) return;
  placeArcadeFormPane();
  arcadeFormPaneEl.classList.add("expanded");
  arcadeFormPaneEl.style.display = "block";
  if (isMobileArcadeLayout()) {
    arcadeFormPaneEl.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function closeMobileArcadeEditor() {
  if (!arcadeFormPaneEl) return;
  arcadeFormPaneEl.classList.remove("expanded");
  arcadeFormPaneEl.style.display = "";
}

document.addEventListener("admin:arcade-selected", openMobileArcadeEditor);
backToArcadeListBtn?.addEventListener("click", closeMobileArcadeEditor);
const arcadeLayoutBreakpoint = window.matchMedia("(max-width: 959px)");
if (arcadeLayoutBreakpoint.addEventListener) {
  arcadeLayoutBreakpoint.addEventListener("change", placeArcadeFormPane);
} else {
  arcadeLayoutBreakpoint.addListener(placeArcadeFormPane);
}

function updateCurrentFromForm() {
  if (!selectedId) return;
  const next = collectForm();
  arcades = arcades.map((item) => item.id === selectedId ? next : item);
  renderList();
  syncJsonFromState();
}

function addArcade() {
  const item = {
    id: `arcade-${Date.now()}`,
    name: "\u65b0\u673a\u5385",
    kind: "arcade",
    district: "\u5f85\u586b\u5199",
    address: "\u5f85\u586b\u5199",
    lat: 31.8536,
    lng: 117.2594,
    distance: "\u5f85\u586b\u5199",
    machines: 1,
    status: "\u5f85\u6838\u9a8c",
    price: "\u4ee5\u73b0\u573a\u4e3a\u51c6",
    hours: "\u4ee5\u73b0\u573a\u4e3a\u51c6",
    tags: ["\u5f85\u6838\u9a8c"],
    note: "",
    image: "",
    updatedAt: new Date().toISOString()
  };
  arcades = [...arcades, item];
  selectedId = item.id;
  renderList();
  renderForm();
  syncJsonFromState();
  document.dispatchEvent(new CustomEvent("admin:arcade-selected"));
}

async function saveAll() {
  updateCurrentFromForm();
  saveMsg.textContent = text.saving;
  const saved = await api("/api/arcades", {
    method: "PUT",
    body: JSON.stringify(arcades)
  });
  arcades = saved;
  renderList();
  renderForm();
  syncJsonFromState();
  saveMsg.textContent = text.saved;
}

function syncJsonFromState() {
  if (jsonEditor) jsonEditor.value = JSON.stringify(arcades, null, 2);
}

function applyJsonToState() {
  const parsed = JSON.parse(jsonEditor.value || "[]");
  if (!Array.isArray(parsed)) throw new Error("root_must_be_array");
  arcades = parsed;
  selectedId = arcades.some((item) => item.id === selectedId) ? selectedId : arcades[0]?.id || "";
  renderList();
  renderForm();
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

adminAuthForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  loginMsg.textContent = text.loggingIn;
  const form = new FormData(adminAuthForm);
  try {
    const result = await api("/api/login", {
      method: "POST",
      body: JSON.stringify({
        username: form.get("username"),
        password: form.get("password")
      })
    });
    csrfToken = result.csrf;
    currentUser = result.user || null;
    loginMsg.textContent = "";
    showManager();
    await loadManagerData();
  } catch (error) {
    loginMsg.textContent = humanizeApiError(error.message);
  }
});

geoSearchBtn?.addEventListener("click", () => {
  runGeoSearch();
});

geoKeyword?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  runGeoSearch();
});

geoResults?.addEventListener("click", (event) => {
  const button = event.target.closest("[data-lat]");
  if (!button) return;
  if (!formEl.elements.name.value.trim()) {
    setValue("name", button.dataset.name || "");
  }
  setValue("address", button.dataset.address || "");
  setValue("district", button.dataset.district || "");
  setCoordinateValue("lat", button.dataset.lat);
  setCoordinateValue("lng", button.dataset.lng);
  if (geoKeyword) geoKeyword.value = [button.dataset.name || "", button.dataset.address || ""].filter(Boolean).join(" ");
  setGeoMessage(text.searchApplied);
});

listEl.addEventListener("click", (event) => {
  const button = event.target.closest("[data-id]");
  if (!button) return;
  updateCurrentFromForm();
  selectedId = button.dataset.id;
  renderList();
  renderForm();
  document.dispatchEvent(new CustomEvent("admin:arcade-selected"));
});

formEl.addEventListener("submit", async (event) => {
  event.preventDefault();
  try {
    await saveAll();
  } catch (error) {
    saveMsg.textContent = `${text.requestFailed}：${humanizeApiError(error.message)}`;
  }
});

arcadeImageInput?.addEventListener("change", () => {
  const file = arcadeImageInput.files?.[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    arcadeImageInput.value = "";
    saveMsg.textContent = "图片不能超过 2MB";
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    pendingArcadeImage = String(reader.result || "");
    renderArcadeImage(pendingArcadeImage);
    saveMsg.textContent = "图片已载入，点击保存修改后生效";
  };
  reader.readAsDataURL(file);
});

removeArcadeImageBtn?.addEventListener("click", () => {
  pendingArcadeImage = "";
  if (arcadeImageInput) arcadeImageInput.value = "";
  renderArcadeImage("");
  saveMsg.textContent = "图片已移除，点击保存修改后生效";
});

document.querySelector("#addBtn").addEventListener("click", addArcade);

syncArcadesBtn?.addEventListener("click", async () => {
  if (!window.confirm("同步会新增机厅、关联明确的 MaiJ 编号，保留已保存的资料。未保存的编辑会被刷新，继续吗？")) return;
  syncArcadesBtn.disabled = true;
  syncArcadesBtn.textContent = "同步中…";
  try {
    const result = await api("/api/arcades/sync-names", { method: "POST", body: "{}" });
    arcades = result.arcades || arcades;
    selectedId = arcades.some((item) => item.id === selectedId) ? selectedId : arcades[0]?.id || "";
    renderList();
    renderForm();
    syncJsonFromState();
    const review = result.review?.length ? ` 已跳过待核对的名称：${result.review.join("、")}。` : "";
    saveMsg.textContent = `同步完成：新增 ${result.syncedCount || 0} 家，关联 ${result.linkedCount || 0} 家。${review}`;
  } catch (error) {
    saveMsg.textContent = humanizeApiError(error.message);
  } finally {
    syncArcadesBtn.disabled = false;
    syncArcadesBtn.textContent = "同步机厅数据";
  }
});

document.querySelector("#deleteBtn").addEventListener("click", () => {
  if (!selectedId || !confirm(text.deleteConfirm)) return;
  arcades = arcades.filter((item) => item.id !== selectedId);
  selectedId = arcades[0]?.id || "";
  renderList();
  renderForm();
  syncJsonFromState();
});

document.querySelector("#toggleJsonBtn").addEventListener("click", () => {
  jsonTools.classList.toggle("hidden");
  syncJsonFromState();
});

document.querySelector("#syncJsonBtn").addEventListener("click", () => {
  updateCurrentFromForm();
  saveMsg.textContent = text.jsonSynced;
});

document.querySelector("#applyJsonBtn").addEventListener("click", () => {
  try {
    applyJsonToState();
    saveMsg.textContent = text.jsonApplied;
  } catch (error) {
    saveMsg.textContent = `${text.badJson}${humanizeApiError(error.message)}`;
  }
});

userForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (userMsg) userMsg.textContent = "\u6b63\u5728\u521b\u5efa...";
  const form = new FormData(userForm);
  try {
    await api("/api/users", {
      method: "POST",
      body: JSON.stringify({
        username: form.get("username"),
        password: form.get("password"),
        email: form.get("email"),
        role: form.get("role")
      })
    });
    userForm.reset();
    if (userMsg) userMsg.textContent = "\u5df2\u521b\u5efa\u3002";
    await loadUsers();
  } catch (error) {
    if (userMsg) userMsg.textContent = humanizeApiError(error.message);
  }
});

settingsForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (settingsMsg) settingsMsg.textContent = "\u6b63\u5728\u4fdd\u5b58...";
  const form = new FormData(settingsForm);
  try {
    currentSettings = await api("/api/settings", {
      method: "PUT",
      body: JSON.stringify({
        baiduMapAk: form.get("baiduMapAk"),
        baiduRouteAk: form.get("baiduRouteAk"),
        baiduCoordType: form.get("baiduCoordType"),
        smtpHost: form.get("smtpHost"),
        smtpPort: form.get("smtpPort"),
        smtpSecure: Boolean(form.get("smtpSecure")),
        smtpUser: form.get("smtpUser"),
        smtpPass: form.get("smtpPass"),
        smtpFrom: form.get("smtpFrom"),
        imapHost: form.get("imapHost"),
        imapPort: form.get("imapPort"),
        imapUser: form.get("imapUser"),
        imapPass: form.get("imapPass"),
        allowedEmailDomains: form.get("allowedEmailDomains"),
        allowedRegistrationEmails: form.get("allowedRegistrationEmails"),
        registrationEnabled: Boolean(form.get("registrationEnabled"))
      })
    });
    renderSettings();
    if (settingsMsg) settingsMsg.textContent = "\u5df2\u4fdd\u5b58\u3002";
  } catch (error) {
    if (settingsMsg) settingsMsg.textContent = humanizeApiError(error.message);
  }
});

announcementForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(announcementForm);
  if (announcementMsg) announcementMsg.textContent = "正在发布…";
  try {
    await api("/api/announcements", {
      method: "POST",
      body: JSON.stringify({ title: form.get("title"), content: form.get("content") })
    });
    announcementForm.reset();
    if (announcementMsg) announcementMsg.textContent = "公告已发布。";
    await loadAnnouncements();
  } catch (error) {
    if (announcementMsg) announcementMsg.textContent = humanizeApiError(error.message);
  }
});

basePointForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(basePointForm);
  const next = {
    id: String(form.get("id") || "").trim().toLowerCase(),
    name: String(form.get("name") || "").trim(),
    lat: Number(form.get("lat")),
    lng: Number(form.get("lng")),
    isDefault: Boolean(form.get("isDefault"))
  };
  if (basePointMsg) basePointMsg.textContent = "正在保存…";
  try {
    const index = basePoints.findIndex((point) => point.id === next.id);
    if (index >= 0) basePoints[index] = next;
    else basePoints.push(next);
    if (next.isDefault) basePoints = basePoints.map((point) => ({ ...point, isDefault: point.id === next.id }));
    basePoints = await api("/api/base-points", { method: "PUT", body: JSON.stringify(basePoints) });
    resetBasePointForm();
    renderBasePoints();
    if (basePointMsg) basePointMsg.textContent = "基准点已保存。";
  } catch (error) {
    if (basePointMsg) basePointMsg.textContent = humanizeApiError(error.message);
  }
});

basePointList?.addEventListener("click", async (event) => {
  const edit = event.target.closest("[data-edit-base-point]");
  if (edit) {
    const point = basePoints.find((item) => item.id === edit.dataset.editBasePoint);
    if (!point) return;
    for (const name of ["id", "name", "lat", "lng"]) basePointForm.elements[name].value = point[name];
    basePointForm.elements.isDefault.checked = Boolean(point.isDefault);
    return;
  }
  const remove = event.target.closest("[data-delete-base-point]");
  if (!remove || !confirm("确定删除这个基准点吗？")) return;
  basePoints = basePoints.filter((point) => point.id !== remove.dataset.deleteBasePoint);
  try {
    basePoints = await api("/api/base-points", { method: "PUT", body: JSON.stringify(basePoints) });
    renderBasePoints();
    if (basePointMsg) basePointMsg.textContent = "基准点已删除。";
  } catch (error) {
    if (basePointMsg) basePointMsg.textContent = humanizeApiError(error.message);
    await loadBasePoints();
  }
});

userList?.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-delete-user]");
  if (!button) return;
  if (!confirm("\u786e\u5b9a\u5220\u9664\u8fd9\u4e2a\u8d26\u53f7\u5417\uff1f")) return;
  if (userMsg) userMsg.textContent = "\u6b63\u5728\u5220\u9664...";
  try {
    await api(`/api/users/${encodeURIComponent(button.dataset.deleteUser)}`, {
      method: "DELETE",
      body: "{}"
    });
    if (userMsg) userMsg.textContent = "\u5df2\u5220\u9664\u3002";
    await loadUsers();
  } catch (error) {
    if (userMsg) userMsg.textContent = humanizeApiError(error.message);
  }
});

logoutBtn.addEventListener("click", async () => {
  await api("/api/logout", { method: "POST", body: "{}" }).catch(() => {});
  location.reload();
});

loadConfig().finally(checkSession);
