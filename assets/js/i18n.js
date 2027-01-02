/* ==========================================================================
   i18n：中文 / English 双语
   - 首次进入先选语言（localStorage ykx-chess.lang），选完可选注册账号
   - 英文模式用词典翻译界面文本（含动态渲染，MutationObserver 监听）
   - 设置页可随时切换；中文为原文，不做任何改动
   ========================================================================== */
(function () {
  "use strict";
  var LANG_KEY = "ykx-chess.lang";
  var ONBOARDED_KEY = "ykx-chess.onboarded";

  var DICT = {
    "每日谜题": "Daily puzzle", "免费开源 · 初学者平台": "Free & open source · For beginners",
    "免费 · 开源 · 免注册直接玩": "Free · Open source · No sign-up needed",
    "免费开源的初学者国际象棋平台": "Free, open-source chess for beginners",
    "20 节课程一步步学，117 道谜题练手感，简单 AI 陪你下第一盘。代码 MIT 开源，浏览器打开就能玩。": "Learn step by step with 20 lessons, practice with 117 puzzles, and play your first game against an easy AI. MIT open source, right in your browser.",
    "开始课程": "Start the course", "继续课程": "Continue the course",
    "一键开局 · 简单 AI": "Play now · Easy AI",
    "第一次下国际象棋？": "New to chess?",
    "不用注册：先上第一节课，或直接和简单 AI 下一盘": "No sign-up needed: take the first lesson, or play an easy AI game right away",
    "初学者课程": "Beginner course", "从棋子走法开始": "Start with how the pieces move",
    "打 AI 练习": "Practice vs AI",
    "默认简单档、不限时，点一下直接开局；想调难度和时限再进自定义。": "Easy level, no clock — one tap to start. Open custom setup to change difficulty or time.",
    "自定义对局 · 当前 ": "Custom game · now ",
"登录后和真人对弈、加好友、打排行榜。": "Sign in to play real people, add friends and climb the leaderboard.",
"会员天数": "Member days", "会员天数 · 专属头衔": "Member days · Exclusive titles", "去参加 →": "Join now →", "自研神经网络评估": "Self-trained neural-network evaluation",
    "无障碍": "Accessibility", "无障碍服务": "Accessibility options",
    "键盘操作": "Keyboard control", "方向键移动焦点，回车选子落子，Esc 取消": "Arrow keys move focus, Enter selects and moves, Esc cancels",
    "读屏播报": "Screen reader announcements", "棋盘格子标签与走法、将军、结果播报": "Square labels plus move, check and result announcements",
    "高对比主题": "High contrast theme", "黑底黄字与强对比边框": "Black background, yellow text, strong borders",
    "色盲友好棋子": "Colorblind-friendly pieces", "白子圆底、黑子方底加字母角标": "Round badges for White, square badges for Black, with letter marks",
    "大字体": "Large text", "标准": "Standard", "大号": "Large", "特大": "Extra large",
    "键盘：先点棋盘或用 Tab 聚焦格子，方向键移动，回车/空格选子与落子。": "Keyboard: click the board or Tab to a square, use arrow keys, Enter/Space to select and move.",
    "版本更新": "Update", "维护通知": "Maintenance", "活动通知": "Event",
    "暂无公告。": "No announcements yet.", "公告": "Announcement",
    "导入文件太大了（上限 1MB）": "Import file is too large (1MB limit)",
    "允许缩放": "Allow zoom",
    "开启后可使用浏览器缩放。": "Enable browser zoom for accessibility.",
    "协议中心": "Legal Center", "用户协议": "Terms of Service", "隐私协议": "Privacy Policy", "开源许可与致谢": "License & Credits",
    "同意": "I agree to", "与": "and",
    "请先同意用户协议与隐私协议": "Please accept the Terms of Service and Privacy Policy first.",
    "云端账号：登录后设置、战绩与对局库同步到云端，换设备登录即可恢复。": "Cloud account: settings, stats and your game library sync to the cloud and restore when you sign in on another device.",
    "返回登录": "Back to sign in",
    "我已年满 14 周岁（未达所在地独立同意年龄的，已取得监护人同意）": "I am at least 14 years old (and have a guardian's consent if I am below the local age of consent)",
    "我单独同意：账号与对局等数据存储于中国大陆境外的 Cloudflare 服务器并经其全球网络处理": "I separately consent to my account and game data being stored on Cloudflare servers outside mainland China and processed on its global network",
    "请确认你已年满 14 周岁": "Please confirm you are at least 14 years old.",
    "请单独同意数据存储于境外 Cloudflare 服务器": "Please give separate consent to data storage on Cloudflare servers outside mainland China.",
    "输入一遍恢复码，确认已保存": "Type the recovery code to confirm you saved it",
    "输入的恢复码不正确，请核对后重试": "That recovery code does not match. Check it and try again.",
    "屏蔽陌生人私信": "Block direct messages from strangers",
    "开启后只有好友可以给你发私信": "Only friends can send you direct messages",
    "举报用户": "Report user", "举报原因": "Reason", "说明发生了什么": "Describe what happened",
    "取消": "Cancel", "提交举报": "Submit report", "请填写举报原因": "Please enter a reason.",
    "举报将提交相关聊天记录，供人工与 AI 审核；请勿在举报中填写密码、恢复码等敏感信息。": "Your report will include relevant chat records for human and AI review. Do not include passwords, recovery codes or other sensitive information.",
    "对方已开启屏蔽陌生人私信，只有好友可以私信": "This user only accepts direct messages from friends.",
    "保存你的恢复码": "Save your recovery code",
    "这是你找回密码的唯一凭证，只显示这一次。账号不绑定邮箱或手机号，恢复码丢失将无法找回密码，请勿联系我们寻求找回。": "This is the only way to recover your password, shown only once. Accounts are not linked to email or phone; if you lose this code your password cannot be recovered. Please do not contact us for password recovery.",
    "复制恢复码": "Copy recovery code", "我已保存": "I have saved it",
    "恢复码": "Recovery code",
    "忘记密码时凭恢复码重置。恢复码只显示一次，丢失无法找回，请勿联系我们寻求找回密码。": "Reset a forgotten password with your recovery code. It is shown only once; if lost it cannot be recovered. Please do not contact us for password recovery.",
    "输入密码确认": "Enter password to confirm",
    "生成 / 重置恢复码": "Generate / reset recovery code",
    "注销账号": "Delete account",
    "注销后账号与云端数据将被删除，不可恢复。": "Your account and cloud data will be deleted permanently.",
    "输入密码": "Enter password",
    "输入你的用户名确认": "Type your username to confirm",
    "注销账号？": "Delete your account?",
    "账号与云端数据将被删除，不可恢复。": "Your account and cloud data will be deleted permanently.",
    "确认注销": "Delete permanently", "账号已注销": "Account deleted", "注销失败": "Deletion failed",
    "忘记密码？用恢复码重置": "Forgot password? Reset with recovery code",
    "新密码": "New password", "重置密码": "Reset password", "重置中…": "Resetting…",
    "密码已重置，请用新密码登录。新的恢复码请保存好。": "Password reset. Sign in with your new password and save the new recovery code.",
    "重置失败": "Reset failed", "生成失败": "Failed to generate",
    "云端账号：注册后设置、战绩与对局库会同步到云端，换设备登录即可恢复。密码至少 6 位；注册时会生成恢复码，忘记密码凭恢复码重置，恢复码丢失无法找回。": "Cloud account: settings, stats and game library sync across devices. Passwords need 6+ characters. Registration generates a recovery code for password resets; if you lose it, recovery is impossible.",
    "课程": "Course", "入门课程": "Beginner Course",
    "当前离线：可玩人机对战、谜题与课程，联网后自动同步": "You are offline: AI games, puzzles and lessons still work; sync resumes when you reconnect",
    "损失": "Loss",
    "一节一节学：看讲解，刷练习，通关解锁下一节。": "Learn step by step: read the lesson, solve the practice puzzles, unlock the next lesson.",
    "一节一节学，刷题通关解锁下一节。": "Learn step by step and unlock lessons by solving puzzles.",
    "两章 20 节：第一章打基础，第二章进阶，刷题通关解锁下一节。": "20 lessons in two chapters: basics first, then advanced play — solve puzzles to unlock the next lesson.",
    "第一章 · 基础入门（第 1-10 节）": "Chapter 1 · Basics (Lessons 1-10)",
    "第二章 · 进阶实战（第 11-20 节）": "Chapter 2 · Advanced Play (Lessons 11-20)",
    "20 节 · 两章": "20 lessons · 2 chapters",
    "10 节": "10 lessons", "已完成": "Completed", "节": "lessons",
    "练习": "Practice", "重刷本节": "Replay lesson", "继续学习": "Continue", "开始学习": "Start lesson",
    "完成上一节解锁": "Finish the previous lesson to unlock",
    "返回课程路径": "Back to course path", "返回课程": "Back to course",
    "上一步": "Previous", "下一步": "Next", "本节练习": "Practice for this lesson",
    "全部做对即可通关本节，解锁下一节。": "Solve them all to complete this lesson and unlock the next one.",
    "开始练习": "Start practice", "本节已通关 ✓": "Lesson complete ✓",
    "本节通关，下一节已解锁！": "Lesson complete — next lesson unlocked!",
    "这步不对，再想想": "Not that move — try again",
    "谜题完成": "Puzzle solved", "谜题：": "Puzzle: ",
    "白方两步将杀": "White to mate in two", "白方赢子": "White wins material",
    "一步将杀、两步将杀与战术赢子。每天一道今日谜题，其余随便刷。": "Mate in one, mate in two and tactical wins. One daily puzzle, the rest are free practice.",
    "底线车杀": "Back-rank rook mate", "底线后杀": "Back-rank queen mate",
    "学者将杀": "Scholar's mate", "后闷杀": "Queen smothered mate", "后底线": "Queen back-rank mate",
    "后将杀": "Queen mate", "车将杀": "Rook mate", "象将杀": "Bishop mate",
    "马将杀": "Knight mate", "兵将杀": "Pawn mate", "两步将杀": "Mate in two",
    "马叉": "Knight fork", "兵叉": "Pawn fork", "串击": "Skewer",
    "赢后": "Win the queen", "赢车": "Win the rook", "后叉": "Queen fork", "闷杀": "Smothered mate", "升变将杀": "Promotion mate",
    "站点维护中": "Under maintenance",
    "联机与账号功能暂时不可用，页面会自动检测恢复。": "Online play and accounts are temporarily unavailable. This page will detect recovery automatically.",
    "去登录（开发者豁免）": "Sign in (developer exempt)",
    "正在维护，请稍后再来。": "Maintenance in progress, please come back later.",
    "限时活动进行中": "Limited-time events are live",
    "早鸟 · 邀请好友 · 每日打卡，领会员天数和专属头衔": "Early bird, invite friends, daily check-in — earn membership days and exclusive titles",
    "早鸟 · 社区建议 · 邀请好友 · 每日打卡，领会员天数和专属头衔": "Early bird, community feedback, invite friends, daily check-in — earn membership days and exclusive titles",
    "去看看": "Take a look",
    "欢迎来到 ykx-chess": "Welcome to ykx-chess",
    "登录后同步战绩、联机对弈、参加活动": "Sign in to sync stats, play online and join events",
    "登录 / 注册": "Sign in / Register",
    "在线下棋": "Play online",
    "开始对局": "Play",
    "和 AI 下棋": "Play vs AI",
    "和朋友下棋": "Play a friend",
    "今日谜题": "Daily puzzle",
    "开始今日谜题": "Start daily puzzle",
    "按主题练习": "Practice by theme",
    "全部": "All",
    "未完成": "To do",
    "已完成": "Done",
    "暂无符合条件的题目": "No puzzles match this filter",
    "白方一步将杀": "White to mate in one",
    "白方一步将杀 · 🔥 连胜": "White to mate in one · 🔥 streak",
    "解决谜题": "Solve puzzle",
    "NNUE 挑战": "NNUE challenge",
    "自研神经网络评估，浏览器本地运行": "Self-trained neural-network evaluation, runs locally in your browser",
    "挑战 NNUE": "Challenge NNUE",
    "参加活动": "Join events",
    "更多玩法": "More ways to play",
    "谜题连胜": "Puzzle streak",
    "天": "days",
    "私信": "Messages",
    "还没有私信，去好友列表点「聊天」开始。": "No messages yet. Tap Chat on a friend to start.",
    "邀请好友": "Invite Friends",
    "朋友注册时填写你的 UID，邀请满 1 人领 7 天会员和头衔「棋友召集人」；被邀请的朋友注册即得 7 天会员。": "When a friend registers with your UID, invite 1 person to earn 7 membership days and an exclusive title; your friend also gets 7 membership days right away.",
    "朋友注册时填写你的 UID，邀请满 1 人领 7 天会员 + 头衔「棋友召集人」；被邀请的朋友注册即得 7 天会员。": "When a friend registers with your UID, invite 1 person to earn 7 membership days + an exclusive title; your friend also gets 7 membership days right away.",
    "我的邀请码（UID）：": "My invite code (UID): ",
    "已邀请人数": "Friends invited",
    "每日打卡": "Daily Check-in",
    "连续打卡 7 天，领 7 天会员和头衔「天天见」。": "Check in 7 days in a row to earn 7 membership days and an exclusive title.",
    "连续打卡 7 天，领 7 天会员 + 头衔「天天见」。": "Check in 7 days in a row to earn 7 membership days + an exclusive title.",
    "连续打卡天数": "Check-in streak (days)",
    "今日打卡": "Check in today",
    "今日已打卡": "Checked in today",
    "打卡成功，已连续": "Checked in! Streak: ",
    "打卡失败": "Check-in failed",
    "邀请人 UID（可选）": "Inviter UID (optional)",
    "6 位 UID": "6-digit UID",
    "连胜": "Streak",
    "天 · 最佳": " days · Best ",
    "棋友召集人": "Chess Recruiter",
    "天天见": "Every Day",
    "引擎首选走法": "Engine top choice",
    "你是老用户，已自动完成，可直接领取": "Existing user: auto-completed, claim now",
    "期间注册，完成任务领 7 天会员 + 头衔「早起的棋手有兵吃！」": "Register during the event and finish the tasks for 7 membership days + an exclusive title",
    "提交至少 2 条建议，至少 1 条有效（被采纳或指出真实问题），领 7 天会员 + 头衔「社区贡献达人」。": "Submit at least 2 suggestions, at least 1 valid (adopted or pointing out a real issue), for 7 membership days + an exclusive title.",
    "写下你的建议（10–500 字）": "Write your suggestion (10-500 characters)",
    "建议已提交，等待审核": "Suggestion submitted, awaiting review",
    "有效 ✓": "Valid ✓",
    "头衔已装备": "Title equipped", "头衔已拆卸": "Title unequipped", "处理中…": "Working…",
    "还没有头衔。参加活动，或成为会员/开发者后可在这里装备。": "No titles yet. Join events, or become a member/developer to equip titles here.",
    "把 ykx-chess 装到主屏幕": "Install ykx-chess on your home screen",
    "安装 ykx-chess": "Install ykx-chess",
    "装到主屏幕，像 App 一样打开，还能收推送通知。": "Add to your home screen to open like an app and receive push notifications.",
    "知道了": "Got it", "不用了": "No thanks", "安装": "Install",
    "NNUE 今日剩余": "NNUE games left today",
    "奖励已到账：": "Reward claimed: ",
    "天会员": " membership days",
    "领取失败": "Claim failed",
    "评估引擎": "Evaluation engine", "经典评估": "Classic eval",
    "神经网络 · 每日限额": "Neural net · daily limit",
    "NNUE 评估": "NNUE evaluation",
    "NNUE 评估需要登录后使用（普通用户每日 2 局，会员每日 5 局）": "Sign in to use NNUE evaluation (2 games/day, members 5/day)",
    "PeSTO 为经典评估，不限局数；NNUE 为自研神经网络评估，登录后可用。": "PeSTO is the classic evaluation with no limit; NNUE is our self-trained neural-network evaluation, available after sign-in.",
    "NNUE 今日额度加载中…": "Loading today's NNUE quota…",
    "加载 NNUE…": "Loading NNUE…",
    "NNUE 加载失败，请检查网络后重试": "Failed to load NNUE, check your connection and retry",
    "NNUE 额度不足": "NNUE quota exhausted",
    "NNUE 今日不限局数（开发者）": "NNUE unlimited today (developer)",
    "活动": "Events", "限时活动": "Limited-time events", "领会员": "Win membership",
    "早鸟活动与社区意见收集，领会员天数和专属头衔。": "Early-bird and community events: earn membership days and exclusive titles.",
    "限时活动：领会员天数和专属头衔。": "Limited-time events: earn membership days and exclusive titles.",
    "早鸟访问": "Early Bird", "社区意见收集": "Community Feedback",
    "我的头衔": "My Titles", "领取奖励": "Claim reward", "已领取": "Claimed", "未达标": "Not yet eligible",
    "提交建议": "Submit suggestion", "装备": "Equip", "拆卸": "Unequip", "装备中": "Equipped",
    "登录后参加": "Sign in to join", "待审核": "Pending review", "未通过": "Not accepted",
    "已提交建议": "Suggestions submitted", "有效建议": "Valid suggestions",
    "不同谜题": "Distinct puzzles", "联机对局": "Online games",
    "AI 对局（每局至少 10 步）": "AI games (10+ moves each)",
    "再完成 1 场联机对局，再领 3 天会员。": "Finish 1 online game to claim 3 more membership days.",
    "活动期间注册账号，完成 3 场 AI 对局 + 5 道不同谜题，领 7 天会员和头衔「早起的棋手有兵吃！」；再完成 1 场联机对局，再领 3 天会员。老用户自动完成，可直接领取。": "Register during the event, finish 3 AI games and 5 distinct puzzles to claim 7 membership days and an exclusive title. Finish 1 online game for 3 more days. Existing users complete it automatically.",
    "提交至少 2 条建议，其中至少 1 条被认定为有效（被采纳或指出真实问题），领 7 天会员和头衔「社区贡献达人」。": "Submit at least 2 suggestions with at least 1 judged valid (adopted or pointing out a real issue) to claim 7 membership days and an exclusive title.",
    "自研国际象棋引擎：人机对战、双人对战、残局训练、复盘分析与引擎测试台，全部在浏览器本地运行。": "A hand-written chess engine: play vs AI, 2 players, endgame training, game review and an engine test bench — all running locally in your browser.",
    "五档难度 AI，开局库与残局知识加持。": "Five AI levels with an opening book and endgame knowledge.",
    "两个人轮流在同一块棋盘上走子。": "Two people take turns on the same board.",
    "创建房间发邀请码，和朋友真人对弈。": "Create a room, share the invite code, play a friend.",
    "经典基础残局，引擎最优应招。": "Classic basic endgames with optimal engine defense.",
    "装载局面、跑搜索、做引擎自测。": "Load positions, run search, test the engine.",
    "搜索、评估、开局库与难度设计。": "Search, evaluation, opening book and difficulty design.",
    "棋盘材质、棋子套装、深色模式。": "Board textures, piece sets, dark mode.",
    "外观与设置": "Appearance & Settings",
    "新手从这里开始 →": "New here? Start →",
    "同屏": "Same screen", "邀请码": "Invite code", "原理": "Theory",
    "开局库": "Opening book", "残局知识": "Endgame knowledge",
    "引擎 Worker": "Engine worker",
    "已存对局": "Saved games", "开局热记录": "Opening heat",
    "局面访问计数": "Position visits", "引擎模式": "Engine mode",
    "主线程": "Main thread", "计算不阻塞界面": "Search never blocks the UI",
    "登录后记录战绩": "Sign in to track stats",
    "局（对局库）": "games (library)",
    "分享对局": "Share game", "先和 AI 练一局": "Practice vs AI first",
    "取消房间": "Cancel room", "等待对手加入": "Waiting for opponent",
    "自研引擎 · 网页版": "Homegrown engine · Web",
    "首页": "Home", "人机对战": "Play vs AI", "双人对战": "2 Players",
    "联机对战": "Online", "残局训练": "Endgame Training",
    "AI 算法说明": "How the AI Works", "AI 测试台": "AI Test Bench",
    "账号": "Account", "设置": "Settings", "我的项目": "My Projects",
    "未登录": "Not signed in", "登录": "Sign in", "注册": "Sign up",
    "退出登录": "Sign out", "注册并登录": "Sign up & sign in",
    "用户名": "Username", "昵称（可选）": "Nickname (optional)",
    "昵称": "Nickname", "显示名": "Display name", "密码": "Password",
    "确认密码": "Confirm password", "至少 4 位": "At least 4 characters",
    "2–16 个字符": "2–16 characters", "开始对局": "Start game",
    "立即同步": "Sync now", "开发者": "Developer", "会员": "Member",
    "总局数": "Games", "得分率": "Score rate", "胜 + 半和": "Wins + half draws",
    "与 AI 对局结算": "From AI games", "注册于": "Joined",
    "修改密码": "Change password", "原密码": "Current password",
    "新密码（至少 6 位）": "New password (6+ characters)",
    "联机与会员": "Online & membership", "申请会员": "Apply for membership",
    "信誉分": "Credit score", "信誉分加载中…": "Loading credit score…",
    "违规留言、被举报属实、异常对局或异常账号会扣信誉分；低于 90 警告，低于 80 再次警告，低于 60 / 40 / 20 分别封禁 1 / 7 / 30 天，清零永久封禁，重大违规直接永久封禁。无违规每天恢复 1 分。": "Rule-breaking messages, confirmed reports, abnormal games or accounts deduct credit. Below 90: warning. Below 80: warning again. Below 60 / 40 / 20: banned 1 / 7 / 30 days. Zero or serious violations: permanent ban. +1 per clean day.",
    "信誉警告：你的信誉分已低于 90，请遵守社区规则；低于 80 将再次警告，低于 60 将封禁 1 天。无违规每天恢复 1 分。": "Credit warning: your credit score is below 90. Please follow the community rules; below 80 you will be warned again, and below 60 you will be banned for 1 day. +1 per clean day.",
    "信誉警告：你的信誉分已低于 80，请遵守社区规则；低于 60 将封禁 1 天。无违规每天恢复 1 分。": "Credit warning: your credit score is below 80. Please follow the community rules; below 60 you will be banned for 1 day. +1 per clean day.",
    "申诉联系：": "Appeal: ", "GitHub 仓库": "GitHub repo",
    "你的账号已被强制下线或封禁，本地登录状态已清除。重新登录即可恢复（封禁账号登录时会显示原因）。申诉联系：Reddit u/MotionLab-Physics、GitHub 仓库 xieyuke2026-cpu/ykxchess、邮箱 ykxstudio@muse.ai。": "You were signed out or banned; local session cleared. Sign in again to continue (banned accounts see the reason). Appeal: Reddit u/MotionLab-Physics, GitHub xieyuke2026-cpu/ykxchess, email ykxstudio@muse.ai.",
    "每日建房上限 50、聊天上限 200 条/局": "50 rooms/day, 200 chat msgs/game",
    "会员申请已提交，等待开发者审批。": "Application submitted, awaiting developer approval.",
    "模式": "Mode", "执子": "Play as", "执白": "White", "执黑": "Black",
    "随机": "Random", "AI 难度": "AI level", "时限": "Time control",
    "不限时": "No clock", "分钟": "min", "返回首页": "Back home",
    "重新设置": "Change setup", "再来一局": "Rematch", "大厅": "Lobby",
    "悔棋": "Undo", "提示": "Hint", "翻转": "Flip", "求和": "Draw",
    "认输": "Resign", "导出 PGN": "Export PGN", "复制 FEN": "Copy FEN",
    "局面": "Position", "走子": "Moves", "复盘": "Review", "引擎": "Engine",
    "局面评估": "Evaluation", "白方": "White", "黑方": "Black",
    "白方行棋": "White to move", "黑方行棋": "Black to move",
    "准备就绪": "Ready", "均势": "Equal", "子力": "Material",
    "位置": "Position", "兵结构": "Pawn structure", "王安全": "King safety",
    "主动权": "Initiative", "开局": "Opening", "步数": "Moves",
    "将军": "Check", "将杀": "Checkmate", "逼和": "Stalemate",
    "和棋": "Draw", "协议和棋": "Draw by agreement",
    "快速匹配": "Quick match", "创建房间": "Create room",
    "加入房间": "Join room", "加入对局": "Join game", "加入": "Join",
    "输入 6 位邀请码": "6-character invite code",
    "房间类型": "Room type", "公开（大厅可见）": "Public (in lobby)",
    "私人（邀请码）": "Private (invite code)",
    "公开大厅": "Public lobby", "联机排行榜": "Online leaderboard",
    "我的房间": "My rooms", "观战": "Spectate", "进入": "Enter",
    "等待对手加入": "Waiting for opponent",
    "（5 分钟无人加入自动取消）": "(auto-cancels in 5 min)",
    "等待对方走子": "Waiting for opponent's move",
    "轮到你走": "Your move", "已结束": "Finished",
    "复制邀请码": "Copy invite code", "取消房间": "Cancel room",
    "房间聊天": "Room chat", "发送": "Send",
    "说点什么（有审查，文明发言）": "Say something (moderated, be nice)",
    "好棋！": "Good move!", "厉害": "Impressive", "再来一局？": "Rematch?",
    "稍等一下": "One moment", "承让": "Well played",
    "还没有消息，打个招呼吧。": "No messages yet. Say hello!",
    "观战模式只能看聊天，不能发言。": "Spectators can read chat but not post.",
    "对手已加入，开始对局": "Opponent joined. Game on!",
    "匹配成功，开局！": "Matched. Game on!",
    "已进入匹配队列，等待对手加入": "In queue, waiting for an opponent",
    "房间已取消": "Room cancelled",
    "已退出快速匹配，房间取消": "Left matchmaking, room cancelled",
    "等待超时，房间已自动取消": "Timed out, room auto-cancelled",
    "连不上服务器": "Cannot reach server",
    "登录已过期，请重新登录": "Session expired, please sign in again",
    "联机对战需要云端账号。登录或注册后可以创建房间、用邀请码和朋友对弈。":
      "Online play needs a cloud account. Sign in to create rooms and play friends with invite codes.",
    "去登录 / 注册": "Sign in / Sign up",
    "现在没有等待中的公开房间。点「快速匹配」或创建一个公开房间，等人来加入。":
      "No public rooms waiting. Use Quick match or create a public room.",
    "还没有人上榜，下完一局联机（至少 4 步）就有了。":
      "Nobody ranked yet. Finish an online game (4+ moves) to get ranked.",
    "我的联机 ELO": "My online ELO", "全服第": "Rank #",
    "名 / 共": " of ", "人": " players", "还没下过联机局": "no online games yet",
    "未上榜": "unranked", "已下": "played", "局": " games",
    "胜": "W", "负": "L", "和": "D",
    "接受和棋": "Accept draw", "拒绝": "Decline",
    "对方提议和棋": "Opponent offers a draw",
    "确认认输？": "Resign?", "联机对局认输后本局结束。": "Resigning ends this online game.",
    "取消": "Cancel", "确认": "Confirm", "保存": "Save", "删除": "Delete",
    "加载中…": "Loading…", "加载失败。": "Failed to load.",
    "外观": "Appearance", "主题": "Theme", "深色": "Dark", "浅色": "Light",
    "棋盘": "Board", "棋子": "Pieces", "音效": "Sound",
    "语言": "Language", "中文": "中文", "English": "English",
    "关于": "About", "版本": "Version",
    "三个经典基础残局，引擎会以最优走法应招，练到能稳定将杀为止。":
      "Three classic basic endgames. The engine defends optimally; practice until you mate reliably.",
    "搜索、评估、开局库与残局知识。": "Search, evaluation, opening book and endgame knowledge.",
    "FEN 装载、搜索参数、perft 自测、自我对弈、双难度对战与对局库。":
      "FEN loading, search parameters, perft, self-play and game library.",
    "初始局面": "Initial position", "战术局面": "Tactical position",
    "查看 PGN": "View PGN", "生成 PGN": "Generate PGN",
    "上一步": "Prev", "下一步": "Next", "终局": "End",
    "回到实况": "Back to live", "对局库": "Game library",
    "清空对局库？": "Clear game library?",
    "所有已存对局将被删除，此操作不可恢复。": "All saved games will be deleted. This cannot be undone.",
    "清空": "Clear", "已同步": "Synced", "同步中…": "Syncing…",
    "有改动待同步": "Changes pending sync", "云端": "Cloud",
    "本地账号": "Local account", "云端账号": "Cloud account",
    "难度": "Level", "入门": "Beginner", "简单": "Easy", "普通": "Normal",
    "困难": "Hard", "大师": "Master",
    "选择语言": "Choose your language",
    "注册账号（可选）": "Create an account (optional)",
    "注册后可以联机对战、云端同步战绩和设置。不注册也能玩人机和双人对战。":
      "An account unlocks online play and cloud sync. You can still play vs AI and 2-player without one.",
    "先逛逛": "Skip for now",
    "观战模式，不能走子": "Spectating: you cannot move",
    "对方回合": "Opponent's turn", "你的回合": "Your turn",
    "升变": "Promote to", "选择升变棋子": "Choose promotion piece",
    "超时": "Timeout", "认输": "Resigned",
    "50 步规则判和": "Draw by fifty-move rule",
    "三次重复局面判和": "Draw by threefold repetition",
    "子力不足判和": "Draw by insufficient material",
    "步": " moves", "个局面": " positions",
    "评分": "Score", "深度": "Depth", "节点": "Nodes",
    "最佳走法": "Best move", "思考中": "Thinking",
    "引擎待机": "Engine idle", "库": "Book",
    "胜率": "Win rate", "对局": "Game", "历史": "History",
    "暂无": "None", "无": "None",
    "申请已提交，等待开发者审批": "Application submitted",
    "密码已修改，其他设备已下线": "Password changed; other devices signed out",
    "原密码不正确": "Current password is incorrect",
    "消息未通过审查（包含违规内容）": "Message blocked by moderation",
    "发得太快了，慢一点": "Too fast, slow down",
    "你已被禁言": "You are muted",
    "本局聊天已达上限": "Chat limit reached for this game",
    "会员上限 200 条": "members get 200",
    "今日创建房间已达上限": "Daily room limit reached",
    "明天再来": "try again tomorrow",
    "你的联机权限已被关闭": "Your online permission is disabled",
    "房间不存在": "Room not found",
    "这是私人房间，不能观战": "Private room, spectating not allowed",
    "该账号已被封禁": "This account is banned",
    "用户名已存在": "Username already taken",
    "用户名或密码不正确": "Wrong username or password",
    "密码至少 6 位": "Password needs 6+ characters",
    "条件：联机满 5 局且 ELO 排名全服前 5%，开发者审批后开通。会员每日建房 50 个、聊天 200 条/局。":
      "Requires 5+ online games and top 5% ELO; developer approval. Members: 50 rooms/day, 200 chat msgs/game."
  };
  var KEYS = Object.keys(DICT).sort(function (a, b) { return b.length - a.length; });

  function lang() {
    try { return localStorage.getItem(LANG_KEY); } catch (e) { return null; }
  }
  function setLang(next) {
    try { localStorage.setItem(LANG_KEY, next); } catch (e) { /* ignore */ }
    document.documentElement.lang = next === "en" ? "en" : "zh-CN";
    if (next === "en") { translateTree(document.body); startObserver(); }
    else { location.reload(); }
  }

  function translateText(text) {
    if (!/[\u4e00-\u9fff]/.test(text)) { return text; }
    var out = text;
    for (var i = 0; i < KEYS.length; i++) {
      if (out.indexOf(KEYS[i]) >= 0) {
        out = out.split(KEYS[i]).join(DICT[KEYS[i]]);
      }
    }
    return out;
  }

  function translateTree(root) {
    if (!root) { return; }
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var nodes = [];
    while (walker.nextNode()) { nodes.push(walker.currentNode); }
    nodes.forEach(function (node) {
      var parent = node.parentElement;
      if (!parent || parent.closest("script,style,textarea,.chat-msg,.doc-panel")) { return; }
      var next = translateText(node.nodeValue);
      if (next !== node.nodeValue) { node.nodeValue = next; }
    });
    root.querySelectorAll("input[placeholder]").forEach(function (input) {
      var next = translateText(input.getAttribute("placeholder"));
      if (next) { input.setAttribute("placeholder", next); }
    });
  }

  var observer = null;
  function startObserver() {
    if (observer) { return; }
    observer = new MutationObserver(function (mutations) {
      mutations.forEach(function (m) {
        m.addedNodes.forEach(function (node) {
          if (node.nodeType === 1) { translateTree(node); }
          else if (node.nodeType === 3 && node.parentElement) {
            var next = translateText(node.nodeValue);
            if (next !== node.nodeValue) { node.nodeValue = next; }
          }
        });
        if (m.type === "characterData") {
          var next = translateText(m.target.nodeValue);
          if (next !== m.target.nodeValue) { m.target.nodeValue = next; }
        }
      });
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function overlay(html) {
    var wrap = document.createElement("div");
    wrap.className = "i18n-overlay";
    wrap.innerHTML = '<div class="i18n-card">' + html + "</div>";
    document.body.appendChild(wrap);
    return wrap;
  }

  function showRegisterPrompt() {
    var en = lang() === "en";
    var wrap = overlay(
      "<h2>" + (en ? "Create an account (optional)" : "注册账号（可选）") + "</h2>" +
      "<p>" + (en
        ? "An account unlocks online play and cloud sync. You can still play vs AI and 2-player without one."
        : "注册后可以联机对战、云端同步战绩和设置。不注册也能玩人机和双人对战。") + "</p>" +
      '<button class="btn primary block lg" id="i18nRegister">' + (en ? "Sign up" : "注册账号") + "</button>" +
      '<button class="btn ghost block" id="i18nSkip" style="margin-top:8px">' + (en ? "Skip for now" : "先逛逛") + "</button>"
    );
    function done() {
      try { localStorage.setItem(ONBOARDED_KEY, "1"); } catch (e) { /* ignore */ }
      wrap.remove();
    }
    wrap.querySelector("#i18nSkip").addEventListener("click", done);
    wrap.querySelector("#i18nRegister").addEventListener("click", function () {
      done();
      var chip = document.querySelector("[data-route='account']") ||
        document.getElementById("acctChip");
      if (chip) { chip.click(); }
      setTimeout(function () {
        var tab = document.getElementById("authTabRegister");
        if (tab) { tab.click(); }
      }, 300);
    });
  }

  function showLanguagePicker() {
    var wrap = overlay(
      "<h2>选择语言 / Language</h2>" +
      '<button class="btn primary block lg" id="i18nZh">中文</button>' +
      '<button class="btn block lg" id="i18nEn" style="margin-top:8px">English</button>'
    );
    wrap.querySelector("#i18nZh").addEventListener("click", function () {
      try { localStorage.setItem(LANG_KEY, "zh"); } catch (e) { /* ignore */ }
      wrap.remove();
      showRegisterPrompt();
    });
    wrap.querySelector("#i18nEn").addEventListener("click", function () {
      wrap.remove();
      setLang("en");
      showRegisterPrompt();
    });
  }

  function isEmbedHost() {
    var host = location.hostname || "";
    return /(^|\.)itch\.(io|zone)$/.test(host) || /(^|\.)crazygames\.com$/.test(host);
  }

  function init() {
    var current = lang();
    if (!current && isEmbedHost()) {
      // Game-portal embeds (itch.io / CrazyGames) start in English with no
      // language picker; players can switch to 中文 anytime in Settings.
      try {
        localStorage.setItem(LANG_KEY, "en");
        localStorage.setItem(ONBOARDED_KEY, "1");
      } catch (e) { /* ignore */ }
      current = "en";
    }
    if (!current) {
      showLanguagePicker();
      return;
    }
    document.documentElement.lang = current === "en" ? "en" : "zh-CN";
    if (current === "en") {
      translateTree(document.body);
      startObserver();
    }
    var onboarded = false;
    try { onboarded = Boolean(localStorage.getItem(ONBOARDED_KEY)); } catch (e) { /* ignore */ }
    if (!onboarded && !localStorage.getItem("ykx-chess.cloud.token")) {
      try { localStorage.setItem(ONBOARDED_KEY, "1"); } catch (e) { /* ignore */ }
    }
  }

  window.I18n = {
    get lang() { return lang() || "zh"; },
    setLang: setLang,
    isEmbedHost: isEmbedHost,
    translateText: translateText
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
