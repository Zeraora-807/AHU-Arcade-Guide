# AHU Arcade Guide

安徽大学周边机厅地图，支持路线、人数查询、评论、邮箱注册和后台管理。Node.js 原生实现，默认使用 SQLite。

## 运行

需要 Node.js 22.13+，无需安装依赖。

```sh
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

将生成值填入 `.env` 的 `SESSION_SECRET`，自行设置至少 12 位的 `OWNER_BOOTSTRAP_PASSWORD`，再执行：

```sh
npm start
```

访问 `http://localhost:8080`，后台为 `/admin.html`。初始管理员由 `OWNER_USERNAME` 指定，默认 `admin`；创建后清空初始化密码，保留用户名配置。

## 配置与部署

- 百度地图、路线、MaiJ Token 和群号、SMTP 均在 `.env` 填写；不配置时对应功能不可用。注册使用 QQ 邮箱，SMTP 密码填写邮箱授权码。
- 机厅初始为空，可在后台添加或同步；运行数据保存在 `data/`。旧 JSON 数据首次启动时自动备份并迁移到 SQLite。
- Docker：`docker compose up -d --build`，默认仅监听本机 8080 端口。公网部署请配置 HTTPS 反向代理，并设置 `HTTPS_ONLY=true`、`TRUST_PROXY=true`。
- 检查：`npm run check`；存储状态：`npm run storage:status`。

仓库不包含生产配置、用户、评论、日志、数据库或备份。请勿提交 `.env` 和运行数据。

许可证：[AGPL-3.0](LICENSE)。
