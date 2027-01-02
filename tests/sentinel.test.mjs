// 哨兵 Sentinel：分析接口 / 风险评分 / 审查扩充规则（真实 SQLite 种子数据）
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { onRequest } from "../functions/api/[[path]].js";

let DatabaseSync;
try { ({ DatabaseSync } = await import("node:sqlite")); } catch {}

const DAY = 86400000;

test("sentinel analytics, risk, scan rules, ai feedback", { skip: !DatabaseSync }, async () => {
  const sql = new DatabaseSync(":memory:");
  sql.exec(readFileSync(new URL("../db/schema.sql", import.meta.url), "utf8"));
  const DB = {
    prepare(query) {
      return {
        bind(...args) { this.args = args; return this; },
        args: [],
        async first() { return sql.prepare(query).get(...this.args) || null; },
        async all() { return { results: sql.prepare(query).all(...this.args) }; },
        async run() {
          const r = sql.prepare(query).run(...this.args);
          return { meta: { changes: r.changes, last_row_id: r.lastInsertRowid } };
        },
      };
    },
  };
  async function call(path, method = "GET", body, token) {
    const res = await onRequest({
      env: { DB },
      request: new Request("https://example.com" + path, {
        method,
        headers: token ? { Authorization: "Bearer " + token } : {},
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    });
    return { status: res.status, body: await res.json() };
  }

  const now = Date.now();
  // 开发者账号（走真实注册触发懒建表，再提权）
  const reg = await call("/api/auth/register", "POST",
    { username: "sentinelboss", password: "testpass123" });
  assert.equal(reg.status, 200);
  const devToken = reg.body.token;
  sql.prepare("UPDATE users SET role = 'developer' WHERE username = 'sentinelboss'").run();
  const devId = sql.prepare("SELECT id FROM users WHERE username='sentinelboss'").get().id;

  let seq = 100000;
  function seedUser(name, opts = {}) {
    seq++;
    const r = sql.prepare(
      "INSERT INTO users (uid, username, username_lower, nickname, salt, pass_hash, " +
      "iterations, role, elo, online_games, member, member_until, credit, register_ip, created_at) " +
      "VALUES (?, ?, ?, ?, 's', 'h', 1, 'user', ?, ?, ?, ?, ?, ?, ?)"
    ).run(String(seq), name, name, name, opts.elo ?? 1200, opts.games ?? 0,
      opts.member ? 1 : 0, opts.memberUntil ?? null, opts.credit ?? 100,
      opts.ip ?? null, opts.createdAt ?? now - DAY);
    return Number(r.lastInsertRowid);
  }
  function seedRoom(code, white, black, opts = {}) {
    sql.prepare(
      "INSERT INTO rooms (code, white_id, black_id, white_name, black_name, fen, moves, " +
      "turn, status, result, reason, time_minutes, white_ms, black_ms, last_move_at, " +
      "created_at, updated_at, version, created_by) VALUES " +
      "(?, ?, ?, 'w', 'b', 'fen', ?, 'white', 'finished', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)"
    ).run(code, white, black,
      JSON.stringify(Array.from({ length: opts.plies ?? 12 }, () => "e2e4")),
      opts.result ?? "1-0", opts.reason ?? "将死", opts.timeMinutes ?? 0,
      opts.whiteMs ?? 0, opts.blackMs ?? 0, opts.at ?? now - 3600000,
      opts.at ?? now - 3600000, opts.at ?? now - 3600000, white);
  }

  // 留存种子：10 天前注册且 1 天前活跃（回访）/ 10 天前注册无活跃
  const retained = seedUser("retained1", { createdAt: now - 10 * DAY, elo: 1350, member: 1 });
  seedUser("churned1", { createdAt: now - 10 * DAY, elo: 900 });
  sql.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) " +
    "VALUES ('h1', ?, ?, ?, ?)").run(retained, now - 10 * DAY, now + DAY, now - DAY);
  // 批量注册：同来源哈希 1 小时内 3 账号
  seedUser("burst1", { ip: "hashburst", createdAt: now - 2 * 3600000 });
  seedUser("burst2", { ip: "hashburst", createdAt: now - 2 * 3600000 + 60000 });
  seedUser("burst3", { ip: "hashburst", createdAt: now - 2 * 3600000 + 120000 });
  // 刷分：winner 对 loser 7 天内连赢 6 局短局
  const farmer = seedUser("farmer1", { elo: 1600, games: 20 });
  const feeder = seedUser("feeder1", { elo: 1000, games: 20, credit: 85 });
  for (let i = 0; i < 6; i++) {
    seedRoom("FARM0" + i, farmer, feeder,
      { plies: 10, result: "1-0", reason: "黑方认输", at: now - (i + 1) * 3600000 });
  }
  // 引擎嫌疑代理：限时局 6 局全胜、长局、时钟几乎没消耗、对手分散
  const suspect = seedUser("suspect1", { elo: 1900, games: 30 });
  for (let i = 0; i < 6; i++) {
    const opp = seedUser("opp" + i, { elo: 1700 });
    seedRoom("ENGN0" + i, suspect, opp, {
      plies: 44, result: "1-0", timeMinutes: 10,
      whiteMs: 590000, blackMs: 300000, at: now - (i + 2) * 3600000,
    });
  }
  // 私信高频：1 小时内 45 条给 6 位收件人
  const spammer = seedUser("spammer1", {});
  const recipients = [retained, farmer, feeder, suspect, devId,
    seedUser("rcpt1", {})];
  for (let i = 0; i < 45; i++) {
    sql.prepare("INSERT INTO dms (from_id, to_id, body, created_at) VALUES (?, ?, 'hi', ?)")
      .run(spammer, recipients[i % recipients.length], now - i * 1000);
  }
  // 谜题 + 活动
  sql.prepare("INSERT INTO user_puzzle_done (user_id, puzzle_idx, created_at) VALUES (?, 0, ?), (?, 1, ?)")
    .run(retained, now - 3600000, retained, now - 1800000);
  sql.prepare("INSERT INTO activity_progress (user_id, ai_games, puzzles, online_games, " +
    "claimed_early, checkin_streak, checkin_last) VALUES (?, 5, 2, 3, 1, 4, ?)")
    .run(retained, new Date(now + 8 * 3600000).toISOString().slice(0, 10));
  // AI 反馈：标记 1 条 AI 说异常且已确认（一致），1 条 AI 说不异常却确认（不一致）
  sql.prepare("INSERT INTO moderation_flags (user_id, kind, detail, deduct, status, " +
    "dedupe_key, created_at, ai_review) VALUES (?, 'abnormal_game', 'x', 5, 'confirmed', 'k1', ?, ?)")
    .run(feeder, now - DAY, JSON.stringify(
      { abnormal: true, confidence: 80, reason: "r", suggestedDeduct: "5" }));
  sql.prepare("INSERT INTO moderation_flags (user_id, kind, detail, deduct, status, " +
    "dedupe_key, created_at, ai_review) VALUES (?, 'abnormal_game', 'y', 5, 'confirmed', 'k2', ?, ?)")
    .run(feeder, now - DAY, JSON.stringify(
      { abnormal: false, confidence: 60, reason: "r", suggestedDeduct: "0" }));
  // 举报 AI 预审一致：AI 说成立，维护者 warn
  const rep = sql.prepare("INSERT INTO reports (reporter_id, target_id, reason, status, " +
    "created_at, ai_review) VALUES (?, ?, '骂人', 'closed', ?, ?)")
    .run(retained, spammer, now - DAY, JSON.stringify(
      { abnormal: true, confidence: 70, reason: "r", suggestedAction: "warn" }));
  sql.prepare("INSERT INTO admin_logs (actor, action, target, detail, created_at) " +
    "VALUES ('sentinelboss', '处理举报', ?, 'warn', ?)")
    .run("report#" + Number(rep.lastInsertRowid), now - DAY);

  try {
    // 非开发者拒绝
    const normal = await call("/api/auth/register", "POST",
      { username: "plainuser", password: "testpass123" });
    assert.equal((await call("/api/admin/analytics", "GET", undefined, normal.body.token)).status, 403);
    assert.equal((await call("/api/admin/risk", "GET", undefined, normal.body.token)).status, 403);

    // 分析接口
    const an2 = await call("/api/admin/analytics?days=14", "GET", undefined, devToken);
    assert.equal(an2.status, 200);
    assert.equal(an2.body.daily.length, 14);
    assert.ok(an2.body.summary.users >= 15);
    assert.equal(an2.body.summary.members, 1);
    assert.equal(an2.body.summary.puzzlesDone, 2);
    assert.ok(an2.body.summary.dauToday >= 1);
    const histSum = an2.body.elo.histogram.reduce((a, b) => a + b.count, 0);
    assert.equal(histSum, an2.body.elo.count);
    assert.ok(an2.body.retention.eligible >= 2);
    assert.ok(an2.body.retention.returned7d >= 1);
    assert.equal(an2.body.activity.claimed.early, 1);
    assert.equal(an2.body.activity.checkedInToday, 1);
    const lastDay = an2.body.daily[an2.body.daily.length - 1];
    assert.equal(lastDay.cumulativeUsers, an2.body.summary.users);
    assert.ok(!JSON.stringify(an2.body).includes("hashburst"));

    // 导出分析 CSV 数据源
    const exp = await call("/api/admin/export?type=analytics&days=7", "GET", undefined, devToken);
    assert.equal(exp.status, 200);
    assert.equal(exp.body.rows.length, 7);

    // 扫描新规则
    const scan = await call("/api/admin/scan", "POST", {}, devToken);
    assert.equal(scan.status, 200);
    assert.ok(scan.body.created >= 5, "created=" + scan.body.created);
    const flagsRes = await call("/api/admin/flags", "GET", undefined, devToken);
    const flags = flagsRes.body.flags;
    assert.ok(flags.some((f) => f.detail.includes("疑似刷分")));
    assert.ok(flags.some((f) => f.detail.includes("批量注册嫌疑")));
    assert.ok(flags.some((f) => f.detail.includes("私信高频")));
    const manual = flags.find((f) => f.kind === "manual_review");
    assert.ok(manual, "engine suspect manual_review flag");
    assert.equal(manual.deduct, 0);
    assert.ok(manual.detail.includes("不自动扣分"));
    assert.ok(flags.every((f) => typeof f.riskScore === "number"));
    const pending = flags.filter((f) => f.status === "pending");
    for (let i = 1; i < pending.length; i++) {
      assert.ok(pending[i - 1].riskScore >= pending[i].riskScore, "pending sorted by risk");
    }
    // 确认人工复盘标记不扣分
    const creditBefore = sql.prepare("SELECT credit FROM users WHERE id = ?")
      .get(manual.user_id).credit;
    const conf = await call("/api/admin/flags", "POST",
      { id: manual.id, action: "confirm" }, devToken);
    assert.equal(conf.status, 200);
    assert.equal(sql.prepare("SELECT credit FROM users WHERE id = ?")
      .get(manual.user_id).credit, creditBefore);

    // 风险列表 + AI 反馈一致率
    const risk = await call("/api/admin/risk", "GET", undefined, devToken);
    assert.equal(risk.status, 200);
    assert.ok(risk.body.risk.length >= 3);
    for (let i = 1; i < risk.body.risk.length; i++) {
      assert.ok(risk.body.risk[i - 1].score >= risk.body.risk[i].score);
    }
    assert.ok(risk.body.risk[0].reasons.length >= 1);
    assert.ok(!JSON.stringify(risk.body).includes("hashburst"));
    assert.equal(risk.body.aiFeedback.flags.resolved, 2);
    assert.equal(risk.body.aiFeedback.flags.agree, 1);
    assert.equal(risk.body.aiFeedback.flags.agreementRate, 50);
    assert.equal(risk.body.aiFeedback.reports.agree, 1);
    assert.equal(risk.body.aiFeedback.overall.resolved, 3);

    // 算法分析：规则命中/确认率/误报率/风险分布/AI趋势
    const algo = await call("/api/admin/algorithm", "GET", undefined, devToken);
    assert.equal(algo.status, 200);
    assert.ok(algo.body.totals.total >= 5);
    assert.ok(algo.body.rules.length >= 2);
    assert.ok(algo.body.rules.every((r) => typeof r.total === "number"));
    assert.equal(algo.body.riskDistribution.length, 3);
    assert.ok(Array.isArray(algo.body.aiTrend));
    const algoNoAuth = await call("/api/admin/algorithm");
    assert.notEqual(algoNoAuth.status, 200);

    // AI 全局分析：未绑定 Key 时 GET 历史为空、POST 报错不崩
    const ag = await call("/api/admin/ai-global", "GET", undefined, devToken);
    assert.equal(ag.status, 200);
    assert.equal(ag.body.bound, false);
    assert.deepEqual(ag.body.reports, []);
    const agPost = await call("/api/admin/ai-global", "POST", { days: 30 }, devToken);
    assert.equal(agPost.status, 400);

    // v1.37.3 实时大屏 / 告警 / 批量 / 模拟 / 详情增强
    const rt = await call("/api/admin/realtime", "GET", undefined, devToken);
    assert.equal(rt.status, 200);
    assert.equal(typeof rt.body.online, "number");
    assert.equal(typeof rt.body.today.registrations, "number");
    assert.equal(rt.body.alertsEnabled, true);
    const alertsOff = await call("/api/admin/alerts", "POST", { enabled: false }, devToken);
    assert.equal(alertsOff.body.enabled, false);
    const alertsGet = await call("/api/admin/alerts", "GET", undefined, devToken);
    assert.equal(alertsGet.body.enabled, false);
    await call("/api/admin/alerts", "POST", { enabled: true }, devToken);
    // 新注册触发开发者告警通知
    const before = sql.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = 'sentinel_register'").get(devId).n;
    const reg2 = await call("/api/auth/register", "POST", { username: "newbie99", password: "testpass123" });
    assert.equal(reg2.status, 200);
    const after = sql.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND type = 'sentinel_register'").get(devId).n;
    assert.equal(after, before + 1);
    // 批量发会员 + 批量禁言（开发者跳过）
    const batch = await call("/api/admin/users/batch", "POST",
      { ids: [retained, devId], action: "member", days: 7 }, devToken);
    assert.equal(batch.status, 200);
    assert.equal(batch.body.done, 2);
    const batchMute = await call("/api/admin/users/batch", "POST",
      { ids: [retained, devId], action: "mute", hours: 1 }, devToken);
    assert.equal(batchMute.body.done, 1);
    // 阈值模拟不保存
    const flagsBefore = sql.prepare("SELECT COUNT(*) AS n FROM moderation_flags").get().n;
    const sim = await call("/api/admin/algorithm/simulate", "POST",
      { params: { shortGamePlies: 10, sameOpponentGames: 3, bulkRegisterCount: 3, bulkRegisterWindowMin: 60, dmPerHour: 50 } }, devToken);
    assert.equal(sim.status, 200);
    assert.equal(typeof sim.body.current.shortResign, "number");
    assert.equal(typeof sim.body.simulated.oneWay, "number");
    assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM moderation_flags").get().n, flagsBefore);
    // 风险解释 + 误报案例 + 详情增强
    assert.ok(risk.body.risk[0].reasonDetails.length >= 1);
    assert.equal(typeof risk.body.risk[0].reasonDetails[0].points, "number");
    assert.ok(Array.isArray(algo.body.falsePositives));
    const detail = await call("/api/admin/users/" + retained + "/detail", "GET", undefined, devToken);
    assert.equal(detail.status, 200);
    assert.ok(Array.isArray(detail.body.timeline));
    assert.ok(Array.isArray(detail.body.ipHashes));
    assert.equal(typeof detail.body.stats.wins, "number");
    assert.equal(typeof detail.body.stats.dmsSent, "number");

    const insightsRes = await call("/api/admin/analytics?days=30", "GET", undefined, devToken);
    assert.equal(insightsRes.status, 200);
    assert.equal(insightsRes.body.funnel.steps.length, 5);
    assert.equal(insightsRes.body.funnel.steps[0].count, null);
    assert.equal(insightsRes.body.retentionCurve.length, 5);
    assert.equal(insightsRes.body.hourHeatmap.hours.length, 24);
    assert.ok(Array.isArray(insightsRes.body.eloFit.buckets));
    assert.equal(insightsRes.body.growthForecast.forecast.length, 7);
    assert.equal(typeof insightsRes.body.userSegments.active, "number");
  } finally {
    sql.close();
  }
});
