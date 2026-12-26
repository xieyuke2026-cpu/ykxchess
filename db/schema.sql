-- ykx-chess D1 表结构
-- 注意：Cloudflare D1 控制台一次只执行一条语句，部署时请逐条粘贴执行（见 DEPLOY.md）。
-- 本地开发可用：npx wrangler d1 execute ykx-chess --local --file=db/schema.sql

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL,
  salt TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  banned INTEGER NOT NULL DEFAULT 0,
  ban_reason TEXT,
  permissions TEXT,
  room_daily_limit INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_data (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  data TEXT NOT NULL,
  version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_guard (
  username_lower TEXT PRIMARY KEY,
  fails INTEGER NOT NULL,
  locked_until INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  white_id INTEGER REFERENCES users(id),
  black_id INTEGER REFERENCES users(id),
  white_name TEXT,
  black_name TEXT,
  fen TEXT NOT NULL,
  moves TEXT NOT NULL DEFAULT '[]',
  turn TEXT NOT NULL DEFAULT 'white',
  status TEXT NOT NULL DEFAULT 'waiting',
  result TEXT,
  reason TEXT,
  draw_offer_by INTEGER,
  time_minutes INTEGER NOT NULL DEFAULT 0,
  white_ms INTEGER NOT NULL DEFAULT 0,
  black_ms INTEGER NOT NULL DEFAULT 0,
  last_move_at INTEGER NOT NULL,
  rematch_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id)
);
