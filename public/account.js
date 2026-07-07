function createAccountApp(root, options = {}) {
  const state = { csrf: "", user: null, comments: [], config: {}, message: "" };

  const text = {
    login: "\u767b\u5f55",
    register: "\u90ae\u7bb1\u9a8c\u8bc1\u6ce8\u518c",
    profile: "\u4e2a\u4eba\u4fe1\u606f",
    comments: "\u6211\u7684\u8bc4\u8bba"
  };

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
    } catch {
      state.csrf = "";
      state.user = null;
      state.comments = [];
    }
    render();
  }

  function render() {
    root.innerHTML = `
      <div class="account-tabs">
        <button class="tab active" type="button" data-account-tab="login">${state.user ? text.profile : text.login}</button>
        <button class="tab" type="button" data-account-tab="register">${text.register}</button>
        <button class="tab" type="button" data-account-tab="comments">${text.comments}</button>
      </div>
      <p class="form-message">${escapeHtml(state.message)}</p>
      <section class="account-pane" data-pane="login">${state.user ? profileHtml() : loginHtml()}</section>
      <section class="account-pane hidden" data-pane="register">${registerHtml()}</section>
      <section class="account-pane hidden" data-pane="comments">${commentsHtml()}</section>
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
    ` : `<p class="meta">\u8fd8\u6ca1\u6709\u8bc4\u8bba\u3002</p>`;
  }

  root.addEventListener("click", async (event) => {
    const tab = event.target.closest("[data-account-tab]");
    if (tab) {
      root.querySelectorAll("[data-account-tab]").forEach((button) => button.classList.toggle("active", button === tab));
      root.querySelectorAll("[data-pane]").forEach((pane) => pane.classList.toggle("hidden", pane.dataset.pane !== tab.dataset.accountTab));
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
      await refresh();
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
    } catch (error) {
      state.message = error.message;
      render();
    }
  });

  refresh();
}

const standaloneRoot = document.querySelector("#accountApp");
if (standaloneRoot) createAccountApp(standaloneRoot);
