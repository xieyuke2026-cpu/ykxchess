// 后端接口测试：用内存版假 D1 直接调用 Pages Functions 的 onRequest。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequest } from "../functions/api/[[path]].js";

/** 只实现接口用到的 SQL 形状的假 D1 */
function fakeDb() {
  const users = [];
  const sessions = new Map();
  const data = new Map();
  const guard = new Map();
  const rooms = [];
  const messages = [];
  const notifications = [];
  const ipEvents = [];
  const roomCreations = new Map();
  const settings = new Map();
  const nnueUsage = new Map();
  const creditLog = [];
  const activityProgress = new Map();
  const puzzleDone = new Set();
  const flags = [];
  const reports = [];
  const dms = [];
  let nextFlagId = 1;
  let nextReportId = 1;
  let nextNotifId = 1;
  let nextMsgId = 1;
  let nextId = 1;
  let nextRoomId = 1;

  function prepare(sql) {
    let args = [];
    const stmt = {
      bind(...a) {
        args = a;
        return stmt;
      },
      async first() {
        if (sql.includes("AS data_rows")) {
          return {
            users: users.length,
            sessions: sessions.size,
            rooms: rooms.length,
            active_rooms: rooms.filter((r) => r.status === "active").length,
            waiting_rooms: rooms.filter((r) => r.status === "waiting").length,
            data_rows: data.size,
          };
        }
        if (sql.includes("FROM users WHERE uid")) {
          return users.find((u) => u.uid === args[0]) || null;
        }
        if (sql.includes("FROM users WHERE username_lower")) {
          return users.find((u) => u.username_lower === args[0]) || null;
        }
        if (sql.includes("FROM sessions s JOIN users u")) {
          const s = sessions.get(args[0]);
          if (!s) return null;
          const u = users.find((x) => x.id === s.user_id);
          return { ...u, expires_at: s.expires_at };
        }
        if (sql.includes("FROM user_data")) {
          return data.get(args[0]) || null;
        }
        if (sql.includes("FROM login_guard")) {
          return guard.get(args[0]) || null;
        }
        if (sql.includes("SELECT salt, pass_hash, iterations FROM users")) {
          return users.find((u) => u.id === args[0]) || null;
        }
        if (sql.includes("SELECT id, elo, online_games FROM users")) {
          return users.find((u) => u.id === args[0]) || null;
        }
        if (sql.includes("SELECT elo, online_games, member")) {
          return users.find((u) => u.id === args[0]) || null;
        }
        if (sql.includes("SELECT role, member, chat_muted")) {
          return users.find((u) => u.id === args[0]) || null;
        }
        if (sql.includes("COUNT(*) AS n FROM users WHERE online_games > 0 AND banned = 0 AND elo >")) {
          return { n: users.filter((u) => u.online_games > 0 && !u.banned && u.elo > args[0]).length };
        }
        if (sql.includes("COUNT(*) AS n FROM users WHERE online_games > 0")) {
          return { n: users.filter((u) => u.online_games > 0 && !u.banned).length };
        }
        if (sql.includes("COUNT(*) AS n FROM messages")) {
          return { n: messages.filter((m) => m.room_code === args[0] && m.user_id === args[1]).length };
        }
        if (sql.includes("SELECT created_at FROM messages")) {
          const mine = messages.filter((m) => m.room_code === args[0] && m.user_id === args[1]);
          return mine.length ? { created_at: mine[mine.length - 1].created_at } : null;
        }
        if (sql.includes("COUNT(*) AS n FROM ip_events")) {
          return { n: ipEvents.filter((e) => e.ip === args[0] && e.action === args[1] && e.created_at >= args[2]).length };
        }
        if (sql.includes("FROM nnue_usage")) {
          const n = nnueUsage.get(args[0] + ":" + args[1]);
          return n == null ? null : { count: n };
        }
        if (sql.includes("FROM settings")) {
          const v = sql.includes("WHERE key = ?") ? settings.get(args[0])
            : settings.get(sql.includes("'activities'") ? "activities" : "maintenance");
          return v == null ? null : { value: v };
        }
        if (sql.includes("FROM room_creations")) {
          const n = roomCreations.get(args[0] + ":" + args[1]);
          return n == null ? null : { n };
        }
        if (sql.includes("COUNT(*) AS n FROM rooms")) {
          return { n: rooms.filter((r) => r.created_by === args[0] && r.created_at >= args[1]).length };
        }
        if (sql.includes("SELECT username_lower FROM users WHERE id")) {
          const u = users.find((x) => x.id === args[0]);
          return u ? { username_lower: u.username_lower } : null;
        }
        if (sql.includes("FROM rooms WHERE code")) {
          const row = rooms.find((r) => r.code === args[0]);
          return row ? { ...row } : null;
        }
        if (sql.includes("AS users")) {
          return {
            users: users.length,
            sessions: sessions.size,
            rooms: rooms.length,
            active_rooms: rooms.filter((r) => r.status === "active").length,
            waiting_rooms: rooms.filter((r) => r.status === "waiting").length,
            data_rows: data.size,
          };
        }
        if (sql.includes("COALESCE(credit, 100) AS credit") && sql.includes("FROM users WHERE id")) {
          const u = users.find((x) => x.id === args[0]);
          return u ? { ...u, credit: u.credit ?? 100, credit_penalty_level: u.credit_penalty_level ?? 0 } : null;
        }
        if (sql.includes("SUM(-delta)") && sql.includes("credit_log")) {
          const used = creditLog.filter((l) => l.user_id === args[0] && l.reason.startsWith("违规留言") && l.created_at >= args[1])
            .reduce((sum, l) => sum - l.delta, 0);
          return { used };
        }
        if (sql.includes("COUNT(*) AS n FROM moderation_flags")) {
          return { n: flags.filter((f) => f.status === "pending").length };
        }
        if (sql.includes("FROM moderation_flags WHERE id")) {
          return flags.find((f) => f.id === args[0]) || null;
        }
        if (sql.includes("FROM reports WHERE id")) {
          return reports.find((r) => r.id === args[0]) || null;
        }
        if (sql.includes("COUNT(*) AS n FROM reports WHERE reporter_id")) {
          return { n: reports.filter((r) => r.reporter_id === args[0] && r.created_at > args[1]).length };
        }
        if (sql.includes("COUNT(*) AS n FROM dms WHERE from_id")) {
          return { n: dms.filter((d) => d.from_id === args[0] && d.created_at >= args[1]).length };
        }
        if (sql.includes("SELECT id, role FROM users WHERE id")) {
          return users.find((x) => x.id === args[0]) || null;
        }
        if (sql.includes("online_games, created_at") && sql.includes("FROM users WHERE id")) {
          const u = users.find((x) => x.id === args[0]);
          return u ? { ...u, credit: u.credit ?? 100 } : null;
        }
        if (sql.includes("member_since") && sql.includes("FROM users WHERE id")) {
          const u = users.find((x) => x.id === args[0]);
          return u ? { ...u, credit: u.credit ?? 100 } : null;
        }
        if (sql.includes("SELECT id, banned, role FROM users WHERE id")) {
          return users.find((x) => x.id === args[0]) || null;
        }
        if (sql.includes("FROM friends WHERE status = 'accepted'")) {
          return null;
        }
        if (sql.includes("MAX(created_at) AS t FROM dms")) {
          return { t: null };
        }
        if (sql.includes("SELECT id FROM users WHERE id")) {
          return users.find((x) => x.id === args[0]) || null;
        }
        if (sql.includes("COUNT(*) AS n FROM user_puzzle_done")) {
          return { n: [...puzzleDone].filter((k) => k.startsWith(args[0] + ":")).length };
        }
        if (sql.includes("FROM activity_progress WHERE user_id")) {
          return activityProgress.get(args[0]) || null;
        }
        if (sql.includes("SELECT recovery_hash FROM users")) {
          const u = users.find((x) => x.id === args[0]);
          return u ? { recovery_hash: u.recovery_hash || null } : null;
        }
        throw new Error("unexpected first(): " + sql);
      },
      async run() {
        if (sql.startsWith("INSERT OR IGNORE INTO nnue_usage")) {
          const key = args[0] + ":" + args[1];
          if (!nnueUsage.has(key)) nnueUsage.set(key, 0);
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE nnue_usage SET count = count + 1")) {
          const key = args[0] + ":" + args[1];
          const cur = nnueUsage.get(key) || 0;
          if (args.length > 2 && cur >= args[2]) return { meta: { changes: 0 } };
          nnueUsage.set(key, cur + 1);
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("INSERT INTO settings")) {
          if (args.length >= 2) settings.set(args[0], args[1]);
          else settings.set(sql.includes("'activities'") ? "activities" : "maintenance", args[0]);
          return { meta: {} };
        }
        if (sql.startsWith("INSERT INTO ip_events")) {
          ipEvents.push({ ip: args[0], action: args[1], created_at: args[2] });
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM ip_events")) {
          for (let i = ipEvents.length - 1; i >= 0; i--) if (ipEvents[i].created_at < args[0]) ipEvents.splice(i, 1);
          return { meta: {} };
        }
        if (sql.startsWith("INSERT INTO room_creations")) {
          const key = args[0] + ":" + args[1];
          roomCreations.set(key, (roomCreations.get(key) || 0) + 1);
          return { meta: {} };
        }
        if (sql.startsWith("UPDATE rooms SET white_id = ?") || sql.startsWith("UPDATE rooms SET black_id = ?")) {
          const side = sql.includes("white_id") ? "white" : "black";
          const row = rooms.find((r) => r.id === args[args.length - 1]);
          if (!row || row.status !== "waiting" || row[side + "_id"]) return { meta: { changes: 0 } };
          row[side + "_id"] = args[0];
          row[side + "_name"] = args[1];
          row.status = "active";
          row.last_move_at = args[2];
          row.updated_at = args[3] ?? args[2];
          row.version += 1;
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("INSERT INTO users")) {
          const [username, username_lower, nickname, salt, pass_hash, iterations, created_at, uid] = args;
          if (users.some((u) => u.username_lower === username_lower)) {
            throw new Error("UNIQUE constraint failed");
          }
          const id = nextId++;
          users.push({ id, username, username_lower, nickname, salt, pass_hash, iterations, created_at, uid, elo: 1200, online_games: 0, online_wins: 0, online_draws: 0, online_losses: 0, member: 0, credit: 100, credit_penalty_level: 0, credit_recovered_day: null, register_ip: null, invited_by: null, banned: 0 });
          return { meta: { last_row_id: id } };
        }
        if (sql.startsWith("INSERT INTO sessions")) {
          sessions.set(args[0], { user_id: args[1], created_at: args[2], expires_at: args[3] });
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM sessions WHERE user_id")) {
          for (const [k, v] of sessions) if (v.user_id === args[0]) sessions.delete(k);
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM sessions")) {
          sessions.delete(args[0]);
          return { meta: {} };
        }
        if (sql.startsWith("INSERT INTO user_data")) {
          data.set(args[0], { data: args[1], version: args[2], updated_at: args[3] });
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("INSERT INTO login_guard")) {
          guard.set(args[0], { fails: args[1], locked_until: args[2] });
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM login_guard")) {
          guard.delete(args[0]);
          return { meta: {} };
        }
        if (sql.startsWith("INSERT INTO rooms")) {
          const cols = ["code","white_id","black_id","white_name","black_name","fen","moves","turn","status","result","reason","draw_offer_by","time_minutes","white_ms","black_ms","last_move_at","rematch_code","created_at","updated_at","version","created_by","is_public","elo_applied","is_matchmaking"];
          if (rooms.some((r) => r.code === args[0])) throw new Error("UNIQUE constraint failed");
          const row = { id: nextRoomId++ };
          cols.forEach((c, i) => { row[c] = args[i]; });
          rooms.push(row);
          return { meta: { last_row_id: row.id } };
        }
        if (sql.startsWith("UPDATE rooms SET elo_applied = 2")) {
          const row = rooms.find((r) => r.id === args[0]);
          if (!row || row.elo_applied || row.status !== "finished") return { meta: { changes: 0 } };
          row.elo_applied = 2;
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE rooms SET elo_applied = 1")) {
          const row = rooms.find((r) => r.id === args[0]);
          if (!row || row.elo_applied !== 2) return { meta: { changes: 0 } };
          row.elo_applied = sql.includes("= 2") ? 2 : 1;
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE rooms SET")) {
          const cols = ["white_id","black_id","white_name","black_name","fen","moves","turn","status","result","reason","draw_offer_by","white_ms","black_ms","last_move_at","rematch_code","updated_at","version","elo_applied"];
          const row = rooms.find((r) => r.id === args[args.length - 2]);
          if (!row || row.version !== args[args.length - 1]) return { meta: { changes: 0 } };
          cols.slice(0, -1).forEach((c, i) => { row[c] = args[i]; });
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE users SET salt")) {
          const u = users.find((x) => x.id === args[3]);
          if (u) { u.salt = args[0]; u.pass_hash = args[1]; u.iterations = args[2]; }
          return { meta: {} };
        }
        if (sql.startsWith("UPDATE users SET elo = elo +")) {
          const room = rooms.find((r) => r.id === args[5]);
          const u = users.find((x) => x.id === args[4]);
          if (u && room?.elo_applied === 2) {
            u.elo += args[0]; u.online_games++; u.online_wins += args[1]; u.online_draws += args[2]; u.online_losses += args[3];
          }
          return { meta: { changes: u && room?.elo_applied === 2 ? 1 : 0 } };
        }
        if (sql.startsWith("UPDATE users SET elo")) {
          const u = users.find((x) => x.id === args[4]);
          if (u) { u.elo = args[0]; u.online_games += 1; u.online_wins += args[1]; u.online_draws += args[2]; u.online_losses += args[3]; }
          return { meta: {} };
        }
        if (sql.startsWith("UPDATE users SET member = 1")) {
          const u = users.find((x) => x.id === args[1]);
          if (u) { u.member = 1; u.member_application = "approved"; }
          return { meta: {} };
        }
        if (sql.startsWith("UPDATE users SET member_application")) {
          const u = users.find((x) => x.id === args[0]);
          if (u) u.member_application = sql.includes("'pending'") ? "pending" : "rejected";
          return { meta: {} };
        }
        if (sql.startsWith("INSERT INTO dms")) {
          dms.push({ from_id: args[0], to_id: args[1], body: args[2], created_at: args[3] });
          return { meta: {} };
        }
        if (sql.startsWith("INSERT INTO notifications")) {
          notifications.push({ id: nextNotifId++, user_id: args[0], type: args[1], title: args[2], body: args[3], is_read: 0, created_at: args[4] });
          return { meta: {} };
        }
        if (sql.startsWith("UPDATE notifications SET is_read")) {
          notifications.forEach((n) => { if (n.user_id === args[0]) n.is_read = 1; });
          return { meta: {} };
        }
        if (sql.startsWith("INSERT INTO messages")) {
          const row = { id: nextMsgId++, room_code: args[0], user_id: args[1], nickname: args[2], role: args[3], member: args[4], text: args[5], created_at: args[6], deleted: 0 };
          messages.push(row);
          return { meta: { last_row_id: row.id } };
        }
        if (sql.startsWith("UPDATE users SET chat_muted = ?, chat_muted_until")) {
          const u = users.find((x) => x.id === args[2]);
          if (u) { u.chat_muted = args[0]; u.chat_muted_until = args[1]; }
          return { meta: {} };
        }
        if (sql.startsWith("UPDATE users SET chat_muted = 1")) {
          const u = users.find((x) => x.id === args[1]);
          if (u) { u.chat_muted = 1; u.chat_muted_until = args[0]; }
          return { meta: {} };
        }
        if (sql.startsWith("UPDATE users SET chat_muted")) {
          const u = users.find((x) => x.id === args[1]);
          if (u) { u.chat_muted = 0; u.chat_muted_until = null; }
          return { meta: {} };
        }
        if (sql.startsWith("UPDATE users SET banned = 1")) {
          const u = users.find((x) => x.id === args[2]);
          if (u) { u.banned = 1; u.ban_reason = args[0]; u.ban_until = args[1] ?? null; }
          return { meta: {} };
        }
        if (sql.startsWith("UPDATE users SET banned")) {
          const u = users.find((x) => x.id === (args[3] ?? args[2]));
          if (u) { u.banned = args[0]; u.ban_reason = args[1]; u.ban_until = args[2] ?? null; }
          return { meta: {} };
        }
                if (sql.startsWith("UPDATE users SET permissions")) {
          const u = users.find((x) => x.id === args[2]);
          if (u) { u.permissions = args[0]; u.room_daily_limit = args[1]; }
          return { meta: {} };
        }
        if (sql.startsWith("UPDATE users SET role")) {
          const u = users.find((x) => x.id === args[1]);
          if (u) u.role = args[0];
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM messages") && sql.includes("SELECT code FROM rooms")) {
          const codes = rooms.filter((r) => r.status === "waiting" && r.created_at < args[0]).map((r) => r.code);
          for (let i = messages.length - 1; i >= 0; i--) {
            if (codes.includes(messages[i].room_code)) messages.splice(i, 1);
          }
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM rooms") && sql.includes("status = 'waiting'")) {
          for (let i = rooms.length - 1; i >= 0; i--) {
            if (rooms[i].status === "waiting" && rooms[i].created_at < args[0]) rooms.splice(i, 1);
          }
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM messages")) {
          for (let i = messages.length - 1; i >= 0; i--) {
            if (messages[i].room_code === args[0]) messages.splice(i, 1);
          }
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM rooms")) {
          const i = rooms.findIndex((r) => r.id === args[0]);
          if (i >= 0) rooms.splice(i, 1);
          return { meta: {} };
        }
        if (sql.startsWith("UPDATE users SET credit = ?, credit_penalty_level = ?, credit_recovered_day")) {
          const u = users.find((x) => x.id === args[3]);
          if (u) { u.credit = args[0]; u.credit_penalty_level = args[1]; u.credit_recovered_day = args[2]; }
          return { meta: { changes: u ? 1 : 0 } };
        }
        if (sql.startsWith("UPDATE users SET credit = ?, credit_penalty_level")) {
          const u = users.find((x) => x.id === args[2]);
          if (u) { u.credit = args[0]; u.credit_penalty_level = args[1]; }
          return { meta: { changes: u ? 1 : 0 } };
        }
        if (sql.startsWith("UPDATE users SET credit = 40")) {
          const u = users.find((x) => x.id === args[0]);
          if (u) { u.credit = 40; u.credit_penalty_level = 3; }
          return { meta: { changes: u ? 1 : 0 } };
        }
        if (sql.startsWith("UPDATE users SET credit_recovered_day")) {
          const u = users.find((x) => x.id === args[1]);
          if (u) u.credit_recovered_day = args[0];
          return { meta: { changes: u ? 1 : 0 } };
        }
        if (sql.startsWith("UPDATE users SET register_ip")) {
          const u = users.find((x) => x.id === args[1]);
          if (u) u.register_ip = args[0];
          return { meta: { changes: u ? 1 : 0 } };
        }
        if (sql.startsWith("INSERT INTO credit_log")) {
          creditLog.push({ user_id: args[0], delta: args[1], reason: args[2], created_at: args[3] });
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("INSERT OR IGNORE INTO moderation_flags")) {
          if (flags.some((f) => f.dedupe_key === args[4])) return { meta: { changes: 0 } };
          flags.push({ id: nextFlagId++, user_id: args[0], kind: args[1], detail: args[2],
            deduct: args[3], status: "pending", dedupe_key: args[4], created_at: args[5],
            room_code: args[6] || null, ai_review: null, ai_review_at: null });
          return { meta: { changes: 1, last_row_id: flags[flags.length - 1].id } };
        }
        if (sql.startsWith("UPDATE moderation_flags SET status")) {
          const f = flags.find((x) => x.id === args[1]);
          if (f) { f.status = sql.includes("'confirmed'") ? "confirmed" : "ignored"; f.resolved_at = args[0]; }
          return { meta: { changes: f ? 1 : 0 } };
        }
        if (sql.startsWith("UPDATE moderation_flags SET ai_review")) {
          const f = flags.find((x) => x.id === args[2]);
          if (f) { f.ai_review = args[0]; f.ai_review_at = args[1]; }
          return { meta: { changes: f ? 1 : 0 } };
        }
        if (sql.startsWith("INSERT INTO reports")) {
          reports.push({ id: nextReportId++, reporter_id: args[0], target_id: args[1],
            reason: args[2], context: args[3], status: "open", created_at: args[4], ai_review: null, ai_review_at: null });
          return { meta: { changes: 1, last_row_id: reports[reports.length - 1].id } };
        }
        if (sql.startsWith("UPDATE reports SET ai_review")) {
          const r = reports.find((x) => x.id === args[2]);
          if (r) { r.ai_review = args[0]; r.ai_review_at = args[1]; }
          return { meta: { changes: r ? 1 : 0 } };
        }
        if (sql.startsWith("UPDATE reports SET status")) {
          const r = reports.find((x) => x.id === args[1]);
          if (r) r.status = args[0];
          return { meta: { changes: r ? 1 : 0 } };
        }
        if (sql.startsWith("INSERT OR IGNORE INTO activity_progress")) {
          if (!activityProgress.has(args[0])) {
            activityProgress.set(args[0], { user_id: args[0], ai_games: 0, puzzles: 0, online_games: 0 });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
        if (sql.startsWith("INSERT OR IGNORE INTO user_puzzle_done")) {
          const key = args[0] + ":" + args[1];
          if (puzzleDone.has(key)) return { meta: { changes: 0 } };
          puzzleDone.add(key);
          return { meta: { changes: 1 } };
        }
        if (sql.startsWith("UPDATE activity_progress SET puzzles")) {
          const row = activityProgress.get(args[1]);
          if (row) row.puzzles = args[0];
          return { meta: { changes: row ? 1 : 0 } };
        }
        if (sql.startsWith("UPDATE activity_progress SET ai_games")) {
          const row = activityProgress.get(args[0]);
          if (row) row.ai_games = Math.min(row.ai_games + 1, 999);
          return { meta: { changes: row ? 1 : 0 } };
        }
        if (sql.startsWith("ALTER TABLE")) return { meta: {} };
        if (sql.startsWith("UPDATE users SET recovery_hash")) {
          const u = users.find((x) => x.id === args[1]);
          if (u) u.recovery_hash = args[0];
          return { meta: { changes: u ? 1 : 0 } };
        }
        if (sql.startsWith("DELETE FROM messages WHERE room_code IN (SELECT code FROM rooms WHERE white_id")) {
          const codes = rooms.filter((r) => r.white_id === args[0] || r.black_id === args[1]).map((r) => r.code);
          for (let i = messages.length - 1; i >= 0; i--) if (codes.includes(messages[i].room_code)) messages.splice(i, 1);
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM rooms WHERE white_id")) {
          for (let i = rooms.length - 1; i >= 0; i--) if (rooms[i].white_id === args[0] || rooms[i].black_id === args[1]) rooms.splice(i, 1);
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM messages WHERE user_id")) {
          for (let i = messages.length - 1; i >= 0; i--) if (messages[i].user_id === args[0]) messages.splice(i, 1);
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM notifications WHERE user_id")) {
          for (let i = notifications.length - 1; i >= 0; i--) if (notifications[i].user_id === args[0]) notifications.splice(i, 1);
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM user_data WHERE user_id")) { data.delete(args[0]); return { meta: {} }; }
        if (sql.startsWith("UPDATE users SET invited_by = NULL")) {
          users.forEach((u) => { if (u.invited_by === args[0]) u.invited_by = null; });
          return { meta: {} };
        }
        if (sql.startsWith("DELETE FROM users WHERE id")) {
          const i = users.findIndex((x) => x.id === args[0]);
          if (i >= 0) users.splice(i, 1);
          return { meta: { changes: i >= 0 ? 1 : 0 } };
        }
        if (/^DELETE FROM (friends|dms|push_subscriptions|reports|activity_progress|user_titles|user_puzzle_done|suggestions|nnue_usage|elo_history|room_creations|credit_log|moderation_flags) /.test(sql)) {
          return { meta: {} };
        }
        throw new Error("unexpected run(): " + sql);
      },
      async all() {
        if (sql.includes("FROM users WHERE online_games > 0")) {
          return { results: users.filter((u) => u.online_games > 0 && !u.banned).sort((a, b) => b.elo - a.elo) };
        }
        if (sql.includes("FROM rooms WHERE status = 'waiting'")) {
          return { results: rooms.filter((r) => r.status === "waiting" && r.is_public === 1) };
        }
        if (sql.includes("FROM notifications")) {
          return { results: notifications.filter((n) => n.user_id === args[0]).slice().reverse() };
        }
        if (sql.includes("FROM sessions WHERE user_id")) {
          return { results: [...sessions.values()].filter((x) => x.user_id === args[0])
            .map((x) => ({ created_at: x.created_at, expires_at: x.expires_at, last_seen_at: x.last_seen_at || null })) };
        }
        if (sql.includes("FROM reports r JOIN users") && sql.includes("AS reporter_name") && sql.includes("AS target_name")) {
          return { results: [...reports].reverse().map((r) => ({ ...r,
            reporter_name: (users.find((u) => u.id === r.reporter_id) || {}).username,
            target_name: (users.find((u) => u.id === r.target_id) || {}).username })) };
        }
        if (sql.includes("FROM reports r JOIN users")) {
          const byReporter = sql.includes("r.reporter_id = ?");
          return { results: reports.filter((r) => byReporter ? r.reporter_id === args[0] : r.target_id === args[0])
            .map((r) => ({ ...r,
              target_name: (users.find((u) => u.id === r.target_id) || {}).username,
              reporter_name: (users.find((u) => u.id === r.reporter_id) || {}).username })) };
        }
        if (sql.includes("FROM reports r") && sql.includes("reporter_name")) {
          return { results: [...reports].reverse().map((r) => ({ ...r,
            reporter_name: (users.find((u) => u.id === r.reporter_id) || {}).username,
            target_name: (users.find((u) => u.id === r.target_id) || {}).username })) };
        }
        if (sql.includes("FROM admin_logs")) return { results: [] };
        if (sql.includes("FROM dms WHERE from_id")) {
          return { results: dms.filter((d) => d.from_id === args[0]).slice().reverse() };
        }
        if (sql.includes("FROM messages WHERE user_id")) {
          return { results: messages.filter((m) => m.user_id === args[0]).slice().reverse() };
        }
        if (sql.includes("FROM credit_log c")) {
          return { results: creditLog.slice().reverse().map((l, i) => ({ id: i + 1, ...l,
            username: (users.find((u) => u.id === l.user_id) || {}).username })) };
        }
        if (sql.includes("FROM users ORDER BY id LIMIT")) {
          return { results: users.map((u) => ({ ...u, credit: u.credit ?? 100 })) };
        }
        if (sql.includes("FROM rooms ORDER BY created_at DESC")) {
          return { results: [...rooms].reverse() };
        }
        if (sql.includes("FROM reports WHERE target_id")) {
          return { results: reports.filter((r) => r.target_id === args[0]).slice().reverse() };
        }
        if (sql.includes("FROM messages")) {
          return { results: messages.filter((m) => !sql.includes("room_code") || (m.room_code === args[0] && !m.deleted)) };
        }
        if (sql.includes("FROM rooms WHERE white_id")) {
          return { results: rooms.filter((r) => r.white_id === args[0] || r.black_id === args[0]) };
        }
        if (sql.includes("FROM rooms ORDER BY")) {
          return { results: [...rooms].reverse() };
        }
        if (sql.includes("FROM users u LEFT JOIN")) {
          return { results: users.map((u) => ({ ...u, data_version: null, data_bytes: null, sessions: 0 })) };
        }
        if (sql.includes("FROM credit_log")) {
          return { results: creditLog.filter((l) => l.user_id === args[0]).slice().reverse() };
        }
        if (sql.includes("FROM moderation_flags") && sql.includes("WHERE user_id")) {
          return { results: flags.filter((f) => f.user_id === args[0]).slice().reverse() };
        }
        if (sql.includes("FROM moderation_flags f JOIN users")) {
          return { results: flags.map((f) => ({ ...f,
            username: (users.find((u) => u.id === f.user_id) || {}).username,
            nickname: (users.find((u) => u.id === f.user_id) || {}).nickname,
            credit: (users.find((u) => u.id === f.user_id) || {}).credit })) };
        }
        if (sql.includes("ORDER BY credit ASC")) {
          return { results: [...users].sort((a, b) => (a.credit ?? 100) - (b.credit ?? 100)) };
        }
        if (sql.includes("COALESCE(credit, 100) < 100")) {
          return { results: users.filter((u) => (u.credit ?? 100) < 100 && (u.credit ?? 100) > 0) };
        }
        if (sql.includes("FROM rooms") && sql.includes("status = 'finished'")) {
          return { results: rooms.filter((r) => r.status === "finished" && r.white_id && r.black_id && r.updated_at >= args[0]) };
        }
        if (sql.includes("GROUP BY register_ip")) {
          const groups = new Map();
          users.filter((u) => u.register_ip).forEach((u) => groups.set(u.register_ip, (groups.get(u.register_ip) || 0) + 1));
          return { results: [...groups].filter(([, n]) => n >= 3).map(([register_ip, n]) => ({ register_ip, n })) };
        }
        if (sql.includes("FROM users WHERE register_ip")) {
          return { results: users.filter((u) => u.register_ip === args[0]) };
        }
        if (sql.includes("JOIN users v ON v.id = u.invited_by")) {
          return { results: users.filter((u) => u.invited_by).map((u) => {
            const v = users.find((x) => x.id === u.invited_by) || {};
            return { id: u.id, invited_by: u.invited_by, ip: u.register_ip,
              inviter_ip: v.register_ip, inviter_invited_by: v.invited_by };
          }) };
        }
        if (sql.includes("SELECT id FROM users WHERE created_at >=")) {
          return { results: users.filter((u) => u.created_at >= args[0]) };
        }
        throw new Error("unexpected all(): " + sql);
      },
    };
    return stmt;
  }
  return { prepare, async batch(stmts) { const out = []; for (const stmt of stmts) out.push(await stmt.run()); return out; }, _users: users, _rooms: rooms, _creditLog: creditLog, _flags: flags, _reports: reports, _settings: settings, _messages: messages, _activityProgress: activityProgress, _puzzleDone: puzzleDone };
}

function call(db, method, path, body, token, opts) {
  const headers = { "Content-Type": "application/json", ...((opts && opts.headers) || {}) };
  if (token) headers.Authorization = "Bearer " + token;
  const request = new Request("https://ykx-chess.pages.dev" + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return onRequest({ request, env: { DB: db, ...((opts && opts.env) || {}) } }).then(async (res) => ({
    status: res.status,
    headers: res.headers,
    body: await res.json(),
  }));
}

test("health reports db binding", async () => {
  const db = fakeDb();
  const res = await call(db, "GET", "/api/health");
  assert.equal(res.status, 200);
  assert.equal(res.body.db, true);
});

test("register, sync data, login on another device, logout", async () => {
  const db = fakeDb();
  const reg = await call(db, "POST", "/api/auth/register", {
    username: "Ryan",
    password: "secret123",
    nickname: "y=kx",
  });
  assert.equal(reg.status, 200);
  assert.ok(reg.body.token);
  assert.equal(reg.body.user.nickname, "y=kx");
  assert.equal(reg.body.data, null);
  // 密码不以明文存库
  assert.ok(!JSON.stringify(db._users).includes("secret123"));

  const put = await call(
    db,
    "PUT",
    "/api/data",
    { data: { settings: { theme: "wood" }, gameLib: [{ id: "g1" }] }, version: 0 },
    reg.body.token
  );
  assert.equal(put.status, 200);
  assert.equal(put.body.version, 1);

  // 旧版本号再写 -> 冲突并带回云端副本
  const conflict = await call(db, "PUT", "/api/data", { data: { settings: {} }, version: 0 }, reg.body.token);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.version, 1);
  assert.equal(conflict.body.data.gameLib[0].id, "g1");

  // 另一台设备登录拿到数据（用户名大小写不敏感）
  const login = await call(db, "POST", "/api/auth/login", { username: "ryan", password: "secret123" });
  assert.equal(login.status, 200);
  assert.equal(login.body.data.settings.theme, "wood");
  assert.equal(login.body.version, 1);

  const me = await call(db, "GET", "/api/me", undefined, login.body.token);
  assert.equal(me.body.user.username, "Ryan");

  await call(db, "POST", "/api/auth/logout", {}, login.body.token);
  const after = await call(db, "GET", "/api/me", undefined, login.body.token);
  assert.equal(after.status, 401);
});

test("cloud snapshot whitelist strips unknown keys and clamps values", async () => {
  const db = fakeDb();
  const reg = await call(db, "POST", "/api/auth/register", { username: "snapuser", password: "secret123" });
  const heat = {};
  for (let i = 0; i < 900; i++) heat["fen" + i] = 5;
  const put = await call(db, "PUT", "/api/data", {
    data: {
      settings: { theme: "wood", darkMode: true, difficulty: 99, evil: "<script>", panelOpacity: 5, a11yKeyboard: true, a11yScreenReader: "yes", a11yHighContrast: true, a11yColorblind: false, blockStrangerDms: true, fontScale: 9 },
      profile: { nickname: "n".repeat(100), elo: 999999, avatarIndex: -3, stats: { games: -1, wins: 3 }, role: "developer", member: true },
      gameLib: Array.from({ length: 100 }, (_, i) => ({ id: "g" + i, pgn: i === 0 ? "x".repeat(30000) : "1. e4 e5", moves: 5, hack: 1 })),
      heat,
      course: { completed: ["lesson-1", "lesson-99", "lesson-10", "admin"], solved: { "lesson-2": [0, 1, 99999], "lesson-99": [0] } },
      credit: 0, banned: false, unknownTop: { a: 1 },
    },
    version: 0,
  }, reg.body.token);
  assert.equal(put.status, 200);
  const me = await call(db, "GET", "/api/me", undefined, reg.body.token);
  const d = me.body.data;
  assert.equal(d.settings.theme, "wood");
  assert.equal(d.settings.difficulty, 4);
  assert.equal(d.settings.panelOpacity, 1);
  assert.equal(d.settings.evil, undefined);
  assert.equal(d.settings.a11yKeyboard, true);
  assert.equal(d.settings.a11yScreenReader, undefined);
  assert.equal(d.settings.a11yHighContrast, true);
  assert.equal(d.settings.a11yColorblind, false);
  assert.equal(d.settings.blockStrangerDms, true);
  assert.equal(d.settings.fontScale, 1.6);
  assert.equal(d.profile.elo, 4000);
  assert.equal(d.profile.nickname.length, 32);
  assert.equal(d.profile.role, undefined);
  assert.equal(d.profile.member, undefined);
  assert.equal(d.profile.stats.games, 0);
  assert.equal(d.profile.stats.wins, 3);
  assert.equal(d.gameLib.length, 60);
  assert.equal(d.gameLib[0].pgn.length, 20000);
  assert.equal(d.gameLib[0].hack, undefined);
  assert.equal(Object.keys(d.heat).length, 800);
  assert.deepEqual(d.course.completed, ["lesson-1", "lesson-10"]);
  assert.deepEqual(d.course.solved, { "lesson-2": [0, 1] });
  assert.equal(d.credit, undefined);
  assert.equal(d.unknownTop, undefined);
  // 正常快照原样通过（旧客户端兼容）
  const ok = await call(db, "PUT", "/api/data", {
    data: { settings: { theme: "classic", pieceSet: "fantasy", soundEnabled: true }, profile: null, gameLib: [], heat: {}, course: { completed: [], solved: {} } },
    version: 1,
  }, reg.body.token);
  assert.equal(ok.status, 200);
  const me2 = await call(db, "GET", "/api/me", undefined, reg.body.token);
  assert.equal(me2.body.data.settings.pieceSet, "fantasy");
  assert.equal(me2.body.data.profile, null);
});

test("validation and duplicate username", async () => {
  const db = fakeDb();
  const short = await call(db, "POST", "/api/auth/register", { username: "ab", password: "123" });
  assert.equal(short.status, 400);
  await call(db, "POST", "/api/auth/register", { username: "ab", password: "secret123" });
  const dup = await call(db, "POST", "/api/auth/register", { username: "AB", password: "secret123" });
  assert.equal(dup.status, 409);
});

test("login lockout after repeated failures", async () => {
  const db = fakeDb();
  await call(db, "POST", "/api/auth/register", { username: "lockme", password: "secret123" });
  for (let i = 0; i < 5; i++) {
    const res = await call(db, "POST", "/api/auth/login", { username: "lockme", password: "wrong-pass" });
    assert.equal(res.status, 401);
  }
  const locked = await call(db, "POST", "/api/auth/login", { username: "lockme", password: "secret123" });
  assert.equal(locked.status, 429);
});

test("unauthenticated data access is rejected", async () => {
  const db = fakeDb();
  const res = await call(db, "PUT", "/api/data", { data: {}, version: 0 });
  assert.equal(res.status, 401);
  const missing = await call(db, "GET", "/api/nope");
  assert.equal(missing.status, 404);
});

test("hyphen username and developer role", async () => {
  const db = fakeDb();
  const reg = await call(db, "POST", "/api/auth/register", {
    username: "ykx-studio",
    password: "secret123",
    nickname: "ykx-studio",
  });
  assert.equal(reg.status, 200);
  assert.equal(reg.body.user.role, "user");
  db._users[0].role = "developer";
  const login = await call(db, "POST", "/api/auth/login", {
    username: "ykx-studio",
    password: "secret123",
  });
  assert.equal(login.body.user.role, "developer");
  const me = await call(db, "GET", "/api/me", undefined, login.body.token);
  assert.equal(me.body.user.role, "developer");
});

test("online room: create, join, moves validated, resign, rematch", async () => {
  const db = fakeDb();
  const a = await call(db, "POST", "/api/auth/register", { username: "alice", password: "secret123" });
  const b = await call(db, "POST", "/api/auth/register", { username: "bob", password: "secret123" });
  const created = await call(db, "POST", "/api/rooms", { side: "white", timeMinutes: 10 }, a.body.token);
  assert.equal(created.status, 200);
  const code = created.body.room.code;
  assert.equal(created.body.room.status, "waiting");
  assert.equal(created.body.room.yourSide, "white");

  const joined = await call(db, "POST", "/api/rooms/join", { code }, b.body.token);
  assert.equal(joined.body.room.status, "active");
  assert.equal(joined.body.room.yourSide, "black");

  // 黑方先走被拒，非法走法被拒
  const wrongTurn = await call(db, "POST", `/api/rooms/${code}/move`, { move: "e7e5", ply: 0 }, b.body.token);
  assert.equal(wrongTurn.status, 409);
  const illegal = await call(db, "POST", `/api/rooms/${code}/move`, { move: "e2e5", ply: 0 }, a.body.token);
  assert.equal(illegal.status, 400);

  const m1 = await call(db, "POST", `/api/rooms/${code}/move`, { move: "e2e4", ply: 0 }, a.body.token);
  assert.equal(m1.status, 200);
  assert.equal(m1.body.room.turn, "black");
  const m2 = await call(db, "POST", `/api/rooms/${code}/move`, { move: "e7e5", ply: 1 }, b.body.token);
  assert.equal(m2.body.room.moves.length, 2);

  // 求和：白提议、黑接受
  await call(db, "POST", `/api/rooms/${code}/draw`, { action: "offer" }, a.body.token);
  const drawn = await call(db, "POST", `/api/rooms/${code}/draw`, { action: "accept" }, b.body.token);
  assert.equal(drawn.body.room.status, "finished");
  assert.equal(drawn.body.room.result, "1/2-1/2");

  // 再来一局交换执子
  const rematch = await call(db, "POST", `/api/rooms/${code}/rematch`, {}, a.body.token);
  assert.equal(rematch.body.room.status, "active");
  assert.equal(rematch.body.room.yourSide, "black");
  assert.notEqual(rematch.body.room.code, code);
});

test("admin endpoints require developer role", async () => {
  const db = fakeDb();
  const reg = await call(db, "POST", "/api/auth/register", { username: "boss", password: "secret123" });
  const denied = await call(db, "GET", "/api/admin/overview", undefined, reg.body.token);
  assert.equal(denied.status, 403);
  db._users[0].role = "developer";
  const overview = await call(db, "GET", "/api/admin/overview", undefined, reg.body.token);
  assert.equal(overview.status, 200);
  assert.equal(overview.body.counts.users, 1);
  const users = await call(db, "GET", "/api/admin/users", undefined, reg.body.token);
  assert.equal(users.body.users[0].username, "boss");
});

test("daily room limit, permissions and ban", async () => {
  const db = fakeDb();
  const admin = await call(db, "POST", "/api/auth/register", { username: "boss1", password: "secret123" });
  db._users[0].role = "developer";
  const user = await call(db, "POST", "/api/auth/register", { username: "player1", password: "secret123" });
  const uid = db._users[1].id;

  // 上限设为 2：第 3 个房间被拒
  await call(db, "POST", `/api/admin/users/${uid}/permissions`,
    { online: true, createRoom: true, roomDailyLimit: 2 }, admin.body.token);
  assert.equal((await call(db, "POST", "/api/rooms", { side: "white" }, user.body.token)).status, 200);
  assert.equal((await call(db, "POST", "/api/rooms", { side: "white" }, user.body.token)).status, 200);
  const third = await call(db, "POST", "/api/rooms", { side: "white" }, user.body.token);
  assert.equal(third.status, 429);

  // 关闭建房权限
  await call(db, "POST", `/api/admin/users/${uid}/permissions`,
    { online: true, createRoom: false, roomDailyLimit: -1 }, admin.body.token);
  const denied = await call(db, "POST", "/api/rooms", { side: "white" }, user.body.token);
  assert.equal(denied.status, 429);

  // 封禁：会话失效 + 登录被拒；解封后可登录
  await call(db, "POST", `/api/admin/users/${uid}/ban`, { banned: true, reason: "测试" }, admin.body.token);
  assert.equal((await call(db, "GET", "/api/me", undefined, user.body.token)).status, 401);
  const login = await call(db, "POST", "/api/auth/login", { username: "player1", password: "secret123" });
  assert.equal(login.status, 403);
  await call(db, "POST", `/api/admin/users/${uid}/ban`, { banned: false }, admin.body.token);
  const relogin = await call(db, "POST", "/api/auth/login", { username: "player1", password: "secret123" });
  assert.equal(relogin.status, 200);
});

test("matchmaking, elo, leaderboard, chat moderation, spectate", async () => {
  const db = fakeDb();
  const a = await call(db, "POST", "/api/auth/register", { username: "mm-a", password: "secret123" });
  const b = await call(db, "POST", "/api/auth/register", { username: "mm-b", password: "secret123" });
  const first = await call(db, "POST", "/api/matchmaking", { timeMinutes: 0 }, a.body.token);
  assert.equal(first.body.matched, false);
  const code = first.body.room.code;
  const second = await call(db, "POST", "/api/matchmaking", { timeMinutes: 0 }, b.body.token);
  assert.equal(second.body.matched, true);
  assert.equal(second.body.room.code, code);
  const white = first.body.room.yourSide === "white" ? a : b;
  const black = white === a ? b : a;
  // 聊天：正常可发，违规被审查拦截
  const chat = await call(db, "POST", `/api/rooms/${code}/chat`, { text: "好棋！" }, white.body.token);
  assert.equal(chat.status, 200);
  const bad = await call(db, "POST", `/api/rooms/${code}/chat`, { text: "加微信详聊" }, white.body.token);
  assert.equal(bad.status, 400);
  await new Promise((r) => setTimeout(r, 2100));
  const enBad = await call(db, "POST", `/api/rooms/${code}/chat`, { text: "you are a bitch" }, white.body.token);
  assert.equal(enBad.status, 400);
  const enOk = await call(db, "POST", `/api/rooms/${code}/chat`, { text: "nice class, good analysis" }, white.body.token);
  assert.equal(enOk.status, 200);
  // 下满 4 步后黑认输，ELO 结算
  await call(db, "POST", `/api/rooms/${code}/move`, { move: "e2e4", ply: 0 }, white.body.token);
  await call(db, "POST", `/api/rooms/${code}/move`, { move: "e7e5", ply: 1 }, black.body.token);
  await call(db, "POST", `/api/rooms/${code}/move`, { move: "g1f3", ply: 2 }, white.body.token);
  await call(db, "POST", `/api/rooms/${code}/move`, { move: "b8c6", ply: 3 }, black.body.token);
  await call(db, "POST", `/api/rooms/${code}/resign`, {}, black.body.token);
  const board = await call(db, "GET", "/api/leaderboard", undefined, white.body.token);
  assert.equal(board.body.leaders.length, 2);
  assert.ok(board.body.leaders[0].elo > 1200);
  assert.equal(board.body.me.rank, 1);
  // 观战公开房间
  const c = await call(db, "POST", "/api/auth/register", { username: "mm-c", password: "secret123" });
  const spec = await call(db, "GET", `/api/rooms/${code}/spectate`, undefined, c.body.token);
  assert.equal(spec.body.room.spectator, true);
  // 改密码
  const changed = await call(db, "POST", "/api/auth/change-password",
    { oldPassword: "secret123", newPassword: "newsecret456" }, c.body.token);
  assert.equal(changed.status, 200);
  const relogin = await call(db, "POST", "/api/auth/login", { username: "mm-c", password: "newsecret456" });
  assert.equal(relogin.status, 200);
});

test("cancel waiting room", async () => {
  const db = fakeDb();
  const a = await call(db, "POST", "/api/auth/register", { username: "cancel-a", password: "secret123" });
  const created = await call(db, "POST", "/api/matchmaking", { timeMinutes: 0 }, a.body.token);
  const code = created.body.room.code;
  const cancelled = await call(db, "POST", `/api/rooms/${code}/cancel`, {}, a.body.token);
  assert.equal(cancelled.status, 200);
  const gone = await call(db, "GET", `/api/rooms/${code}`, undefined, a.body.token);
  assert.equal(gone.status, 404);
});

test("notifications: mute creates unread notification, read clears", async () => {
  const db = fakeDb();
  const dev = await call(db, "POST", "/api/auth/register", { username: "dev1", password: "secret1" });
  db._users[0].role = "developer";
  const user = await call(db, "POST", "/api/auth/register", { username: "user1", password: "secret1" });
  const mute = await call(db, "POST", `/api/admin/users/${db._users[1].id}/mute`, { muted: true }, dev.body.token);
  assert.equal(mute.status, 200);
  const list = await call(db, "GET", "/api/notifications", undefined, user.body.token);
  assert.equal(list.status, 200);
  assert.equal(list.body.unread, 1);
  assert.equal(list.body.notifications[0].title, "你已被禁言");
  const read = await call(db, "POST", "/api/notifications/read", {}, user.body.token);
  assert.equal(read.status, 200);
  const after = await call(db, "GET", "/api/notifications", undefined, user.body.token);
  assert.equal(after.body.unread, 0);
});

test("maintenance mode blocks users and members, developer exempt", async () => {
  const db = fakeDb();
  const dev = await call(db, "POST", "/api/auth/register", { username: "boss2", password: "secret1" });
  db._users[0].role = "developer";
  const user = await call(db, "POST", "/api/auth/register", { username: "user2", password: "secret1" });
  db._users[1].member = 1;
  const on = await call(db, "POST", "/api/admin/maintenance", { on: true, message: "升级中" }, dev.body.token);
  assert.equal(on.status, 200);
  assert.equal(on.body.maintenance, true);
  const blocked = await call(db, "POST", "/api/rooms", { side: "white" }, user.body.token);
  assert.equal(blocked.status, 503);
  const devRoom = await call(db, "POST", "/api/rooms", { side: "white" }, dev.body.token);
  assert.equal(devRoom.status, 200);
  const health = await call(db, "GET", "/api/health");
  assert.equal(health.body.maintenance, true);
  const off = await call(db, "POST", "/api/admin/maintenance", { on: false }, dev.body.token);
  assert.equal(off.body.maintenance, false);
  const okRoom = await call(db, "POST", "/api/rooms", { side: "white" }, user.body.token);
  assert.equal(okRoom.status, 200);
});

test("nnue quota: normal 2/day, member 5/day, developer unlimited", async () => {
  const db = fakeDb();
  const anon = await call(db, "GET", "/api/nnue/quota");
  assert.equal(anon.status, 401);
  const user = await call(db, "POST", "/api/auth/register", { username: "nnue-a", password: "secret1" });
  const q0 = await call(db, "GET", "/api/nnue/quota", undefined, user.body.token);
  assert.deepEqual([q0.body.limit, q0.body.used, q0.body.remaining], [2, 0, 2]);
  assert.equal((await call(db, "POST", "/api/nnue/use", {}, user.body.token)).body.remaining, 1);
  assert.equal((await call(db, "POST", "/api/nnue/use", {}, user.body.token)).body.remaining, 0);
  const over = await call(db, "POST", "/api/nnue/use", {}, user.body.token);
  assert.equal(over.status, 429);
  assert.equal(over.body.remaining, 0);
  db._users[0].member = 1;
  const qm = await call(db, "GET", "/api/nnue/quota", undefined, user.body.token);
  assert.deepEqual([qm.body.limit, qm.body.used, qm.body.remaining], [5, 2, 3]);
  const dev = await call(db, "POST", "/api/auth/register", { username: "nnue-dev", password: "secret1" });
  db._users[1].role = "developer";
  for (let i = 0; i < 6; i++) {
    const r = await call(db, "POST", "/api/nnue/use", {}, dev.body.token);
    assert.equal(r.status, 200);
    assert.equal(r.body.limit, null);
    assert.equal(r.body.remaining, null);
  }
});

test("credit: violation deduct with daily cap, ladder ban, appeal text", async () => {
  const db = fakeDb();
  const admin = await call(db, "POST", "/api/auth/register", { username: "cboss", password: "secret123" });
  db._users[0].role = "developer";
  const user = await call(db, "POST", "/api/auth/register", { username: "cplayer", password: "secret123" });
  const uid = db._users[1].id;

  const mine = await call(db, "GET", "/api/me/credit", undefined, user.body.token);
  assert.equal(mine.body.credit, 100);
  assert.equal(mine.body.appeal.email, "ykxstudio@muse.ai");

  // 管理员扣 11 -> 89 跨 90 警告档，站内通知，不封禁
  let r = await call(db, "POST", `/api/admin/users/${uid}/credit`, { delta: -11, reason: "测试" }, admin.body.token);
  assert.equal(r.body.credit, 89);
  assert.equal(db._users[1].banned, 0);
  let notifs = await call(db, "GET", "/api/notifications", undefined, user.body.token);
  assert.ok(notifs.body.notifications.some((n) => n.title === "信誉警告" && n.body.includes("低于 90")));
  // 再扣 14 -> 75 跨 80 再次警告，不封禁
  r = await call(db, "POST", `/api/admin/users/${uid}/credit`, { delta: -14, reason: "测试" }, admin.body.token);
  assert.equal(r.body.credit, 75);
  assert.equal(db._users[1].banned, 0);
  // 再扣 20 -> 55 跨 60 档，封 1 天
  r = await call(db, "POST", `/api/admin/users/${uid}/credit`, { delta: -20 }, admin.body.token);
  assert.equal(r.body.credit, 55);
  assert.equal(db._users[1].banned, 1);
  assert.ok(db._users[1].ban_until > Date.now());
  // 登录被拒且带申诉联系方式
  const login = await call(db, "POST", "/api/auth/login", { username: "cplayer", password: "secret123" });
  assert.equal(login.status, 403);
  assert.ok(login.body.error.includes("ykxstudio@muse.ai"));
  assert.ok(login.body.error.includes("MotionLab-Physics"));
  // 解封后加分恢复
  await call(db, "POST", `/api/admin/users/${uid}/ban`, { banned: false }, admin.body.token);
  r = await call(db, "POST", `/api/admin/users/${uid}/credit`, { delta: 45 }, admin.body.token);
  assert.equal(r.body.credit, 100);
  // 违规拦截只记类别不存原文：私信发链接 -> 类别「链接」，信誉记录可核对
  const relogin = await call(db, "POST", "/api/auth/login", { username: "cplayer", password: "secret123" });
  const dm = await call(db, "POST", `/api/dms/${db._users[0].id}`, { body: "see https://example.com" }, relogin.body.token);
  assert.equal(dm.status, 400);
  assert.ok(dm.body.error.includes("类别：链接"));
  assert.ok(!dm.body.error.includes("example.com"));
  const logAfter = await call(db, "GET", "/api/me/credit", undefined, relogin.body.token);
  assert.ok(logAfter.body.log.some((l) => l.reason === "违规留言（类别：链接）"));
  assert.ok(!JSON.stringify(logAfter.body.log).includes("example.com"));
  // 开发者豁免
  const devAdj = await call(db, "POST", `/api/admin/users/${db._users[0].id}/credit`, { delta: -50 }, admin.body.token);
  assert.equal(devAdj.status, 400);
});

test("credit: report warn/mute/ban deductions and major ban", async () => {
  const db = fakeDb();
  const admin = await call(db, "POST", "/api/auth/register", { username: "rboss", password: "secret123" });
  db._users[0].role = "developer";
  const reporter = await call(db, "POST", "/api/auth/register", { username: "reporter1", password: "secret123" });
  const target = await call(db, "POST", "/api/auth/register", { username: "target1", password: "secret123" });
  const tid = db._users[2].id;
  await call(db, "POST", "/api/report", { targetId: tid, reason: "骂人" }, reporter.body.token);
  let r = await call(db, "POST", "/api/admin/reports", { id: 1, action: "warn" }, admin.body.token);
  assert.equal(r.status, 200);
  assert.equal(db._users[2].credit, 95);
  // 重复处理被拒
  r = await call(db, "POST", "/api/admin/reports", { id: 1, action: "warn" }, admin.body.token);
  assert.equal(r.status, 409);
  await call(db, "POST", "/api/report", { targetId: tid, reason: "又骂人" }, reporter.body.token);
  await call(db, "POST", "/api/admin/reports", { id: 2, action: "mute" }, admin.body.token);
  assert.equal(db._users[2].credit, 85);
  assert.equal(db._users[2].chat_muted, 1);
  await call(db, "POST", "/api/report", { targetId: tid, reason: "重大违规" }, reporter.body.token);
  await call(db, "POST", "/api/admin/reports", { id: 3, action: "ban" }, admin.body.token);
  assert.equal(db._users[2].credit, 0);
  assert.equal(db._users[2].banned, 1);
  assert.equal(db._users[2].ban_until, null);
  // 解封恢复到 40
  await call(db, "POST", `/api/admin/users/${tid}/ban`, { banned: false }, admin.body.token);
  assert.equal(db._users[2].credit, 40);
});

test("credit: scan flags abnormal accounts, confirm deducts, ignore keeps", async () => {
  const db = fakeDb();
  const admin = await call(db, "POST", "/api/auth/register", { username: "sboss", password: "secret123" });
  db._users[0].role = "developer";
  await call(db, "POST", "/api/auth/register", { username: "alt1", password: "secret123" });
  await call(db, "POST", "/api/auth/register", { username: "alt2", password: "secret123" });
  await call(db, "POST", "/api/auth/register", { username: "alt3", password: "secret123" });
  db._users.forEach((u, i) => { if (i > 0) u.register_ip = "samehash"; });
  const scan = await call(db, "POST", "/api/admin/scan", {}, admin.body.token);
  assert.equal(scan.status, 200);
  assert.ok(scan.body.created >= 2);
  const flags = await call(db, "GET", "/api/admin/flags", undefined, admin.body.token);
  assert.ok(flags.body.flags.length >= 2);
  assert.ok(flags.body.lowCredit.length >= 1);
  const first = flags.body.flags[0];
  const before = db._users.find((u) => u.id === first.user_id).credit;
  const conf = await call(db, "POST", "/api/admin/flags", { id: first.id, action: "confirm" }, admin.body.token);
  assert.equal(conf.body.credit, before - first.deduct);
  const second = flags.body.flags[1];
  await call(db, "POST", "/api/admin/flags", { id: second.id, action: "ignore" }, admin.body.token);
  assert.equal(db._flags.find((f) => f.id === second.id).status, "ignored");
  // 非开发者不能扫描
  const user = await call(db, "POST", "/api/auth/register", { username: "normal1", password: "secret123" });
  assert.equal((await call(db, "POST", "/api/admin/scan", {}, user.body.token)).status, 403);
});

test("admin game view + ai review config/review (mocked DeepSeek)", async () => {
  const db = fakeDb();
  const admin = await call(db, "POST", "/api/auth/register", { username: "gboss", password: "secret123" });
  db._users[0].role = "developer";
  const white = await call(db, "POST", "/api/auth/register", { username: "gwhite", password: "secret123" });
  const black = await call(db, "POST", "/api/auth/register", { username: "gblack", password: "secret123" });
  const created = await call(db, "POST", "/api/rooms", { side: "white", timeMinutes: 0 }, white.body.token);
  const code = created.body.room.code;
  await call(db, "POST", "/api/rooms/join", { code }, black.body.token);
  await call(db, "POST", `/api/rooms/${code}/move`, { move: "e2e4", ply: 0 }, white.body.token);
  await call(db, "POST", `/api/rooms/${code}/move`, { move: "e7e5", ply: 1 }, black.body.token);
  await call(db, "POST", `/api/rooms/${code}/move`, { move: "g1f3", ply: 2 }, white.body.token);
  await call(db, "POST", `/api/rooms/${code}/move`, { move: "b8c6", ply: 3 }, black.body.token);
  await call(db, "POST", `/api/rooms/${code}/resign`, {}, white.body.token);

  // 完整对局接口：仅开发者
  assert.equal((await call(db, "GET", `/api/admin/rooms/${code}/game`, undefined, white.body.token)).status, 403);
  const game = await call(db, "GET", `/api/admin/rooms/${code}/game`, undefined, admin.body.token);
  assert.equal(game.status, 200);
  assert.deepEqual(game.body.game.moves, ["e2e4", "e7e5", "g1f3", "b8c6"]);
  assert.equal(game.body.game.white.username, "gwhite");
  assert.equal(game.body.game.result, "0-1");

  // 扫描标记带 room_code
  await call(db, "POST", "/api/admin/scan", {}, admin.body.token);
  const flags = await call(db, "GET", "/api/admin/flags", undefined, admin.body.token);
  const flag = flags.body.flags.find((f) => f.kind === "abnormal_game");
  assert.ok(flag);
  assert.equal(flag.room_code, code);

  // 未绑定时 AI 评审报错且提示去绑定
  const unbound = await call(db, "POST", "/api/admin/ai-review", { flag_id: flag.id }, admin.body.token);
  assert.equal(unbound.status, 400);
  assert.ok(unbound.body.error.includes("尚未绑定"));

  // 绑定配置：GET 只回掩码，绝不回明文
  const cfg0 = await call(db, "GET", "/api/admin/ai-config", undefined, admin.body.token);
  assert.equal(cfg0.body.config.bound, false);
  assert.equal(cfg0.body.config.baseUrl, "https://api.deepseek.com");
  const saved = await call(db, "POST", "/api/admin/ai-config",
    { apiKey: "sk-testkey12345678", baseUrl: "https://api.deepseek.com/", model: "deepseek-chat" }, admin.body.token);
  assert.equal(saved.body.config.bound, true);
  assert.equal(saved.body.config.keyMasked, "****5678");
  assert.ok(!JSON.stringify(saved.body).includes("sk-testkey"));
  const cfg1 = await call(db, "GET", "/api/admin/ai-config", undefined, admin.body.token);
  assert.ok(!JSON.stringify(cfg1.body).includes("sk-testkey"));
  assert.equal((await call(db, "GET", "/api/admin/ai-config", undefined, white.body.token)).status, 403);

  // mock DeepSeek 返回结构化评审，结果存到标记上
  const realFetch = globalThis.fetch;
  let seenAuth = "";
  globalThis.fetch = async (url, opts) => {
    seenAuth = opts.headers.Authorization;
    assert.ok(String(url).endsWith("/chat/completions"));
    return new Response(JSON.stringify({
      choices: [{ message: { content: '{"abnormal":true,"confidence":72,"reason":"短局认输疑似喂分","suggestedDeduct":"5"}' } }],
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const review = await call(db, "POST", "/api/admin/ai-review", { flag_id: flag.id }, admin.body.token);
    assert.equal(review.status, 200);
    assert.equal(review.body.review.abnormal, true);
    assert.equal(review.body.review.confidence, 72);
    assert.equal(review.body.review.suggestedDeduct, "5");
    assert.equal(seenAuth, "Bearer sk-testkey12345678");
  } finally {
    globalThis.fetch = realFetch;
  }
  const flags2 = await call(db, "GET", "/api/admin/flags", undefined, admin.body.token);
  const flag2 = flags2.body.flags.find((f) => f.id === flag.id);
  assert.equal(flag2.ai_review.suggestedDeduct, "5");
  // AI 只建议，不自动扣分
  assert.equal(db._users[1].credit, 100);
});

function mockAi(content) {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return { restore: () => { globalThis.fetch = realFetch; }, calls: () => calls };
}

test("ai auto review on scan + toggle off + batch flags", async () => {
  const db = fakeDb();
  const admin = await call(db, "POST", "/api/auth/register", { username: "aboss", password: "secret123" });
  db._users[0].role = "developer";
  for (const n of ["aalt1", "aalt2", "aalt3"]) {
    await call(db, "POST", "/api/auth/register", { username: n, password: "secret123" });
  }
  db._users.forEach((u, i) => { if (i > 0) u.register_ip = "samehash2"; });
  await call(db, "POST", "/api/admin/ai-config",
    { apiKey: "sk-testkey-9999", baseUrl: "https://api.deepseek.com", model: "deepseek-chat" }, admin.body.token);
  const cfg = await call(db, "GET", "/api/admin/ai-config", undefined, admin.body.token);
  assert.equal(cfg.body.config.autoScanReview, true);
  assert.equal(cfg.body.config.autoReportReview, true);

  const mock = mockAi('{"abnormal":true,"confidence":80,"reason":"同IP多注册疑似小号","suggestedDeduct":"10"}');
  try {
    const scan = await call(db, "POST", "/api/admin/scan", {}, admin.body.token);
    assert.equal(scan.status, 200);
    assert.ok(scan.body.created >= 2);
    assert.equal(scan.body.aiReviewed, scan.body.created);
    assert.equal(mock.calls(), scan.body.created);
  } finally { mock.restore(); }
  const flags = await call(db, "GET", "/api/admin/flags", undefined, admin.body.token);
  assert.ok(flags.body.flags.every((f) => f.ai_review && f.ai_review.confidence === 80));
  // AI 只建议，不自动扣分
  assert.ok(db._users.slice(1).every((u) => u.credit === 100));

  // 批量确认扣分 + 重复批量跳过
  const ids = flags.body.flags.map((f) => f.id);
  const batch = await call(db, "POST", "/api/admin/flags", { ids, action: "confirm" }, admin.body.token);
  assert.equal(batch.body.processed, ids.length);
  assert.equal(batch.body.skipped, 0);
  const again = await call(db, "POST", "/api/admin/flags", { ids, action: "ignore" }, admin.body.token);
  assert.equal(again.body.processed, 0);
  assert.equal(again.body.skipped, ids.length);
  assert.ok(db._users.slice(1).some((u) => u.credit < 100));

  // 关掉自动评审后扫描不再调用 AI
  await call(db, "POST", "/api/admin/ai-config", { autoScanReview: false }, admin.body.token);
  const cfg2 = await call(db, "GET", "/api/admin/ai-config", undefined, admin.body.token);
  assert.equal(cfg2.body.config.autoScanReview, false);
  assert.equal(cfg2.body.config.bound, true);
});

test("report ai pre-review: auto on submit, manual, timeline, export", async () => {
  const db = fakeDb();
  const admin = await call(db, "POST", "/api/auth/register", { username: "pboss", password: "secret123" });
  db._users[0].role = "developer";
  const reporter = await call(db, "POST", "/api/auth/register", { username: "prep1", password: "secret123" });
  await call(db, "POST", "/api/auth/register", { username: "ptarget", password: "secret123" });
  const tid = db._users[2].id;
  await call(db, "POST", "/api/admin/ai-config",
    { apiKey: "sk-testkey-8888", baseUrl: "https://api.deepseek.com", model: "deepseek-chat" }, admin.body.token);

  const mock = mockAi('{"abnormal":true,"confidence":65,"reason":"聊天记录有辱骂","suggestedAction":"warn"}');
  try {
    const r = await call(db, "POST", "/api/report", { targetId: tid, reason: "骂人" }, reporter.body.token);
    assert.equal(r.status, 200);
    assert.equal(mock.calls(), 1); // 提交即自动预审（测试环境无 waitUntil，同步完成）
  } finally { mock.restore(); }
  const list = await call(db, "GET", "/api/admin/reports", undefined, admin.body.token);
  assert.equal(list.body.reports[0].ai_review.suggestedAction, "warn");
  assert.equal(list.body.reports[0].ai_review.confidence, 65);
  // 预审不自动处置
  assert.equal(db._users[2].credit, 100);
  assert.equal(list.body.reports[0].status, "open");

  // 手动预审 + 未绑定报错路径在旧测试覆盖；这里验证处置仍人工
  await call(db, "POST", "/api/admin/reports", { id: 1, action: "warn" }, admin.body.token);
  assert.equal(db._users[2].credit, 95);

  // 用户全景时间线
  const detail = await call(db, "GET", `/api/admin/users/${tid}/detail`, undefined, admin.body.token);
  assert.equal(detail.status, 200);
  assert.equal(detail.body.user.username, "ptarget");
  const kinds = detail.body.timeline.map((t) => t.kind);
  assert.ok(kinds.includes("注册"));
  assert.ok(kinds.includes("被举报"));
  assert.ok(kinds.includes("信誉"));
  assert.ok(detail.body.timeline[0].at >= detail.body.timeline[detail.body.timeline.length - 1].at);

  // CSV 导出数据源
  for (const type of ["users", "games", "credit"]) {
    const exp = await call(db, "GET", `/api/admin/export?type=${type}`, undefined, admin.body.token);
    assert.equal(exp.status, 200, type);
    assert.ok(Array.isArray(exp.body.rows), type);
  }
  const creditExp = await call(db, "GET", "/api/admin/export?type=credit", undefined, admin.body.token);
  assert.ok(creditExp.body.rows.some((r) => r.username === "ptarget" && r.delta === -5));
  assert.equal((await call(db, "GET", "/api/admin/export?type=users", undefined, reporter.body.token)).status, 403);
});

test("management login rejects ordinary accounts before creating a session", async () => {
  const db = fakeDb();
  const user = await call(db, "POST", "/api/auth/register", { username: "regular", password: "testpass123" });
  const denied = await call(db, "POST", "/api/auth/admin-login", { username: "regular", password: "testpass123" });
  assert.equal(denied.status, 403);
  const me = await call(db, "GET", "/api/me", undefined, user.body.token);
  assert.equal(me.status, 200);
});

test("puzzle check table stays in sync with frontend PUZZLES", () => {
  const appJs = readFileSync(new URL("../assets/js/app.js", import.meta.url), "utf8");
  const apiJs = readFileSync(new URL("../functions/api/[[path]].js", import.meta.url), "utf8");
  const puzzles = JSON.parse(appJs.match(/var PUZZLES = (\[[\s\S]*?\]);/)[1]);
  const checks = JSON.parse(apiJs.match(/const PUZZLE_CHECKS = (\[[\s\S]*?\n\]);/)[1]);
  assert.equal(checks.length, puzzles.length);
  puzzles.forEach((p, i) => {
    assert.equal(checks[i][0], p.fen, "fen mismatch at " + i);
    assert.equal(checks[i][1] || null, p.solution ? p.solution.join(" ") : null,
      "solution mismatch at " + i);
  });
});

test("puzzle progress: verified moves counted, wrong/old-client not counted", async () => {
  const db = fakeDb();
  // 活动窗口拉满，避免测试随真实日期过期
  db._settings.set("activities", JSON.stringify({
    early: { enabled: true, start: 0, end: 4102444800000 },
  }));
  const user = await call(db, "POST", "/api/auth/register", { username: "puzzler", password: "secret123" });
  const token = user.body.token;
  const progress = (body) => call(db, "POST", "/api/activity/progress", body, token);

  // 带标准解的题（idx 49 解 d7d8）：正确走法记进度，重复上报不重复记
  const ok = await progress({ type: "puzzle", puzzleIdx: 49, moves: ["d7d8"] });
  assert.equal(ok.status, 200);
  assert.deepEqual([ok.body.counted, ok.body.verified, ok.body.puzzles], [true, true, 1]);
  const again = await progress({ type: "puzzle", puzzleIdx: 49, moves: ["d7d8"] });
  assert.deepEqual([again.body.counted, again.body.verified], [false, true]);

  // 无标准解的一步将杀题（idx 0，车 a1-a8 将杀）：服务端重放验证
  const mate = await progress({ type: "puzzle", puzzleIdx: 0, moves: ["a1a8"] });
  assert.deepEqual([mate.body.counted, mate.body.verified, mate.body.puzzles], [true, true, 2]);

  // 升变后缀可省略（idx 69 解 a7a8q，只报 coord 也通过）
  const promo = await progress({ type: "puzzle", puzzleIdx: 69, moves: ["a7a8"] });
  assert.deepEqual([promo.body.counted, promo.body.verified], [true, true]);

  // 走法错误：不记进度
  const wrong = await progress({ type: "puzzle", puzzleIdx: 1, moves: ["a1a7"] });
  assert.equal(wrong.status, 200);
  assert.deepEqual([wrong.body.counted, wrong.body.verified, wrong.body.reason],
    [false, false, "moves_mismatch"]);
  const wrongSeq = await progress({ type: "puzzle", puzzleIdx: 50, moves: ["h4h7"] });
  assert.deepEqual([wrongSeq.body.counted, wrongSeq.body.verified], [false, false]);

  // 旧客户端无 moves：降级不记、不报错；之后带正确走法仍可记
  const legacy = await progress({ type: "puzzle", puzzleIdx: 2 });
  assert.equal(legacy.status, 200);
  assert.deepEqual([legacy.body.counted, legacy.body.verified, legacy.body.reason],
    [false, false, "moves_required"]);
  const after = await progress({ type: "puzzle", puzzleIdx: 2, moves: ["b1b8"] });
  assert.deepEqual([after.body.counted, after.body.verified], [true, true]);

  // 题号越界仍 400；已记总数与库里一致（49/0/69/2 共 4 题）
  assert.equal((await progress({ type: "puzzle", puzzleIdx: 9999, moves: ["a1a8"] })).status, 400);
  assert.equal(db._puzzleDone.size, 4);
  assert.equal(db._activityProgress.get(user.body.user.id).puzzles, 4);
});

test("turnstile: skipped when unconfigured, enforced when secret set", async () => {
  const db = fakeDb();
  // 未配置：config/health 的 sitekey 为 null，注册不带 token 照常
  const cfg0 = await call(db, "GET", "/api/config");
  assert.deepEqual([cfg0.status, cfg0.body.turnstileSiteKey], [200, null]);
  const health0 = await call(db, "GET", "/api/health");
  assert.equal(health0.body.turnstileSiteKey, null);
  const plain = await call(db, "POST", "/api/auth/register", { username: "nots", password: "secret123" });
  assert.equal(plain.status, 200);

  // 已配置：config 暴露 sitekey（不暴露 secret）
  const env = { TURNSTILE_SECRET: "test-secret", TURNSTILE_SITE_KEY: "test-site-key" };
  const cfg1 = await call(db, "GET", "/api/config", undefined, undefined, { env });
  assert.equal(cfg1.body.turnstileSiteKey, "test-site-key");
  assert.ok(!JSON.stringify(cfg1.body).includes("test-secret"));

  const realFetch = globalThis.fetch;
  const seen = [];
  let siteverifyOk = false;
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), body: String(init && init.body || "") });
    return { ok: true, json: async () => ({ success: siteverifyOk }) };
  };
  try {
    // 无 token：直接 400 双语，不调 siteverify、不建号
    const noToken = await call(db, "POST", "/api/auth/register",
      { username: "tsuser", password: "secret123" }, undefined, { env });
    assert.equal(noToken.status, 400);
    assert.match(noToken.body.error, /人机验证失败/);
    assert.match(noToken.body.message, /Human verification failed/);
    assert.equal(seen.length, 0);

    // token 校验失败：400 双语，siteverify 收到 secret+response
    const bad = await call(db, "POST", "/api/auth/register",
      { username: "tsuser", password: "secret123", turnstileToken: "bad-token" }, undefined, { env });
    assert.equal(bad.status, 400);
    assert.match(bad.body.error, /Human verification failed/);
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
    assert.ok(seen[0].body.includes("secret=test-secret"));
    assert.ok(seen[0].body.includes("response=bad-token"));
    assert.ok(!db._users.some((u) => u.username === "tsuser"));

    // token 校验通过：注册成功
    siteverifyOk = true;
    const good = await call(db, "POST", "/api/auth/register",
      { username: "tsuser", password: "secret123", turnstileToken: "good-token" }, undefined, { env });
    assert.equal(good.status, 200);
    assert.ok(good.body.token);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("room polling: sinceVersion/If-None-Match unchanged, version bumps on change", async () => {
  const db = fakeDb();
  const a = await call(db, "POST", "/api/auth/register", { username: "poll-a", password: "secret123" });
  const b = await call(db, "POST", "/api/auth/register", { username: "poll-b", password: "secret123" });
  const created = await call(db, "POST", "/api/rooms", { side: "white", timeMinutes: 0 }, a.body.token);
  const code = created.body.room.code;
  assert.equal(created.body.room.version, 1);

  const full = await call(db, "GET", `/api/rooms/${code}`, undefined, a.body.token);
  assert.equal(full.body.room.version, 1);
  const etag = full.headers.get("etag");
  assert.equal(etag, `"room-${code}-v1"`);

  // 版本未变：小包 unchanged，无 room 字段
  const un1 = await call(db, "GET", `/api/rooms/${code}?sinceVersion=1`, undefined, a.body.token);
  assert.deepEqual([un1.status, un1.body.ok, un1.body.unchanged, un1.body.version],
    [200, true, true, 1]);
  assert.equal(un1.body.room, undefined);
  const un2 = await call(db, "GET", `/api/rooms/${code}`, undefined, a.body.token,
    { headers: { "If-None-Match": etag } });
  assert.equal(un2.body.unchanged, true);

  // 对手加入后 version 递增，旧 sinceVersion 拿到完整房间
  const joined = await call(db, "POST", "/api/rooms/join", { code }, b.body.token);
  assert.equal(joined.body.room.version, 2);
  const afterJoin = await call(db, "GET", `/api/rooms/${code}?sinceVersion=1`, undefined, a.body.token);
  assert.equal(afterJoin.body.unchanged, undefined);
  assert.deepEqual([afterJoin.body.room.status, afterJoin.body.room.version], ["active", 2]);

  // 走子后再递增；新版本轮询 unchanged，旧 ETag 拿到完整房间
  const moved = await call(db, "POST", `/api/rooms/${code}/move`, { move: "e2e4", ply: 0 }, a.body.token);
  assert.equal(moved.body.room.version, 3);
  const un3 = await call(db, "GET", `/api/rooms/${code}?sinceVersion=3`, undefined, b.body.token);
  assert.deepEqual([un3.body.unchanged, un3.body.version], [true, 3]);
  const stale = await call(db, "GET", `/api/rooms/${code}`, undefined, b.body.token,
    { headers: { "If-None-Match": etag } });
  assert.deepEqual(stale.body.room.moves, ["e2e4"]);
});

test("recovery code: register issues, reset rotates, old code dies", async () => {
  const db = fakeDb();
  const reg = await call(db, "POST", "/api/auth/register", { username: "recuser", password: "secret123" });
  assert.equal(reg.status, 200);
  assert.match(reg.body.recoveryCode, /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
  assert.ok(!JSON.stringify(db._users).includes(reg.body.recoveryCode.replace(/-/g, "")));
  const bad = await call(db, "POST", "/api/auth/reset-with-recovery",
    { username: "recuser", recoveryCode: "AAAA-AAAA-AAAA-AAAA", newPassword: "newpass123" });
  assert.equal(bad.status, 401);
  const reset = await call(db, "POST", "/api/auth/reset-with-recovery",
    { username: "recuser", recoveryCode: reg.body.recoveryCode.toLowerCase(), newPassword: "newpass123" });
  assert.equal(reset.status, 200);
  assert.ok(reset.body.recoveryCode && reset.body.recoveryCode !== reg.body.recoveryCode);
  const reuse = await call(db, "POST", "/api/auth/reset-with-recovery",
    { username: "recuser", recoveryCode: reg.body.recoveryCode, newPassword: "another123" });
  assert.equal(reuse.status, 401);
  const login = await call(db, "POST", "/api/auth/login", { username: "recuser", password: "newpass123" });
  assert.equal(login.status, 200);
  const me = await call(db, "GET", "/api/me", undefined, login.body.token);
  assert.equal(me.body.hasRecoveryCode, true);
  const regenBad = await call(db, "POST", "/api/auth/recovery-code", { password: "wrong" }, login.body.token);
  assert.equal(regenBad.status, 401);
  const regen = await call(db, "POST", "/api/auth/recovery-code", { password: "newpass123" }, login.body.token);
  assert.equal(regen.status, 200);
  assert.match(regen.body.recoveryCode, /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
});

test("delete account: password + username confirm, developer forbidden", async () => {
  const db = fakeDb();
  const reg = await call(db, "POST", "/api/auth/register", { username: "deluser", password: "secret123" });
  const wrongName = await call(db, "POST", "/api/auth/delete-account",
    { password: "secret123", confirmUsername: "nope" }, reg.body.token);
  assert.equal(wrongName.status, 400);
  const wrongPw = await call(db, "POST", "/api/auth/delete-account",
    { password: "wrong", confirmUsername: "deluser" }, reg.body.token);
  assert.equal(wrongPw.status, 401);
  const ok = await call(db, "POST", "/api/auth/delete-account",
    { password: "secret123", confirmUsername: "deluser" }, reg.body.token);
  assert.equal(ok.status, 200);
  assert.equal(db._users.length, 0);
  const login = await call(db, "POST", "/api/auth/login", { username: "deluser", password: "secret123" });
  assert.equal(login.status, 401);

  const dev = await call(db, "POST", "/api/auth/register", { username: "devuser", password: "secret123" });
  db._users[0].role = "developer";
  const forbidden = await call(db, "POST", "/api/auth/delete-account",
    { password: "secret123", confirmUsername: "devuser" }, dev.body.token);
  assert.equal(forbidden.status, 403);
  assert.equal(db._users.length, 1);
});

test("block stranger dms rejects non-friend sender", async () => {
  const db = fakeDb();
  const a = await call(db, "POST", "/api/auth/register", { username: "sender1", password: "secret123" });
  const b = await call(db, "POST", "/api/auth/register", { username: "receiver1", password: "secret123" });
  await call(db, "PUT", "/api/data", { data: { settings: { blockStrangerDms: true } }, version: 0 }, b.body.token);
  const blocked = await call(db, "POST", "/api/dms/" + b.body.user.id, { body: "hi" }, a.body.token);
  assert.equal(blocked.status, 403);
  await call(db, "PUT", "/api/data", { data: { settings: { blockStrangerDms: false } }, version: 1 }, b.body.token);
  const ok = await call(db, "POST", "/api/dms/" + b.body.user.id, { body: "hi" }, a.body.token);
  assert.equal(ok.status, 200);
});
