function createAccountApp(root, options = {}) {
  const state = { csrf: "", user: null, comments: [], favorites: [], stats: null, config: {}, message: "" };

  const text = {
    login: "\u767b\u5f55",
    register: "\u90ae\u7bb1\u9a8c\u8bc1\u6ce8\u518c",
    profile: "\u4e2a\u4eba\u4fe1\u606f",
    comments: "\u6211\u7684\u8bc4\u8bba",
    favorites: "\u6211\u7684\u6536\u85cf",
    stats: "\u7edf\u8ba1\u6570\u636e"
  };

  let activeTab = "login";

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\"": "&quot;",
      "'": "&#039;"
    })[char]);
  }

  async function api(path, options = {}) {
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
    if (!response.ok) throw new Error(data.error || "\u8bf7\u6c42\u5931\u8d25");
    return data;
  }

  async function refresh() {
    state.config = await api("/api/config", { headers: {} }).catch(() => ({}));
    try {
      const session = await api("/api/session", { headers: {} });
      state.csrf = session.csrf || "";
      state.user = session.user || null;
      state.comments = await api("/api/me/comments", { headers: {} }).catch(() => []);
      state.favorites = await api("/api/favorites", { headers: {} }).catch(() => []);
      state.stats = await api("/api/me/stats", { headers: {} }).catch(() => null);
    } catch {
      state.csrf = "";
      state.user = null;
      state.comments = [];
      state.favorites = [];
      state.stats = null;
    }
    render();
  }

  function render() {
    const tab = activeTab || (state.user ? "login" : "login");
    root.innerHTML = `
      <div class="account-shell">
        <div class="account-tabs">
          <button class="tab ${tab === "login" ? "active" : ""}" type="button" data-account-tab="login">${state.user ? text.profile : text.login}</button>
          <button class="tab ${tab === "register" ? "active" : ""}" type="button" data-account-tab="register">${text.register}</button>
          <button class="tab ${tab === "comments" ? "active" : ""}" type="button" data-account-tab="comments">${text.comments}</button>
          <button class="tab ${tab === "favorites" ? "active" : ""}" type="button" data-account-tab="favorites">${text.favorites}</button>
          <button class="tab ${tab === "stats" ? "active" : ""}" type="button" data-account-tab="stats">${text.stats}</button>
        </div>
        <p class="form-message">${escapeHtml(state.message)}</p>
        <section class="account-pane" data-pane="login">${state.user ? profileHtml() : loginHtml()}</section>
        <section class="account-pane ${tab === "register" ? "" : "hidden"}" data-pane="register">${registerHtml()}</section>
        <section class="account-pane ${tab === "comments" ? "" : "hidden"}" data-pane="comments">${commentsHtml()}</section>
        <section class="account-pane ${tab === "favorites" ? "" : "hidden"}" data-pane="favorites">${favoritesHtml()}</section>
        <section class="account-pane ${tab === "stats" ? "" : "hidden"}" data-pane="stats">${statsHtml()}</section>
      </div>
    `;
  }

  function loginHtml() {
    return `
      <form class="account-form" data-login-form>
        <label><span>\u8d26\u53f7</span><input name="username" autocomplete="username" required></label>
        <label><span>\u5bc6\u7801</span><input name="password" type="password" autocomplete="current-password" required></label>
        <button type="submit">${text.login}</button>
      </form>
    `;
  }

  function registerHtml() {
    const disabled = state.config?.registration?.enabled === false;
    return `
      <form class="account-form" data-register-form>
        <label><span>\u65b0\u8d26\u53f7</span><input name="username" autocomplete="username" ${disabled ? "disabled" : ""} required></label>
        <label><span>\u90ae\u7bb1</span><input name="email" type="email" autocomplete="email" placeholder="name@outlook.com" ${disabled ? "disabled" : ""} required></label>
        <label><span>\u5bc6\u7801</span><input name="password" type="password" autocomplete="new-password" ${disabled ? "disabled" : ""} required></label>
        <div class="code-row">
          <input name="code" inputmode="numeric" maxlength="6" placeholder="\u9a8c\u8bc1\u7801" ${disabled ? "disabled" : ""}>
          <button type="button" data-send-code ${disabled ? "disabled" : ""}>\u53d1\u9001\u9a8c\u8bc1\u7801</button>
        </div>
        <button type="submit" ${disabled ? "disabled" : ""}>\u7ed1\u5b9a\u5e76\u6ce8\u518c</button>
      </form>
    `;
  }

  function profileHtml() {
    return `
      <div class="profile-card">
        <img src="${escapeHtml(state.user.avatar || "/logo.png")}" alt="">
        <div>
          <h2>${escapeHtml(state.user.username)}</h2>
          <p>${escapeHtml(state.user.role)} ${state.user.email ? "/ " + escapeHtml(state.user.email) : ""}</p>
        </div>
      </div>
      <form class="account-form" data-avatar-form>
        <label><span>\u5934\u50cf URL</span><input name="avatar" value="${escapeHtml(state.user.avatar || "/logo.png")}"></label>
        <button type="submit">\u66f4\u65b0\u5934\u50cf</button>
      </form>
      <button class="ghost-button" type="button" data-logout>\u9000\u51fa\u767b\u5f55</button>
    `;
  }

  function commentsHtml() {
    if (!state.user) return `<p class="comment-login-note">\u767b\u5f55\u540e\u53ef\u67e5\u770b\u4f60\u7684\u8bc4\u8bba\u3002</p>`;
    return state.comments.length ? `
      <div class="my-comment-list">
        ${state.comments.map((item) => `
          <article class="comment-item">
            <div><strong>${escapeHtml(item.arcadeName)}</strong><span>${"\u2605".repeat(Number(item.rating || 5))}</span></div>
            <p>${escapeHtml(item.content)}</p>
            <time>${escapeHtml(new Date(item.createdAt).toLocaleString("zh-CN", { hour12: false }))}</time>
          </article>
        `).join("")}
      </div>
    ` : `<p class="my-empty">\u8fd8\u6ca1\u6709\u8bc4\u8bba\u3002</p>`;
  }

  function favoritesHtml() {
    if (!state.user) return `<p class="comment-login-note">\u767b\u5f55\u540e\u53ef\u67e5\u770b\u4f60\u7684\u6536\u85cf\u3002</p>`;
    return state.favorites.length ? `
      <div class="my-list">
        ${state.favorites.map((item) => `
          <article class="my-item">
            <div class="mi-head">
              <strong>${escapeHtml(item.arcadeName)}</strong>
              <button class="fav-remove" type="button" data-fav-remove="${escapeHtml(item.arcadeId)}">\u53d6\u6d88\u6536\u85cf</button>
            </div>
            <time>${escapeHtml(new Date(item.createdAt).toLocaleString("zh-CN", { hour12: false }))}</time>
          </article>
        `).join("")}
      </div>
    ` : `<p class="my-empty">\u8fd8\u6ca1\u6709\u6536\u85cf\u7684\u673a\u5385\u3002</p>`;
  }

  function statsHtml() {
    if (!state.user) return `<p class="comment-login-note">\u767b\u5f55\u540e\u53ef\u67e5\u770b\u7edf\u8ba1\u6570\u636e\u3002</p>`;
    const s = state.stats || {};
    return `
      <div class="stat-grid">
        <div class="stat-cell"><strong>${escapeHtml(s.favorites ?? 0)}</strong><span>\u6536\u85cf\u673a\u5385</span></div>
        <div class="stat-cell"><strong>${escapeHtml(s.comments ?? 0)}</strong><span>\u53d1\u8868\u8bc4\u8bba</span></div>
        <div class="stat-cell"><strong>${escapeHtml(s.memberDays ?? 0)}</strong><span>\u6ce8\u518c\u5929\u6570</span></div>
      </div>
      <div class="profile-card">
        <div>
          <h2>${escapeHtml(s.username || state.user.username)}</h2>
          <p>\u8eab\u4efd\uff1a${escapeHtml(s.role || state.user.role)}</p>
        </div>
      </div>
    `;
  }

  root.addEventListener("click", async (event) => {
    const tab = event.target.closest("[data-account-tab]");
    if (tab) {
      activeTab = tab.dataset.accountTab;
      root.querySelectorAll("[data-account-tab]").forEach((button) => button.classList.toggle("active", button === tab));
      root.querySelectorAll("[data-pane]").forEach((pane) => pane.classList.toggle("hidden", pane.dataset.pane !== activeTab));
      return;
    }
    const favRemove = event.target.closest("[data-fav-remove]");
    if (favRemove) {
      const arcadeId = favRemove.dataset.favRemove;
      favRemove.disabled = true;
      try {
        await api(`/api/favorites?arcadeId=${encodeURIComponent(arcadeId)}`, { method: "DELETE", body: "{}" });
        state.favorites = state.favorites.filter((f) => f.arcadeId !== arcadeId);
        render();
        if (window.MaijApp?.refreshFavorites) window.MaijApp.refreshFavorites();
      } catch (error) {
        state.message = error.message;
        render();
      }
      return;
    }
    if (event.target.closest("[data-send-code]")) {
      const form = root.querySelector("[data-register-form]");
      const email = form?.elements.email?.value || "";
      state.message = "\u6b63\u5728\u53d1\u9001\u9a8c\u8bc1\u7801...";
      render();
      try {
        await api("/api/register-code", { method: "POST", body: JSON.stringify({ email }) });
        state.message = "\u9a8c\u8bc1\u7801\u5df2\u53d1\u9001\u3002";
      } catch (error) {
        state.message = error.message;
      }
      render();
      return;
    }
    if (event.target.closest("[data-logout]")) {
      await api("/api/logout", { method: "POST", body: "{}" }).catch(() => {});
      state.user = null;
      state.csrf = "";
      state.message = "";
      activeTab = "login";
      await refresh();
      if (window.MaijApp?.reloadSession) window.MaijApp.reloadSession();
    }
  });

  root.addEventListener("submit", async (event) => {
    const login = event.target.closest("[data-login-form]");
    const register = event.target.closest("[data-register-form]");
    const avatar = event.target.closest("[data-avatar-form]");
    if (!login && !register && !avatar) return;
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      if (login) {
        const result = await api("/api/login", { method: "POST", body: JSON.stringify({ username: form.get("username"), password: form.get("password") }) });
        state.csrf = result.csrf || "";
        state.user = result.user || null;
      } else if (register) {
        const result = await api("/api/register", { method: "POST", body: JSON.stringify({ username: form.get("username"), email: form.get("email"), password: form.get("password"), code: form.get("code") }) });
        state.csrf = result.csrf || "";
        state.user = result.user || null;
      } else if (avatar) {
        state.user = await api("/api/me", { method: "PUT", body: JSON.stringify({ avatar: form.get("avatar") }) });
      }
      state.message = "\u5df2\u66f4\u65b0\u3002";
      await refresh();
      if (window.MaijApp?.reloadSession) window.MaijApp.reloadSession();
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  refresh();
  return { refresh };
}

window.createAccountApp = createAccountApp;

const standaloneRoot = document.querySelector("#accountApp");
if (standaloneRoot) createAccountApp(standaloneRoot);
