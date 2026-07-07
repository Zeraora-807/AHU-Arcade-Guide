# How to Maimai in AHU (Longhe)

安大龙河校区周边舞萌机厅地图。项目包含机厅列表、地图定位、路线查询、评论、邮箱验证码注册、账户系统和后台管理。

## 功能

- 桌面端：左侧机厅列表，右侧地图和详情。
- 手机端：底部导航，适合移动端查看地图、机厅、路线和用户中心。
- 地图：百度 JS API；
- 路线：百度 Web API。
- 账户：`user`、`admin`、`contributor` 三类权限。
- 评论：登录用户可评论，预留 AI 审核接口。
- 后台：管理员可管理机厅、用户和评论；contributor 还可维护全局配置。
- 安全：HTTP-only Cookie、CSRF、防暴力请求、密码哈希、IP 频率限制。

## 快速开始

需要 Node.js 18 或更新版本。

```bash
npm install
cp .env.example .env
npm start
```

默认地址：

- 前台：`http://localhost:4080/`
- 后台：`http://localhost:4080/admin.html`

## 首次管理员

当前版本会创建一个初始 contributor 账户，用户名为 `Genarch`。首次启动前必须在 `.env` 里设置：

```bash
OWNER_BOOTSTRAP_PASSWORD=replace-with-a-strong-one-time-password
```

要求至少 12 位。首次登录成功并确认账户可用后，建议从 `.env` 中删除或清空 `OWNER_BOOTSTRAP_PASSWORD`，避免之后被重复用于密码迁移。

## 环境变量

推荐复制 `.env.example` 后再填写自己的值。

```bash
HOST=0.0.0.0
PORT=4080
SESSION_SECRET=replace-with-a-long-random-secret
OWNER_BOOTSTRAP_PASSWORD=replace-with-a-strong-one-time-password
PASSWORD_ITERATIONS=600000
BAIDU_MAP_AK=your_baidu_js_api_ak
BAIDU_ROUTE_AK=your_baidu_web_api_ak
BAIDU_COORD_TYPE=wgs84
```

邮箱验证码默认按 Outlook / Microsoft 365 SMTP 配置：

```bash
SMTP_HOST=smtp.office365.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your@outlook.com
SMTP_PASS=your_smtp_or_app_password
SMTP_FROM=your@outlook.com
```

也可以在 contributor 后台维护部分运行配置。环境变量优先级高于后台写入的 `data/local-config.json`。

## Docker 部署

```bash
docker build -t maimai .
docker run -d \
  --name maimai \
  --restart unless-stopped \
  -p 4080:4080 \
  --env-file .env \
  -v /opt/maimai/data:/app/data \
  maimai
```

注意。如果和 Nginx Proxy Manager 在同一个 Docker 网络中，可以改用容器名反代：

- Forward Hostname / IP：`maimai`
- Forward Port：`4080`
- Scheme：`http`

## 数据文件

`data/arcades.json` 可以随项目发布，里面是机厅基础数据。下面这些是运行时私有数据，不要发给别人，也不要提交到公开仓库：

- `data/local-config.json`
- `data/routes.json`
- `data/users.json`
- `data/comments.json`
- `data/audit-log.json`
- `.env`
- `*.log`

项目已在 `.gitignore` 和 `.dockerignore` 中排除了这些文件。

## 机厅数据

机厅存储在 `data/arcades.json`。后台管理系统会记录机厅修改者和修改时间。

常见字段包括：

- `id`：唯一 ID
- `name`：机厅名称
- `address`：地址
- `lat` / `lng`：经纬度
- `machines`：机台数量或说明
- `notes`：备注

## 上线建议

- `SESSION_SECRET` 使用随机长字符串。
- 百度 AK 按来源限制域名或服务端 IP。
- 生产环境使用 HTTPS。
- 反代时保留真实客户端 IP，例如 `X-Forwarded-For` / `X-Real-IP`。
- 定期备份 `data/`，但不要把备份公开。

## 许可证

AGPL-3.0
