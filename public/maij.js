// 人数页 + 趋势 + 公告，以及账户页挂载。
// 通过 window.MaijApp 与 app.js 共享状态与方法（运行时取值，故加载顺序无关）。
// 在 app.js 之前加载：先把钩子方法挂到 window.MaijApp，app.js 会以 Object.assign 合并保留它们。

window.MaijApp = window.MaijApp || {};

// ===== 人数页本地状态 =====
const people = {
  selectedName: "",          // 当前选中的机厅名（MaiJ 按 name 查询）
  place: null,               // 最近一次机厅数据 { name, cardCount, updateTime, maimaiCount, chunithmCount, announcements[] }
  message: "",               // 共享人数后的提示（含 5 分钟缓存说明）
  submitting: false
};
let pendingFocusName = "";   // 由详情页"更新人数"跳转时预选的机厅名
let trendChart = null;       // ECharts 实例
let accountHandle = null;    // createAccountApp 返回的 { refresh }
let accountMounted = false;

const $ = (sel) => document.querySelector(sel);
function esc(v) { return window.MaijApp.escapeHtml ? window.MaijApp.escapeHtml(v) : String(v ?? ""); }
function App() { return window.MaijApp; }

// ===== 暴露给 app.js 的钩子 =====
Object.assign(window.MaijApp, {
  init,
  renderPeople,
  renderAccount,
  focusArcade,
  onSelectArcade,
  refreshFavorites
});

// 启动钩子：app.js 在机厅数据就绪后调用
function init() {
  // 暂不需要预取；人数页在首次进入时按需加载
}

// 详情页点击"更新人数" → 预选该机厅并跳到人数页
function focusArcade(id) {
  const a = App().state?.arcades?.find((x) => x.id === id);
  if (a) {
    pendingFocusName = a.name;
    people.selectedName = a.name;
    if (App().state?.user && $("#peoplePanel")) renderPeople();
  }
}

// 机厅列表选中时同步（用于在进入人数页时预选）
function onSelectArcade(id) {
  const a = App().state?.arcades?.find((x) => x.id === id);
  if (a) pendingFocusName = a.name;
}

function refreshFavorites() {
  if (accountHandle?.refresh) accountHandle.refresh();
}

// ===== 人数页渲染 =====
function renderPeople() {
  const panel = $("#peoplePanel");
  if (!panel) return;
  disposeTrend();

  const user = App().state?.user;
  if (!user) {
    panel.innerHTML = `
      <div class="login-wall">
        <p>登录后可查看与共享机厅人数</p>
        <p class="muted">未登录用户不得查看人数（保护 API）</p>
      </div>`;
    return;
  }

  const arcades = (App().state?.arcades || []).filter((a) => Number(a.machines || 0) > 0);
  if (!arcades.length) {
    panel.innerHTML = `
      <div class="login-wall">
        <p>暂无可共享人数的机厅</p>
        <p class="muted">请在机厅数据中添加真实机厅后再使用。</p>
      </div>`;
    return;
  }

  if (!people.selectedName || !arcades.some((a) => a.name === people.selectedName)) {
    people.selectedName = pendingFocusName && arcades.some((a) => a.name === pendingFocusName)
      ? pendingFocusName
      : arcades[0].name;
  }
  pendingFocusName = "";

  panel.innerHTML = `
    <div class="people-picker">
      <label>选择机厅</label>
      <select id="peoplePicker">
        ${arcades.map((a) => `<option value="${esc(a.name)}" ${a.name === people.selectedName ? "selected" : ""}>${esc(a.name)}</option>`).join("")}
      </select>
    </div>
    <div id="peopleBody"></div>
  `;

  $("#peoplePicker").addEventListener("change", (e) => {
    people.selectedName = e.target.value;
    people.message = "";
    loadPlace();
  });

  loadPlace();
}

async function loadPlace() {
  const body = $("#peopleBody");
  if (!body) return;
  body.innerHTML = `<div class="loading-row"><span class="spinner"></span> 加载人数中…</div>`;
  disposeTrend();
  try {
    const res = await App().apiJson(`/api/maij/place?name=${encodeURIComponent(people.selectedName)}`, { headers: {} });
    people.place = res.place || null;
    people.message = "";
    renderPlaceBody(body);
    loadTrend();
  } catch (e) {
    body.innerHTML = `<div class="error-box">人数获取失败：${esc(e.message)}</div>`;
  }
}

function renderPlaceBody(body) {
  const p = people.place;
  if (!p) {
    body.innerHTML = `<div class="error-box">暂无该机厅的人数数据。</div>`;
    return;
  }
  const announces = Array.isArray(p.announcements) ? p.announcements : [];
  const noteClass = people.message && /缓存/.test(people.message) ? "share-note warn" : "share-note";
  body.innerHTML = `
    <div class="people-card">
      <h2>${esc(p.name)}</h2>
      <p class="people-meta">${p.updateTime ? "更新于 " + esc(formatTime(p.updateTime)) : "暂无更新时间"}</p>
      <div class="count-big">
        <strong>${esc(p.cardCount)}</strong><span>人</span>
      </div>
      <div class="count-breakdown">
        <div class="count-cell"><span>舞萌 maimai</span><strong>${esc(p.maimaiCount)}</strong></div>
        <div class="count-cell"><span>中二 chunithm</span><strong>${esc(p.chunithmCount)}</strong></div>
      </div>
      <div class="share-box">
        <div class="share-title">共享人数（每 5 分钟仅可更新一次）</div>
        <div class="expr-row">
          <input id="exprInput" placeholder="+2 / -1 / =5 / ++ / --" ${people.submitting ? "disabled" : ""}>
          <button type="button" id="exprSubmit" ${people.submitting ? "disabled" : ""}>提交</button>
        </div>
        <div class="expr-quick">
          ${["++", "--", "+1", "-1", "+2", "=0"].map((q) => `<button type="button" data-quick="${q}" ${people.submitting ? "disabled" : ""}>${q}</button>`).join("")}
        </div>
        ${people.message ? `<p class="${noteClass}">${esc(people.message)}</p>` : ""}
      </div>
    </div>

    ${announces.length ? `
      <div class="people-card">
        <h2>机厅公告</h2>
        <div class="announce-list">
          ${announces.map((a) => `
            <div class="announce-item">
              <p>${esc(a.content)}</p>
              <time>${a.expireTime ? "有效期至 " + esc(formatTime(a.expireTime)) : ""}</time>
            </div>
          `).join("")}
        </div>
      </div>` : ""}

    <div class="people-card">
      <div class="share-box" style="border-top:0;padding-top:0;margin-top:0">
        <div class="share-title">发布公告（登录用户可发布）</div>
        <div class="expr-row">
          <input id="announceInput" placeholder="如：人多排队，建议改日" maxlength="200">
          <button type="button" id="announceSubmit">发布</button>
        </div>
      </div>
    </div>

    <div class="people-card trend-section">
      <h3>人数趋势</h3>
      <div id="trendChart"></div>
    </div>
  `;

  $("#exprSubmit").addEventListener("click", () => shareCount($("#exprInput").value));
  $("#exprInput").addEventListener("keydown", (e) => { if (e.key === "Enter") shareCount($("#exprInput").value); });
  $("#announceSubmit").addEventListener("click", () => shareAnnouncement($("#announceInput").value));
  body.querySelectorAll("[data-quick]").forEach((btn) => {
    btn.addEventListener("click", () => shareCount(btn.dataset.quick));
  });
}

async function shareCount(expr) {
  if (people.submitting) return;
  const input = $("#exprInput");
  if (input) input.value = expr || "";
  people.submitting = true;
  people.message = "提交中…";
  const body = $("#peopleBody");
  if (body) renderPlaceBody(body);

  try {
    const res = await App().apiJson("/api/maij/place/count", {
      method: "POST",
      body: JSON.stringify({ name: people.selectedName, expression: expr })
    });
    people.place = res.place || people.place;
    people.message = res.cached
      ? (res.message || `该机厅 ${res.remaining || 0} 秒内已被更新，返回缓存人数`)
      : "人数已更新，感谢共享";
    syncCountToState(res.place);
    if (!res.cached) loadTrend();
  } catch (e) {
    people.message = "更新失败：" + (e.message || "未知错误");
  } finally {
    people.submitting = false;
    if (body) renderPlaceBody(body);
  }
}

async function shareAnnouncement(content) {
  const text = String(content || "").trim();
  if (!text) return;
  const btn = $("#announceSubmit");
  if (btn) { btn.disabled = true; btn.textContent = "发布中…"; }
  try {
    await App().apiJson("/api/maij/announcement", {
      method: "POST",
      body: JSON.stringify({ name: people.selectedName, content: text })
    });
    await loadPlace();
  } catch (e) {
    people.message = "公告发布失败：" + (e.message || "未知错误");
    const body = $("#peopleBody");
    if (body) renderPlaceBody(body);
  } finally {
    if (btn && document.body.contains(btn)) { btn.disabled = false; btn.textContent = "发布"; }
  }
}

// 同步人数到全局 state，刷新机厅列表色块
function syncCountToState(place) {
  if (!place) return;
  const arcade = App().state?.arcades?.find((a) => a.name === place.name);
  if (arcade) {
    App().state.counts.set(arcade.id, { cardCount: place.cardCount, updateTime: place.updateTime, cached: false });
    if (typeof App().renderArcadeRows === "function") App().renderArcadeRows();
  }
}

// ===== 趋势 ECharts =====
async function loadTrend() {
  const el = $("#trendChart");
  if (!el || !window.echarts) return;
  try {
    const res = await App().apiJson(`/api/maij/stats?name=${encodeURIComponent(people.selectedName)}`, { headers: {} });
    renderTrend(el, res.data || []);
  } catch {
    renderTrend(el, []);
  }
}

function renderTrend(el, data) {
  if (trendChart) { trendChart.dispose(); trendChart = null; }
  trendChart = window.echarts.init(el);
  const times = data.map((d) => formatTime(d.time) || d.time || "");
  const counts = data.map((d) => Number(d.cnt || 0));
  trendChart.setOption({
    grid: { left: 36, right: 16, top: 18, bottom: 28 },
    tooltip: { trigger: "axis" },
    xAxis: { type: "category", data: times, axisLabel: { fontSize: 10, color: "#8593a6" }, axisLine: { lineStyle: { color: "#d2dae4" } } },
    yAxis: { type: "value", axisLabel: { fontSize: 10, color: "#8593a6" }, splitLine: { lineStyle: { color: "#e0e6ee" } } },
    series: [{
      type: "line",
      smooth: true,
      symbol: "circle",
      symbolSize: 5,
      data: counts,
      itemStyle: { color: "#6b8cae" },
      lineStyle: { color: "#6b8cae", width: 2 },
      areaStyle: { color: "rgba(107,140,174,0.10)" }
    }]
  });
}

function disposeTrend() {
  if (trendChart) { trendChart.dispose(); trendChart = null; }
}

// ===== 账户页挂载 =====
function renderAccount() {
  if (!accountMounted) {
    accountMounted = true;
    const root = $("#accountMount");
    if (root && typeof window.createAccountApp === "function") {
      accountHandle = window.createAccountApp(root, {}) || null;
    }
  } else if (accountHandle?.refresh) {
    accountHandle.refresh();
  }
}

// ===== 工具 =====
function formatTime(value) {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

// 视口尺寸变化时重绘趋势图
window.addEventListener("resize", () => { if (trendChart) trendChart.resize(); });
