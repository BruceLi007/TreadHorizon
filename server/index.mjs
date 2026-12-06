import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyMultipart from '@fastify/multipart';
import fastifyCompress from '@fastify/compress';
import sharp from 'sharp';
import { randomUUID, createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, statSync, statfsSync, readdirSync, unlinkSync, rmSync, renameSync, copyFileSync, rmdirSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { join, extname, basename, resolve, sep, dirname } from 'node:path';
import { CONFIG, clearHome, getDefaultBackupDir, setBackupDir, setHome, setMediaRoot, setTdtKey } from './config.mjs';
// 2026-11-11 D-388：跨平台路径 helper —— 数据库里路径一律 POSIX `/`，读盘 / 写库统一走这里
import { absToRel, isInside, normalizeRel, relToAbs, safeResolve } from './paths.mjs';
import {
  AuthError,
  bootstrapAdmin,
  changePassword,
  clearLoginFailures,
  clearSessionCookie,
  consumeInvite,
  createInvite,
  createSession,
  createUser,
  destroySession,
  findUsableInvite,
  findUserByUsername,
  getUserSetting,
  getUserById,
  listInvites,
  listUsersWithUsage,
  loginKey,
  loginLockRemaining,
  pruneSessions,
  publicUser,
  QUOTA_MAX_BYTES,
  quotaBytesOf,
  readCookie,
  recordLoginFailure,
  resetPassword,
  revokeInvite,
  sameOrigin,
  saveSessionTdtKey,
  saveUserSetting,
  sessionCookie,
  sessionTdtKey,
  updateOwnDisplayName,
  updateUserByAdmin,
  userFromRequest,
  userUsage,
  verifyPassword,
} from './auth.mjs';
import { db, now, listPlaces, getPlace, stats, placesInRange, timeline, listTrash, trashCount, listCompanions } from './db.mjs';
// 2026-11-08 D-310：云端版每账号配额 + 扩容申请（申请 / 审批都在服务端）
import {
  cancelQuotaRequest,
  decideQuotaRequest,
  getQuotaRequest,
  insertQuotaRequest,
  listQuotaRequests,
  listQuotaRequestsForUser,
  pendingQuotaRequest,
  resolvePendingQuotaRequests,
} from './db.mjs';
import { parseStatsQuery, buildStats, cityLight, provinceLight } from './stats.mjs';
import { parsePhotosQuery, buildPhotos } from './photos.mjs';
import { secretStatus, setSecretPassword, verifySecret } from './secret.mjs';
import { searchPlace, reverseGeocode } from './tdt.mjs';
import { PHOTO_EXT, VIDEO_EXT, scanLibrary, buildPreview, publicPreview } from './importer.mjs';
// D-307（2026-11-08）：HEIC / HEIF 真实支持——sharp 预编译版没有 HEVC 解码器，
// 这里用 heic-convert（libheif-js wasm）先解成 JPEG 再交给 sharp 生成缩略图 / 预览 / 头像。
import { decodeHeicToJpeg, isHeicExt } from './heic.mjs';
// D-319（2026-11-08）：应用更新检查（本地安装版「设置 → 关于」显示是否有新版本）
import { checkForUpdate } from './update.mjs';
// M6 D-212 / D-213（2026-11-07）：每个账号自己的素材库根目录（普通用户 + 管理员各自管理自己的）
import {
  mediaBaseCustomized,
  mediaBaseFor,
  migrateMediaRoot,
} from './media-root.mjs';
import {
  BACKUP_UPLOAD_MAX_BYTES,
  BackupError,
  appVersion,
  backupFileName,
  buildBackupZip,
  cancelExportJob,
  getBackupStatus,
  getExportDownload,
  getExportStatus,
  getRestoreJobStatus,
  inspectBackupZip,
  isRestoring,
  listExportJobs,
  listRestoreJobs,
  newTmpZipPath,
  restoreBackup,
  setReminderDays,
  setSnooze,
  startExport,
  startRestoreJob,
  storeInspectToken,
} from './backup.mjs';
// M6 P2-3：普通用户「下载我的数据」（zip 导出 / 下载；2026-11-11 D-369 起云端不再提供自助恢复）
import { UserExportError, buildUserExportZip, userExportFileName } from './user-export.mjs';
import { ZipError } from './zip.mjs';
// 2026-11-14 D-416：分享（F-SHR-01）—— 公开只读接口 + 账号导入/列表/撤销 + 到期清理
import { countTrashShares, listTrashShares, pruneShares, registerShareRoutes, revokeAllSharesForUser } from './share.mjs';
import { listCloudSyncJobs, registerCloudRoutes } from './cloud.mjs';
import { registerSnapshotRoutes } from './snapshot.mjs';
// 2026-12-06 D-587：批量导入（照片 + 视频）—— 文件夹扫描 / 拍摄时间 / 按天整理 / 入库
import { initImportSessions, registerImportRoutes } from './import.mjs';
import {
  cancelShareExport,
  getShareExportStatus,
  listShareExportJobs,
  startShareExport,
} from './share-export.mjs';
// 首次初始化示例足迹（2026-11-09）：local 启动时 / multi 首次登录注册后生成 34 省省会示例数据
import { ensureStarterData } from './starter.mjs';

const MIME = {
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
  '.gif': 'image/gif', '.bmp': 'image/bmp', '.heic': 'image/heic', '.heif': 'image/heif',
  '.avif': 'image/avif', '.mp4': 'video/mp4', '.mov': 'video/quicktime',
  '.m4v': 'video/mp4', '.webm': 'video/webm', '.avi': 'video/x-msvideo', '.mkv': 'video/x-matroska',
};

// 2026-11-10（用户要求）：设置 → 素材库 展示「支持上传的格式」。
// 与上传白名单同源（server/importer.mjs 的 PHOTO_EXT / VIDEO_EXT），以后加格式只改这一处。
const PHOTO_FORMATS = [...PHOTO_EXT].sort();
const VIDEO_FORMATS = [...VIDEO_EXT].sort();

const app = Fastify({ logger: false, bodyLimit: 4 * 1024 * 1024, trustProxy: true });

// ───────────── M6 P2-2（D-202）：登录守卫 + 数据归属 ─────────────

/**
 * 只读展示模式（云端 `CLOUD_DISPLAY_ONLY=1` / 手机版 ≤820px）允许的写接口白名单。
 *
 * 2026-11-18 D-522 定：白名单 = 登录会话 / 账号自助 / 分享导入与管理 / 快照导入 / 秘密基地验证
 * —— 「本地客户端把内容推到云端」与「管理已上传分享」必需的通道。
 * 2026-11-19 D-533 抽成模块级常量：云端与手机版**共用同一份**，避免两处规则漂移。
 */
const DISPLAY_ONLY_ALLOW_PREFIX = [
  '/api/auth/',
  '/api/account/',
  '/api/admin/',
  '/api/shares',
  '/api/snapshot',
];
const DISPLAY_ONLY_ALLOW_EXACT = new Set([
  '/api/config/tdt-key',
  '/api/secret/unlock',
  '/api/secret/verify',
]);
const displayOnlyWriteAllowed = (path) =>
  DISPLAY_ONLY_ALLOW_EXACT.has(path) ||
  DISPLAY_ONLY_ALLOW_PREFIX.some((p) => path === p || path.startsWith(p));

/**
 * 手机版**额外**放行的写接口（2026-11-19 D-533，用户要求「分享保留可用」）。
 *
 * 本地「分享」= 服务端打包（`POST /api/share/export/start`）→ 再推到云端 `/api/shares/import`。
 * 打包这一步在云端是**不该有**的（displayOnly 继续禁止，服务器上不做本地导出），
 * 但手机上要能发起分享，所以只在手机版放开这一条前缀。
 */
const PHONE_ONLY_ALLOW_PREFIX = ['/api/share/export'];
const phoneOnlyWriteAllowed = (path) =>
  PHONE_ONLY_ALLOW_PREFIX.some((p) => path === p || path.startsWith(p));

/**
 * 手机布局标记 Cookie（2026-11-19 D-533）：
 * 前端 `src/lib/phoneLock.ts` 在视口 ≤820px 时写 `th_phone=1`、>820px 时删掉；
 * 这里据此把手机版当只读展示（与云端同一套白名单）。电脑端不会有这个 Cookie。
 */
const PHONE_LOCK_COOKIE = 'th_phone';

/**
 * 全局登录守卫（只在 AUTH_MODE=multi 生效）：
 * - `/api/health` 与 `/api/auth/*` 免登录（登录页 / 健康检查）;
 * - 其它 `/api/*` 未登录一律 401，并把 req.authUser 设为 publicUser(userFromRequest)；
 * - `/api/*` 的非 GET 请求继续做 sameOrigin CSRF 校验（P2-1 的 auth 路由里已有，这里统一兜住）。
 * local 模式（默认）：req.authUser = null、放行所有请求，旧行为逐字不变。
 *
 * 注意：hook 必须在任何路由注册之前挂到根实例上，才会覆盖所有子路由（含 static / auth）。
 */
app.addHook('preHandler', async (req, reply) => {
  req.authUser = null;
  const path = String(req.url || '').split('?')[0];
  if (path !== '/api' && !path.startsWith('/api/')) return; // 静态资源 / 前端页面不解析会话

  // 2026-11-14 D-416：公开分享接口是 token 作用域的，免登录。
  // ⚠️ 必须用 `^/api/share/` 正则，不能用 startsWith('/api/share')：
  //    否则 `/api/shares/import`（账号上传）会被误当成公开接口放行。
  // 公开范围严格限定：GET/HEAD `/api/share/:token` 与 `/api/share/:token/media/:file`，
  // 以及 POST `/api/share/:token/unlock`（unlock 自己在路由里再做 sameOrigin）。
  const shareMatch = /^\/api\/share\/([^/]+)(\/.*)?$/.exec(path);
  if (
    shareMatch &&
    // `export` 是本地导出接口的路径段，不是分享 token（/api/share/export/... 必须登录 / 本地）
    shareMatch[1] !== 'export' &&
    (req.method === 'GET' ||
      req.method === 'HEAD' ||
      (req.method === 'POST' && shareMatch[2] === '/unlock'))
  ) {
    return;
  }

  const user = userFromRequest(req); // local 模式直接返回 null，不查库
  req.authUser = user;
  if (CONFIG.authMode !== 'multi') {
    /**
     * 2026-11-19 D-533：单机本地版也要认「手机只读」。
     * 手机在家连局域网打开本地版时，与公网云端逐条一致（写接口除白名单外全 403）；
     * 电脑端（>820px）不会有 `th_phone` Cookie，行为与以前逐字不变。
     */
    if (
      req.method !== 'GET' &&
      req.method !== 'HEAD' &&
      readCookie(req, PHONE_LOCK_COOKIE) === '1' &&
      !displayOnlyWriteAllowed(path) &&
      !phoneOnlyWriteAllowed(path)
    ) {
      return reply.code(403).send({ error: '手机版为只读展示，请在电脑端操作' });
    }
    return;
  }

  // 2026-11-09 D-335（用户要求：云端版当「只读样板展示窗口」）：只读样板会话在服务端强制只读。
  // 除「退出登录 / 登录切换账号 / 会话级天地图 Key」外，所有非 GET/HEAD 请求一律 403；
  // GET 里再屏蔽回收站 / 数据导出 / 素材库路径等会暴露隐藏内容或服务器信息的接口。
  // 前端只负责隐藏入口，这里才是真正的兜底（防止绕过前端直接调 API 改数据）。
  if (user?.readOnly) {
    const WRITE_ALLOW = new Set([
      '/api/auth/login',
      '/api/auth/register',
      '/api/auth/logout',
      '/api/auth/demo',
      '/api/config/tdt-key',
    ]);
    if (req.method !== 'GET' && req.method !== 'HEAD' && !WRITE_ALLOW.has(path)) {
      return reply.code(403).send({ error: '样板展示为只读：不能修改数据' });
    }
    if (
      req.method === 'GET' &&
      (path === '/api/account/export' ||
        path === '/api/library' ||
        path.startsWith('/api/library/'))
    ) {
      return reply.code(403).send({ error: '样板展示为只读：不能访问该内容' });
    }
  }

  if (path === '/api/health' || path.startsWith('/api/auth/')) return;
  if (!user) return reply.code(401).send({ error: '请先登录' });

  /**
   * 2026-11-18 D-522（用户要求「云端只做展示」）：
   * `CLOUD_DISPLAY_ONLY=1` 时，除白名单外**所有非 GET 请求**一律 403。
   * 白名单 = 登录会话 / 账号自助 / 分享导入与管理 / 快照导入 / 秘密基地验证 —— 这些是
   * 「本地客户端把内容推到云端」和「管理已上传分享」必需的通道，其余（地点、到访、媒体、
   * 回收站、备份恢复、素材库路径、秘密基地设置…）全部禁止。
   * 前端会把对应入口变灰；这里是绕过前端时的兜底。
   *
   * 2026-11-19 D-533（手机版只读展示）：前端在 ≤820px 布局时写 `th_phone=1` Cookie，
   * 这里套用**完全相同**的白名单 —— 即「云端能做的手机也能做（分享 / 账号 / 快照 / 验证），
   * 云端不能做的手机也不能做」，把写保护落到服务端，而不是只灰掉按钮。
   */
  const cloudLocked = CONFIG.displayOnly;
  const phoneLocked = readCookie(req, PHONE_LOCK_COOKIE) === '1';
  const lockedWrite = req.method !== 'GET' && req.method !== 'HEAD';
  if (
    lockedWrite &&
    (cloudLocked || phoneLocked) &&
    !displayOnlyWriteAllowed(path) &&
    !(!cloudLocked && phoneOnlyWriteAllowed(path))
  ) {
    return reply.code(403).send({
      error: cloudLocked
        ? '云端为只读展示：不能新增或修改内容'
        : '手机版为只读展示，请在电脑端操作',
    });
  }

  if (req.method !== 'GET' && req.method !== 'HEAD' && !sameOrigin(req)) {
    return reply.code(403).send({ error: '请求来源不合法' });
  }
});

/** 当前请求的数据归属：multi = 登录用户 id；local = null（数据层不过滤、写入 NULL，旧行为） */
const ownerOf = (req) => (CONFIG.authMode === 'multi' && req.authUser ? req.authUser.id : null);

/** 缩略图 / 1600 预览 / 视频封面帧根目录：multi = data/thumbs/<owner>/；local = data/thumbs（旧路径不变） */
const thumbRootFor = (owner) => (owner ? join(CONFIG.thumbDir, owner) : CONFIG.thumbDir);

/**
 * 2026-11-11 D-388：按数据库里的存储路径（POSIX `/`）解析素材库内的绝对路径。
 * 空值 / 含 `..` / 越界一律返回 null —— 调用方按「路径异常」处理（403 / 计入缺失），
 * 绝不把外部路径当素材读。`relToAbs` 负责把 `/` 分段拼成本机分隔符。
 */
function mediaAbs(root, relPath) {
  const rel = String(relPath ?? '');
  if (!rel) return null;
  try {
    return safeResolve(root, rel);
  } catch {
    return null;
  }
}

/**
 * 缓存文件（thumb / poster / `<id>_p.webp`）存储值 → 绝对路径。
 * 这两列约定是**裸文件名**（不含目录）；万一历史值是带 `/` 的路径也按分段拼到 thumbRoot 下。
 */
const cacheAbs = (thumbRoot, name) => (name ? relToAbs(thumbRoot, name) : '');

/** 账号头像（2026-11-07 D-224）：<dataDir>/avatars/<userId>.webp；上传时统一转 128×128 webp */
const avatarDir = () => join(CONFIG.dataDir, 'avatars');
const avatarPathFor = (userId) => join(avatarDir(), `${userId}.webp`);
const AVATAR_MAX_BYTES = 10 * 1024 * 1024;

/** 字节数 → 人类可读（服务端提示文案用；前端有 formatBytes 展示） */
function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v >= 1024 ** 3) return `${(v / 1024 ** 3).toFixed(2)} GB`;
  if (v >= 1024 ** 2) return `${(v / 1024 ** 2).toFixed(1)} MB`;
  if (v >= 1024) return `${(v / 1024).toFixed(0)} KB`;
  return `${v} B`;
}

/** 扩容申请行 → 前端 camelCase（2026-11-08 D-310） */
function publicQuotaRequest(r) {
  if (!r) return null;
  return {
    id: r.id,
    userId: r.user_id,
    requestedBytes: r.requested_bytes,
    currentBytes: r.current_bytes,
    reason: r.reason || '',
    status: r.status,
    createdAt: r.created_at,
    decidedAt: r.decided_at ?? null,
    approvedBytes: r.approved_bytes ?? null,
    adminNote: r.admin_note ?? null,
    ...(r.username !== undefined ? { username: r.username, displayName: r.display_name || '' } : {}),
  };
}

/**
 * 同一账号的上传串行处理（2026-11-08 D-310）。
 * 配额检查是「已用空间 + 本文件 ≤ 配额」，同一账号并发上传（多标签页 / 多设备）时
 * 如果不串行，两个请求可能同时通过检查而超额；前端上传队列本身是逐文件串行的，
 * 这里只兜住并发场景。不同账号之间不受影响。
 */
const ownerUploadChains = new Map();
function runSerializedUpload(owner, task) {
  const prev = ownerUploadChains.get(owner) || Promise.resolve();
  const run = prev.then(task, task);
  const tail = run.then(
    () => undefined,
    () => undefined
  );
  ownerUploadChains.set(owner, tail);
  tail.then(() => {
    if (ownerUploadChains.get(owner) === tail) ownerUploadChains.delete(owner);
  });
  return run;
}

/** 归属过滤 SQL 片段：owner 非空时追加 ` AND <col> = ?`；local 返回空串（SQL 与旧版一致） */
const ownerSql = (owner, col = 'user_id') => (owner ? ` AND ${col} = ?` : '');

/** 与 ownerSql 配套的参数列表 */
const ownerArgs = (owner, ...args) => (owner ? [...args, owner] : args);

/**
 * P2-2 阶段的多用户限制：备份导出/恢复/inspect/snooze/settings 与素材库管理（/api/library*、/api/scan*）
 * 在 P2-3 之前只给管理员（普通用户 403）；local 模式不限制（旧行为）。
 */
function requireAdminInMulti(req, reply) {
  if (CONFIG.authMode !== 'multi') return true;
  if (req.authUser?.role === 'admin') return true;
  reply.code(403).send({ error: '该功能在云端模式（AUTH_MODE=multi）下仅管理员可用' });
  return false;
}

/**
 * 搜索 / 逆地理用的天地图 Key（M6 P2-4，D-205）：
 * - multi：只认当前账号 user_setting.tdt_tk（D-182「每个人自填自己的 Key」，不回落全局）；
 * - local：用全局 CONFIG.tdtTk，行为与以前完全一致。
 */
function tdtKeyFor(req) {
  if (CONFIG.authMode !== 'multi') return CONFIG.tdtTk;
  // 2026-11-09 D-335：只读样板访客用「会话级」天地图 Key（每个访客填自己的，不写账号、不互相覆盖）
  if (req.authUser?.readOnly) return sessionTdtKey(req);
  const st = getUserSetting(req.authUser?.id || null);
  return typeof st?.tdt_tk === 'string' ? st.tdt_tk.trim() : '';
}

/** multi 模式下当前用户还没填自己的天地图 Key 时，搜索 / 逆地理统一返回这个提示（400） */
const NEED_OWN_TDT_KEY = '请先在 设置 → 天地图 Key 里填写你自己的天地图 Key（每个账号一份）';

await app.register(fastifyMultipart, { limits: { fileSize: CONFIG.maxUploadBytes } });
// 2026-11-15 D-449（用户要求降低云端压力）：JS / CSS / JSON 默认不压缩，首屏 ~1MB；
// 开 br / gzip（图片 webp 不可压缩，插件按 content-type 跳过）。
await app.register(fastifyCompress, {
  global: true,
  threshold: 1024,
  encodings: ['br', 'gzip', 'deflate'],
});

// ───────────── 工具 ─────────────

const safeName = (s) =>
  String(s || '地点').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, '').slice(0, 60) || '地点';

/** 目录级名称（省/市/区县）：清洗非法字符、限长，缺省用「未标注」 */
const safeSeg = (s) =>
  String(s || '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 48) || '未标注';

function uniquePath(dir, filename) {
  const ext = extname(filename);
  const base = basename(filename, ext);
  let p = join(dir, filename);
  let i = 1;
  while (existsSync(p)) p = join(dir, `${base}-${i++}${ext}`);
  return p;
}

/**
 * 2026-11-15 D-443（用户反馈）：素材在库里的归档目录 = 省 / 市 / 区县 / 日期_地点名，
 * 和上传落盘规则完全一致；rel_path 带 owner 前缀（multi），所以这里也带上。
 */
function mediaFolderRel(owner, v) {
  const segs = [
    safeSeg(v.province),
    safeSeg(v.city),
    safeSeg(v.county),
    `${v.date}_${safeName(v.place_name)}`,
  ];
  return (owner ? `${owner}/` : '') + segs.join('/');
}

/**
 * 把素材文件搬到目标归档目录（移动 / 改地点后保持磁盘结构与地点一致）。
 * - 已在目标目录：原样返回 rel_path，不碰文件；
 * - 源文件不存在：返回 null（调用方决定是否只改库）；
 * - 移动失败：抛错（调用方回 500，不写库，避免库和磁盘对不上）。
 */
function moveMediaFileToFolder(mediaBase, relPath, targetDirRel) {
  const rel = String(relPath ?? '');
  if (!rel) return null;
  const parts = rel.split('/');
  const fileName = parts.pop();
  if (!fileName) return null;
  const curDir = parts.join('/');
  if (curDir === targetDirRel) return rel;
  const srcAbs = mediaAbs(mediaBase, rel);
  if (!srcAbs || !existsSync(srcAbs)) return null;
  const destDirAbs = resolve(mediaBase, targetDirRel);
  mkdirSync(destDirAbs, { recursive: true });
  const destAbs = uniquePath(destDirAbs, fileName);
  try {
    renameSync(srcAbs, destAbs);
  } catch (e) {
    // 跨盘（素材库在另一个分区）rename 会 EXDEV，退回复制 + 删源
    if (e?.code !== 'EXDEV') throw e;
    copyFileSync(srcAbs, destAbs);
    try {
      unlinkSync(srcAbs);
    } catch {
      /* 复制成功但删源失败：不阻塞，目标文件已就位 */
    }
  }
  // 2026-11-15 D-444：搬走最后一张后，空的旧到访目录顺手删掉（只删空目录）。
  // 2026-12-01（用户反馈）：再往上把空掉的区县目录一起回收，避免留下县级空壳；省 / 市不动。
  removeEmptyDirChain(dirname(srcAbs), mediaBase, 2);
  return absToRel(mediaBase, destAbs);
}

/**
 * 2026-12-01（用户反馈「素材库里出现空文件夹」）：从 startDir 往上删空目录（最多 levels 级、含起点）。
 * - 只删空目录、必须在素材库根内、遇到非空 / 越界 / 根目录就停；
 * - 用来清「上传一张都没落盘」和「文件搬走」后留下的空壳：起点通常是「日期_地点名」，levels=2 → 再到区县。
 * - 省 / 市两级不动（与 D-444 的口径一致）。
 */
function removeEmptyDirChain(startDirAbs, mediaBase, levels) {
  let dir = startDirAbs;
  for (let i = 0; i < levels; i += 1) {
    if (!removeDirIfEmpty(dir, mediaBase)) return;
    const parent = dirname(dir);
    if (resolve(parent) === resolve(mediaBase) || !isInside(mediaBase, parent)) return;
    dir = parent;
  }
}

/**
 * 2026-11-15 D-444（用户要求）：搬走文件后，把空掉的到访目录顺手删掉。
 * 只删「空目录」且必须在素材库根内、不能是根本身；任何异常都忽略（宁可留空目录也不误删）。
 */
function removeDirIfEmpty(dirAbs, mediaBase) {
  try {
    if (!isInside(mediaBase, dirAbs)) return false;
    if (readdirSync(dirAbs).length !== 0) return false;
    rmdirSync(dirAbs);
    return true;
  } catch {
    return false;
  }
}

/**
 * 2026-11-15 D-444：启动时清理「到访级」的空目录（移动 / 改名 / 改日期后留下的空壳）。
 * 目录层级：local = 省/市/区县/日期_地点名（4 级）；multi = <owner>/省/市/区县/日期_地点名（5 级）。
 * 只动到访级、只动空目录；省/市/区县目录即使空了也不删。
 */
function pruneEmptyVisitDirs() {
  const owners = db
    .prepare('SELECT DISTINCT user_id FROM media')
    .all()
    .map((r) => r.user_id || null);
  let removed = 0;
  for (const owner of owners) {
    const base = resolve(mediaBaseFor(owner));
    if (!existsSync(base)) continue;
    const targetDepth = owner ? 5 : 4;
    const walk = (rel) => {
      const abs = rel.length ? join(base, ...rel) : base;
      if (rel.length === targetDepth) {
        if (removeDirIfEmpty(abs, base)) removed += 1;
        return;
      }
      let entries;
      try {
        entries = readdirSync(abs, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.isDirectory()) walk([...rel, e.name]);
      }
    };
    walk([]);
  }
  if (removed) console.log(`[media] 清理空到访目录：${removed} 个`);
}

/**
 * 2026-11-15 D-443：启动时把「库和磁盘对不上」的素材归位。
 * 移动照片的旧版本只改了 visit_id，文件还留在原地；也可能因为改地点名 / 日期而错位。
 * 只处理仍然有效的素材（回收站里的不动），源文件不存在就跳过。
 *
 * 2026-11-20 D-551（云端实测：每次重启把 3342 个快照文件搬回旧布局，重启卡 15 秒）：
 * **快照媒体不参与**。snapshot 导入（D-525）把照片落到 `snapshot/<owner>/<batch>/`、写 `media.snapshot=1`，
 * 这个布局由 snapshot 导入 / D-536 批次清理自己管理；按 place/visit 推导出来的「地点路径」对它是**错的**，
 * 搬走会让 D-525/D-536 的验收口径失效、并和下次同步的批次清理交错。两个判据（标记 + 前缀）都判，双保险。
 */
function reconcileMediaPaths() {
  const rows = db
    .prepare(`
      SELECT m.id, m.user_id, m.rel_path, m.snapshot, v.date,
             p.province, p.city, p.county, p.name AS place_name
      FROM media m
      JOIN visit v ON v.id = m.visit_id
      JOIN place p ON p.id = v.place_id
      WHERE m.deleted_at IS NULL AND v.deleted_at IS NULL AND p.deleted_at IS NULL
    `)
    .all();
  const bases = new Map();
  let moved = 0;
  let missing = 0;
  let failed = 0;
  for (const r of rows) {
    // 快照媒体：由 snapshot 导入自己管理，不按地点路径归位（D-551）
    if (Number(r.snapshot) === 1 || String(r.rel_path || '').startsWith('snapshot/')) continue;
    const owner = r.user_id || null;
    if (!bases.has(owner)) bases.set(owner, resolve(mediaBaseFor(owner)));
    try {
      const next = moveMediaFileToFolder(
        bases.get(owner),
        r.rel_path,
        mediaFolderRel(owner, r)
      );
      if (next === null) {
        missing += 1;
        continue;
      }
      if (next !== r.rel_path) {
        db.prepare('UPDATE media SET rel_path = ? WHERE id = ?').run(next, r.id);
        moved += 1;
      }
    } catch (e) {
      failed += 1;
      console.warn('[media] 归档路径同步失败：', r.id, e?.message || e);
    }
  }
  if (moved || failed) {
    console.log(`[media] 归档路径同步：移动 ${moved}，缺失 ${missing}，失败 ${failed}`);
  }
}

const hashFile = (path) =>
  new Promise((res, rej) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (d) => h.update(d))
      .on('end', () => res(h.digest('hex').slice(0, 16)))
      .on('error', rej);
  });

// ───────────── 视频封面（F-MED-04）─────────────
// 有 ffmpeg 就抽首帧 + 读时长；没有就静默跳过，视频仍然能播。
// 二进制路径：优先环境变量（便于排查/自带分发），否则走 PATH。
const execFileAsync = promisify(execFile);
const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
let ffmpegState = null;

async function hasFfmpeg() {
  if (ffmpegState !== null) return ffmpegState;
  try {
    await execFileAsync(FFMPEG, ['-version'], { windowsHide: true, timeout: 5000 });
    ffmpegState = true;
  } catch (e) {
    ffmpegState = false;
    console.warn(
      `[media] 没找到 ffmpeg（${FFMPEG}）：视频仍可播放，但不会生成封面帧。` +
        ` 装好后重启服务即可；也可以设置 FFMPEG_PATH 指向 exe。${e?.code ? ` (${e.code})` : ''}`
    );
  }
  return ffmpegState;
}

async function probeDuration(absPath) {
  try {
    const { stdout } = await execFileAsync(
      FFPROBE,
      ['-v', 'error', '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1', absPath],
      { windowsHide: true, timeout: 15000 }
    );
    const n = Number(String(stdout).trim());
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

let posterWarned = false;

/**
 * 生成视频封面帧。
 * thumbRoot：缓存根目录（multi = data/thumbs/<owner>，local = data/thumbs）；列里存相对 thumbRoot 的文件名。
 */
async function makePoster(absPath, id, thumbRoot = CONFIG.thumbDir) {
  if (!(await hasFfmpeg())) return { poster: null, duration: null };
  mkdirSync(thumbRoot, { recursive: true });
  const out = join(thumbRoot, `${id}_poster.webp`);
  const duration = await probeDuration(absPath);
  // 先试第 1 秒（避开黑场），太短的视频退回首帧
  const attempts = [
    ['-y', '-ss', '1', '-i', absPath, '-frames:v', '1', '-vf', 'scale=400:-2', out],
    ['-y', '-ss', '0', '-i', absPath, '-frames:v', '1', '-vf', 'scale=400:-2', out],
  ];
  let lastErr = '';
  for (const args of attempts) {
    try {
      await execFileAsync(FFMPEG, args, { windowsHide: true, timeout: 120000 });
      // D-388：入库的 poster 统一 POSIX（本地模式是裸文件名，跨平台取用一致）
      if (existsSync(out)) return { poster: absToRel(thumbRoot, out), duration };
    } catch (e) {
      lastErr = String(e?.stderr || e?.message || e).slice(-400);
    }
  }
  if (!posterWarned) {
    posterWarned = true;
    console.warn(`[media] 封面帧生成失败（${basename(absPath)}）：${lastErr}`);
  }
  return { poster: null, duration };
}

/**
 * 统一的图片解码入口（D-307，2026-11-08）：HEIC / HEIF 先走 wasm 解成 JPEG buffer
 * 再交给 sharp；其它格式（jpg / png / webp / gif / bmp / avif …）直接走 sharp，
 * 行为与以前一致。返回 { img: sharp 实例, width, height }，宽高只在 HEIC 时给出
 * （解码后的真实像素尺寸；非 HEIC 沿用原来的 metadata 取值路径，不改旧行为）。
 */
async function imageSource(absPath) {
  if (isHeicExt(extname(absPath))) {
    const jpeg = await decodeHeicToJpeg(absPath);
    const meta = await sharp(jpeg, { failOn: 'none' }).metadata();
    return { img: sharp(jpeg, { failOn: 'none' }), width: meta.width ?? null, height: meta.height ?? null };
  }
  return { img: sharp(absPath, { failOn: 'none' }), width: null, height: null };
}

async function makeThumb(absPath, id, thumbRoot = CONFIG.thumbDir) {
  mkdirSync(thumbRoot, { recursive: true });
  const out = join(thumbRoot, `${id}.webp`);
  const src = await imageSource(absPath);
  const info = await src.img
    .rotate()
    .resize({ width: 400, height: 400, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 78 })
    .toFile(out);
  return { path: out, width: info.width, height: info.height, srcWidth: src.width, srcHeight: src.height };
}

async function ensurePreview(id, absPath, thumbRoot = CONFIG.thumbDir) {
  mkdirSync(thumbRoot, { recursive: true });
  const out = join(thumbRoot, `${id}_p.webp`);
  if (existsSync(out)) return out;
  const src = await imageSource(absPath);
  await src.img
    .rotate()
    .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(out);
  return out;
}

function sendRange(req, reply, filePath, type, cache = 'private, max-age=3600') {
  const size = statSync(filePath).size;
  const range = req.headers.range;
  if (!range) {
    return reply
      .header('content-type', type)
      .header('content-length', size)
      .header('accept-ranges', 'bytes')
      .header('cache-control', cache)
      .send(createReadStream(filePath));
  }
  const m = /bytes=(\d*)-(\d*)/.exec(range) || [];
  let start = m[1] ? parseInt(m[1], 10) : 0;
  let end = m[2] ? parseInt(m[2], 10) : size - 1;
  if (start >= size) start = Math.max(0, size - 1);
  end = Math.min(end, size - 1);
  return reply
    .code(206)
    .header('content-range', `bytes ${start}-${end}/${size}`)
    .header('content-length', end - start + 1)
    .header('accept-ranges', 'bytes')
    .header('content-type', type)
    .send(createReadStream(filePath, { start, end }));
}

// ───────────── 基础 ─────────────

/**
 * /api/health 是唯一免登录的数据接口。
 * local 模式（默认）：字段与以前完全一致（前端「关于」页 / 启动文案依赖它）。
 * multi 模式按角色分层（M6 P2-4，D-205）：
 * - 未登录：只返回 ok / authMode（登录页不需要更多）；
 * - 普通用户：只返回自己的 Key 状态 + 自己的数据量，**不下发服务器绝对路径 / ffmpeg / 全局数据**；
 * - 管理员：额外返回数据目录 / 素材库 / ffmpeg / 全局数据量，供「关于」页管理视图。
 */
app.get('/api/health', async (req) => {
  const owner = ownerOf(req);
  if (CONFIG.authMode !== 'multi') {
    return {
      ok: true,
      hasTk: Boolean(CONFIG.tdtTk),
      mediaRoot: CONFIG.mediaRoot,
      dataDir: CONFIG.dataDir,
      /** 备份目录（2026-11-11 D-364）：设置 → 备份与恢复 展示 / 只读核对用 */
      backupDir: CONFIG.backupDir,
      version: appVersion(),
      mode: CONFIG.isDev ? 'dev' : 'prod',
      /** 账号模式（2026-11-06 M6 P2-1，D-200）：local = 单机无账号；multi = 云端多用户 */
      authMode: CONFIG.authMode,
      ffmpeg: await hasFfmpeg(),
      stats: stats(),
    };
  }
  // multi：未登录（登录页 / 探活）不暴露任何账号或服务器信息
  if (!owner) return { ok: true, authMode: CONFIG.authMode };
  const self = {
    ok: true,
    authMode: CONFIG.authMode,
    version: appVersion(),
    mode: CONFIG.isDev ? 'dev' : 'prod',
    hasTk: Boolean(tdtKeyFor(req)),
    stats: stats(owner),
  };
  if (req.authUser?.role !== 'admin') return self;
  return {
    ...self,
    mediaRoot: CONFIG.mediaRoot,
    dataDir: CONFIG.dataDir,
    backupDir: CONFIG.backupDir,
    ffmpeg: await hasFfmpeg(),
    /** 管理员额外看全局数据量（所有账号合计） */
    globalStats: stats(),
  };
});

// 前端启动时读：天地图 Key + 旧版「家坐标」（只用于一次性迁移成 place.home=1 地点）。
// multi 模式（D-202 / D-205）：Key 只返回当前账号自己的（D-182 每人自填；不回落全局），
// 没填时前端显示「配置天地图 Key」引导页；home 一律 null —— 家是 place.home=1 的地点。
app.get('/api/config', async (req) => {
  if (CONFIG.authMode !== 'multi') {
    return {
      tdtTk: CONFIG.tdtTk,
      home: CONFIG.home,
      maxUploadBytes: CONFIG.maxUploadBytes,
      // 2026-11-09 D-329：设置 → 安全 显示「（初始密码为…）」提示用
      starterSecretPassword: CONFIG.starterSecretPassword,
      // 2026-11-10（用户要求）：设置 → 素材库 展示支持上传的格式
      mediaFormats: { photos: PHOTO_FORMATS, videos: VIDEO_FORMATS },
    };
  }
  const st = getUserSetting(ownerOf(req));
  const ownTk = typeof st?.tdt_tk === 'string' ? st.tdt_tk.trim() : '';
  return {
    // 2026-11-09 D-335：只读样板访客返回「本次会话」自己的 Key（存在 session.tdt_key）；
    // 账号本人的 Key 不会下发给访客，访客之间也互不覆盖。
    tdtTk: req.authUser?.readOnly ? sessionTdtKey(req) : ownTk,
    home: null,
    maxUploadBytes: CONFIG.maxUploadBytes,
    starterSecretPassword: CONFIG.starterSecretPassword,
    mediaFormats: { photos: PHOTO_FORMATS, videos: VIDEO_FORMATS },
  };
});

// 设置页写入天地图 Key（F-SYS-02 / M5）：只校验并保存，绝不回显 key、绝不写日志。
// 优先级：data/config.json 的 tdtTk > .env.local 的 TDT_TK（见 server/config.mjs）。
// multi 模式（D-202）：写当前账号 user_setting.tdt_tk，不碰全局 config.json。
app.post('/api/config/tdt-key', async (req, reply) => {
  const raw = req.body?.key;
  const key = typeof raw === 'string' ? raw.trim() : '';
  if (!/^[A-Za-z0-9]{32}$/.test(key)) {
    // 错误信息不含 key 本身
    return reply.code(400).send({ error: '天地图 Key 必须是 32 位字母或数字' });
  }
  if (CONFIG.authMode === 'multi') {
    // 2026-11-09 D-335：只读样板访客的 Key 只存本次会话（不落 demo 账号 → 访客之间不互相覆盖，
    // 地图 / 搜索 / 逆地理都用访客自己的 Key，不消耗账号本人的额度）。
    if (req.authUser?.readOnly) {
      if (!saveSessionTdtKey(req, key)) {
        return reply.code(500).send({ error: '保存天地图 Key 失败，请稍后重试' });
      }
      return { ok: true, hasTk: true };
    }
    const owner = ownerOf(req);
    try {
      saveUserSetting(owner, { tdt_tk: key });
    } catch {
      return reply.code(500).send({ error: '保存天地图 Key 失败，请稍后重试' });
    }
    return { ok: true, hasTk: true };
  }
  if (!setTdtKey(key)) {
    return reply.code(500).send({ error: '保存天地图 Key 失败，请检查 data/config.json 权限' });
  }
  return { ok: true, hasTk: true };
});

// 家的位置（M5.1）：单个坐标点，存 data/config.json.home；不再是地点属性、不参与聚合。
// 只接受数字经纬度；错误信息不含坐标以外的内容，也不写日志。
// multi 模式（D-202）：已废弃（家 = place.home=1），POST/DELETE 都返回 400。
app.post('/api/config/home', async (req, reply) => {
  if (CONFIG.authMode === 'multi') {
    return reply.code(400).send({ error: '云端多用户模式不再使用全局「家坐标」：家是 place.home=1 的地点' });
  }
  const lng = req.body?.lng;
  const lat = req.body?.lat;
  if (
    typeof lng !== 'number' ||
    typeof lat !== 'number' ||
    !Number.isFinite(lng) ||
    !Number.isFinite(lat) ||
    Math.abs(lng) > 180 ||
    Math.abs(lat) > 90
  ) {
    return reply.code(400).send({ error: '家的位置需要有效的经纬度' });
  }
  const home = setHome({ lng, lat });
  if (!home) {
    return reply.code(500).send({ error: '保存家的位置失败，请检查 data/config.json 权限' });
  }
  return { ok: true, home };
});

// 清除旧版「家坐标」（2026-11-04：家改为普通地点 place.home=1，客户端迁移完会调用）
// multi 模式（D-202）：已废弃 → 400（旧数据迁移由迁移脚本处理，不再走这个接口）。
app.delete('/api/config/home', async (req, reply) => {
  if (CONFIG.authMode === 'multi') {
    return reply.code(400).send({ error: '云端多用户模式不再使用全局「家坐标」：家是 place.home=1 的地点' });
  }
  clearHome();
  return { ok: true, home: null };
});

// ── 应用更新检查（2026-11-08 D-319）──
// 本地安装版：设置 → 关于 显示「是否有新版本」（只提示，不自动更新）。
// 云端不需要：服务器后台更新 + npm run build 后，用户刷新页面就是新版；这里仅管理员可查。
app.get('/api/update/check', async (req, reply) => {
  if (CONFIG.authMode === 'multi' && req.authUser?.role !== 'admin') {
    return reply.code(403).send({ error: '仅管理员可检查更新' });
  }
  // 2026-11-15 D-435：「再检查一次」带 force=1 时必须跳过 6 小时缓存，
  // 否则刚推上去的新 tag 在下一小时内怎么点都看不到（用户实测 v1.2.1 刷不出来）。
  const force = req.query?.force === '1' || req.query?.force === 'true' || req.query?.force === true;
  return checkForUpdate({ force });
});

// ───────────── 账号 / 会话 / 邀请码（2026-11-06 M6 P2-1，D-200）─────────────
// 只在 AUTH_MODE=multi（云端多用户）启用；AUTH_MODE=local（默认）下登录 / 注册返回 400，
// /api/auth/me 固定返回 { mode:'local', user:null }，旧行为完全不变。
// P2-2 起这里会扩展成「所有数据接口强制登录 + 按 user_id 隔离」。

/** 多用户模式必须登录：成功返回 publicUser，失败时已写好 401 响应并返回 null */
function requireAuth(req, reply) {
  if (CONFIG.authMode !== 'multi') {
    reply.code(400).send({ error: '本地模式没有账号（AUTH_MODE=multi 才启用登录）' });
    return null;
  }
  const user = req.authUser || userFromRequest(req);
  if (!user) {
    reply.code(401).send({ error: '请先登录' });
    return null;
  }
  return user;
}

/** 管理员接口：先登录再校验 role=admin（403） */
function requireAdmin(req, reply) {
  const user = requireAuth(req, reply);
  if (!user) return null;
  if (user.role !== 'admin') {
    reply.code(403).send({ error: '需要管理员权限' });
    return null;
  }
  return user;
}

/**
 * 只读样板展示的入口信息（2026-11-09 D-335，用户要求「云端版当样板展示窗口」）：
 * - 2026-12-03（用户要求）：优先用 `DEMO_SHARE_URL` —— 入口直接打开某个分享链接（只读分享页），
 *   此时不再需要样板账号 / 只读会话；返回 `{ enabled, url }`，前端渲染成链接；
 * - 否则回落到旧路径：`DEMO_USERNAME` 指向的账号存在 / 启用 / 是普通用户时开放只读会话。
 * 返回给登录页决定是否显示入口；不泄露密码。
 */
function demoShowcaseInfo() {
  if (CONFIG.authMode !== 'multi') return undefined;
  const shareUrl = String(CONFIG.demoShareUrl || '').trim();
  if (shareUrl) return { enabled: true, url: shareUrl };
  if (!CONFIG.demoUsername) return undefined;
  const row = findUserByUsername(CONFIG.demoUsername);
  if (!row || row.status !== 'active' || row.role !== 'user') return undefined;
  return { enabled: true, displayName: row.display_name || row.username };
}

/** 当前模式与登录用户（前端启动时先调它决定是否显示登录页） */
app.get('/api/auth/me', async (req) => ({
  mode: CONFIG.authMode,
  user: userFromRequest(req),
  demo: demoShowcaseInfo(),
  /** 2026-11-18 D-522：云端只读展示模式（前端据此把新增类入口变灰） */
  displayOnly: CONFIG.authMode === 'multi' && CONFIG.displayOnly,
}));

/**
 * 只读样板展示入口（2026-11-09 D-335）：访客点「浏览样板展示（只读）」→ 无需密码创建只读会话。
 * - 该会话在 preHandler 里被强制只读（打点 / 上传 / 删除 / 改密码等一律 403）；
 * - 样板账号本人仍可用用户名 + 密码正常登录维护展示内容（只读标记只在这条会话上）；
 * - 入口按 IP 限速，避免被刷会话表。
 */
const demoLoginHits = new Map(); // ip -> { count, first }
const DEMO_LOGIN_WINDOW_MS = 10 * 60 * 1000;
const DEMO_LOGIN_MAX = 30;
app.post('/api/auth/demo', async (req, reply) => {
  if (CONFIG.authMode !== 'multi' || !CONFIG.demoUsername) {
    return reply.code(404).send({ error: '样板展示暂未开放' });
  }
  if (!sameOrigin(req)) return reply.code(403).send({ error: '请求来源不合法' });
  const ip = String(req.ip || req.headers['x-forwarded-for'] || 'unknown');
  const t = now();
  const rec = demoLoginHits.get(ip);
  if (!rec || t - rec.first > DEMO_LOGIN_WINDOW_MS) {
    demoLoginHits.set(ip, { count: 1, first: t });
  } else if (rec.count >= DEMO_LOGIN_MAX) {
    return reply.code(429).send({ error: '进入样板展示过于频繁，请稍后再试' });
  } else {
    rec.count += 1;
  }
  const row = findUserByUsername(CONFIG.demoUsername);
  if (!row || row.status !== 'active') {
    return reply.code(404).send({ error: '样板展示暂未开放' });
  }
  if (row.role !== 'user') {
    return reply.code(500).send({ error: '样板展示账号配置有误（不能是管理员）' });
  }
  const { token, expiresAt } = createSession(row.id, {
    ip: req.ip,
    ua: req.headers['user-agent'],
    readOnly: true,
  });
  return reply
    .header('set-cookie', sessionCookie(token, expiresAt))
    .send({ ok: true, user: { ...publicUser(row), readOnly: true } });
});

/** 登录：按「IP + 用户名」限速；成功后下发 HttpOnly 会话 Cookie */
app.post('/api/auth/login', async (req, reply) => {
  if (CONFIG.authMode !== 'multi') {
    return reply.code(400).send({ error: '本地模式不需要登录（AUTH_MODE=multi 才启用账号）' });
  }
  if (!sameOrigin(req)) return reply.code(403).send({ error: '请求来源不合法' });
  const username = String(req.body?.username ?? '').trim();
  const password = String(req.body?.password ?? '');
  if (!username || !password) return reply.code(400).send({ error: '请输入用户名和密码' });
  const key = loginKey(req, username);
  const wait = loginLockRemaining(key);
  if (wait > 0) {
    return reply
      .code(429)
      .send({ error: `尝试次数过多，请 ${Math.ceil(wait / 60000)} 分钟后再试` });
  }
  const row = findUserByUsername(username);
  if (!row || row.status !== 'active' || !verifyPassword(row, password)) {
    recordLoginFailure(key);
    return reply.code(401).send({ error: '用户名或密码错误' });
  }
  clearLoginFailures(key);
  const { token, expiresAt } = createSession(row.id, {
    ip: req.ip,
    ua: req.headers['user-agent'],
  });
  db.prepare('UPDATE user SET last_login_at = ? WHERE id = ?').run(now(), row.id);
  // 首次登录：如果该账号还没有任何地点，生成 34 省省会示例足迹（失败只记日志，不影响登录）
  try {
    const starter = await ensureStarterData({ owner: row.id });
    if (starter?.seeded) console.log(`[starter] 已生成 ${starter.places} 条示例足迹`);
  } catch (e) {
    console.error('[starter] 示例数据生成失败（不影响登录）：', e?.message || e);
  }
  return reply
    .header('set-cookie', sessionCookie(token, expiresAt))
    .send({ ok: true, user: publicUser({ ...row, last_login_at: now() }) });
});

/** 邀请码注册：一次性邀请码 → 建普通用户 → 直接登录（下发会话 Cookie） */
app.post('/api/auth/register', async (req, reply) => {
  if (CONFIG.authMode !== 'multi') {
    return reply.code(400).send({ error: '本地模式没有账号（AUTH_MODE=multi 才启用注册）' });
  }
  if (!sameOrigin(req)) return reply.code(403).send({ error: '请求来源不合法' });
  const body = req.body || {};
  try {
    const invite = findUsableInvite(body.inviteCode);
    const user = createUser({
      username: body.username,
      password: body.password,
      displayName: body.displayName,
      role: 'user',
    });
    try {
      consumeInvite(invite.id, user.id);
    } catch (e) {
      // 极端的并发抢码：把刚建的用户删掉，避免留下一个没有邀请码的账号
      db.prepare('DELETE FROM user WHERE id = ?').run(user.id);
      throw e;
    }
    const { token, expiresAt } = createSession(user.id, {
      ip: req.ip,
      ua: req.headers['user-agent'],
    });
    db.prepare('UPDATE user SET last_login_at = ? WHERE id = ?').run(now(), user.id);
    // 邀请码注册后同样是「首次登录」：空账号生成 34 省省会示例足迹（失败只记日志）
    try {
      const starter = await ensureStarterData({ owner: user.id });
      if (starter?.seeded) console.log(`[starter] 已生成 ${starter.places} 条示例足迹`);
    } catch (e) {
      console.error('[starter] 示例数据生成失败（不影响注册）：', e?.message || e);
    }
    return reply
      .header('set-cookie', sessionCookie(token, expiresAt))
      .send({ ok: true, user: publicUser({ ...user, last_login_at: now() }) });
  } catch (e) {
    if (e instanceof AuthError) return reply.code(e.status || 400).send({ error: e.message });
    return reply.code(500).send({ error: '注册失败：' + (e?.message || String(e)) });
  }
});

/** 登出：删会话 + 清 Cookie（本地模式直接返回 ok，前端不会走到这里） */
app.post('/api/auth/logout', async (req, reply) => {
  if (!sameOrigin(req)) return reply.code(403).send({ error: '请求来源不合法' });
  if (CONFIG.authMode === 'multi') {
    const token = readCookie(req);
    if (token) destroySession(token);
  }
  return reply.header('set-cookie', clearSessionCookie()).send({ ok: true });
});

/** 修改自己的密码（需要旧密码） */
app.post('/api/auth/password', async (req, reply) => {
  const user = requireAuth(req, reply);
  if (!user) return;
  if (!sameOrigin(req)) return reply.code(403).send({ error: '请求来源不合法' });
  try {
    changePassword(user.id, req.body?.oldPassword, req.body?.newPassword);
    return { ok: true };
  } catch (e) {
    if (e instanceof AuthError) return reply.code(e.status || 400).send({ error: e.message });
    return reply.code(500).send({ error: '修改密码失败：' + (e?.message || String(e)) });
  }
});

// 管理员：邀请码管理（生成一次性码 / 列表 / 作废）
app.get('/api/admin/invites', async (req, reply) => {
  const admin = requireAdmin(req, reply);
  if (!admin) return;
  return { items: listInvites() };
});

app.post('/api/admin/invites', async (req, reply) => {
  const admin = requireAdmin(req, reply);
  if (!admin) return;
  if (!sameOrigin(req)) return reply.code(403).send({ error: '请求来源不合法' });
  try {
    const { invite, code } = createInvite(admin.id, {
      days: req.body?.days,
      note: req.body?.note,
    });
    return { invite, code };
  } catch (e) {
    if (e instanceof AuthError) return reply.code(e.status || 400).send({ error: e.message });
    return reply.code(500).send({ error: '生成邀请码失败' });
  }
});

app.delete('/api/admin/invites/:id', async (req, reply) => {
  const admin = requireAdmin(req, reply);
  if (!admin) return;
  if (!sameOrigin(req)) return reply.code(403).send({ error: '请求来源不合法' });
  try {
    revokeInvite(req.params.id);
    return { ok: true };
  } catch (e) {
    if (e instanceof AuthError) return reply.code(e.status || 400).send({ error: e.message });
    return reply.code(500).send({ error: '作废邀请码失败' });
  }
});

// 启动时初始化首个管理员（仅 multi 模式 + 空库 + 配置了 ADMIN_USERNAME/PASSWORD）
bootstrapAdmin();
// 清理过期会话（重启后顺手回收）
pruneSessions();
// 2026-11-15 D-443：把「移动过但文件没搬」的素材归位（只动仍然有效的素材，源文件不在就跳过）
reconcileMediaPaths();
// 2026-11-15 D-444：清掉归位后剩下的空到访目录（只删空目录）
pruneEmptyVisitDirs();

// ───────────── M6 P2-3：用量 / 管理后台 / 用户数据导出（仅 AUTH_MODE=multi）─────────────
// 全部 multi-only：local 模式由 requireAuth / requireAdmin 直接 400「本地模式没有账号」。
// 账号操作复用 P2-1 的 createUser / resetPassword；非 GET 的 CSRF 已由全局 preHandler 统一处理。

/** 自己的存储用量 + 配额（设置 → 账号；D-310 起云端按配额拦截上传，可申请扩容） */
app.get('/api/account/summary', async (req, reply) => {
  const user = requireAuth(req, reply);
  if (!user) return;
  return {
    user,
    quotaBytes: quotaBytesOf(user),
    usage: userUsage(user.id),
    pendingQuotaRequest: publicQuotaRequest(pendingQuotaRequest(user.id)),
  };
});

// ── 扩容申请（2026-11-08 D-310，用户要求「默认 1G 空间，可以申请扩容」）─────────
// multi-only（requireAuth 在 local 模式返回 400）。用户申请「把配额提高到 N 字节」，
// 管理员在设置 → 用户管理里批准 / 拒绝；同一时间最多一条 pending。

/** 申请理由的长度上限（字） */
const QUOTA_REASON_MAX = 200;

/** 我的配额 + 申请记录（设置 → 账号的「申请扩容」板块） */
app.get('/api/account/quota-requests', async (req, reply) => {
  const user = requireAuth(req, reply);
  if (!user) return;
  return {
    quotaBytes: quotaBytesOf(user),
    usedBytes: userUsage(user.id).mediaBytes,
    pending: publicQuotaRequest(pendingQuotaRequest(user.id)),
    history: listQuotaRequestsForUser(user.id, 10).map(publicQuotaRequest),
  };
});

/** 提交扩容申请：requestedBytes = 希望调整到的配额（字节） */
app.post('/api/account/quota-requests', async (req, reply) => {
  const user = requireAuth(req, reply);
  if (!user) return;
  const current = quotaBytesOf(user);
  const requested = Number(req.body?.requestedBytes);
  if (!Number.isInteger(requested) || requested <= 0) {
    return reply.code(400).send({ error: '要申请的空间必须是正整数（字节）' });
  }
  if (requested <= current) {
    return reply.code(400).send({ error: `申请的空间必须大于当前配额（${fmtBytes(current)}）` });
  }
  if (requested > QUOTA_MAX_BYTES) {
    return reply.code(400).send({ error: `申请不能超过 ${fmtBytes(QUOTA_MAX_BYTES)}` });
  }
  if (pendingQuotaRequest(user.id)) {
    return reply.code(409).send({ error: '你已有一条待审批的扩容申请，请等待管理员处理' });
  }
  const reason = String(req.body?.reason ?? '').trim().slice(0, QUOTA_REASON_MAX);
  const row = insertQuotaRequest({
    id: randomUUID(),
    userId: user.id,
    requestedBytes: requested,
    currentBytes: current,
    reason,
  });
  return { ok: true, request: publicQuotaRequest(row) };
});

/** 取消自己的待审批申请 */
app.delete('/api/account/quota-requests/:id', async (req, reply) => {
  const user = requireAuth(req, reply);
  if (!user) return;
  if (!cancelQuotaRequest(req.params.id, user.id)) {
    return reply.code(404).send({ error: '没有找到这条待审批的申请' });
  }
  return { ok: true };
});

// ── 账号头像（2026-11-07 D-224，用户要求：顶栏显示头像 + 名称）─────────────
// multi-only（local 模式没有账号，requireAuth 会返回 400）；只读写当前登录账号自己的头像。

/** 当前账号头像（webp；没有上传过则 404，前端显示首字母占位） */
app.get('/api/account/avatar', async (req, reply) => {
  const user = requireAuth(req, reply);
  if (!user) return;
  const p = avatarPathFor(user.id);
  if (!existsSync(p)) return reply.code(404).send({ error: '没有头像' });
  return reply
    .header('content-type', 'image/webp')
    .header('cache-control', 'private, max-age=86400')
    .send(createReadStream(p));
});

/** 上传 / 替换自己的头像：图片先经 sharp 统一成 128×128 webp（10MB 上限） */
app.post('/api/account/avatar', async (req, reply) => {
  const user = requireAuth(req, reply);
  if (!user) return;
  let part;
  try {
    part = await req.file({ limits: { fileSize: AVATAR_MAX_BYTES } });
  } catch {
    return reply.code(413).send({ error: '图片太大，请选择 10MB 以内的图片' });
  }
  if (!part) return reply.code(400).send({ error: '请选择图片文件' });
  const ext = extname(part.filename || '').toLowerCase();
  if (!PHOTO_EXT.has(ext)) {
    part.file.resume();
    return reply
      .code(400)
      .send({ error: '头像只支持图片文件（jpg / png / webp / gif / avif / heic）' });
  }
  let buf;
  try {
    buf = await part.toBuffer();
  } catch {
    return reply.code(413).send({ error: '图片太大，请选择 10MB 以内的图片' });
  }
  if (!buf?.length) return reply.code(400).send({ error: '空文件' });
  mkdirSync(avatarDir(), { recursive: true });
  const tmp = join(avatarDir(), `${user.id}.${randomUUID()}.tmp`);
  try {
    // D-307：HEIC 头像也要能传——先 wasm 解成 JPEG，再统一 128×128 webp
    const avatarSrc = isHeicExt(ext)
      ? sharp(await decodeHeicToJpeg(buf), { failOn: 'none' })
      : sharp(buf, { failOn: 'none' });
    await avatarSrc
      .rotate()
      .resize({ width: 128, height: 128, fit: 'cover' })
      .webp({ quality: 82 })
      .toFile(tmp);
    renameSync(tmp, avatarPathFor(user.id));
  } catch {
    try {
      unlinkSync(tmp);
    } catch {
      /* ignore */
    }
    return reply.code(400).send({ error: '无法读取这个图片，请换一张试试' });
  }
  const ts = now();
  db.prepare('UPDATE user SET avatar_updated_at = ? WHERE id = ?').run(ts, user.id);
  return { ok: true, avatarUpdatedAt: ts };
});

/** 修改自己的显示名（2026-11-07 D-224 追加：顶栏头像旁的名称） */
app.patch('/api/account/profile', async (req, reply) => {
  const user = requireAuth(req, reply);
  if (!user) return;
  try {
    const row = updateOwnDisplayName(user.id, req.body?.displayName);
    return { ok: true, user: publicUser(row) };
  } catch (e) {
    if (e instanceof AuthError) return reply.code(e.status || 400).send({ error: e.message });
    return reply.code(500).send({ error: '保存显示名失败：' + (e?.message || String(e)) });
  }
});

/** 管理员：全部账号 + 用量（回收站里还没彻底删除的媒体也计入磁盘占用） */
app.get('/api/admin/users', async (req, reply) => {
  const admin = requireAdmin(req, reply);
  if (!admin) return;
  return { items: listUsersWithUsage() };
});

/**
 * 管理员：改显示名 / 启用禁用 / 存储配额（quotaBytes=0 表示回落到服务端默认，D-310 起默认 1 GiB）。
 * 2026-11-08（D-310）：配额重新生效（云端 multi 上传按配额拦截）；管理员在这里直接改配额时，
 * 该账号待审批的扩容申请会按新配额自动结案（approved），避免重复审批。
 */
app.patch('/api/admin/users/:id', async (req, reply) => {
  const admin = requireAdmin(req, reply);
  if (!admin) return;
  try {
    const body = req.body || {};
    const row = updateUserByAdmin(admin.id, req.params.id, body);
    // 2026-11-14 D-416：账号被禁用 → 立刻撤销并删掉其全部分享（媒体 + 访客行）
    if (row.status === 'disabled') {
      try {
        revokeAllSharesForUser(row.id);
      } catch (e) {
        console.warn('[share] 禁用账号时撤销分享失败：', e?.message || e);
      }
    }
    if (Object.prototype.hasOwnProperty.call(body, 'quotaBytes')) {
      resolvePendingQuotaRequests(row.id, {
        approvedBytes: quotaBytesOf(publicUser(row)),
        decidedBy: admin.id,
        adminNote: '管理员在用户管理中直接调整了配额',
      });
    }
    const usage = userUsage(row.id);
    return { ok: true, user: { ...publicUser(row), usedBytes: usage.mediaBytes, usage } };
  } catch (e) {
    if (e instanceof AuthError) return reply.code(e.status || 400).send({ error: e.message });
    return reply.code(500).send({ error: '修改账号失败：' + (e?.message || String(e)) });
  }
});

/** 管理员：扩容申请列表（默认 pending；?status=all 查看全部） */
app.get('/api/admin/quota-requests', async (req, reply) => {
  const admin = requireAdmin(req, reply);
  if (!admin) return;
  const statusRaw = String(req.query?.status ?? 'pending');
  const status = ['pending', 'approved', 'rejected', 'cancelled'].includes(statusRaw)
    ? statusRaw
    : null;
  return { items: listQuotaRequests({ status, limit: 200 }).map(publicQuotaRequest) };
});

/**
 * 管理员：批准 / 拒绝扩容申请。
 * - approve：可带 quotaBytes（不传 = 按用户申请值）；批准后写回 user.quota_bytes；
 * - reject：只改状态，可带 note。
 */
app.patch('/api/admin/quota-requests/:id', async (req, reply) => {
  const admin = requireAdmin(req, reply);
  if (!admin) return;
  const row = getQuotaRequest(req.params.id);
  if (!row) return reply.code(404).send({ error: '申请不存在' });
  if (row.status !== 'pending') return reply.code(409).send({ error: '这条申请已经处理过了' });
  const action = String(req.body?.action || '').toLowerCase();
  const note = String(req.body?.note ?? '').trim().slice(0, QUOTA_REASON_MAX) || null;
  try {
    if (action === 'approve') {
      const target = Number(req.body?.quotaBytes ?? row.requested_bytes);
      if (!Number.isInteger(target) || target <= row.current_bytes) {
        return reply
          .code(400)
          .send({ error: '批准后的配额必须是大于当前配额的整数（字节）' });
      }
      if (target > QUOTA_MAX_BYTES) {
        return reply.code(400).send({ error: `配额不能超过 ${fmtBytes(QUOTA_MAX_BYTES)}` });
      }
      db.prepare('UPDATE user SET quota_bytes = ? WHERE id = ?').run(target, row.user_id);
      const updated = decideQuotaRequest(row.id, {
        status: 'approved',
        approvedBytes: target,
        decidedBy: admin.id,
        adminNote: note,
      });
      return { ok: true, request: publicQuotaRequest(updated), quotaBytes: target };
    }
    if (action === 'reject') {
      const updated = decideQuotaRequest(row.id, {
        status: 'rejected',
        approvedBytes: null,
        decidedBy: admin.id,
        adminNote: note,
      });
      return { ok: true, request: publicQuotaRequest(updated) };
    }
    return reply.code(400).send({ error: 'action 只能是 approve / reject' });
  } catch (e) {
    return reply.code(500).send({ error: '处理扩容申请失败：' + (e?.message || String(e)) });
  }
});

/** 管理员：重置任意账号的登录密码（不需要旧密码；新密码规则在 auth.resetPassword 里校验） */
app.post('/api/admin/users/:id/password', async (req, reply) => {
  const admin = requireAdmin(req, reply);
  if (!admin) return;
  try {
    resetPassword(req.params.id, req.body?.newPassword);
    return { ok: true };
  } catch (e) {
    if (e instanceof AuthError) return reply.code(e.status || 400).send({ error: e.message });
    return reply.code(500).send({ error: '重置密码失败：' + (e?.message || String(e)) });
  }
});

/**
 * 下载我的数据（P2-3；2026-11-11 D-369 起云端普通用户只保留「下载到本地」，不再提供自助恢复）：
 * 临时 zip → 流式下载 → 响应结束后删临时文件。
 * thumbs 默认包含（=0 排除）；media 需显式 =1（体积大，交由前端勾选，与备份导出口径一致）。
 * 中文文件名走 RFC 5987 filename*，同时给 ASCII fallback 兼容旧客户端。
 */
app.get('/api/account/export', async (req, reply) => {
  const user = requireAuth(req, reply);
  if (!user) return;
  const q = req.query || {};
  const includeThumbs = String(q.thumbs ?? '1') !== '0';
  const includeMedia = String(q.media ?? '0') === '1';

  let built;
  try {
    built = await buildUserExportZip({ ownerId: user.id, includeThumbs, includeMedia });
  } catch (e) {
    if (e instanceof ZipError || e instanceof AuthError || e instanceof UserExportError) {
      return reply.code(e.status || 400).send({ error: e.message });
    }
    return reply.code(500).send({ error: '导出失败：' + (e?.message || String(e)) });
  }

  // 响应结束后删临时 zip（finish / close / 流 close 任一先到都行；Windows 上句柄没释放时下一个事件再试）
  const zipPath = built.zipPath;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    try {
      unlinkSync(zipPath);
      cleaned = true;
    } catch {
      /* 句柄可能还占着：交给下一个事件重试；删不掉也不影响这次下载 */
    }
  };
  const stream = createReadStream(zipPath);
  stream.once('close', cleanup);
  stream.once('error', cleanup);
  reply.raw.once('finish', cleanup);
  reply.raw.once('close', cleanup);

  const filename = userExportFileName(user.displayName, user.username);
  return reply
    .header('content-type', 'application/zip')
    .header('content-length', built.size)
    .header(
      'content-disposition',
      `attachment; filename="user-export.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`
    )
    .send(stream);
});

// ───────────── 地名搜索（服务端代理） ─────────────
// 为什么放服务端：天地图的 key 是浏览器端类型、QPS 很低，
// 放服务端才能统一限速、重试、缓存，也便于排查问题。

app.get('/api/search', async (req, reply) => {
  const q = String(req.query?.q || '').trim();
  if (!q) return { results: [] };
  // multi 模式（D-205）：搜索要用「当前账号自己的」天地图 Key；没填时明确提示去设置里填
  if (CONFIG.authMode === 'multi' && !tdtKeyFor(req)) {
    return reply.code(400).send({ error: NEED_OWN_TDT_KEY, needTdtKey: true });
  }
  try {
    return { results: await searchPlace(q, tdtKeyFor(req)) };
  } catch (e) {
    return { results: [], error: e.message };
  }
});

app.get('/api/reverse', async (req, reply) => {
  const lng = Number(req.query?.lng);
  const lat = Number(req.query?.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return { address: null, error: '坐标无效' };
  }
  if (CONFIG.authMode === 'multi' && !tdtKeyFor(req)) {
    return reply.code(400).send({ error: NEED_OWN_TDT_KEY, needTdtKey: true });
  }
  try {
    return { address: await reverseGeocode(lng, lat, tdtKeyFor(req)) };
  } catch (e) {
    return { address: null, error: e.message };
  }
});

// ───────────── 地点 ─────────────
// M6 P2-2（D-202）：所有数据接口把 owner 传给数据层（multi = 登录用户 id；local = null 保持旧行为）。

app.get('/api/places', async (req) =>
  listPlaces(
    String(req.query?.q || '').trim(),
    String(req.query?.companion || '').trim(),
    ownerOf(req)
  )
);

// 时间轴过滤（F-BRW-03）：只返回区间内有到访的地点
app.get('/api/map/visits', async (req) => {
  const from = String(req.query?.from || '0000-00-00');
  const to = String(req.query?.to || '9999-12-31');
  return placesInRange(from, to, String(req.query?.companion || '').trim(), ownerOf(req));
});

// 时间轴刻度：首末日期 + 按季度的到访数
app.get('/api/timeline', async (req) => timeline(ownerOf(req)));

// ───────────── M3：统计 / 照片墙 / 随行人员 / 秘密基地 ─────────────

/** F-STA 统计（D-60）：按筛选 / 粒度 / 分组；默认全量 */
app.get('/api/stats', async (req, reply) => {
  const parsed = parseStatsQuery(req.query || {});
  if (parsed.error) return reply.code(400).send({ error: parsed.error });
  return buildStats(parsed.value, ownerOf(req));
});

/** 省份点亮（F-STA-01）：全量口径，独立于统计面板筛选 */
app.get('/api/stats/provinces', async (req) => provinceLight(ownerOf(req)));

/** 城市点亮（2026-11-16 D-490）：统计模式热力图按地级市聚合，全量口径 */
app.get('/api/stats/cities', async (req) => cityLight(ownerOf(req)));

/** 照片墙（F-BRW-04） */
app.get('/api/photos', async (req, reply) => {
  const parsed = parsePhotosQuery(req.query || {});
  if (parsed.error) return reply.code(400).send({ error: parsed.error });
  // 2026-11-09 D-335：只读样板访客的照片墙不含秘密基地的照片 / 视频
  return buildPhotos(parsed.value, ownerOf(req), {
    hideSecret: Boolean(req.authUser?.readOnly),
  });
});

/** 随行人员聚合（F-BRW-06） */
app.get('/api/companions', async (req) => ({ items: listCompanions(ownerOf(req)) }));

/** 秘密基地（F-PLC-11）：状态 / 设置修改清除密码 / 验证（密码按账号存 user_setting，D-202） */
app.get('/api/secret/status', async (req) => secretStatus(ownerOf(req)));

app.post('/api/secret/password', async (req, reply) => {
  const r = setSecretPassword(req.body || {}, ownerOf(req));
  return reply.code(r.status).send(r.body);
});

app.post('/api/secret/verify', async (req, reply) => {
  const r = verifySecret(req.body || {}, ownerOf(req));
  return reply.code(r.status).send(r.body);
});

/**
 * 云端版秘密基地解锁（2026-11-09 D-332，用户选择方案 B）：
 * 多用户模式下不再使用单独的「秘密基地密码」，改为验证**当前账号的登录密码**
 * （打开秘密基地详情前重新输入一次登录密码，本次会话内解锁）。
 * - 只在 AUTH_MODE=multi 生效；local 继续用 /api/secret/verify 的独立密码；
 * - 复用登录失败限速（按 IP + 账号计数，60 秒内 8 次错误返回 429）；
 * - 只回 ok / 错误，不泄露任何地点信息。
 */
app.post('/api/secret/unlock', async (req, reply) => {
  if (CONFIG.authMode !== 'multi') {
    return reply.code(400).send({ error: '本地模式请用秘密基地密码验证' });
  }
  const user = requireAuth(req, reply);
  if (!user) return;
  if (!sameOrigin(req)) return reply.code(403).send({ error: '请求来源不合法' });
  const key = `secret-unlock:${req.ip}:${user.id}`;
  const wait = loginLockRemaining(key);
  if (wait > 0) {
    return reply
      .code(429)
      .send({ error: `尝试次数过多，请 ${Math.ceil(wait / 60000)} 分钟后再试` });
  }
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password) return reply.code(400).send({ error: '请输入登录密码' });
  const row = getUserById(user.id);
  if (!row || !verifyPassword(row, password)) {
    recordLoginFailure(key);
    return reply.code(403).send({ error: '登录密码不正确' });
  }
  clearLoginFailures(key);
  return { ok: true };
});

app.post('/api/places', async (req, reply) => {
  const b = req.body || {};
  if (!Number.isFinite(b.lng) || !Number.isFinite(b.lat)) {
    return reply.code(400).send({ error: '坐标无效' });
  }
  const owner = ownerOf(req);
  const id = randomUUID();
  const t = now();
  const date = typeof b.date === 'string' && b.date ? b.date : new Date().toISOString().slice(0, 10);
  const kind = b.kind === 'wishlist' ? 'wishlist' : 'visited';

  db.prepare(`
    INSERT INTO place (id,user_id,name,lng,lat,province,city,county,province_code,city_code,county_code,kind,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    id, owner, String(b.name || '').trim() || '未命名地点', b.lng, b.lat,
    b.province ?? null, b.city ?? null, b.county ?? null,
    b.province_code ?? null, b.city_code ?? null, b.county_code ?? null,
    kind, t, t
  );

  // 只有「去过」才自动建一条到访。
  // 「想去」只是计划，建了空到访会让侧栏显示「去过 1 次」、还会污染时间轴和统计（D-31）。
  if (kind === 'visited') {
    db.prepare(
      'INSERT INTO visit (id,user_id,place_id,date,title,created_at,updated_at) VALUES (?,?,?,?,?,?,?)'
    ).run(randomUUID(), owner, id, date, b.title ?? null, t, t);
  }

  return getPlace(id, owner);
});

app.get('/api/places/:id', async (req, reply) => {
  const owner = ownerOf(req);
  const p = getPlace(req.params.id, owner);
  // 2026-11-09 D-335：只读样板访客看不到秘密基地的详情 / 到访 / 照片（服务端 404，
  // 前端也会隐藏入口；即使直接调接口也拿不到内容）
  if (p && req.authUser?.readOnly && Number(p.secret) === 1) {
    return reply.code(404).send({ error: 'not found' });
  }
  return p || reply.code(404).send({ error: 'not found' });
});

app.patch('/api/places/:id', async (req, reply) => {
  const b = req.body || {};
  const owner = ownerOf(req);
  // multi：带 owner 过滤 —— 别的账号的地点当作不存在（404，不泄露存在性，D-202）
  const p = db
    .prepare(`SELECT * FROM place WHERE id=? AND deleted_at IS NULL${ownerSql(owner)}`)
    .get(...ownerArgs(owner, req.params.id));
  if (!p) return reply.code(404).send({ error: 'not found' });

  // F-PLC-11：secret 只接受 true/1 → 1，false/0 → 0
  const secret =
    b.secret === undefined
      ? Number(p.secret) || 0
      : b.secret === true || b.secret === 1 || b.secret === '1'
        ? 1
        : 0;

  // F-PLC-12：home 只接受 true/false/1/0，归一成 0/1；其它值 400
  let home;
  if (b.home === undefined) home = Number(p.home) || 0;
  else if (b.home === true || b.home === 1) home = 1;
  else if (b.home === false || b.home === 0) home = 0;
  else return reply.code(400).send({ error: 'home 必须是布尔值' });

  // 「家」现在是普通地点（只有一个，home=1）：允许顶栏「家」重新打点时更新坐标。
  // 已有地点的拖动编辑仍然不做（D-21），这里只给家的重定位用。
  let lng = p.lng;
  let lat = p.lat;
  if (b.lng !== undefined || b.lat !== undefined) {
    const nlng = b.lng === undefined ? Number(p.lng) : Number(b.lng);
    const nlat = b.lat === undefined ? Number(p.lat) : Number(b.lat);
    if (
      typeof (b.lng === undefined ? 0 : b.lng) !== 'number' ||
      typeof (b.lat === undefined ? 0 : b.lat) !== 'number' ||
      !Number.isFinite(nlng) ||
      !Number.isFinite(nlat) ||
      Math.abs(nlng) > 180 ||
      Math.abs(nlat) > 90
    ) {
      return reply.code(400).send({ error: 'lng / lat 必须是有效经纬度' });
    }
    lng = nlng;
    lat = nlat;
  }

  // 地区信息补全（2026-11-04）：只接受字符串 / null，缺省保持原值。
  // 用于把旧数据里空的省/市/区按坐标重新识别后写回（修复 My旅迹里的「未标注」）。
  const REGION_FIELDS = {
    province: 64,
    city: 64,
    county: 64,
    province_code: 32,
    city_code: 32,
    county_code: 32,
  };
  const region = {};
  for (const [key, max] of Object.entries(REGION_FIELDS)) {
    if (b[key] === undefined) {
      region[key] = p[key];
      continue;
    }
    if (b[key] === null || b[key] === '') {
      region[key] = null;
      continue;
    }
    if (typeof b[key] !== 'string') {
      return reply.code(400).send({ error: `${key} 必须是字符串` });
    }
    const v = b[key].trim();
    if (v.length > max) return reply.code(400).send({ error: `${key} 太长` });
    region[key] = v || null;
  }

  // multi：封面必须是当前账号自己的媒体；跨用户引用一律 404（不泄露存在性，D-202）
  const coverMediaId = b.cover_media_id !== undefined ? b.cover_media_id : p.cover_media_id;
  if (owner && coverMediaId) {
    const cm = db.prepare('SELECT user_id FROM media WHERE id = ?').get(coverMediaId);
    if (!cm || cm.user_id !== owner) return reply.code(404).send({ error: 'not found' });
  }

  const t = now();
  // 「家」只能有一个：设置某个地点为家时，把其它活着的家的标记清掉
  // multi：只清当前账号的旧家（别的账号的家不动，D-202）
  if (home === 1) {
    db.prepare(
      `UPDATE place SET home=0, updated_at=? WHERE id<>? AND home=1${ownerSql(owner)}`
    ).run(...ownerArgs(owner, t, p.id));
  }

  db.prepare(
    `UPDATE place SET name=?, kind=?, cover_media_id=?, secret=?, home=?, lng=?, lat=?,
       province=?, city=?, county=?, province_code=?, city_code=?, county_code=?, updated_at=?
     WHERE id=?`
  ).run(
    b.name ?? p.name,
    b.kind ?? p.kind,
    coverMediaId,
    secret,
    home,
    lng,
    lat,
    region.province,
    region.city,
    region.county,
    region.province_code,
    region.city_code,
    region.county_code,
    t,
    p.id
  );
  return getPlace(p.id, owner);
});

app.delete('/api/places/:id', async (req, reply) => {
  const owner = ownerOf(req);
  const p = db
    .prepare(`SELECT id FROM place WHERE id = ? AND deleted_at IS NULL${ownerSql(owner)}`)
    .get(...ownerArgs(owner, req.params.id));
  if (!p) return reply.code(404).send({ error: 'not found' });
  const t = now();
  db.prepare('UPDATE place SET deleted_at=?, updated_at=? WHERE id=?').run(t, t, p.id);
  // 只给「当前还没删」的到访打时间戳：之前单独删掉的到访保留原删除时间，
  // 这样回收站恢复地点时不会把它们顺手复活（F-SYS-07）。
  db.prepare(
    `UPDATE visit SET deleted_at=?, updated_at=? WHERE place_id=? AND deleted_at IS NULL${ownerSql(owner)}`
  ).run(...ownerArgs(owner, t, t, p.id));
  // 地点下的媒体一起进回收站（只动还没删的，保留更早单独删除的时间戳）
  db.prepare(`
    UPDATE media SET deleted_at = ?
    WHERE deleted_at IS NULL
      AND visit_id IN (SELECT id FROM visit WHERE place_id = ?)${ownerSql(owner)}
  `).run(...ownerArgs(owner, t, p.id));
  return { ok: true };
});

// 合并重复地点（F-PLC-08）：把 fromId 的到访全部迁到 intoId，来源地点软删。
// 保留目标地点的名称 / 坐标（D-28）；省/市不一致要前端二次确认（force）。
// multi（D-202）：两个地点都必须是当前账号的，否则 404。
app.post('/api/places/merge', async (req, reply) => {
  const b = req.body || {};
  const fromId = String(b.fromId || '');
  const intoId = String(b.intoId || '');
  const force = Boolean(b.force);
  if (!fromId || !intoId || fromId === intoId) {
    return reply.code(400).send({ error: '源地点和目标地点无效' });
  }
  const owner = ownerOf(req);
  const from = db
    .prepare(`SELECT * FROM place WHERE id = ? AND deleted_at IS NULL${ownerSql(owner)}`)
    .get(...ownerArgs(owner, fromId));
  const into = db
    .prepare(`SELECT * FROM place WHERE id = ? AND deleted_at IS NULL${ownerSql(owner)}`)
    .get(...ownerArgs(owner, intoId));
  if (!from || !into) return reply.code(404).send({ error: '地点不存在或已删除' });
  if (from.kind !== into.kind) {
    return reply
      .code(400)
      .send({ error: '两个地点类型不同（去过 / 想去），先把类型改成一致再合并' });
  }
  const provDiff =
    from.province_code && into.province_code && from.province_code !== into.province_code;
  const cityDiff = from.city_code && into.city_code && from.city_code !== into.city_code;
  if ((provDiff || cityDiff) && !force) {
    return reply.code(409).send({
      error: '两个地点的省/市不一致，请确认不是误合并',
      needConfirm: true,
      from: { name: from.name, province: from.province, city: from.city, county: from.county },
      into: { name: into.name, province: into.province, city: into.city, county: into.county },
    });
  }
  const t = now();
  try {
    db.exec('BEGIN');
    // 连软删的到访也一起迁，保留将来回收站恢复时的归属
    db.prepare(
      `UPDATE visit SET place_id = ?, updated_at = ? WHERE place_id = ?${ownerSql(owner)}`
    ).run(...ownerArgs(owner, into.id, t, from.id));
    // 目标没有封面时继承来源封面（来源软删后那张图仍属于迁过来的到访）
    if (!into.cover_media_id && from.cover_media_id) {
      db.prepare('UPDATE place SET cover_media_id = ?, updated_at = ? WHERE id = ?').run(
        from.cover_media_id,
        t,
        into.id
      );
    }
    // F-PLC-11：合并后只要有一边是秘密基地，目标就是秘密基地（OR，取 1）
    const mergedSecret = Number(from.secret) || Number(into.secret) ? 1 : 0;
    if (mergedSecret !== (Number(into.secret) || 0)) {
      db.prepare('UPDATE place SET secret = ?, updated_at = ? WHERE id = ?').run(
        mergedSecret,
        t,
        into.id
      );
    }
    // F-PLC-12：合并后只要有一边是「家」，目标就是「家」（OR，取 1）
    const mergedHome = Number(from.home) || Number(into.home) ? 1 : 0;
    if (mergedHome !== (Number(into.home) || 0)) {
      db.prepare('UPDATE place SET home = ?, updated_at = ? WHERE id = ?').run(
        mergedHome,
        t,
        into.id
      );
    }
    db.prepare('UPDATE place SET deleted_at = ?, updated_at = ? WHERE id = ?').run(t, t, from.id);
    db.exec('COMMIT');
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    return reply.code(500).send({ error: '合并失败：' + e.message });
  }
  return { ok: true, fromId: from.id, place: getPlace(into.id, owner) };
});

app.post('/api/places/:id/visits', async (req, reply) => {
  const b = req.body || {};
  const owner = ownerOf(req);
  const p = db
    .prepare(`SELECT id FROM place WHERE id=? AND deleted_at IS NULL${ownerSql(owner)}`)
    .get(...ownerArgs(owner, req.params.id));
  if (!p) return reply.code(404).send({ error: 'not found' });
  const t = now();
  const vid = randomUUID();
  const companions = Array.isArray(b.companions)
    ? JSON.stringify(b.companions.map((s) => String(s).trim()).filter(Boolean))
    : null;
  db.prepare(`
    INSERT INTO visit (id,user_id,place_id,date,title,note,rating,companions,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)
  `).run(vid, owner, p.id, b.date || new Date().toISOString().slice(0, 10),
         b.title ?? null, b.note ?? null, b.rating ?? null, companions, t, t);
  return getPlace(p.id, owner);
});

// 编辑到访（F-VST-03）：日期 / 标题 / 笔记 / 评分 / 同行人
// multi（D-202）：别的账号的到访一律 404。
app.patch('/api/visits/:id', async (req, reply) => {
  const owner = ownerOf(req);
  const v = db
    .prepare(`SELECT * FROM visit WHERE id = ? AND deleted_at IS NULL${ownerSql(owner)}`)
    .get(...ownerArgs(owner, req.params.id));
  if (!v) return reply.code(404).send({ error: 'not found' });
  const b = req.body || {};
  const companions = Array.isArray(b.companions)
    ? JSON.stringify(b.companions.map((s) => String(s).trim()).filter(Boolean))
    : v.companions;
  db.prepare(`
    UPDATE visit SET date=?, title=?, note=?, rating=?, companions=?, updated_at=? WHERE id=?
  `).run(
    typeof b.date === 'string' && b.date ? b.date : v.date,
    b.title !== undefined ? b.title : v.title,
    b.note !== undefined ? b.note : v.note,
    b.rating !== undefined ? (b.rating === null ? null : Number(b.rating)) : v.rating,
    companions,
    now(),
    v.id
  );
  return getPlace(v.place_id, owner);
});

// 删除到访（F-VST-04）：软删，连同这次到访的媒体记录一起软删（文件不动）
app.delete('/api/visits/:id', async (req, reply) => {
  const owner = ownerOf(req);
  const v = db
    .prepare(`SELECT * FROM visit WHERE id = ? AND deleted_at IS NULL${ownerSql(owner)}`)
    .get(...ownerArgs(owner, req.params.id));
  if (!v) return reply.code(404).send({ error: 'not found' });
  const t = now();
  db.prepare('UPDATE visit SET deleted_at = ? WHERE id = ?').run(t, v.id);
  db.prepare('UPDATE media SET deleted_at = ? WHERE visit_id = ? AND deleted_at IS NULL').run(t, v.id);
  const left = db.prepare(
    'SELECT COUNT(*) AS n FROM visit WHERE place_id = ? AND deleted_at IS NULL'
  ).get(v.place_id).n;
  // lastVisit === true 时前端会问「要不要连地点一起删」
  return { ok: true, placeId: v.place_id, lastVisit: left === 0 };
});

// ───────────── 回收站（F-SYS-07 / D-57）─────────────
// 按「删除动作」分层：父级删除只带走当时还活着的子项；此前单独删的子项留在原层级。
// 恢复父级可选 restoreEarlier；彻底删除总是删 B 文件 + 缓存（D-56）。A 原件永远不动。

/** 校验并去重 { items: [{ type, id, restoreEarlier? }] } */
function parseTrashItems(body) {
  const raw = Array.isArray(body?.items) ? body.items : [];
  if (!raw.length) return { error: '请选择要处理的项目' };
  const seen = new Set();
  const items = [];
  for (const it of raw) {
    const type = String(it?.type || '');
    const id = String(it?.id || '');
    if (type !== 'place' && type !== 'visit' && type !== 'media') {
      return { error: '项目类型无效' };
    }
    if (!id) return { error: '项目 id 无效' };
    const key = `${type}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ type, id, restoreEarlier: it?.restoreEarlier === true });
  }
  return { items };
}

const trashErr = (status, message) => {
  const e = new Error(message);
  e.status = status;
  return e;
};

// 回收站查询都要带 owner（multi 下别的账号的条目当作不存在 → 404，D-202）；
// owner = null 时 SQL 与旧版一致。
function getTrashPlace(id, owner = null) {
  return db
    .prepare(`SELECT * FROM place WHERE id = ? AND deleted_at IS NOT NULL${ownerSql(owner)}`)
    .get(...ownerArgs(owner, id));
}

function getTrashVisit(id, owner = null) {
  return db.prepare(`
    SELECT v.*, p.deleted_at AS place_deleted_at
    FROM visit v JOIN place p ON p.id = v.place_id
    WHERE v.id = ? AND v.deleted_at IS NOT NULL${ownerSql(owner, 'v.user_id')}
  `).get(...ownerArgs(owner, id));
}

function getTrashMedia(id, owner = null) {
  return db.prepare(`
    SELECT m.*, v.deleted_at AS visit_deleted_at, p.deleted_at AS place_deleted_at
    FROM media m
    JOIN visit v ON v.id = m.visit_id
    JOIN place p ON p.id = v.place_id
    WHERE m.id = ? AND m.deleted_at IS NOT NULL${ownerSql(owner, 'm.user_id')}
  `).get(...ownerArgs(owner, id));
}

/**
 * 收集彻底删除要处理的媒体记录。
 * 地点 = 其下全部到访的媒体；到访 = 它自己的媒体；媒体 = 那一条。
 */
function collectTrashMedia(placeIds, visitIds, mediaRows) {
  const byId = new Map();
  for (const m of mediaRows) byId.set(m.id, m);
  if (placeIds.length) {
    const ph = placeIds.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT m.* FROM media m JOIN visit v ON v.id = m.visit_id
      WHERE v.place_id IN (${ph})
    `).all(...placeIds);
    for (const r of rows) byId.set(r.id, r);
  }
  if (visitIds.length) {
    const ph = visitIds.map(() => '?').join(',');
    const rows = db.prepare(`SELECT * FROM media WHERE visit_id IN (${ph})`).all(...visitIds);
    for (const r of rows) byId.set(r.id, r);
  }
  return [...byId.values()];
}

/**
 * 彻底删除时删素材库原片 + 缩略图/1600 预览/视频封面帧缓存（D-56：这一动作总是释放空间）。
 * 只允许操作 mediaRoot / thumbDir 内的文件；删不掉的记进 errors，不阻断数据库清理
 * （用户的主诉求是清记录 + 释放空间，残留文件不会让数据状态变坏）。
 * multi（D-202）：缩略图在 data/thumbs/<owner>/，缓存文件名仍存相对文件名，这里按 owner 拼根目录。
 */
function deleteMediaFiles(mediaRows, owner = null) {
  // D-212：multi 下每个账号可能自定义了自己的素材库根目录
  const root = resolve(mediaBaseFor(owner));
  const thumbRoot = resolve(thumbRootFor(owner));
  const out = { deleted: 0, missing: 0, errors: [] };
  for (const m of mediaRows) {
    // multi：只处理当前账号的记录（防御性过滤，正常路径进来的都已经按 owner 查过）
    if (owner && m.user_id !== owner) continue;
    // D-388：rel_path 存的是 POSIX `/`，用 safeResolve 转本机绝对路径并拒绝越界 / `..`
    const abs = mediaAbs(root, m.rel_path);
    if (!abs) {
      out.errors.push(`${m.id}：路径异常，已跳过`);
      continue;
    }
    try {
      if (existsSync(abs)) {
        unlinkSync(abs);
        out.deleted++;
      } else {
        out.missing++;
      }
    } catch (e) {
      out.errors.push(`${m.rel_path}：${e.message}`);
    }
    for (const f of [m.thumb, m.poster, `${m.id}_p.webp`]) {
      if (!f) continue;
      const cache = cacheAbs(thumbRoot, f);
      if (!cache || !isInside(thumbRoot, cache)) continue;
      try {
        unlinkSync(cache);
      } catch {
        /* 缓存不在就算了 */
      }
    }
  }
  return out;
}

/**
 * 回收站批量恢复（同步核心；2026-11-12 D-400 起也供后台任务复用）。
 * 事务内先恢复地点、再到访、最后媒体；任何一条失败整批回滚，抛出的错误带 HTTP status。
 */
function restoreTrashBatch(owner, items) {
  const places = items.filter((it) => it.type === 'place');
  const visits = items.filter((it) => it.type === 'visit');
  const media = items.filter((it) => it.type === 'media');

  const t = now();
  const out = {
    ok: true,
    restoredPlaces: 0,
    restoredVisits: 0,
    restoredMedia: 0,
    restoredEarlierVisits: 0,
    restoredEarlierMedia: 0,
  };
  const restoredVisitIds = new Set();
  const restoredMediaIds = new Set();

  try {
    db.exec('BEGIN');
    // 先恢复地点，再恢复到访，最后恢复媒体：同一请求里父级+子项一起选中也能处理。
    for (const it of places) {
      const p = getTrashPlace(it.id, owner);
      if (!p) throw trashErr(404, `地点不存在或不在回收站：${it.id}`);

      const defaultVisits = db.prepare(
        'SELECT id FROM visit WHERE place_id = ? AND deleted_at = ?'
      ).all(p.id, p.deleted_at);
      const defaultMedia = db.prepare(`
        SELECT m.id FROM media m JOIN visit v ON v.id = m.visit_id
        WHERE v.place_id = ? AND m.deleted_at = ?
      `).all(p.id, p.deleted_at);
      let childVisits = defaultVisits;
      let childMedia = defaultMedia;
      if (it.restoreEarlier) {
        childVisits = db.prepare(
          'SELECT id FROM visit WHERE place_id = ? AND deleted_at IS NOT NULL'
        ).all(p.id);
        childMedia = db.prepare(`
          SELECT m.id FROM media m JOIN visit v ON v.id = m.visit_id
          WHERE v.place_id = ? AND m.deleted_at IS NOT NULL
        `).all(p.id);
        out.restoredEarlierVisits += Math.max(0, childVisits.length - defaultVisits.length);
        out.restoredEarlierMedia += Math.max(0, childMedia.length - defaultMedia.length);
      }
      for (const v of childVisits) restoredVisitIds.add(v.id);
      for (const m of childMedia) restoredMediaIds.add(m.id);

      db.prepare('UPDATE place SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(t, p.id);
      if (it.restoreEarlier) {
        db.prepare(
          'UPDATE visit SET deleted_at = NULL, updated_at = ? WHERE place_id = ? AND deleted_at IS NOT NULL'
        ).run(t, p.id);
        db.prepare(`
          UPDATE media SET deleted_at = NULL
          WHERE deleted_at IS NOT NULL
            AND visit_id IN (SELECT id FROM visit WHERE place_id = ?)
        `).run(p.id);
      } else {
        db.prepare(
          'UPDATE visit SET deleted_at = NULL, updated_at = ? WHERE place_id = ? AND deleted_at = ?'
        ).run(t, p.id, p.deleted_at);
        db.prepare(`
          UPDATE media SET deleted_at = NULL
          WHERE deleted_at = ?
            AND visit_id IN (SELECT id FROM visit WHERE place_id = ? AND deleted_at IS NULL)
        `).run(p.deleted_at, p.id);
      }
      out.restoredPlaces++;
    }

    for (const it of visits) {
      if (restoredVisitIds.has(it.id)) continue;
      const v = getTrashVisit(it.id, owner);
      if (!v) throw trashErr(404, `到访不存在或不在回收站：${it.id}`);
      if (v.place_deleted_at !== null) {
        throw trashErr(409, '所属地点还在回收站，请先恢复地点');
      }

      if (it.restoreEarlier) {
        const defaultMedia = db.prepare(
          'SELECT id FROM media WHERE visit_id = ? AND deleted_at = ?'
        ).all(v.id, v.deleted_at);
        const childMedia = db.prepare(
          'SELECT id FROM media WHERE visit_id = ? AND deleted_at IS NOT NULL'
        ).all(v.id);
        for (const m of childMedia) restoredMediaIds.add(m.id);
        out.restoredEarlierMedia += Math.max(0, childMedia.length - defaultMedia.length);
        db.prepare('UPDATE visit SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(t, v.id);
        db.prepare(
          'UPDATE media SET deleted_at = NULL WHERE visit_id = ? AND deleted_at IS NOT NULL'
        ).run(v.id);
      } else {
        const defaultMedia = db.prepare(
          'SELECT id FROM media WHERE visit_id = ? AND deleted_at = ?'
        ).all(v.id, v.deleted_at);
        for (const m of defaultMedia) restoredMediaIds.add(m.id);
        db.prepare('UPDATE visit SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(t, v.id);
        db.prepare(
          'UPDATE media SET deleted_at = NULL WHERE visit_id = ? AND deleted_at = ?'
        ).run(v.id, v.deleted_at);
      }
      out.restoredVisits++;
    }

    for (const it of media) {
      if (restoredMediaIds.has(it.id)) continue;
      const m = getTrashMedia(it.id, owner);
      if (!m) throw trashErr(404, `媒体不存在或不在回收站：${it.id}`);
      if (m.visit_deleted_at !== null || m.place_deleted_at !== null) {
        throw trashErr(409, '所属到访/地点还在回收站，请先恢复');
      }
      db.prepare('UPDATE media SET deleted_at = NULL WHERE id = ?').run(m.id);
      out.restoredMedia++;
    }
    db.exec('COMMIT');
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    if (e.status) throw e;
    throw trashErr(500, '恢复失败：' + e.message);
  }

  out.remaining = trashCountWithShares(owner);
  return out;
}

/**
 * 回收站批量彻底删除（同步核心；2026-11-12 D-400 起也供后台任务复用）。
 * 彻底删除不要求父级已恢复：任何在回收站里的条目都可以单独永久删除。
 * 先删 B 库原片 / 缓存（尽量释放空间），再清数据库记录（place 级联带走子项）。
 */
function purgeTrashBatch(owner, items) {
  const places = [];
  const visits = [];
  const media = [];
  for (const it of items) {
    if (it.type === 'place') {
      const p = getTrashPlace(it.id, owner);
      if (!p) throw trashErr(404, `地点不存在或不在回收站：${it.id}`);
      places.push(p);
    } else if (it.type === 'visit') {
      const v = getTrashVisit(it.id, owner);
      if (!v) throw trashErr(404, `到访不存在或不在回收站：${it.id}`);
      visits.push(v);
    } else {
      const m = getTrashMedia(it.id, owner);
      if (!m) throw trashErr(404, `媒体不存在或不在回收站：${it.id}`);
      media.push(m);
    }
  }

  const mediaRows = collectTrashMedia(
    places.map((p) => p.id),
    visits.map((v) => v.id),
    media
  );
  const files = deleteMediaFiles(mediaRows, owner);

  try {
    db.exec('BEGIN');
    for (const m of media) db.prepare('DELETE FROM media WHERE id = ?').run(m.id);
    for (const v of visits) db.prepare('DELETE FROM visit WHERE id = ?').run(v.id);
    for (const p of places) db.prepare('DELETE FROM place WHERE id = ?').run(p.id);
    db.exec('COMMIT');
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw trashErr(500, '彻底删除失败：' + e.message);
  }

  return {
    ok: true,
    purgedPlaces: places.length,
    purgedVisits: visits.length,
    purgedMedia: media.length,
    files,
    remaining: trashCountWithShares(owner),
  };
}

// ───────────── 回收站后台任务（2026-11-12 D-400）─────────────
// 批量恢复 / 彻底删除在大库上可能跑几十秒。改成服务端任务后，关设置 / 切页 / 刷新都不影响执行，
// 重新打开设置自动接回进度与结果（与 D-365 备份任务同口径）。
const TRASH_JOB_TTL_MS = 6 * 60 * 60 * 1000;
const trashJobs = new Map();

function pruneTrashJobs(nowTs = Date.now()) {
  for (const [jobId, job] of trashJobs) {
    if (job.state === 'running') continue;
    if (nowTs - job.createdAt > TRASH_JOB_TTL_MS) trashJobs.delete(jobId);
  }
}

function publicTrashJob(job) {
  return {
    jobId: job.jobId,
    kind: job.kind,
    state: job.state,
    error: job.error,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    result: job.state === 'done' ? job.result : null,
  };
}

/** 列表（设置里的回收站重新打开时接回；只返回当前账号的任务） */
function listTrashJobs(ownerId = null) {
  pruneTrashJobs();
  const out = [];
  for (const job of trashJobs.values()) {
    if (job.ownerId !== (ownerId || null)) continue;
    out.push(publicTrashJob(job));
  }
  out.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

function getTrashJob(jobId, ownerId = null) {
  pruneTrashJobs();
  const job = trashJobs.get(String(jobId || ''));
  if (!job || job.ownerId !== (ownerId || null)) {
    throw trashErr(404, '回收站任务不存在或已过期');
  }
  return publicTrashJob(job);
}

/**
 * 启动任务：先返回 jobId，真正的工作放到下一轮事件循环执行（不占住「开始」请求）。
 * 同一账号同时只允许一个回收站任务，避免恢复 / 彻底删除互相踩数据。
 */
function startTrashJob(kind, ownerId = null, items = []) {
  pruneTrashJobs();
  const owner = ownerId || null;
  if ([...trashJobs.values()].some((j) => j.state === 'running' && j.ownerId === owner)) {
    throw trashErr(409, '已有回收站任务进行中，请稍后再试');
  }
  const createdAt = Date.now();
  const job = {
    jobId: randomUUID(),
    kind,
    state: 'running',
    ownerId: owner,
    createdAt,
    finishedAt: null,
    error: null,
    result: null,
  };
  trashJobs.set(job.jobId, job);
  job.promise = new Promise((resolveFinished) => {
    setImmediate(() => {
      try {
        job.result =
          kind === 'restore' ? restoreTrashBatch(owner, items) : purgeTrashBatch(owner, items);
        job.state = 'done';
      } catch (e) {
        job.state = 'error';
        job.error = e?.message || String(e);
      } finally {
        job.finishedAt = Date.now();
        resolveFinished();
      }
    });
  });
  job.promise.catch(() => {});
  return { jobId: job.jobId, kind, createdAt };
}

const trashJobTimer = setInterval(() => pruneTrashJobs(), 60_000);
trashJobTimer.unref?.();

// 2026-11-09 D-335：只读样板访客看不到回收站（可能是删掉的私密内容），直接返回空；
// 前端也不显示回收站入口（设置分类里已隐藏）。
const EMPTY_TRASH = {
  items: [],
  total: 0,
  placeCount: 0,
  visitCount: 0,
  mediaCount: 0,
  mediaTotal: 0,
  bytes: 0,
  cache_bytes: 0,
  size: 0,
  shares: [],
  shareCount: 0,
};

/**
 * 回收站计数（内容 + 分享）。
 * 2026-11-18 D-527（用户要求）：分享删除直接进**这个**回收站，「我的分享」里不再单开一份；
 * 顶部角标 / 清空提示都要把分享算进去。
 */
function trashCountWithShares(owner) {
  const base = trashCount(owner);
  const shares = countTrashShares(owner);
  return { ...base, shares, total: Number(base.total || 0) + shares };
}

app.get('/api/trash', async (req) => {
  if (req.authUser?.readOnly) return EMPTY_TRASH;
  const owner = ownerOf(req);
  const base = listTrash(owner);
  const shares = listTrashShares(owner);
  return {
    ...base,
    shares,
    shareCount: shares.length,
    total: Number(base.total || 0) + shares.length,
  };
});

app.get('/api/trash/count', async (req) =>
  req.authUser?.readOnly ? { total: 0, places: 0, visits: 0, media: 0, shares: 0 } : trashCountWithShares(ownerOf(req))
);

app.post('/api/trash/restore', async (req, reply) => {
  const parsed = parseTrashItems(req.body);
  if (parsed.error) return reply.code(400).send({ error: parsed.error });
  try {
    return restoreTrashBatch(ownerOf(req), parsed.items);
  } catch (e) {
    return reply.code(e.status || 500).send({ error: e.message });
  }
});

app.post('/api/trash/purge', async (req, reply) => {
  const b = req.body || {};
  if (b.confirm !== true) {
    return reply.code(400).send({ error: '彻底删除需要确认（confirm: true）' });
  }
  const parsed = parseTrashItems(b);
  if (parsed.error) return reply.code(400).send({ error: parsed.error });
  try {
    return purgeTrashBatch(ownerOf(req), parsed.items);
  } catch (e) {
    return reply.code(e.status || 500).send({ error: e.message });
  }
});

/** 回收站后台任务（D-400）：批量恢复 / 彻底删除改成服务端任务，关设置 / 刷新页面可接回 */
app.get('/api/trash/jobs', async (req) =>
  req.authUser?.readOnly ? [] : listTrashJobs(ownerOf(req))
);

app.get('/api/trash/jobs/:jobId', async (req, reply) => {
  if (req.authUser?.readOnly) {
    return reply.code(403).send({ error: '样板展示为只读：不能访问该内容' });
  }
  try {
    return getTrashJob(req.params.jobId, ownerOf(req));
  } catch (e) {
    return reply.code(e.status || 500).send({ error: e.message });
  }
});

app.post('/api/trash/restore/start', async (req, reply) => {
  const parsed = parseTrashItems(req.body);
  if (parsed.error) return reply.code(400).send({ error: parsed.error });
  try {
    return startTrashJob('restore', ownerOf(req), parsed.items);
  } catch (e) {
    return reply.code(e.status || 500).send({ error: e.message });
  }
});

app.post('/api/trash/purge/start', async (req, reply) => {
  const b = req.body || {};
  if (b.confirm !== true) {
    return reply.code(400).send({ error: '彻底删除需要确认（confirm: true）' });
  }
  const parsed = parseTrashItems(b);
  if (parsed.error) return reply.code(400).send({ error: parsed.error });
  try {
    return startTrashJob('purge', ownerOf(req), parsed.items);
  } catch (e) {
    return reply.code(e.status || 500).send({ error: e.message });
  }
});

// ───────────── 媒体 ─────────────

app.post('/api/media/upload', async (req, reply) => {
  const owner = ownerOf(req);
  // 2026-11-08（D-310，用户要求）：云端 multi 恢复每账号配额拦截（默认 1 GiB、可申请扩容）。
  // local 模式不受限（行为与以前一致）；同一账号的请求串行处理，保证配额判断准确。
  if (owner) return runSerializedUpload(owner, () => handleMediaUpload(req, reply, owner));
  return handleMediaUpload(req, reply, owner);
});

async function handleMediaUpload(req, reply, owner) {
  // D-310：multi 下先算好配额，已经超了就直接拒绝整个请求（前端上传队列按单文件请求，
  // 会把这条错误显示在该文件上）；逐文件落盘时再按「已用 + 本文件」检查一次。
  const quota = owner ? quotaBytesOf(req.authUser) : null;
  const usedAtStart = owner ? userUsage(owner).mediaBytes : 0;
  if (quota && usedAtStart >= quota) {
    return reply.code(400).send({
      code: 'quota_exceeded',
      error: `存储空间不足：已用 ${fmtBytes(usedAtStart)} / 上限 ${fmtBytes(quota)}。请先删除不需要的素材（回收站里的要彻底删除），或在设置 → 账号里申请扩容。`,
      usedBytes: usedAtStart,
      quotaBytes: quota,
    });
  }
  const visitId = req.query?.visitId;
  const v = visitId
    ? db.prepare(`
        SELECT v.id, v.date, p.id AS place_id, p.name AS place_name,
               p.province, p.city, p.county
        FROM visit v JOIN place p ON p.id = v.place_id
        WHERE v.id = ? AND v.deleted_at IS NULL${ownerSql(owner, 'v.user_id')}
      `).get(...ownerArgs(owner, visitId))
    : null;
  if (!v) return reply.code(400).send({ error: 'visitId 无效' });

  // 落盘结构：省 / 市 / 区县 / 日期_地点名（D-35）
  // 末级「YYYY-MM-DD_地点名」不变，M2 扫描仍然只认这一级。
  // multi（D-202）：根目录多一级 `<owner>/`，DB 的 rel_path 也带这个前缀；缩略图在 data/thumbs/<owner>/。
  // D-212：multi 下每个账号可以有自己自定义的素材库根目录（默认 = 服务器 mediaRoot）
  const mediaBase = resolve(mediaBaseFor(owner));
  const mediaRootForOwner = owner ? join(mediaBase, owner) : mediaBase;
  const thumbRoot = thumbRootFor(owner);
  const dir = join(
    mediaRootForOwner,
    safeSeg(v.province),
    safeSeg(v.city),
    safeSeg(v.county),
    `${v.date}_${safeName(v.place_name)}`
  );
  mkdirSync(dir, { recursive: true });
  mkdirSync(thumbRoot, { recursive: true });

  const added = [];
  const skipped = [];
  const errors = [];

  // D-248：单文件上限可配置（CONFIG.maxUploadBytes）；throwFileSizeLimit: false 让超限时
  // 走「流被截断」而不是直接抛错，这样下面能检测 truncated、删掉半截文件并给中文提示。
  for await (const part of req.files({
    limits: { fileSize: CONFIG.maxUploadBytes },
    throwFileSizeLimit: false,
  })) {
    const original = part.filename || 'file';
    const ext = extname(original).toLowerCase();
    const isPhoto = PHOTO_EXT.has(ext);
    const isVideo = VIDEO_EXT.has(ext);
    if (!isPhoto && !isVideo) {
      errors.push(`${original}：不支持的格式`);
      part.file.resume();
      continue;
    }

    const dest = uniquePath(dir, basename(original));
    let inserted = false;
    try {
      await pipeline(part.file, createWriteStream(dest));
      // D-248：超限文件会在上限处被截断，必须删掉半截文件且不入库。
      if (part.file.truncated) {
        errors.push(
          `${original}：文件超过单文件上限（${(CONFIG.maxUploadBytes / 1024 ** 3).toFixed(0)} GB）`
        );
        try { unlinkSync(dest); } catch { /* ignore */ }
        continue;
      }
      const st = statSync(dest);
      if (st.size === 0) {
        errors.push(`${original}：空文件`);
        try { unlinkSync(dest); } catch { /* ignore */ }
        continue;
      }

      // 2026-11-08（D-310）：云端每账号配额——按「已用 + 本文件」检查（回收站里没彻底删除的也计入）
      if (quota) {
        const usedNow = userUsage(owner).mediaBytes;
        if (usedNow + st.size > quota) {
          try { unlinkSync(dest); } catch { /* ignore */ }
          errors.push(
            `${original}：存储空间不足（已用 ${fmtBytes(usedNow)} / 上限 ${fmtBytes(quota)}），请删除素材或申请扩容`
          );
          continue;
        }
      }

      const id = randomUUID();
      const hash = await hashFile(dest);

      // 2026-11-10 D-354（用户要求）：上传查重从「同一到访内」扩展到「同账号全库」——
      // 同一份内容（hash 相同）已经在任何到访里（含本次这个到访）就不再落第二份磁盘；
      // 命中时返回已存在的地点 / 到访日期，前端提示「已存在于 XX 地点 · XX 到访」。
      // 仍只删自己刚落盘的那份，绝不碰已有文件；回收站里的旧记录只在本次到访内走「恢复」（D-56 行为不变）。
      if (hash) {
        const active = db
          .prepare(
            `SELECT m.id, m.visit_id,
                    v.date AS visit_date,
                    COALESCE(p.name, '') AS place_name
             FROM media m
             JOIN visit v ON v.id = m.visit_id
             JOIN place p ON p.id = v.place_id
             WHERE m.hash = ? AND m.deleted_at IS NULL
               AND v.deleted_at IS NULL AND p.deleted_at IS NULL${ownerSql(owner, 'm.user_id')}
             ORDER BY m.created_at ASC
             LIMIT 1`
          )
          .get(...ownerArgs(owner, hash));
        if (active) {
          try { unlinkSync(dest); } catch { /* 删不掉也不影响已有记录 */ }
          skipped.push({
            name: original,
            reason: 'duplicate',
            mediaId: active.id,
            sameVisit: active.visit_id === v.id,
            placeName: active.place_name || null,
            visitDate: active.visit_date || null,
          });
          continue;
        }
        // 同内容的那份在本次到访的回收站里：直接恢复旧记录，不再占第二份磁盘（D-56）。
        const trashed = db.prepare(`
          SELECT id, rel_path FROM media
          WHERE visit_id = ? AND hash = ? AND deleted_at IS NOT NULL
          ORDER BY deleted_at DESC LIMIT 1
        `).get(v.id, hash);
        const trashedAbs = trashed ? mediaAbs(mediaBase, trashed.rel_path) : null;
        if (trashedAbs && existsSync(trashedAbs)) {
          try { unlinkSync(dest); } catch { /* ignore */ }
          db.prepare('UPDATE media SET deleted_at = NULL WHERE id = ?').run(trashed.id);
          added.push({ id: trashed.id, name: original, restored: true });
          continue;
        }
      }

      let width = null, height = null, thumb = null, poster = null, duration = null;

      if (isPhoto) {
        const heic = isHeicExt(ext);
        try {
          const t = await makeThumb(dest, id, thumbRoot);
          // D-388：缓存列统一 POSIX（本地是裸文件名 `<id>.webp`，multi 同理）
          thumb = absToRel(thumbRoot, t.path);
          if (heic) {
            // HEIC 容器里的宽高与旋转后可能不一致，这里直接用解码后的真实像素尺寸
            width = t.srcWidth ?? t.width;
            height = t.srcHeight ?? t.height;
          } else {
            const meta = await sharp(dest, { failOn: 'none' }).metadata();
            width = meta.width ?? t.width;
            height = meta.height ?? t.height;
          }
        } catch (e) {
          if (heic) {
            // HEIC 解不开 = 这张图在应用里永远显示不出来；不留下破图记录，
            // 删掉刚复制的文件，并把明确错误返回给上传队列（D-307）。
            try { unlinkSync(dest); } catch { /* ignore */ }
            errors.push(`${original}：HEIC 图片解码失败（文件可能损坏或编码不受支持）`);
            continue;
          }
          errors.push(`${original}：缩略图失败（${e.message}）`);
        }
      } else {
        const p = await makePoster(dest, id, thumbRoot);
        poster = p.poster;
        duration = p.duration;
      }

      // 2026-11-11 D-388：rel_path 一律相对 mediaRoot、一律 POSIX `/`（local / multi 相同），
      // 这样同一份库 / 备份包在 Windows 与 macOS 上都能按分段拼回本机路径。
      const relPath = absToRel(mediaBase, dest);
      db.prepare(`
        INSERT INTO media (id,user_id,visit_id,kind,rel_path,hash,bytes,width,height,duration,thumb,poster,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(id, owner, v.id, isPhoto ? 'photo' : 'video', relPath,
             hash, st.size, width, height, duration, thumb, poster, now());
      inserted = true;

      added.push({ id, name: basename(dest) });
    } catch (e) {
      // 上传中断/出错：清掉自己刚落盘的半截文件，别在素材库里留孤儿
      if (!inserted) {
        try { unlinkSync(dest); } catch { /* ignore */ }
      }
      const tooLarge = e?.code === 'FST_REQ_FILE_TOO_LARGE';
      errors.push(
        `${original}：${
          tooLarge
            ? `文件超过单文件上限（${(CONFIG.maxUploadBytes / 1024 ** 3).toFixed(0)} GB）`
            : e.message
        }`
      );
    }
  }

  // 2026-12-01（用户反馈「素材库里出现空文件夹」）：目录是先建后收文件的，若整批一张都没落盘
  //（全部命中查重 / 格式不支持 / HEIC 解码失败 / 空文件 / 超限），把「日期_地点名」和空的区县目录一起回收，
  // 否则会留下没有 DB 记录的县级空壳。
  if (added.length === 0) removeEmptyDirChain(dir, mediaBase, 2);

  return { added, skipped, errors };
}

// 媒体读取（thumb / preview / orig）：multi 先校验 media 属于当前账号，别的账号一律 404（D-202）；
// 缓存根目录按 owner 拼（data/thumbs/<owner>/），local 路径完全不变。
app.get('/api/media/:id/:variant', async (req, reply) => {
  const { id, variant } = req.params;
  const owner = ownerOf(req);
  const m = db
    .prepare(`SELECT * FROM media WHERE id = ?${ownerSql(owner)}`)
    .get(...ownerArgs(owner, id));
  if (!m) return reply.code(404).send({ error: 'not found' });
  // 2026-11-09 D-335：只读样板访客不能直接读秘密基地的原图 / 预览 / 缩略图
  if (req.authUser?.readOnly) {
    const ownerCond = owner ? ' AND p.user_id = ?' : '';
    const secret = db
      .prepare(
        `SELECT p.secret FROM media m
         JOIN visit v ON v.id = m.visit_id
         JOIN place p ON p.id = v.place_id
         WHERE m.id = ?${ownerCond}`
      )
      .get(...(owner ? [id, owner] : [id]));
    if (secret && Number(secret.secret) === 1) return reply.code(404).send({ error: 'not found' });
  }
  const thumbRoot = thumbRootFor(owner);

  // D-212：按账号自己的素材库根目录解析（默认 = 服务器 mediaRoot）
  // D-388：rel_path 是 POSIX `/`，用 safeResolve 转本机绝对路径并拒绝越界 / `..`
  const mediaBase = resolve(mediaBaseFor(owner));
  const abs = mediaAbs(mediaBase, m.rel_path);
  if (!abs) return reply.code(403).send({ error: 'forbidden' });

  if (variant === 'thumb') {
    // 视频：封面帧就是它的「缩略图」（F-MED-04）。老视频没封面时，装了 ffmpeg 之后现场补抽。
    if (m.kind === 'video') {
      let posterPath = cacheAbs(thumbRoot, m.poster);
      if ((!posterPath || !existsSync(posterPath)) && existsSync(abs) && (await hasFfmpeg())) {
        const p = await makePoster(abs, m.id, thumbRoot);
        if (p.poster) {
          db.prepare('UPDATE media SET poster = ?, duration = COALESCE(?, duration) WHERE id = ?')
            .run(p.poster, p.duration, m.id);
          posterPath = cacheAbs(thumbRoot, p.poster);
        }
      }
      if (!posterPath || !existsSync(posterPath)) return reply.code(404).send({ error: 'no poster' });
      return sendRange(req, reply, posterPath, 'image/webp', 'private, max-age=604800, immutable');
    }
    let thumbPath = cacheAbs(thumbRoot, m.thumb);
    // 缩略图丢了（换了电脑、只拷了原片）就现场重建，不用手动处理
    if (!thumbPath || !existsSync(thumbPath)) {
      if (m.kind !== 'photo' || !existsSync(abs)) {
        return reply.code(404).send({ error: 'no thumb' });
      }
      try {
        const t = await makeThumb(abs, m.id, thumbRoot);
        // D-307：顺手补上宽高（HEIC 支持前入库的历史记录是 null，无副作用）
        db.prepare(
          'UPDATE media SET thumb = ?, width = COALESCE(width, ?), height = COALESCE(height, ?) WHERE id = ?'
        ).run(absToRel(thumbRoot, t.path), t.srcWidth ?? t.width, t.srcHeight ?? t.height, m.id);
        thumbPath = t.path;
      } catch (e) {
        return reply.code(500).send({ error: 'thumb failed: ' + e.message });
      }
    }
    return sendRange(req, reply, thumbPath, 'image/webp', 'private, max-age=604800, immutable');
  }
  if (variant === 'preview') {
    if (m.kind !== 'photo' || !existsSync(abs)) return reply.code(404).send({ error: 'no preview' });
    try {
      const p = await ensurePreview(m.id, abs, thumbRoot);
      return sendRange(req, reply, p, 'image/webp', 'private, max-age=604800, immutable');
    } catch {
      return reply.code(500).send({ error: 'preview failed' });
    }
  }
  if (variant === 'orig') {
    if (!existsSync(abs)) return reply.code(404).send({ error: 'file missing' });
    const type = MIME[extname(abs).toLowerCase()] || 'application/octet-stream';
    return sendRange(req, reply, abs, type);
  }
  return reply.code(400).send({ error: 'unknown variant' });
});

app.delete('/api/media/:id', async (req, reply) => {
  const owner = ownerOf(req);
  const m = db
    .prepare(`SELECT * FROM media WHERE id = ? AND deleted_at IS NULL${ownerSql(owner)}`)
    .get(...ownerArgs(owner, req.params.id));
  if (!m) return reply.code(404).send({ error: 'not found' });

  // 软删进回收站（D-56，推翻 D-34 的物理删除）：记录 + B 原片 + 缓存都保留，
  // 用户之后可以在回收站恢复，或点「彻底删除」真正释放空间。
  db.prepare('UPDATE media SET deleted_at = ? WHERE id = ?').run(now(), m.id);
  // 如果它正好是某个地点的封面，清掉引用（恢复时不自动抢回封面）；multi 只清自己账号的
  db.prepare(`UPDATE place SET cover_media_id = NULL WHERE cover_media_id = ?${ownerSql(owner)}`).run(
    ...ownerArgs(owner, m.id)
  );

  return { ok: true, trashed: true, mediaId: m.id, visitId: m.visit_id, bytes: m.bytes ?? 0 };
});

// ───────────── 重复素材检测 / 清理（2026-11-10 D-355，用户要求）─────────────
// 扫描「同账号全库」里内容完全相同（media.hash 相同）的活跃素材，按 hash 分组返回明细，
// 供 设置 → 素材库 →「重复照片检测」使用。只读扫描，不删除任何东西。
// 清理单独走 POST /api/media/duplicates/trash：软删进回收站（可恢复），且**每组至少保留 1 份**。
app.get('/api/media/duplicates', async (req) => {
  const owner = ownerOf(req);
  const groups = db
    .prepare(
      `SELECT hash, COUNT(*) AS n, SUM(bytes) AS bytes
       FROM media
       WHERE deleted_at IS NULL AND hash IS NOT NULL AND hash <> ''${ownerSql(owner)}
       GROUP BY hash
       HAVING COUNT(*) > 1
       ORDER BY (COUNT(*) - 1) DESC, SUM(bytes) DESC`
    )
    .all(...ownerArgs(owner));
  if (!groups.length) return { groups: [], totalGroups: 0, extraCopies: 0, extraBytes: 0 };

  const items = [];
  const hashes = groups.map((g) => g.hash);
  for (let i = 0; i < hashes.length; i += 150) {
    const chunk = hashes.slice(i, i + 150);
    const marks = chunk.map(() => '?').join(',');
    items.push(
      ...db
        .prepare(
          `SELECT m.id, m.hash, m.kind, m.bytes, m.created_at, m.visit_id, m.rel_path,
                  v.date AS visit_date, p.id AS place_id, p.name AS place_name
           FROM media m
           JOIN visit v ON v.id = m.visit_id
           JOIN place p ON p.id = v.place_id
           WHERE m.deleted_at IS NULL AND m.hash IN (${marks})${ownerSql(owner, 'm.user_id')}
           ORDER BY m.created_at ASC, m.id ASC`
        )
        .all(...ownerArgs(owner, ...chunk))
    );
  }

  const byHash = new Map();
  for (const it of items) {
    const list = byHash.get(it.hash) ?? [];
    list.push(it);
    byHash.set(it.hash, list);
  }

  let extraCopies = 0;
  let extraBytes = 0;
  const out = groups.map((g) => {
    const list = byHash.get(g.hash) ?? [];
    const extras = list.slice(1);
    extraCopies += extras.length;
    extraBytes += extras.reduce((n, it) => n + (it.bytes ?? 0), 0);
    return {
      hash: String(g.hash),
      count: list.length,
      bytes: g.bytes ?? 0,
      items: list.map((it) => ({
        id: it.id,
        kind: it.kind,
        // D-388：rel_path 统一 POSIX（历史库也可能还带 `\`，normalizeRel 兜底）
        name: normalizeRel(it.rel_path).split('/').pop() || '',
        bytes: it.bytes ?? 0,
        createdAt: it.created_at,
        visitId: it.visit_id,
        visitDate: it.visit_date,
        placeId: it.place_id,
        placeName: it.place_name,
      })),
    };
  });

  return { groups: out, totalGroups: out.length, extraCopies, extraBytes };
});

app.post('/api/media/duplicates/trash', async (req, reply) => {
  const owner = ownerOf(req);
  const ids = Array.isArray(req.body?.ids)
    ? [...new Set(req.body.ids.map((x) => String(x)).filter(Boolean))]
    : [];
  if (!ids.length) return reply.code(400).send({ error: '缺少要清理的素材 id' });
  if (ids.length > 500) return reply.code(400).send({ error: '一次最多清理 500 个素材' });

  // 只处理自己账号、仍在库里的素材
  const rows = [];
  for (let i = 0; i < ids.length; i += 200) {
    const chunk = ids.slice(i, i + 200);
    const marks = chunk.map(() => '?').join(',');
    rows.push(
      ...db
        .prepare(
          `SELECT id, hash, visit_id, bytes FROM media
           WHERE deleted_at IS NULL AND id IN (${marks})${ownerSql(owner)}`
        )
        .all(...ownerArgs(owner, ...chunk))
    );
  }
  if (!rows.length) return { trashed: 0, keptLast: 0, bytes: 0 };

  const byHash = new Map();
  for (const r of rows) {
    const key = r.hash || `id:${r.id}`;
    const list = byHash.get(key) ?? [];
    list.push(r);
    byHash.set(key, list);
  }

  const toTrash = [];
  let keptLast = 0;
  let bytes = 0;
  for (const list of byHash.values()) {
    const hash = list[0].hash;
    if (!hash) {
      // 历史数据没有 hash：按 id 单独处理，不参与「每组保留 1 份」保护
      for (const r of list) {
        toTrash.push(r);
        bytes += r.bytes ?? 0;
      }
      continue;
    }
    const active = db
      .prepare(
        `SELECT id FROM media WHERE deleted_at IS NULL AND hash = ?${ownerSql(owner)}
         ORDER BY created_at ASC, id ASC`
      )
      .all(...ownerArgs(owner, hash));
    const selectedIds = new Set(list.map((r) => r.id));
    // 若这次把某一组的全部活跃副本都选了 → 保留最早的那一份，其余照常清理
    const keepId = selectedIds.size >= active.length ? active[0]?.id : null;
    if (keepId) keptLast += 1;
    for (const r of list) {
      if (r.id === keepId) continue;
      toTrash.push(r);
      bytes += r.bytes ?? 0;
    }
  }

  const stamp = now();
  const updateM = db.prepare('UPDATE media SET deleted_at = ? WHERE id = ?');
  const clearCover = db.prepare(
    `UPDATE place SET cover_media_id = NULL WHERE cover_media_id = ?${ownerSql(owner)}`
  );
  for (const r of toTrash) {
    updateM.run(stamp, r.id);
    clearCover.run(...ownerArgs(owner, r.id));
  }
  return { trashed: toTrash.length, keptLast, bytes, ids: toTrash.map((r) => r.id) };
});

app.patch('/api/media/:id', async (req, reply) => {
  const owner = ownerOf(req);
  const m = db
    .prepare(`SELECT * FROM media WHERE id = ? AND deleted_at IS NULL${ownerSql(owner)}`)
    .get(...ownerArgs(owner, req.params.id));
  if (!m) return reply.code(404).send({ error: 'not found' });
  const b = req.body || {};
  if (b.visit_id !== undefined) {
    // multi：目标到访也必须是自己的，否则按无效参数处理（不泄露对方到访存在性）
    const v = db
      .prepare(`
        SELECT v.id, v.date, v.place_id, p.province, p.city, p.county, p.name AS place_name
        FROM visit v JOIN place p ON p.id = v.place_id
        WHERE v.id = ? AND v.deleted_at IS NULL AND p.deleted_at IS NULL${ownerSql(owner, 'v.user_id')}
      `)
      .get(...ownerArgs(owner, b.visit_id));
    if (!v) return reply.code(400).send({ error: '目标到访无效' });
    // 2026-11-15 D-443（用户反馈）：文件也要按目标地点的「省/市/区县/日期_地点名」搬过去，
    // 不能只改 visit_id 让磁盘结构停在原地。
    const mediaBase = resolve(mediaBaseFor(owner));
    let newRel = m.rel_path;
    try {
      const moved = moveMediaFileToFolder(mediaBase, m.rel_path, mediaFolderRel(owner, v));
      if (moved) newRel = moved;
    } catch (e) {
      return reply.code(500).send({ error: `移动素材文件失败：${e?.message || e}` });
    }
    // 2026-11-15 D-439：媒体可能被移动到别的地点，原地点若拿它当封面要及时清掉，
    // 否则原地点会留下一个指向已移走媒体的 cover_media_id。
    const oldPlace = db
      .prepare('SELECT p.id AS place_id FROM visit v JOIN place p ON p.id = v.place_id WHERE v.id = ?')
      .get(m.visit_id);
    db.prepare('UPDATE media SET visit_id = ?, rel_path = ? WHERE id = ?').run(v.id, newRel, m.id);
    if (oldPlace?.place_id && oldPlace.place_id !== v.place_id) {
      db.prepare(
        'UPDATE place SET cover_media_id = NULL WHERE id = ? AND cover_media_id = ?'
      ).run(oldPlace.place_id, m.id);
    }
  }
  return { ok: true };
});

/**
 * 2026-11-15 D-436：给 explorer.exe 用的 Windows 参数引用。
 *
 * `explorer.exe /select,<path>` 的路径必须**单独**加引号（`/select,"C:\a b\c.jpg"`）。
 * Node 的 spawn 在 Windows 上会把含空格的整个参数包成 `"/select,C:\a b\c.jpg"`，
 * explorer 解析失败，退回去打开「文档」——照片文件名是 `2020-01-17 165800.jpg`
 * 这类带空格的，所以「打开本地文件夹」几乎必然打开错目录（实测）。
 * 路径里不会有双引号；只需整体加引号，并把结尾反斜杠加倍（避免 `\"` 被当成转义引号）。
 */
function winQuotePath(p) {
  const s = String(p ?? '');
  return `"${s.replace(/\\+$/, (m) => m + m)}"`;
}

// 打开本地文件夹（F-MED-09）：由服务端调系统文件管理器定位原片（D-36）。
// 绝对路径不下发前端；只允许操作 mediaRoot 内的文件。
app.post('/api/media/:id/reveal', async (req, reply) => {
  const owner = ownerOf(req);
  const m = db
    .prepare(`SELECT id, rel_path FROM media WHERE id = ?${ownerSql(owner)}`)
    .get(...ownerArgs(owner, req.params.id));
  if (!m) return reply.code(404).send({ error: 'not found' });
  // D-212：按账号自己的素材库根目录解析
  // D-388：rel_path 是 POSIX `/`，safeResolve 转本机绝对路径 + 越界拒绝（`..` / 空值一律 403）
  const root = resolve(mediaBaseFor(owner));
  const abs = mediaAbs(root, m.rel_path);
  if (!abs || abs === root) {
    return reply.code(403).send({ error: '路径异常，拒绝打开' });
  }
  const parent = dirname(abs);
  const exists = existsSync(abs);
  const target = exists ? abs : parent;
  if (!existsSync(target)) {
    return reply.code(404).send({ error: '文件不存在，所在目录也不存在' });
  }
  const dryRun = Boolean(req.body?.dryRun);
  try {
    if (!dryRun) {
      const opts = { detached: true, stdio: 'ignore' };
      let child;
      if (process.platform === 'win32') {
        // 2026-11-15 D-436：/select, 的路径必须单独加引号 + windowsVerbatimArguments（见 winQuotePath）
        child = exists
          ? spawn('explorer.exe', [`/select,${winQuotePath(abs)}`], {
              ...opts,
              windowsVerbatimArguments: true,
            })
          : spawn('explorer.exe', [parent], opts);
      } else if (process.platform === 'darwin') {
        child = spawn('open', exists ? ['-R', abs] : [parent], opts);
      } else {
        child = spawn('xdg-open', [parent], opts);
      }
      child.on('error', () => {
        /* 文件管理器打不开不要在服务端崩 */
      });
      child.unref();
    }
  } catch (e) {
    return reply.code(500).send({ error: '无法打开文件管理器：' + e.message });
  }
  return { ok: true, missing: !exists, opened: exists ? 'select' : 'folder' };
});

// ───────────── 素材库（换电脑 / 换路径后的重连） ─────────────

const MEDIA_RE = /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif|mp4|mov|m4v|webm|avi|mkv)$/i;

function walkMediaFiles(root, limit = 200000) {
  const out = [];
  const stack = [root];
  while (stack.length && out.length < limit) {
    const dir = stack.pop();
    let ents;
    try {
      ents = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of ents) {
      const full = join(dir, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (MEDIA_RE.test(e.name)) out.push(full);
    }
  }
  return out;
}

// 素材库管理（本地模式）：查看状态、切换路径、打开文件夹、重新关联。
// 2026-11-11 D-370（用户要求）：云端（multi）素材库改为只读——不暴露服务器绝对路径，
// 也不允许在网页上切换路径 / 打开服务器文件夹 / 重新关联；以下接口在 multi 一律 403
// （普通用户的素材出口是 设置 → 账号 →「下载我的数据」；管理员查服务器路径去「关于 → 服务器信息」）。
// 本地模式行为与以前完全一致。
// 已知边界：管理员整库备份 / 恢复、scan、运维脚本只认服务器默认素材库路径。
app.get('/api/library', async (req, reply) => {
  if (CONFIG.authMode === 'multi') {
    return reply.code(403).send({
      error: '云端版不提供素材库路径与状态接口（素材保存在服务器，按账号隔离）',
    });
  }
  const owner = ownerOf(req);
  const root = resolve(mediaBaseFor(owner));
  const customized = mediaBaseCustomized(owner);
  const thumbRoot = thumbRootFor(owner);
  const rows = db
    .prepare(`SELECT id, kind, rel_path, thumb, poster FROM media WHERE deleted_at IS NULL${ownerSql(owner)}`)
    .all(...ownerArgs(owner));
  const deleted = db
    .prepare(`SELECT COUNT(*) AS n FROM media WHERE deleted_at IS NOT NULL${ownerSql(owner)}`)
    .get(...ownerArgs(owner)).n;
  const missing = rows.filter((r) => {
    // D-388：rel_path 存 POSIX `/`，转本机绝对路径；非法路径也计为缺失
    const abs = mediaAbs(root, r.rel_path);
    return !abs || !existsSync(abs);
  });
  const thumbMissing = rows.filter((r) => {
    const cached = r.kind === 'video' ? r.poster : r.thumb;
    const abs = cacheAbs(thumbRoot, cached);
    return !abs || !existsSync(abs);
  });
  return {
    // 本地模式：当前路径直接显示（D-215）；云端（multi）已在上面 403（D-370）
    root,
    customized,
    total: rows.length,
    deleted,
    missing: missing.length,
    thumbMissing: thumbMissing.length,
    sample: missing.slice(0, 3).map((r) => normalizeRel(r.rel_path)),
  };
});

/**
 * 校验 / 准备「切换素材库根目录」的目标路径（D-213）：
 * - 路径不能是应用 data/ 目录或其子 / 父目录；
 * - 文件夹不存在时自动创建（用户直接输入一个新文件夹即可）；
 * - 存在但不是文件夹 → 报错。
 */
function prepareMediaRoot(p) {
  const abs = resolve(p);
  const dataDir = resolve(CONFIG.dataDir);
  const thumbDir = resolve(CONFIG.thumbDir);
  const inside = (base, target) => target === base || target.startsWith(base + sep);
  if (inside(dataDir, abs) || inside(thumbDir, abs) || inside(abs, dataDir) || inside(abs, thumbDir)) {
    throw new Error('不能选择应用数据目录（data/）作为素材库');
  }
  if (existsSync(abs) && !statSync(abs).isDirectory()) {
    throw new Error('该路径已存在但不是文件夹');
  }
  if (!existsSync(abs)) mkdirSync(abs, { recursive: true });
  return abs;
}

/**
 * 切换素材库根目录（仅本地模式；D-212 / D-213 的多用户按账号切换能力已在 D-370 移除）：
 * - local：改服务器默认素材库路径，并把整个素材库同步到新位置。
 * - multi：403（云端路径由服务器管理员维护）。
 * 响应里的 synced = { files, moved, skipped, bytes, mode }。
 */
app.post('/api/library/root', async (req, reply) => {
  // 2026-11-11 D-370（用户要求）：云端不提供素材库路径设置（不暴露 / 不允许写服务器路径）
  if (CONFIG.authMode === 'multi') {
    return reply.code(403).send({ error: '云端版不提供素材库路径设置；素材库由服务器管理员维护' });
  }
  const p = String(req.body?.root || '').trim();
  if (!p) return reply.code(400).send({ error: '路径不能为空' });
  let abs;
  try {
    abs = prepareMediaRoot(p);
  } catch (e) {
    return reply.code(400).send({ error: e.message });
  }
  const oldBase = resolve(CONFIG.mediaRoot);
  try {
    // 把整个素材库同步到新位置（同盘 rename，跨盘复制并校验后删旧文件）
    const synced = migrateMediaRoot(null, oldBase, abs);
    setMediaRoot(abs);
    return { ok: true, root: abs, customized: false, synced };
  } catch (e) {
    return reply.code(400).send({
      error: e.message,
      syncedFrom: oldBase,
      syncedTo: abs,
      // 同步中途失败：设置未落库，已搬过的文件留在新位置，重试可继续
      retryable: true,
    });
  }
});

/** （仅本地模式占位）云端已移除按账号恢复默认路径（D-370） */
app.delete('/api/library/root', async (req, reply) => {
  if (CONFIG.authMode === 'multi') {
    return reply.code(403).send({ error: '云端版不提供素材库路径设置；素材库由服务器管理员维护' });
  }
  return reply.code(400).send({ error: '本地模式没有账号素材库路径' });
});

/**
 * 打开素材库文件夹（仅本地模式；2026-11-11 D-370 起云端 403——网页用户点「打开本地文件夹」
 * 只会试着在服务器上开资源管理器，没有意义）。
 */
app.post('/api/library/reveal', async (req, reply) => {
  if (CONFIG.authMode === 'multi') {
    return reply.code(403).send({ error: '云端版不提供打开服务器文件夹' });
  }
  try {
    const base = resolve(mediaBaseFor(null));
    const dir = base;
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    if (req.body?.dryRun) return { ok: true, dryRun: true };
    // 启动系统文件管理器时等一小会，把「起不来」的错误报给前端（否则会静默失败）
    const cmd =
      process.platform === 'win32' ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const args = process.platform === 'win32' ? [dir] : [dir];
    const spawnErr = await new Promise((finish) => {
      let settled = false;
      const settle = (v) => {
        if (settled) return;
        settled = true;
        finish(v);
      };
      try {
        const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
        child.once('spawn', () => setTimeout(() => settle(null), 250));
        child.once('error', (e) => settle(e));
        child.unref();
      } catch (e) {
        settle(e);
      }
      setTimeout(() => settle(null), 1500);
    });
    if (spawnErr) {
      return reply.code(500).send({
        error:
          '无法打开文件夹（' +
          (spawnErr.code || '') +
          '）：' +
          (spawnErr.message || String(spawnErr)),
      });
    }
    return { ok: true };
  } catch (e) {
    return reply.code(500).send({ error: '无法打开文件夹：' + (e?.message || e) });
  }
});

/**
 * 重新关联：把数据库里的记录和磁盘上的文件重新对上。
 *
 * 三步，越往后越贵：
 *   1. 按文件名匹配（换电脑最常见的场景：只是盘符变了）
 *   2. 同名多个时，再用文件大小区分
 *   3. 还找不到的，算 sha256 按内容匹配（改名也能找回来）
 *
 * 2026-11-11 D-370（用户要求）：云端（multi）网页不展示、普通用户不可调用；仅管理员可调
 * （接口保留作运维兜底）。本地模式行为不变。
 */
app.post('/api/library/relink', async (req, reply) => {
  if (CONFIG.authMode === 'multi') {
    const user = requireAuth(req, reply);
    if (!user) return;
    if (user.role !== 'admin') {
      return reply.code(403).send({ error: '云端版仅管理员可调用重新关联' });
    }
  }
  const owner = ownerOf(req);
  // D-212：按账号自己的素材库根目录（普通用户可自定义；默认 = 服务器 mediaRoot）
  const root = resolve(mediaBaseFor(owner));
  const scanRoot = owner ? join(root, owner) : root;
  // 2026-11-11 D-388：写回 rel_path 一律 POSIX `/`（local / multi 相同，跨平台可移植）
  const storeRel = (abs) => absToRel(root, abs);
  const t0 = Date.now();
  const rows = db
    .prepare(`SELECT id, rel_path, hash, bytes FROM media WHERE deleted_at IS NULL${ownerSql(owner)}`)
    .all(...ownerArgs(owner));
  const missing = rows.filter((r) => {
    const abs = mediaAbs(root, r.rel_path);
    return !abs || !existsSync(abs);
  });

  if (!missing.length) {
    return {
      root,
      scanned: 0,
      matched: 0,
      byName: 0,
      byHash: 0,
      stillMissing: 0,
      ms: Date.now() - t0,
    };
  }

  const files = walkMediaFiles(scanRoot);
  const byName = new Map();
  for (const f of files) {
    const n = basename(f);
    const arr = byName.get(n);
    if (arr) arr.push(f);
    else byName.set(n, [f]);
  }

  const claimed = new Set();
  const update = db.prepare('UPDATE media SET rel_path = ? WHERE id = ?');
  const still = [];
  let byNameCount = 0;

  for (const r of missing) {
    // D-388：按 POSIX 分段取文件名（历史库带 `\` 也能取对）
    const name = normalizeRel(r.rel_path).split('/').pop() || '';
    const cands = (byName.get(name) || []).filter((p) => !claimed.has(p));
    let hit = null;
    if (cands.length === 1) {
      hit = cands[0];
    } else if (cands.length > 1) {
      hit =
        cands.find((p) => {
          try {
            return statSync(p).size === r.bytes;
          } catch {
            return false;
          }
        }) || null;
    }
    if (hit) {
      update.run(storeRel(hit), r.id);
      claimed.add(hit);
      byNameCount++;
    } else {
      still.push(r);
    }
  }

  // 内容哈希兜底
  let byHashCount = 0;
  if (still.length) {
    const pool = files.filter((f) => !claimed.has(f));
    const hashIndex = new Map();
    for (const f of pool) {
      try {
        hashIndex.set(await hashFile(f), f);
      } catch {
        /* 读不了就跳过 */
      }
    }
    for (const r of still) {
      if (!r.hash) continue;
      const hit = hashIndex.get(r.hash);
      if (hit && !claimed.has(hit)) {
        update.run(storeRel(hit), r.id);
        claimed.add(hit);
        byHashCount++;
      }
    }
  }

  return {
    root,
    scanned: files.length,
    matched: byNameCount + byHashCount,
    byName: byNameCount,
    byHash: byHashCount,
    stillMissing: still.length - byHashCount,
    ms: Date.now() - t0,
  };
});

// ───────────── 素材库扫描预览（F-IMP-01 / F-IMP-02）─────────────
// 只读：解析目录 + 给候选文件算 hash + 读库做判重，不写数据库、不动素材库文件。
// 计划留在内存里，给下一步 POST /api/scan/import 复用（F-IMP-03）。
// multi（D-202）：P2-3 前仅管理员；扫描范围是 mediaRoot/<owner>，判重只看当前账号的数据。
const scanPlans = new Map();
const KEEP_PLANS = 3;

app.get('/api/scan/preview', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  const owner = ownerOf(req);
  try {
    const scanRoot = owner ? join(CONFIG.mediaRoot, owner) : CONFIG.mediaRoot;
    const scan = scanLibrary(scanRoot);
    const preview = await buildPreview(scan, owner);
    const planId = randomUUID();
    scanPlans.set(planId, { preview, createdAt: Date.now() });
    while (scanPlans.size > KEEP_PLANS) {
      const oldest = scanPlans.keys().next().value;
      scanPlans.delete(oldest);
    }
    return { planId, ...publicPreview(preview) };
  } catch (e) {
    return reply.code(500).send({ error: e?.message || String(e) });
  }
});

// ───────────── M4 / M4.1：备份 / 恢复 / 提醒（F-SYS-03 / F-SYS-04 / F-SYS-05）─────────────
// 备份分三块可选：元数据（恒包含）+ 缩略图缓存 + 照片视频素材；A 原件永不读写。
// 含素材的恢复只写/覆盖备份里的文件，绝不删除 B 里备份外的文件；恢复 = 行级事务替换，失败自动回滚。
// 大文件用两阶段导出任务（start → status 轮询进度 → download），旧的 one-shot 导出保留作兼容。
//
// M6 P2-2（D-202）：备份提醒按用户（getBackupStatus/snooze/settings 传 owner）；
// 整库导出 / 恢复 / inspect / 导出任务 / 素材库管理在 multi 下仅管理员，普通用户 403。
// 2026-11-11 D-369（用户要求）：云端普通用户的「备份 / 恢复」整体取消（改为 设置 → 账号 → 下载我的数据）。

/** 备份提醒状态（F-SYS-05）：上次备份 / 距今天数 / 阈值 / 稍后提醒 / 是否该备份了（每账号独立） */
app.get('/api/backup/status', async (req) => getBackupStatus(ownerOf(req)));

/** 导出备份（F-SYS-03）：生成 zip 到临时文件后流式下载，成功后记 lastBackupAt（multi 记到 user_setting） */
app.post('/api/backup/export', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  const owner = ownerOf(req);
  if (isRestoring()) {
    return reply.code(409).send({ error: '正在恢复备份，请稍后再导出' });
  }
  const body = req.body || {};
  const includeThumbs = body.includeThumbs === true;
  const zipPath = newTmpZipPath('export');
  try {
    const built = await buildBackupZip({ destPath: zipPath, includeThumbs, ownerId: owner });
    const stream = createReadStream(built.path);
    const cleanup = () => {
      try {
        unlinkSync(built.path);
      } catch {
        /* 已被清理 */
      }
    };
    stream.once('close', cleanup);
    stream.once('error', cleanup);
    // 与两阶段导出同名（2026-11-06 用户指定）：中文文件名走 RFC 5987 filename*
    const legacyName = backupFileName();
    return reply
      .header('content-type', 'application/zip')
      .header('content-length', built.size)
      .header(
        'content-disposition',
        `attachment; filename="travel-backup.zip"; filename*=UTF-8''${encodeURIComponent(legacyName)}`
      )
      .send(stream);
  } catch (e) {
    try {
      unlinkSync(zipPath);
    } catch {
      /* ignore */
    }
    return reply.code(500).send({ error: '导出备份失败：' + (e?.message || String(e)) });
  }
});

// 两阶段导出（M4.1）：start 起后台打包任务，status 轮询进度，download 流式下载，DELETE 取消/清理。
// 大素材包不再占着一个 HTTP 响应，前端也能显示真实进度。
app.post('/api/backup/export/start', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  const owner = ownerOf(req);
  const b = req.body || {};
  try {
    return startExport(
      {
        includeThumbs: b.includeThumbs === true,
        includeMedia: b.includeMedia === true,
      },
      owner
    );
  } catch (e) {
    if (e instanceof BackupError) return reply.code(e.status || 500).send({ error: e.message });
    return reply.code(500).send({ error: '启动导出失败：' + (e?.message || String(e)) });
  }
});

app.get('/api/backup/export/status/:jobId', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  try {
    return getExportStatus(req.params.jobId, ownerOf(req));
  } catch (e) {
    if (e instanceof BackupError) return reply.code(e.status || 500).send({ error: e.message });
    return reply.code(500).send({ error: '读取导出进度失败：' + (e?.message || String(e)) });
  }
});

app.get('/api/backup/export/download/:jobId', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  let info;
  try {
    info = getExportDownload(req.params.jobId, ownerOf(req));
  } catch (e) {
    if (e instanceof BackupError) return reply.code(e.status || 500).send({ error: e.message });
    return reply.code(500).send({ error: '下载导出文件失败：' + (e?.message || String(e)) });
  }
  const stream = createReadStream(info.zipPath);
  stream.once('error', () => {
    /* 客户端断开 / 文件被清理：不要在服务端崩 */
  });
  // 文件保留到 TTL 或 DELETE，不在下载后立即删除
  // 文件名含中文（My旅迹素材备份-YYYY-MM-DD-（备份勿删）.zip）：按 RFC 5987 用 filename* 下发，
  // 同时带一个 ASCII fallback，兼容不认 filename* 的旧客户端。
  const encodedName = encodeURIComponent(info.filename);
  return reply
    .header('content-type', 'application/zip')
    .header('content-length', info.size)
    .header(
      'content-disposition',
      `attachment; filename="travel-backup.zip"; filename*=UTF-8''${encodedName}`
    )
    .send(stream);
});

app.delete('/api/backup/export/:jobId', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  try {
    return await cancelExportJob(req.params.jobId, ownerOf(req));
  } catch (e) {
    if (e instanceof BackupError) return reply.code(e.status || 500).send({ error: e.message });
    return reply.code(500).send({ error: '取消导出任务失败：' + (e?.message || String(e)) });
  }
});

// ───────────── 备份包检查后台任务（2026-11-12 D-401）─────────────
// 检查大备份包 = 上传 zip（可能 1.6GB+）+ 解包校验，两步都可能跑很久。
// 改成服务端任务：上传阶段客户端可看进度；上传完成后校验在服务端继续，
// 关设置 / 切页 / 刷新都不丢结果，重开设置可从 /api/background-tasks 接回。
const INSPECT_JOB_TTL_MS = 2 * 60 * 60 * 1000;
const INSPECT_UPLOAD_STALE_MS = 30 * 60 * 1000;
const inspectJobs = new Map();

function pruneInspectJobs(nowTs = Date.now()) {
  for (const [jobId, job] of inspectJobs) {
    if (job.state === 'created') {
      // 建了任务但一直没上传（用户改了主意 / 网络失败）：10 分钟后释放
      if (nowTs - job.createdAt > 10 * 60 * 1000) {
        inspectJobs.delete(jobId);
        try {
          unlinkSync(job.zipPath);
        } catch {
          /* ignore */
        }
      }
      continue;
    }
    if (job.state === 'uploading' || job.state === 'validating') {
      // 上传请求被页面刷新 / 断网打断时可能收不到 aborted：超时按失败处理，避免永久占用
      if (nowTs - (job.startedAt || job.createdAt) > INSPECT_UPLOAD_STALE_MS) {
        job.state = 'error';
        job.error = '备份包上传 / 校验超时（请重新选择文件）';
        job.finishedAt = nowTs;
        try {
          unlinkSync(job.zipPath);
        } catch {
          /* ignore */
        }
      }
      continue;
    }
    if (nowTs - job.createdAt > INSPECT_JOB_TTL_MS) {
      inspectJobs.delete(jobId);
      try {
        unlinkSync(job.zipPath);
      } catch {
        /* ignore */
      }
    }
  }
}

function publicInspectJob(job) {
  return {
    jobId: job.jobId,
    state: job.state,
    error: job.error,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
    bytes: job.bytes || 0,
    filename: job.filename || '',
    summary: job.state === 'done' ? job.summary : null,
    token: job.state === 'done' ? job.token : null,
    expiresAt: job.state === 'done' ? job.expiresAt : null,
  };
}

function listInspectJobs(ownerId = null) {
  pruneInspectJobs();
  const out = [];
  for (const job of inspectJobs.values()) {
    if (job.ownerId !== (ownerId || null)) continue;
    out.push(publicInspectJob(job));
  }
  out.sort((a, b) => b.createdAt - a.createdAt);
  return out;
}

function getInspectJob(jobId, ownerId = null) {
  pruneInspectJobs();
  const job = inspectJobs.get(String(jobId || ''));
  if (!job || job.ownerId !== (ownerId || null)) {
    throw trashErr(404, '备份包检查任务不存在或已过期');
  }
  return publicInspectJob(job);
}

/** 创建检查任务：先返回 jobId，客户端再 PUT 上传 zip（上传进度由 XHR 提供） */
function startInspectJob(ownerId = null) {
  pruneInspectJobs();
  const owner = ownerId || null;
  if (
    [...inspectJobs.values()].some(
      (j) => j.ownerId === owner && (j.state === 'uploading' || j.state === 'validating')
    )
  ) {
    throw trashErr(409, '已有备份包检查任务进行中，请稍后再试');
  }
  // 上次建了任务但上传没开始（网络失败 / 用户取消）：复用它，避免反复点都 409
  const reusable = [...inspectJobs.values()].find(
    (j) => j.ownerId === owner && j.state === 'created'
  );
  if (reusable) return { jobId: reusable.jobId, createdAt: reusable.createdAt };
  const createdAt = Date.now();
  const job = {
    jobId: randomUUID(),
    ownerId: owner,
    state: 'created',
    zipPath: newTmpZipPath('inspect'),
    bytes: 0,
    createdAt,
    startedAt: null,
    finishedAt: null,
    error: null,
    summary: null,
    token: null,
    expiresAt: null,
  };
  inspectJobs.set(job.jobId, job);
  return { jobId: job.jobId, createdAt };
}

const inspectJobTimer = setInterval(() => pruneInspectJobs(), 60_000);
inspectJobTimer.unref?.();

/** 检查备份（F-SYS-04 第一步）：上传 zip → 全套校验 → 返回 10 分钟有效的 token + 摘要 */
app.post('/api/backup/inspect', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  // 素材备份包可能远超 2GB：先按 Content-Length 检查 data/tmp 所在盘空间，再放宽单文件上限。
  const declaredBytes = Number(req.headers['content-length']);
  if (Number.isFinite(declaredBytes) && declaredBytes > 0) {
    if (declaredBytes > BACKUP_UPLOAD_MAX_BYTES) {
      return reply.code(400).send({
        error: `备份文件超过上限（${(BACKUP_UPLOAD_MAX_BYTES / 1024 ** 3).toFixed(0)} GB）`,
      });
    }
    try {
      const st = statfsSync(resolve(CONFIG.dataDir));
      const available = Number(st.bavail) * Number(st.bsize);
      if (Number.isFinite(available) && available < declaredBytes + 200 * 1024 * 1024) {
        return reply.code(400).send({
          error: `磁盘空间不足：读取备份 zip 需要约 ${(declaredBytes / 1024 ** 3).toFixed(2)} GB（另需预留 200 MB），当前可用 ${(available / 1024 ** 3).toFixed(2)} GB`,
        });
      }
    } catch {
      /* statfs 不可用就交给写入失败兜底 */
    }
  }
  let part;
  try {
    part = await req.file({ limits: { fileSize: BACKUP_UPLOAD_MAX_BYTES } });
  } catch (e) {
    return reply.code(400).send({ error: '无法读取上传的备份文件：' + (e?.message || e) });
  }
  if (!part) return reply.code(400).send({ error: '缺少备份文件（multipart 字段名 file）' });
  if (part.fieldname !== 'file') {
    part.file.resume();
    return reply.code(400).send({ error: '备份文件字段名必须是 file' });
  }

  const zipPath = newTmpZipPath('inspect');
  try {
    await pipeline(part.file, createWriteStream(zipPath));
    if (part.file.truncated) {
      throw new BackupError(
        400,
        `备份文件超过上限（${(BACKUP_UPLOAD_MAX_BYTES / 1024 ** 3).toFixed(0)} GB）`
      );
    }
    const inspected = await inspectBackupZip(zipPath);
    let tokenInfo;
    try {
      tokenInfo = storeInspectToken(zipPath, inspected.summary);
    } finally {
      rmSync(inspected.workDir, { recursive: true, force: true });
    }
    return { token: tokenInfo.token, expiresAt: tokenInfo.expiresAt, summary: inspected.summary };
  } catch (e) {
    try {
      unlinkSync(zipPath);
    } catch {
      /* ignore */
    }
    if (e instanceof BackupError) return reply.code(e.status || 400).send({ error: e.message });
    return reply.code(400).send({ error: '备份校验失败：' + (e?.message || String(e)) });
  }
});

// ── 备份包检查后台任务（D-401）：start → upload（XHR 进度）→ status 轮询 ──

app.post('/api/backup/inspect/start', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  try {
    return startInspectJob(ownerOf(req));
  } catch (e) {
    return reply.code(e.status || 500).send({ error: e.message });
  }
});

app.post('/api/backup/inspect/upload/:jobId', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  const owner = ownerOf(req);
  pruneInspectJobs();
  const job = inspectJobs.get(String(req.params.jobId || ''));
  if (!job || job.ownerId !== (owner || null)) {
    return reply.code(404).send({ error: '备份包检查任务不存在或已过期' });
  }
  if (job.state !== 'created') {
    return reply.code(409).send({ error: '该检查任务已上传过备份文件' });
  }

  // 与旧同步接口同样的「先查 Content-Length + 磁盘余量」保护
  const declaredBytes = Number(req.headers['content-length']);
  if (Number.isFinite(declaredBytes) && declaredBytes > 0) {
    if (declaredBytes > BACKUP_UPLOAD_MAX_BYTES) {
      return reply.code(400).send({
        error: `备份文件超过上限（${(BACKUP_UPLOAD_MAX_BYTES / 1024 ** 3).toFixed(0)} GB）`,
      });
    }
    try {
      const st = statfsSync(resolve(CONFIG.dataDir));
      const available = Number(st.bavail) * Number(st.bsize);
      if (Number.isFinite(available) && available < declaredBytes + 200 * 1024 * 1024) {
        return reply.code(400).send({
          error: `磁盘空间不足：读取备份 zip 需要约 ${(declaredBytes / 1024 ** 3).toFixed(2)} GB（另需预留 200 MB），当前可用 ${(available / 1024 ** 3).toFixed(2)} GB`,
        });
      }
    } catch {
      /* statfs 不可用就交给写入失败兜底 */
    }
  }

  let part;
  try {
    part = await req.file({ limits: { fileSize: BACKUP_UPLOAD_MAX_BYTES } });
  } catch (e) {
    job.state = 'error';
    job.error = '无法读取上传的备份文件：' + (e?.message || e);
    job.finishedAt = Date.now();
    return reply.code(400).send({ error: job.error });
  }
  if (!part) {
    job.state = 'error';
    job.error = '缺少备份文件（multipart 字段名 file）';
    job.finishedAt = Date.now();
    return reply.code(400).send({ error: job.error });
  }
  if (part.fieldname !== 'file') {
    part.file.resume();
    job.state = 'error';
    job.error = '备份文件字段名必须是 file';
    job.finishedAt = Date.now();
    return reply.code(400).send({ error: job.error });
  }

  job.state = 'uploading';
  job.startedAt = Date.now();
  let aborted = false;
  const onAborted = () => {
    aborted = true;
  };
  req.raw.once('aborted', onAborted);

  try {
    await pipeline(part.file, createWriteStream(job.zipPath));
    if (part.file.truncated) {
      throw new BackupError(
        400,
        `备份文件超过上限（${(BACKUP_UPLOAD_MAX_BYTES / 1024 ** 3).toFixed(0)} GB）`
      );
    }
    if (aborted) throw new Error('上传中断（客户端已断开）');
    job.bytes = Number(part.file.bytesRead) || 0;
    job.filename = part.filename || '';
    job.state = 'validating';
    // 校验放到下一轮事件循环：先让上传请求返回，客户端随后轮询 status
    setImmediate(() => {
      void (async () => {
        try {
          const inspected = await inspectBackupZip(job.zipPath);
          try {
            const tokenInfo = storeInspectToken(job.zipPath, inspected.summary);
            job.summary = inspected.summary;
            job.token = tokenInfo.token;
            job.expiresAt = tokenInfo.expiresAt;
          } finally {
            rmSync(inspected.workDir, { recursive: true, force: true });
          }
          job.state = 'done';
        } catch (e) {
          job.state = 'error';
          job.error = e instanceof BackupError ? e.message : '备份校验失败：' + (e?.message || String(e));
          try {
            unlinkSync(job.zipPath);
          } catch {
            /* ignore */
          }
        } finally {
          job.finishedAt = Date.now();
        }
      })();
    });
    return { jobId: job.jobId, state: job.state, bytes: job.bytes };
  } catch (e) {
    job.state = 'error';
    job.error =
      e instanceof BackupError
        ? e.message
        : '备份文件上传失败：' + (e?.message || String(e));
    job.finishedAt = Date.now();
    try {
      unlinkSync(job.zipPath);
    } catch {
      /* ignore */
    }
    return reply.code(e instanceof BackupError ? e.status || 400 : 400).send({ error: job.error });
  } finally {
    req.raw.off('aborted', onAborted);
  }
});

app.get('/api/backup/inspect/status/:jobId', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  try {
    return getInspectJob(req.params.jobId, ownerOf(req));
  } catch (e) {
    return reply.code(e.status || 500).send({ error: e.message });
  }
});

/** 从备份恢复（F-SYS-04 第二步）：必须先 inspect 拿 token，再带 confirm:true 确认覆盖 */
app.post('/api/backup/restore', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  const b = req.body || {};
  try {
    return await restoreBackup({ token: b.token, confirm: b.confirm === true });
  } catch (e) {
    if (e instanceof BackupError) {
      return reply.code(e.status || 500).send({ error: e.message, ...e.extra });
    }
    return reply
      .code(500)
      .send({ error: '恢复失败，已回滚：' + (e?.message || String(e)), rolledBack: true });
  }
});

/** 稍后提醒（F-SYS-05）：默认 1 天，clamp 1..30；multi 写当前账号的 user_setting */
app.post('/api/backup/snooze', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  try {
    return setSnooze(req.body || {}, ownerOf(req));
  } catch (e) {
    if (e instanceof BackupError) return reply.code(e.status || 400).send({ error: e.message });
    return reply.code(500).send({ error: e?.message || String(e) });
  }
});

/** 备份提醒阈值（F-SYS-05）：只允许 7 / 14 / 30 / 60 / 90 天；multi 写当前账号的 user_setting */
app.post('/api/backup/settings', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  try {
    return setReminderDays(req.body || {}, ownerOf(req));
  } catch (e) {
    if (e instanceof BackupError) return reply.code(e.status || 400).send({ error: e.message });
    return reply.code(500).send({ error: e?.message || String(e) });
  }
});

// ───────────── 备份目录（选择 / 打开）与后台任务（2026-11-11 D-364 / D-365）─────────────

/** 备份目录选择 / 打开只对本地安装版有意义（云端是服务器磁盘，不暴露给浏览器） */
const backupDirLocalOnly = (req, reply) => {
  if (CONFIG.authMode === 'multi') {
    reply.code(403).send({ error: '仅本地安装版支持设置备份目录' });
    return false;
  }
  return true;
};

/** 读取当前备份目录（设置页展示） */
app.get('/api/backup/dir', async (req, reply) => {
  if (!backupDirLocalOnly(req, reply)) return;
  return { dir: CONFIG.backupDir, defaultDir: getDefaultBackupDir(), platform: process.platform, localOnly: true };
});

/** 手动设置备份目录（原生选择框不可用时的手动输入兜底） */
app.post('/api/backup/dir', async (req, reply) => {
  if (!backupDirLocalOnly(req, reply)) return;
  const p = String(req.body?.path ?? '').trim();
  if (!p) return reply.code(400).send({ error: '请填写备份目录路径' });
  try {
    return { ok: true, dir: setBackupDir(p) };
  } catch (e) {
    return reply.code(400).send({ error: e?.message || String(e) });
  }
});

/**
 * Windows 原生「选择文件夹」对话框：PowerShell FolderBrowserDialog，结果写临时文件（避免管道限制）。
 * 返回选中的绝对路径；用户取消 / 超时返回 null。
 *
 * 2026-11-15 D-430（用户实测「导出一直卡在正在准备」）：
 *  - 原来的对话框没有 owner，窗口管理器把它放在调用方（浏览器）**后面**，用户看不到 → 以为卡死；
 *    现在先显示一个 1×1、TopMost、不占任务栏的 owner 窗口，再 `ShowDialog($owner)`，
 *    对话框会被 owner 顶到最前面。
 *  - 同一时刻只允许一个选择框：新请求会先杀掉上一个还在等用户点选的进程，避免叠出多个「浏览文件夹」。
 *  - 超时 180s → **120s**，超时视同取消（前端会回到「确认分享」而不是一直转圈）。
 */
let pickDirChild = null;
function pickDirectoryWindows(current, prompt = '选择 Tread Horizon 备份目录') {
  mkdirSync(resolve(CONFIG.dataDir, 'tmp'), { recursive: true });
  const outFile = resolve(CONFIG.dataDir, 'tmp', `pick-dir-${randomUUID()}.txt`);
  const q = (s) => JSON.stringify(String(s ?? ''));
  const ps = [
    'Add-Type -AssemblyName System.Windows.Forms',
    'Add-Type -AssemblyName System.Drawing',
    '$owner = New-Object System.Windows.Forms.Form',
    "$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None",
    '$owner.Size = New-Object System.Drawing.Size(1, 1)',
    "$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen",
    '$owner.TopMost = $true',
    '$owner.ShowInTaskbar = $false',
    '$owner.Opacity = 0',
    '$owner.Show()',
    '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
    '$d.Description = ' + q(prompt),
    '$d.ShowNewFolderButton = $true',
    `$d.SelectedPath = ${q(current)}`,
    `if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [System.IO.File]::WriteAllText(${q(outFile)}, $d.SelectedPath) }`,
    '$owner.Close()',
  ].join('; ');
  return new Promise((resolvePick, rejectPick) => {
    // 上一个选择框还开着就先关掉，避免多个「浏览文件夹」叠在一起
    if (pickDirChild) {
      try {
        pickDirChild.kill();
      } catch {
        /* ignore */
      }
      pickDirChild = null;
    }
    const child = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', ps], { windowsHide: true, stdio: 'ignore' });
    pickDirChild = child;
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
    }, 120000);
    child.once('error', (e) => {
      clearTimeout(timer);
      if (pickDirChild === child) pickDirChild = null;
      rejectPick(e);
    });
    child.once('exit', () => {
      clearTimeout(timer);
      if (pickDirChild === child) pickDirChild = null;
      let picked = '';
      try {
        picked = readFileSync(outFile, 'utf8').trim();
      } catch {
        /* 用户取消 / 没有写文件 */
      }
      try {
        unlinkSync(outFile);
      } catch {
        /* ignore */
      }
      resolvePick(picked || null);
    });
  });
}

/**
 * macOS 原生「选择文件夹」对话框（2026-11-11 D-388，LOCAL-CROSSPLATFORM-BRIEF §3.7）：
 * 用 `osascript` 调 `choose folder`（用户取消时 AppleScript 以非 0 退出 → 这里返回 null → 路由回
 * `{ok:true,canceled:true}`，与 Windows 行为一致）。`POSIX path of` 保证拿到 `/Users/...` 形式。
 * 180s 超时（用户可能把对话框挂在后台）。
 */
function pickDirectoryMac(prompt = '选择 Tread Horizon 备份目录') {
  const script = `POSIX path of (choose folder with prompt "${String(prompt).replace(/"/g, '')}")`;
  return new Promise((resolvePick, rejectPick) => {
    let done = false;
    const child = spawn('osascript', ['-e', script], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    let stdout = '';
    const finish = (value, error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) rejectPick(error);
      else resolvePick(value);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      finish(null); // 超时按「取消」处理
    }, 180000);
    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
      });
    }
    child.once('error', (e) => finish(null, e));
    child.once('close', (code) => {
      if (code !== 0) return finish(null); // 用户取消（AppleScript -128）/ 弹窗失败
      finish(stdout.trim() || null);
    });
  });
}

/**
 * 弹系统「选择文件夹」对话框（仅本地安装版）：
 * - Windows：PowerShell FolderBrowserDialog（保留原逻辑）；
 * - macOS：osascript `choose folder`（2026-11-11 D-388 新增）；
 * - 其它平台：不支持（前端有手动输入兜底）。
 * 返回选中的绝对路径；取消 / 超时返回 null。
 */
function pickDirectoryNative(current, prompt = '选择 Tread Horizon 备份目录') {
  if (process.platform === 'win32') return pickDirectoryWindows(current, prompt);
  if (process.platform === 'darwin') return pickDirectoryMac(prompt);
  return Promise.reject(new Error('当前系统不支持原生目录选择'));
}

/** 弹出系统「选择文件夹」对话框并切换备份目录（用户取消返回 canceled:true） */
app.post('/api/backup/dir/pick', async (req, reply) => {
  if (!backupDirLocalOnly(req, reply)) return;
  try {
    const picked = await pickDirectoryNative(CONFIG.backupDir);
    if (!picked) return { ok: true, canceled: true };
    return { ok: true, canceled: false, dir: setBackupDir(picked) };
  } catch (e) {
    return reply.code(400).send({ error: '打开目录选择框失败：' + (e?.message || String(e)) + '；可以直接手动输入路径' });
  }
});

/** 在系统的文件管理器里打开当前备份目录 */
app.post('/api/backup/dir/open', async (req, reply) => {
  if (!backupDirLocalOnly(req, reply)) return;
  try {
    if (!existsSync(CONFIG.backupDir)) mkdirSync(CONFIG.backupDir, { recursive: true });
    if (process.platform === 'win32') {
      spawn('explorer.exe', [CONFIG.backupDir], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [CONFIG.backupDir], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [CONFIG.backupDir], { detached: true, stdio: 'ignore' }).unref();
    }
    return { ok: true, dir: CONFIG.backupDir };
  } catch (e) {
    return reply.code(500).send({ error: '打开备份目录失败：' + (e?.message || String(e)) });
  }
});

/** 后台任务列表（导出 / 恢复 / 备份包检查 / 回收站 / 分享导出）：
 *  设置关掉再打开可恢复进度显示；刷新页面也能看到任务还在。
 *  2026-11-15 D-431：补上 trashJobs 与 shareExportJobs，供「设置 → 后台任务」分类汇总。
 *  2026-11-15 D-438：不再只限管理员 —— 普通用户也要能看自己的后台任务；
 *  每个列表都按 owner 过滤（云端普通用户没有备份类任务，返回空数组即可）。
 */
app.get('/api/background-tasks', async (req, reply) => {
  const owner = ownerOf(req);
  // 只读样板会话没有自己的任务，直接返回空（避免看到宿主数据）
  if (req.authUser?.readOnly) {
    return {
      exportJobs: [],
      restoreJobs: [],
      inspectJobs: [],
      trashJobs: [],
      shareExportJobs: [],
      cloudSyncJobs: [],
    };
  }
  return {
    exportJobs: listExportJobs(owner),
    restoreJobs: listRestoreJobs(owner),
    inspectJobs: listInspectJobs(owner),
    trashJobs: listTrashJobs(owner),
    // 本地分享包导出只在 local 模式存在（multi 下 /api/share/export/* 会被拒绝）
    shareExportJobs: CONFIG.authMode === 'multi' ? [] : listShareExportJobs(),
    // 2026-11-19 D-536：本地 → 云端 主页快照同步也是后台任务（只有本地版有）
    cloudSyncJobs: CONFIG.authMode === 'multi' ? [] : listCloudSyncJobs(),
  };
});

/** 后台恢复任务：关掉设置 / 刷新页面不中断；重开设置轮询 status 继续显示 */
app.post('/api/backup/restore/start', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  const b = req.body || {};
  try {
    return startRestoreJob({ token: b.token }, ownerOf(req));
  } catch (e) {
    if (e instanceof BackupError) return reply.code(e.status || 500).send({ error: e.message, ...e.extra });
    return reply.code(500).send({ error: '启动恢复任务失败：' + (e?.message || String(e)) });
  }
});

app.get('/api/backup/restore/status/:jobId', async (req, reply) => {
  if (!requireAdminInMulti(req, reply)) return;
  try {
    return getRestoreJobStatus(req.params.jobId, ownerOf(req));
  } catch (e) {
    if (e instanceof BackupError) return reply.code(e.status || 500).send({ error: e.message });
    return reply.code(500).send({ error: '读取恢复进度失败：' + (e?.message || String(e)) });
  }
});

// ───────────── 本地分享包导出（P4 / 2026-11-14 D-416）─────────────
// 只本地安装版可用：云端 multi 没有「服务端导出」，分享包必须在本地导出后上传。
const shareExportLocalOnly = (req, reply) => {
  if (CONFIG.authMode === 'multi') {
    reply.code(403).send({ error: '分享包导出只在本地安装版可用；云端请使用「上传分享包」' });
    return false;
  }
  return true;
};

app.post('/api/share/export/pick-dir', async (req, reply) => {
  if (!shareExportLocalOnly(req, reply)) return;
  try {
    const picked = await pickDirectoryNative(CONFIG.backupDir);
    if (!picked) return { ok: true, canceled: true };
    return { ok: true, canceled: false, dir: picked };
  } catch (e) {
    return reply.code(400).send({ error: '打开目录选择框失败：' + (e?.message || String(e)) });
  }
});

app.post('/api/share/export/start', async (req, reply) => {
  if (!shareExportLocalOnly(req, reply)) return;
  try {
    return startShareExport(req.body || {}, ownerOf(req));
  } catch (e) {
    return reply.code(e?.status || 400).send({ error: e?.message || '启动导出失败' });
  }
});

app.get('/api/share/export/status/:jobId', async (req, reply) => {
  if (!shareExportLocalOnly(req, reply)) return;
  try {
    return getShareExportStatus(req.params.jobId);
  } catch (e) {
    return reply.code(e?.status || 404).send({ error: e?.message || '导出任务不存在' });
  }
});

app.post('/api/share/export/cancel/:jobId', async (req, reply) => {
  if (!shareExportLocalOnly(req, reply)) return;
  return { ok: cancelShareExport(req.params.jobId) };
});

app.post('/api/share/export/reveal', async (req, reply) => {
  if (!shareExportLocalOnly(req, reply)) return;
  const dir = resolve(String(req.body?.dir || '').trim());
  try {
    if (!statSync(dir).isDirectory()) throw new Error('不是文件夹');
    if (process.platform === 'win32') {
      spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [dir], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' }).unref();
    }
    return { ok: true, dir };
  } catch (e) {
    return reply.code(400).send({ error: '打开文件夹失败：' + (e?.message || String(e)) });
  }
});

// ───────────── 分享（F-SHR-01 / 2026-11-14 D-416）─────────────
// 公开只读 /api/share/:token、/unlock、/media/:file（鉴权白名单见顶部 preHandler），
// 账号侧 /api/shares/import、/api/shares、/api/shares/:id、/api/shares/usage。
await registerShareRoutes(app);

// ───────────── 云端只读展示 / 本地客户端（2026-11-18 D-522 ~ D-525）─────────────
// 本地：/api/cloud/*（登录、状态、同步）；云端：/api/snapshot（快照元信息 + 导入）。
await registerCloudRoutes(app);
await registerSnapshotRoutes(app);

// ───────────── 批量导入（2026-12-06 D-587）─────────────
// 只本地安装版：选电脑上的照片文件夹 → 服务端扫描（读数拍摄时间 / 查重）→ 前端按天整理 →
// 用户定位后把源文件复制进素材库并写 media 行。依赖注入避免 import.mjs 反向 import 本文件。
registerImportRoutes(app, {
  ownerOf,
  thumbRootFor,
  mediaFolderRel,
  uniquePath,
  hashFile,
  absToRel,
  makeThumb,
  makePoster,
  pickDirectoryNative,
});

// ───────────── 静态资源 ─────────────

if (existsSync(CONFIG.distDir)) {
  await app.register(fastifyStatic, {
    root: CONFIG.distDir,
    prefix: '/',
    // 2026-11-15 D-449：文件名带内容哈希的 /assets/* 长缓存；index.html / share.html 每次校验
    cacheControl: false,
    setHeaders(reply, filePath) {
      const p = String(filePath).replace(/\\/g, '/');
      if (p.includes('/assets/')) {
        reply.header('cache-control', 'public, max-age=31536000, immutable');
      } else if (p.includes('/fonts/') && p.endsWith('.woff2')) {
        // 2026-11-20 D-549：字体是子集 woff2、文件名带版本号（v1），可以放心一年 immutable；
        // 换字集时把版本号升到 v2（文件名变 → 老客户端重新拉），别只改内容不改名。
        reply.header('cache-control', 'public, max-age=31536000, immutable');
      } else {
        reply.header('cache-control', 'no-cache');
      }
    },
  });
}

app.setNotFoundHandler((req, reply) => {
  if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'not found' });
  // 2026-11-14 D-416：/s/<token> → 独立只读分享页（P2 构建出 dist/share.html 后生效）
  const urlPath = String(req.url || '').split('?')[0];
  if (/^\/s\/[^/]+\/?$/.test(urlPath)) {
    const sharePage = join(CONFIG.distDir, 'share.html');
    if (existsSync(sharePage)) {
      // 2026-11-15 D-449：分享页外壳不缓存（引用带哈希的 assets，发版后要立刻换新）
      return reply.header('cache-control', 'no-cache').type('text/html').send(createReadStream(sharePage));
    }
  }
  const index = join(CONFIG.distDir, 'index.html');
  if (existsSync(index)) {
    return reply.header('cache-control', 'no-cache').type('text/html').send(createReadStream(index));
  }
  return reply.type('text/html').send(`<!doctype html><meta charset="utf-8">
    <body style="font:15px/1.8 system-ui;background:#0b0d10;color:#e9ecef;padding:60px">
    <h2>服务已启动，但前端还没构建</h2>
    <p>开发时请用 <code>npm run dev</code>（Vite 在 5173）。</p>
    <p>或者先 <code>npm run build</code> 再访问这里。</p>
    <p style="color:#98a2b3">API 健康检查：<a style="color:#e8a15a" href="/api/health">/api/health</a></p>
    </body>`);
});

// ───────────── 首次初始化示例足迹（2026-11-09）─────────────
// 本地单机模式：服务启动时（app.listen 之前）如果库里还没有任何地点，一次生成 34 省省会示例数据。
// 云端 multi 模式：改在 /api/auth/login、/api/auth/register 成功后按账号生成（见上方两个路由）。
// 失败只打日志，绝不能影响服务启动（老库 / 已有数据的库不受影响，详见 server/starter.mjs）。
if (CONFIG.authMode !== 'multi') {
  try {
    const starter = await ensureStarterData();
    if (starter?.seeded) console.log(`[starter] 已生成 ${starter.places} 条示例足迹`);
  } catch (e) {
    console.error('[starter] 示例数据生成失败（不影响服务启动）：', e?.message || e);
  }
}

// ───────────── 批量导入会话收尾（2026-12-06 D-587）─────────────
// 上次进程在扫描 / 入库中途退出 → 标 interrupted（保住已扫描的照片）；超过 7 天的旧会话清掉。
initImportSessions();

// ───────────── 分享到期清理（F-SHR-01 / 2026-11-14 D-416）─────────────
// 启动扫一次 + 每 5 分钟一次：到期 / 撤销的分享删除媒体目录与访客行（配额立刻回落），
// 行只留 7 天做 410 墓碑；异常只打日志，绝不影响服务启动。
try {
  const pruned = pruneShares();
  if (pruned) console.log(`[share] 启动清理 ${pruned} 项过期 / 撤销分享`);
} catch (e) {
  console.error('[share] 启动清理失败（不影响服务启动）：', e?.message || e);
}
const sharePruneTimer = setInterval(() => {
  try {
    pruneShares();
  } catch (e) {
    console.warn('[share] 定时清理失败：', e?.message || e);
  }
}, Number(process.env.SHARE_PRUNE_MS) > 0 ? Number(process.env.SHARE_PRUNE_MS) : 5 * 60 * 1000);
sharePruneTimer.unref?.();

app.listen({ port: CONFIG.port, host: CONFIG.host })
  .then(async () => {
    const lan = CONFIG.host === '0.0.0.0';
    console.log(
      `[api] http://127.0.0.1:${CONFIG.port}${lan ? `（已监听 0.0.0.0:${CONFIG.port}，手机 / 局域网可用本机 IP 访问）` : ''}`
    );
    const ok = await hasFfmpeg();
    console.log(
      ok
        ? '[media] ffmpeg 已就绪：视频会生成封面帧和时长'
        : '[media] ffmpeg 不可用：视频能播，但没有封面帧（装好后重启服务即可）'
    );
  })
  .catch((e) => { console.error('[api] 启动失败：', e); process.exit(1); });
