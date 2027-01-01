-- ykx-chess D1 表结构
-- 注意：Cloudflare D1 控制台一次只执行一条语句，部署时请逐条粘贴执行（见 DEPLOY.md）。
-- 本地开发可用：npx wrangler d1 execute ykx-chess --local --file=db/schema.sql

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uid TEXT UNIQUE,
  show_online INTEGER NOT NULL DEFAULT 1,
  member_until INTEGER,
  username TEXT NOT NULL,
  username_lower TEXT NOT NULL UNIQUE,
  nickname TEXT NOT NULL,
  salt TEXT NOT NULL,
  pass_hash TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  banned INTEGER NOT NULL DEFAULT 0,
  ban_reason TEXT,
  ban_until INTEGER,
  permissions TEXT,
  room_daily_limit INTEGER,
  elo INTEGER NOT NULL DEFAULT 1200,
  online_games INTEGER NOT NULL DEFAULT 0,
  online_wins INTEGER NOT NULL DEFAULT 0,
  online_draws INTEGER NOT NULL DEFAULT 0,
  online_losses INTEGER NOT NULL DEFAULT 0,
  member INTEGER NOT NULL DEFAULT 0,
  member_since INTEGER,
  member_application TEXT,
  chat_muted INTEGER NOT NULL DEFAULT 0, chat_muted_until INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER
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
  created_by INTEGER REFERENCES users(id),
  is_public INTEGER NOT NULL DEFAULT 1,
  elo_applied INTEGER NOT NULL DEFAULT 0,
  is_matchmaking INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_code TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  nickname TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  member INTEGER NOT NULL DEFAULT 0,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ip_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ip TEXT NOT NULL,
  action TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS room_creations (
  user_id INTEGER NOT NULL,
  day INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT,
  action TEXT,
  target TEXT,
  detail TEXT,
  created_at INTEGER
);

CREATE TABLE IF NOT EXISTS friends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  friend_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, friend_id)
);

CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL,
  target_id INTEGER NOT NULL,
  reason TEXT NOT NULL,
  context TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
-- users.uid: 6-digit unique public UID (ALTER TABLE users ADD COLUMN uid TEXT; CREATE UNIQUE INDEX idx_users_uid ON users(uid);)
-- users.show_online INTEGER DEFAULT 1; dms(id,from_id,to_id,body,is_read,created_at)
-- users.member_until INTEGER (null = permanent member)
-- announcements(id,kind,title,body,created_at); elo_history(id,user_id,elo,created_at)
-- nnue_usage(user_id,day,count) UNIQUE(user_id,day): NNUE daily quota (Beijing day)

-- 信誉度 / 异常检测（后端也会懒建）
ALTER TABLE users ADD COLUMN credit INTEGER NOT NULL DEFAULT 100;
ALTER TABLE users ADD COLUMN credit_penalty_level INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN credit_recovered_day TEXT;
ALTER TABLE users ADD COLUMN register_ip TEXT;
CREATE TABLE IF NOT EXISTS credit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, delta INTEGER NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_credit_log_user ON credit_log (user_id, created_at);
CREATE TABLE IF NOT EXISTS moderation_flags (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL, deduct INTEGER NOT NULL DEFAULT 5, status TEXT NOT NULL DEFAULT 'pending', dedupe_key TEXT UNIQUE, created_at INTEGER NOT NULL, resolved_at INTEGER, room_code TEXT, ai_review TEXT, ai_review_at INTEGER);
-- settings.ai_review_config: admin AI review provider config (developer-only, key never returned in plaintext)
ALTER TABLE reports ADD COLUMN ai_review TEXT;
ALTER TABLE reports ADD COLUMN ai_review_at INTEGER;

CREATE TABLE IF NOT EXISTS dms (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, body TEXT NOT NULL, is_read INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS announcements (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', image_url TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS elo_history (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, elo INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_elo_history_user_time ON elo_history(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_ip_events_lookup ON ip_events(ip, action, created_at);
CREATE INDEX IF NOT EXISTS idx_dms_pair_time ON dms(from_id, to_id, created_at);

-- users.recovery_hash TEXT (SHA-256 of one-time recovery code; backend lazy-adds)
ALTER TABLE users ADD COLUMN recovery_hash TEXT;

-- user_puzzle_done(user_id, puzzle_idx, created_at): puzzle completion time (backend lazy-adds created_at)
