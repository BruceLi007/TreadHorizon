#!/usr/bin/env node
/**
 * 删除一个账号及其全部数据（维护用，2026-12-03 用户要求「把样板间的数据和测试账号都删了」）。
 *
 * 为什么需要它：place / visit / media 的 user_id 是「可空、无外键」的（local 模式为 NULL），
 * 删 user 行不会级联删这些业务行，所以要按顺序手工删；文件（素材库 / 缩略图 / 分享副本 / 头像）
 * 也不归数据库管，这里一并清掉。
 *
 * 用法（在 app 目录、用和服务端同一套 env 运行；服务端可以开着）：
 *   node scripts/remove-user.mjs <username>          # 只打印要删什么（dry-run，默认）
 *   node scripts/remove-user.mjs <username> --yes    # 真的删
 *   node scripts/remove-user.mjs --yes               # 不写用户名 → 用 env 的 DEMO_USERNAME
 *
 * 安全：
 * - 拒绝删管理员（role=admin）；
 * - 默认 dry-run，必须显式 `--yes`；
 * - DB 改动在一个事务里，失败自动回滚；文件删除在 DB 提交之后做（失败只留孤儿文件，不丢数据）。
 */
import { existsSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG } from '../server/config.mjs';
import { db } from '../server/db.mjs';

const args = process.argv.slice(2);
const yes = args.includes('--yes');
const nameArg = args.find((a) => !a.startsWith('--')) || '';
const username = nameArg || CONFIG.demoUsername || '';

if (!username) {
  console.error('用法：node scripts/remove-user.mjs <username> [--yes]（或先设 DEMO_USERNAME）');
  process.exit(2);
}

const row = db.prepare('SELECT * FROM user WHERE username = ?').get(username);
if (!row) {
  console.error(`找不到账号：${username}`);
  process.exit(1);
}
if (row.role === 'admin') {
  console.error(`拒绝删除管理员账号：${username}（如确需删除，请先手工降级并确认没有别的管理员）。`);
  process.exit(1);
}

const uid = row.id;
const one = (sql, ...p) => Number(db.prepare(sql).get(...p)?.n || 0);
const stats = {
  places: one('SELECT COUNT(*) AS n FROM place WHERE user_id = ?', uid),
  visits: one('SELECT COUNT(*) AS n FROM visit WHERE user_id = ?', uid),
  media: one('SELECT COUNT(*) AS n FROM media WHERE user_id = ?', uid),
  shares: one('SELECT COUNT(*) AS n FROM share WHERE user_id = ?', uid),
  snapshot: one('SELECT COUNT(*) AS n FROM snapshot WHERE user_id = ?', uid),
  sessions: one('SELECT COUNT(*) AS n FROM session WHERE user_id = ?', uid),
};

/** 该账号会涉及的所有文件 / 目录（不存在的会跳过） */
const targets = [
  { kind: '素材库', path: join(CONFIG.mediaRoot, uid) },
  { kind: '快照素材', path: join(CONFIG.mediaRoot, 'snapshot', uid) },
  { kind: '缩略图缓存', path: join(CONFIG.thumbDir, uid) },
  { kind: '分享副本', path: join(CONFIG.dataDir, 'shares', uid) },
  { kind: '头像', path: join(CONFIG.dataDir, 'avatars', `${uid}.webp`) },
];

const dirSize = (p) => {
  try {
    const st = statSync(p);
    if (!st.isDirectory()) return st.size;
    let total = 0;
    for (const ent of readdirSync(p, { withFileTypes: true })) {
      total += dirSize(join(p, ent.name));
    }
    return total;
  } catch {
    return 0;
  }
};
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;

console.log(`账号：${username}（${uid}）  显示名：${row.display_name || '—'}  状态：${row.status}`);
console.log('数据库行：', JSON.stringify(stats));
console.log('文件 / 目录：');
for (const t of targets) {
  const hit = existsSync(t.path);
  console.log(`  - ${t.kind}：${hit ? `${t.path}（${mb(dirSize(t.path))}）` : `${t.path}（不存在，跳过）`}`);
}

if (!yes) {
  console.log('\n这是 dry-run：什么都不会删。确认无误后加 --yes 再跑一次。');
  process.exit(0);
}

/** 1) DB：一个事务里按依赖顺序删；最后删 user 行（node:sqlite 没有 db.transaction，手写 BEGIN/COMMIT） */
db.exec('BEGIN');
try {
  db.prepare(
    'DELETE FROM share_visitor WHERE share_id IN (SELECT id FROM share WHERE user_id = ?)'
  ).run(uid);
  db.prepare('DELETE FROM share WHERE user_id = ?').run(uid);
  db.prepare('DELETE FROM media WHERE user_id = ?').run(uid);
  db.prepare('DELETE FROM visit WHERE user_id = ?').run(uid);
  db.prepare('DELETE FROM place WHERE user_id = ?').run(uid);
  db.prepare('DELETE FROM snapshot WHERE user_id = ?').run(uid);
  db.prepare('DELETE FROM session WHERE user_id = ?').run(uid);
  db.prepare('DELETE FROM user_setting WHERE user_id = ?').run(uid);
  db.prepare('DELETE FROM quota_request WHERE user_id = ?').run(uid);
  db.prepare('UPDATE invite SET used_by = NULL, used_at = NULL WHERE used_by = ?').run(uid);
  db.prepare('DELETE FROM user WHERE id = ?').run(uid);
  db.exec('COMMIT');
} catch (e) {
  try {
    db.exec('ROLLBACK');
  } catch {
    /* ignore */
  }
  console.error('❌ 删除失败，已回滚：', e?.message || e);
  process.exit(1);
}

const left = db.prepare('SELECT COUNT(*) AS n FROM user WHERE id = ?').get(uid)?.n || 0;
if (left) {
  console.error('❌ 数据库里的账号行还在，请检查外键 / 事务。');
  process.exit(1);
}
console.log('\n✅ 数据库行已删除（place / visit / media / share / snapshot / session / setting / 配额申请 / 邀请码引用）。');

/** 2) 文件：DB 提交之后再删；失败只留下孤儿文件 */
let removed = 0;
for (const t of targets) {
  if (!existsSync(t.path)) continue;
  try {
    rmSync(t.path, { recursive: true, force: true });
    removed += 1;
    console.log(`  已删 ${t.kind}：${t.path}`);
  } catch (e) {
    console.warn(`  ⚠️ 删 ${t.kind} 失败：${t.path} — ${e?.message || e}`);
  }
}
console.log(`\n✅ 完成：账号 ${username} 及其数据已删除（文件项 ${removed} 个）。`);
console.log('提示：如果服务端跑着，重启一次更干净（清掉内存里的会话 / 缓存）；旧缩略图孤儿可后续用 purge:media 处理。');
