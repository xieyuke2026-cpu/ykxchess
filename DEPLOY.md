# 部署到 Cloudflare（带后端）

ykx-chess 的后端跑在 Cloudflare Pages Functions 上，账号与数据存在 D1 数据库里。
全部使用免费档：Pages 托管网页、Functions 跑接口、D1 存数据。
部署完成后地址形如 `https://ykx-chess.pages.dev`，账号页会自动走云端；
GitHub Pages 镜像和单文件版连不上后端时自动回退本地账号，不受影响。

## 第一步：建 Pages 项目

1. 打开 Cloudflare 控制台，左侧点「计算」→「Workers 和 Pages」。
2. 点「创建」→ 在方法卡片下方找小字链接「继续前往 Pages」（不要走默认的 Worker 流程）。
3. 选「连接 Git」，授权后选择仓库 `xieyuke2026-cpu/ykxchess`。
4. 项目名称填 `ykx-chess`（决定地址 `ykx-chess.pages.dev`，前端接口地址按这个写的）。
5. 框架预设选「无」，构建命令留空，构建输出目录留空（根目录）。
6. 点「保存并部署」，等第一次部署完成。

## 第二步：建 D1 数据库

1. 左侧「存储和数据库」→「D1」→「创建数据库」。
2. 名称填 `ykx-chess`，创建。

## 第三步：绑定数据库到 Pages 项目

1. 回到「Workers 和 Pages」→ 点 `ykx-chess` 项目 → 顶部「设置」。
2. 往下找「绑定」→「添加」→ 选「D1 数据库」。
3. 变量名填 `DB`（必须大写、必须叫这个），数据库选刚建的 `ykx-chess`，保存。
4. 绑定后需要重新部署一次才生效：「部署」页签里对最新部署点「重试部署」，
   或者随便往仓库推一个提交触发自动部署。

## 第四步：建表

打开 D1 的 `ykx-chess` 数据库 →「控制台」页签。
**控制台一次只执行一条语句**，把下面四条逐条粘贴、逐条执行：

```sql
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, username_lower TEXT NOT NULL UNIQUE, nickname TEXT NOT NULL, salt TEXT NOT NULL, pass_hash TEXT NOT NULL, iterations INTEGER NOT NULL, role TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL);
```

```sql
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
```

```sql
CREATE TABLE IF NOT EXISTS user_data (user_id INTEGER PRIMARY KEY REFERENCES users(id), data TEXT NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL);
```

```sql
CREATE TABLE IF NOT EXISTS login_guard (username_lower TEXT PRIMARY KEY, fails INTEGER NOT NULL, locked_until INTEGER NOT NULL);
```

## 第五步：验证

浏览器打开 `https://ykx-chess.pages.dev/api/health`，应看到：

```json
{"ok":true,"service":"ykx-chess","db":true}
```

然后打开 `https://ykx-chess.pages.dev`，进账号页注册一个账号：
提示应为「云端账号」，注册后下棋、改设置都会自动同步；
换一台设备（或无痕窗口）登录同一账号，战绩和对局库应该都在。

## 接口一览

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/api/health` | 健康检查，前端据此判断后端是否可用 |
| POST | `/api/auth/register` | 注册（用户名 + 密码 ≥6 位 + 可选昵称） |
| POST | `/api/auth/login` | 登录，返回会话 token 与云端数据 |
| POST | `/api/auth/logout` | 登出，吊销当前会话 |
| GET | `/api/me` | 当前账号 + 云端数据 |
| PUT | `/api/data` | 保存数据（带版本号乐观锁，冲突返回 409 与云端副本） |

安全说明：密码用 PBKDF2-SHA256（10 万轮）加随机盐存储，明文不落库；
会话 token 只以 SHA-256 哈希存库，30 天过期；同一账号连续登录失败 5 次锁定 10 分钟。
忘记密码没有找回通道（没有绑邮箱/手机），请记牢密码。

## 本地开发后端

需要 Node.js ≥ 18。本地用 wrangler 跑 Pages + 本地 D1：

```bash
npx wrangler pages dev . --d1 DB
# 另开终端建本地表：
npx wrangler d1 execute ykx-chess --local --file=db/schema.sql
```

然后打开 wrangler 给出的本地地址，账号页会自动连同源 `/api`。
