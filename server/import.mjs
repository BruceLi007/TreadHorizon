/**
 * 批量导入（照片 + 视频）→ 按拍摄日整理 → 逐天 / 逐批钉到地图（2026-12-06，D-587）
 *
 * 为什么单独一层：
 * - 导入时照片还没有地点，而 `media.visit_id` 是 NOT NULL、上传接口按 visitId 落盘；
 *   所以先把「外部文件夹里的源文件引用 + 拍摄时间 + 体积」放进导入会话，等用户定位后
 *   再复制进素材库并写 media 行。
 * - 源文件全程只读：分配前不复制、不移动；用户放弃导入时只删会话和缩略图缓存，绝不动原图。
 * - 只在本地安装版可用（云端 / 手机只读没有「服务端能读到的本地文件夹」）。
 *
 * 性能口径（用户 2026-12-06：一次上千张、可能 >10 GB）：
 * - 扫描只 stat + 读 EXIF/视频头；**不全量算 hash**；
 * - 只有「文件字节数撞上库里已有素材 / 本批其它文件」时才读整个文件算 sha256（内容相同必然同大小，
 *   所以这不会漏掉重复）；真正入库时再补算没有 hash 的那些；
 * - 缩略图 / 视频封面按需生成（前端只请求可视区），不在扫描阶段批量做 HEIC 解码。
 */

import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { copyFile, readdir, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import os from 'node:os';
import sharp from 'sharp';

import { CONFIG } from './config.mjs';
import { db } from './db.mjs';
import { mediaBaseFor } from './media-root.mjs';
import { isInsideOrEqual } from './paths.mjs';
import { PHOTO_EXT, VIDEO_EXT } from './importer.mjs';
import {
  dateFromFileName,
  localDay,
  parseCreationDate,
  parseExifDates,
} from './exif.mjs';

const execFileAsync = promisify(execFile);
const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';

/** 一次导入的文件上限（防手滑选到整个盘）；用户口径是上千张，5 万足够。 */
const MAX_FILES = 50000;
const MAX_DEPTH = 20;
const MAX_ASSIGN_ITEMS = 2000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const JOB_TTL_MS = 30 * 60 * 1000;

const IGNORE_DIR = new Set([
  'node_modules',
  'system volume information',
  '$recycle.bin',
  '@eadir',
  '#recycle',
  '__macosx',
  'thumbs',
  '.git',
  '.svn',
]);

/** 正在扫描的会话：sessionId -> { canceled }。服务重启后 map 为空，启动时统一标 interrupted。 */
const scanJobs = new Map();
/** 分配入库任务：jobId -> job（内存；服务重启后客户端会拿到 404，重新点一次即可）。 */
const assignJobs = new Map();
/** 缩略图生成去重：itemId -> Promise。 */
const thumbInflight = new Map();
let lastPickDir = '';

const now = () => Date.now();

const isLocalMode = () => CONFIG.authMode !== 'multi';

// ───────────────────────────── 行 <-> JSON ─────────────────────────────

function getSession(id) {
  return db.prepare('SELECT * FROM import_session WHERE id = ?').get(String(id || '')) || null;
}

function remainingStats(sessionId) {
  const r = db
    .prepare(
      `SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS bytes
       FROM import_item WHERE session_id = ? AND status = 'ready'`
    )
    .get(sessionId);
  return { remaining: Number(r?.n) || 0, bytes: Number(r?.bytes) || 0 };
}

function publicSession(row) {
  if (!row) return null;
  const { remaining, bytes } = remainingStats(row.id);
  let samples = [];
  try {
    const parsed = JSON.parse(row.dup_samples || '[]');
    if (Array.isArray(parsed)) samples = parsed.slice(0, 8);
  } catch {
    /* 旧数据 / 手改坏了就当没有 */
  }
  return {
    id: row.id,
    rootName: row.root_name,
    rootPath: row.source_kind === 'upload' ? null : row.root_path,
    sourceKind: row.source_kind || 'scan',
    status: row.status,
    total: Number(row.total) || 0,
    scanned: Number(row.scanned) || 0,
    duplicates: Number(row.dup_count) || 0,
    errors: Number(row.error_count) || 0,
    remaining,
    bytes,
    duplicateSamples: samples,
    error: row.error_message || null,
    createdAt: Number(row.created_at) || null,
    updatedAt: Number(row.updated_at) || null,
    finishedAt: Number(row.finished_at) || null,
  };
}

function itemJson(row) {
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    bytes: Number(row.bytes) || 0,
    day: row.day || null,
    takenAt: Number(row.taken_at) || null,
    takenSource: row.taken_source || null,
    duration: row.duration == null ? null : Number(row.duration),
    width: row.width == null ? null : Number(row.width),
    height: row.height == null ? null : Number(row.height),
    error: row.error || null,
    thumbUrl: `/api/import/item/${row.id}/thumb`,
  };
}

function activeSession() {
  return (
    db
      .prepare(
        `SELECT * FROM import_session
         WHERE status IN ('scanning', 'ready', 'assigning', 'interrupted', 'error')
         ORDER BY created_at DESC LIMIT 1`
      )
      .get() || null
  );
}

function importThumbDir(sessionId) {
  return join(CONFIG.thumbDir, 'import', String(sessionId));
}

/** 浏览器拖入 / 选择文件的暂存根：素材库内 `.import/`（同盘 rename、扫描器忽略点目录、不进备份） */
function importStagingRoot() {
  return resolve(join(resolve(mediaBaseFor(null)), '.import'));
}

/** 2027-01-02 D-605：Windows 上文件可能还被缩略图 / 浏览器短暂占用，删除失败就隔一会儿再试 */
const STAGING_RETRY_DELAYS = [500, 2000, 10000, 30000];

function tryRemoveStagingDir(dirPath) {
  const dir = resolve(String(dirPath || ''));
  const root = importStagingRoot();
  if (!dir || !isInsideOrEqual(root, dir)) return true;
  try {
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
    // 会话目录删完后把空的 `.import/` 根也收掉；下次导入会按需重建
    try {
      rmdirSync(root);
    } catch {
      /* 根目录不存在或还有别的会话 */
    }
    return !existsSync(dir);
  } catch {
    return false;
  }
}

function scheduleStagingCleanup(dirPath, attempt = 0) {
  if (tryRemoveStagingDir(dirPath)) return;
  if (attempt >= STAGING_RETRY_DELAYS.length) {
    console.warn('[import] 暂存目录未能清理，留待下次启动重试：', dirPath);
    return;
  }
  const timer = setTimeout(() => scheduleStagingCleanup(dirPath, attempt + 1), STAGING_RETRY_DELAYS[attempt]);
  timer.unref?.();
}

function safeRmStagingDir(dirPath) {
  scheduleStagingCleanup(dirPath);
}

function safeRmThumbDir(sessionId) {
  const dir = resolve(importThumbDir(sessionId));
  const root = resolve(join(CONFIG.thumbDir, 'import'));
  if (!isInsideOrEqual(root, dir)) return;
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* 删不掉不影响主流程 */
  }
}

function deleteSessionRow(sessionId) {
  const session = getSession(sessionId);
  try {
    db.prepare('DELETE FROM import_item WHERE session_id = ?').run(sessionId);
    db.prepare('DELETE FROM import_session WHERE id = ?').run(sessionId);
  } finally {
    safeRmThumbDir(sessionId);
    if (session?.source_kind === 'upload') safeRmStagingDir(session.root_path);
  }
  const job = scanJobs.get(sessionId);
  if (job) job.canceled = true;
}

/** 库里是否已有同内容素材（回收站里的不算） */
function findLibraryDuplicate(hash) {
  if (!hash) return null;
  return (
    db
      .prepare(
        `SELECT p.name AS place_name, v.date AS visit_date
         FROM media m
         JOIN visit v ON v.id = m.visit_id
         JOIN place p ON p.id = v.place_id
         WHERE m.hash = ? AND m.deleted_at IS NULL
           AND v.deleted_at IS NULL AND p.deleted_at IS NULL
         ORDER BY m.created_at ASC LIMIT 1`
      )
      .get(String(hash)) || null
  );
}

// ───────────────────────────── 扫描 ─────────────────────────────

async function walkDir(dir, depth, out, ctx) {
  if (ctx.canceled) return;
  if (depth > MAX_DEPTH) return;
  let entries = [];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    ctx.walkErrors += 1;
    return;
  }
  for (const ent of entries) {
    if (ctx.canceled) return;
    if (out.length >= MAX_FILES) {
      ctx.tooMany = true;
      return;
    }
    const name = ent.name;
    if (!name || name.startsWith('.')) continue;
    const abs = join(dir, name);
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory()) {
      if (IGNORE_DIR.has(name.toLowerCase())) continue;
      await walkDir(abs, depth + 1, out, ctx);
      continue;
    }
    if (!ent.isFile()) continue;
    const ext = extname(name).toLowerCase();
    const kind = PHOTO_EXT.has(ext) ? 'photo' : VIDEO_EXT.has(ext) ? 'video' : null;
    if (!kind) continue;
    try {
      const st = await stat(abs);
      if (!st.isFile()) continue;
      out.push({ abs, name, kind, size: st.size, mtimeMs: st.mtimeMs });
    } catch {
      ctx.walkErrors += 1;
    }
  }
}

/** 视频头：时长 + 容器里的拍摄时间（ffprobe 不可用时返回空，交给文件名 / 修改时间兜底） */
async function probeVideo(abs) {
  try {
    const { stdout } = await execFileAsync(
      FFPROBE,
      [
        '-v',
        'error',
        '-print_format',
        'json',
        '-show_entries',
        'format=duration:format_tags=creation_time,com.apple.quicktime.creationdate:stream_tags=creation_time',
        '-i',
        abs,
      ],
      { windowsHide: true, timeout: 20000, maxBuffer: 4 * 1024 * 1024 }
    );
    const j = JSON.parse(String(stdout || '{}'));
    const tags = j.format?.tags || {};
    const streamTag = (j.streams || []).map((s) => s.tags || {}).find((t) => t.creation_time);
    return {
      creationTime: tags.creation_time || streamTag?.creation_time || null,
      appleDate: tags['com.apple.quicktime.creationdate'] || null,
      duration: Number(j.format?.duration) > 0 ? Number(j.format.duration) : null,
    };
  } catch {
    return { creationTime: null, appleDate: null, duration: null };
  }
}

/**
 * 读一张照片 / 一段视频的拍摄时间（+ 照片宽高 / 视频时长）。
 * 返回 { day, takenAt, source, width, height, duration }；day=null 表示未知日期。
 */
async function readCaptureTime(file) {
  if (file.kind === 'photo') {
    let width = null;
    let height = null;
    try {
      const meta = await sharp(file.abs, { failOn: 'none' }).metadata();
      width = meta.width ?? null;
      height = meta.height ?? null;
      const exif = parseExifDates(meta.exif);
      if (exif?.day) {
        return { day: exif.day, takenAt: exif.takenAt, source: 'exif', width, height, duration: null };
      }
    } catch {
      /* 读不了元数据不影响导入；下面用文件名 / 修改时间兜底 */
    }
    const byName = dateFromFileName(file.name);
    if (byName) return { ...byName, width, height, duration: null };
    // 很多相机 / 手机照片按「2024-10-02_地点」文件夹整理；EXIF 被剥掉时文件夹名是很好的兜底
    const byFolder = dateFromFileName(basename(dirname(file.abs)));
    if (byFolder) {
      return { ...byFolder, source: 'folder', width, height, duration: null };
    }
    const day = localDay(file.mtimeMs);
    if (day) return { day, takenAt: file.mtimeMs, source: 'mtime', width, height, duration: null };
    return { day: null, takenAt: null, source: null, width, height, duration: null };
  }

  const probe = await probeVideo(file.abs);
  // 优先 iPhone 的「拍摄地本地时间 + 时区」；其次文件名（安卓相机常带本地时间）；再次同目录名；
  // 再次 UTC 的 creation_time（按本机时区换算）；最后文件修改时间。
  const apple = probe.appleDate ? parseCreationDate(probe.appleDate) : null;
  const byName = dateFromFileName(file.name);
  const byFolder = dateFromFileName(basename(dirname(file.abs)));
  const byCt = probe.creationTime ? parseCreationDate(probe.creationTime) : null;
  let picked = apple || byName || byFolder || byCt || null;
  if (!picked) {
    const day = localDay(file.mtimeMs);
    if (day) picked = { day, takenAt: file.mtimeMs, source: 'mtime' };
  }
  return {
    day: picked?.day ?? null,
    takenAt: picked?.takenAt ?? null,
    source: apple
      ? 'container'
      : byName
        ? 'filename'
        : byFolder
          ? 'folder'
          : byCt
            ? 'container'
            : picked
              ? 'mtime'
              : null,
    width: null,
    height: null,
    duration: probe.duration,
  };
}

function pushDupSample(samples, row) {
  if (samples.length >= 8) return;
  samples.push({
    name: row.name,
    placeName: row.place?.place_name || null,
    visitDate: row.place?.visit_date || null,
    batch: !row.place,
  });
}

/**
 * 扫描会话：先遍历目录拿到清单（total），再逐条读拍摄时间 / 必要时算 hash。
 * 全异步、逐文件 yield；用户点「放弃导入」时 scanJobs 里的 canceled 会让循环尽快退出。
 */
async function runScan(sessionId) {
  const session = getSession(sessionId);
  if (!session) return;
  const job = { canceled: false };
  scanJobs.set(sessionId, job);
  const startedAt = now();
  const samples = [];
  let scanned = 0;
  let dupCount = 0;
  let errorCount = 0;
  let readyCount = 0;

  try {
    const files = [];
    const ctx = {
      walkErrors: 0,
      tooMany: false,
      get canceled() {
        return job.canceled;
      },
    };
    await walkDir(session.root_path, 0, files, ctx);

    if (job.canceled) return;
    if (ctx.tooMany) {
      db.prepare(
        `UPDATE import_session SET status='error', error_message=?, updated_at=?, finished_at=? WHERE id=?`
      ).run(`文件夹里的照片 / 视频超过 ${MAX_FILES} 个，请分文件夹导入`, now(), now(), sessionId);
      return;
    }
    if (!files.length) {
      db.prepare(
        `UPDATE import_session SET status='error', error_message=?, updated_at=?, finished_at=? WHERE id=?`
      ).run('这个文件夹里没有找到照片或视频', now(), now(), sessionId);
      return;
    }

    db.prepare('UPDATE import_session SET total=?, updated_at=? WHERE id=?').run(
      files.length,
      now(),
      sessionId
    );

    // 低成本预筛：同大小的才可能同内容
    const sizeCount = new Map();
    for (const f of files) sizeCount.set(f.size, (sizeCount.get(f.size) || 0) + 1);
    const libSizes = new Set(
      db
        .prepare('SELECT DISTINCT bytes FROM media WHERE deleted_at IS NULL AND bytes IS NOT NULL')
        .all()
        .map((r) => Number(r.bytes))
        .filter((n) => Number.isFinite(n) && n > 0)
    );

    const seenHashes = new Set();
    const insertItem = db.prepare(
      `INSERT INTO import_item
        (id, session_id, user_id, source_path, name, kind, bytes, hash, taken_at, day, taken_source,
         duration, width, height, status, error, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    );

    for (const file of files) {
      if (job.canceled) return;
      scanned += 1;
      try {
        if (!(file.size > 0)) {
          errorCount += 1;
          continue;
        }

        let hash = null;
        if (sizeCount.get(file.size) > 1 || libSizes.has(file.size)) {
          try {
            hash = await scanHash(file.abs);
          } catch {
            hash = null;
          }
        }

        if (hash) {
          if (seenHashes.has(hash)) {
            dupCount += 1;
            pushDupSample(samples, { name: file.name, place: null });
            continue;
          }
          const lib = findLibraryDuplicate(hash);
          if (lib) {
            dupCount += 1;
            pushDupSample(samples, { name: file.name, place: lib });
            continue;
          }
          seenHashes.add(hash);
        }

        const meta = await readCaptureTime(file);
        const id = randomUUID();
        insertItem.run(
          id,
          sessionId,
          null,
          file.abs,
          file.name,
          file.kind,
          file.size,
          hash,
          meta.takenAt ?? null,
          meta.day ?? null,
          meta.source ?? null,
          meta.duration ?? null,
          meta.width ?? null,
          meta.height ?? null,
          'ready',
          null,
          now()
        );
        readyCount += 1;
      } catch {
        errorCount += 1;
      }

      db.prepare(
        `UPDATE import_session SET scanned=?, dup_count=?, error_count=?, updated_at=? WHERE id=?`
      ).run(scanned, dupCount, errorCount, now(), sessionId);
    }

    if (job.canceled) return;
    const status = readyCount > 0 ? 'ready' : 'error';
    db.prepare(
      `UPDATE import_session
       SET status=?, total=?, scanned=?, dup_count=?, error_count=?, dup_samples=?,
           error_message=?, updated_at=?, finished_at=?
       WHERE id=?`
    ).run(
      status,
      files.length,
      scanned,
      dupCount,
      errorCount,
      JSON.stringify(samples),
      readyCount > 0 ? null : '没有可导入的照片或视频（可能都被查重跳过或文件读不了）',
      now(),
      now(),
      sessionId
    );
    console.log(
      `[import] 扫描完成：${sessionId}（总 ${files.length} / 就绪 ${readyCount} / 重复 ${dupCount} / 失败 ${errorCount}，用时 ${(
        (now() - startedAt) / 1000
      ).toFixed(1)}s）`
    );
  } catch (e) {
    if (job.canceled) return;
    console.error('[import] 扫描失败：', e?.message || e);
    try {
      db.prepare(
        `UPDATE import_session SET status='error', error_message=?, updated_at=?, finished_at=? WHERE id=?`
      ).run(`扫描失败：${e?.message || e}`, now(), now(), sessionId);
    } catch {
      /* 会话可能已被放弃 */
    }
  } finally {
    scanJobs.delete(sessionId);
  }
}

/** 扫描阶段用 sha256 前 16 位（和上传 / 备份 / 查重的 hash 同一口径） */
function scanHash(abs) {
  return new Promise((resolvePromise, reject) => {
    const h = createHash('sha256');
    createReadStream(abs)
      .on('data', (d) => h.update(d))
      .on('end', () => resolvePromise(h.digest('hex').slice(0, 16)))
      .on('error', reject);
  });
}

// ───────────────────────────── 分配入库 ─────────────────────────────

function purgeOldAssignJobs() {
  const cut = now() - JOB_TTL_MS;
  for (const [id, job] of assignJobs) {
    if (job.finishedAt && job.finishedAt < cut) assignJobs.delete(id);
  }
}

function copyThenUnlink(src, dest) {
  try {
    // 缩略图 / 封面只有几百 KB，同步复制可接受
    copyFileSync(src, dest);
    try {
      unlinkSync(src);
    } catch {
      /* ignore */
    }
    return true;
  } catch {
    return false;
  }
}

async function runAssign(job, items, visit) {
  const base = resolve(mediaBaseFor(null));
  const dirRel = job.mediaFolderRel(null, visit);
  const dirAbs = resolve(base, dirRel);
  const thumbRoot = CONFIG.thumbDir;
  const sessionThumbDir = importThumbDir(job.sessionId);
  const sessionRow = getSession(job.sessionId);
  const sourceKind = sessionRow?.source_kind || 'scan';
  const insertMedia = db.prepare(
    `INSERT INTO media
      (id, user_id, visit_id, kind, rel_path, hash, bytes, width, height, duration, taken_at,
       thumb, poster, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  );
  const deleteItem = db.prepare('DELETE FROM import_item WHERE id = ?');
  let dirCreated = false;
  let copiedAny = false;

  try {
    if (!existsSync(dirAbs)) {
      mkdirSync(dirAbs, { recursive: true });
      dirCreated = true;
    }
    for (const it of items) {
      if (job.canceled) break;
      job.current = it.name;
      let destAbs = null;
      let inserted = false;
      try {
        if (!existsSync(it.source_path)) throw new Error('源文件已不存在（可能被移动 / 删除）');
        if (sessionRow && !isInsideOrEqual(sessionRow.root_path, it.source_path)) {
          throw new Error('源文件不在导入范围内，已跳过');
        }

        let hash = it.hash || null;
        if (!hash) {
          try {
            hash = await scanHash(it.source_path);
          } catch {
            hash = null;
          }
        }
        if (hash) {
          const dup = findLibraryDuplicate(hash);
          if (dup) {
            job.skipped += 1;
            job.done += 1;
            job.doneBytes += Number(it.bytes) || 0;
            deleteItem.run(it.id);
            if (sourceKind === 'upload') {
              try {
                unlinkSync(it.source_path);
              } catch {
                /* ignore */
              }
            }
            continue;
          }
        }

        destAbs = job.uniquePath(
          dirAbs,
          sourceKind === 'upload' ? basename(it.name) : basename(it.source_path)
        );
        await copyFile(it.source_path, destAbs);
        copiedAny = true;
        const mediaId = randomUUID();

        let thumb = null;
        let poster = null;
        if (it.kind === 'photo') {
          const cached = join(sessionThumbDir, `${it.id}.webp`);
          const target = join(thumbRoot, `${mediaId}.webp`);
          if (existsSync(cached)) {
            try {
              renameSync(cached, target);
              thumb = `${mediaId}.webp`;
            } catch {
              if (copyThenUnlink(cached, target)) thumb = `${mediaId}.webp`;
            }
          }
        } else {
          const cached = join(sessionThumbDir, `${it.id}_poster.webp`);
          const target = join(thumbRoot, `${mediaId}_poster.webp`);
          if (existsSync(cached)) {
            try {
              renameSync(cached, target);
              poster = `${mediaId}_poster.webp`;
            } catch {
              if (copyThenUnlink(cached, target)) poster = `${mediaId}_poster.webp`;
            }
          }
        }

        insertMedia.run(
          mediaId,
          null,
          visit.id,
          it.kind,
          job.absToRel(base, destAbs),
          hash,
          Number(it.bytes) || statSync(destAbs).size,
          it.width ?? null,
          it.height ?? null,
          it.kind === 'video' ? it.duration ?? null : null,
          it.taken_at ?? null,
          thumb,
          poster,
          now()
        );
        inserted = true;
        deleteItem.run(it.id);
        if (sourceKind === 'upload') {
          try {
            unlinkSync(it.source_path);
          } catch {
            /* ignore */
          }
        }
        job.assigned += 1;
        job.done += 1;
        job.doneBytes += Number(it.bytes) || 0;
      } catch (e) {
        if (destAbs && !inserted) {
          try {
            unlinkSync(destAbs);
          } catch {
            /* ignore */
          }
        }
        const msg = e?.message || String(e);
        job.failed += 1;
        job.done += 1;
        job.doneBytes += Number(it.bytes) || 0;
        try {
          // 失败项留在导入列表里（不隐藏），用户可以直接重试或放弃；
          // remainingStats 只数 status='ready'，所以这里保持 ready、把原因写进 error。
          db.prepare('UPDATE import_item SET status=?, error=? WHERE id=?').run('ready', msg, it.id);
        } catch {
          /* ignore */
        }
        if (job.errors.length < 20) job.errors.push({ id: it.id, name: it.name, error: msg });
      }
    }

    const left = remainingStats(job.sessionId).remaining;
    db.prepare(
      `UPDATE import_session SET status=?, updated_at=?, finished_at=? WHERE id=?`
    ).run(left > 0 ? 'ready' : 'done', now(), left > 0 ? null : now(), job.sessionId);
    if (left === 0) {
      safeRmThumbDir(job.sessionId);
      if (sourceKind === 'upload' && sessionRow) safeRmStagingDir(sessionRow.root_path);
    }
    if (dirCreated && !copiedAny) {
      try {
        rmSync(dirAbs, { recursive: false, force: true });
      } catch {
        /* 非空 / 失败都不影响 */
      }
    }
    job.state = 'done';
    job.current = null;
    job.finishedAt = now();
    console.log(
      `[import] 入库完成：${job.sessionId}（成功 ${job.assigned} / 重复跳过 ${job.skipped} / 失败 ${job.failed}）`
    );
  } catch (e) {
    job.state = 'error';
    job.error = e?.message || String(e);
    job.current = null;
    job.finishedAt = now();
    try {
      db.prepare(
        `UPDATE import_session SET status='ready', error_message=?, updated_at=? WHERE id=?`
      ).run(`入库中断：${job.error}`, now(), job.sessionId);
    } catch {
      /* ignore */
    }
    console.error('[import] 入库失败：', job.error);
  }
}

// ───────────────────────────── 缩略图（按需生成） ─────────────────────────────

let thumbActive = 0;
const thumbQueue = [];
function withThumbSlot(fn) {
  return new Promise((resolvePromise, reject) => {
    const run = () => {
      thumbActive += 1;
      Promise.resolve()
        .then(fn)
        .then(
          (v) => {
            thumbActive -= 1;
            const next = thumbQueue.shift();
            if (next) next();
            resolvePromise(v);
          },
          (e) => {
            thumbActive -= 1;
            const next = thumbQueue.shift();
            if (next) next();
            reject(e);
          }
        );
    };
    if (thumbActive < 4) run();
    else thumbQueue.push(run);
  });
}

async function ensureItemThumb(item, session) {
  const dir = importThumbDir(item.session_id);
  mkdirSync(dir, { recursive: true });
  const cache = join(dir, item.kind === 'video' ? `${item.id}_poster.webp` : `${item.id}.webp`);
  if (existsSync(cache)) return cache;
  if (!existsSync(item.source_path)) throw new Error('源文件不存在');
  if (session && !isInsideOrEqual(session.root_path, item.source_path)) {
    throw new Error('源文件不在导入文件夹内');
  }
  const key = item.id;
  const existing = thumbInflight.get(key);
  if (existing) return existing;
  const p = withThumbSlot(async () => {
    if (item.kind === 'video') {
      const r = await item.deps.makePoster(item.source_path, item.id, dir);
      return r?.poster ? join(dir, `${item.id}_poster.webp`) : null;
    }
    const r = await item.deps.makeThumb(item.source_path, item.id, dir);
    return r?.path || null;
  }).finally(() => {
    thumbInflight.delete(key);
  });
  thumbInflight.set(key, p);
  return p;
}

// ───────────────────────────── 路由 ─────────────────────────────

export function registerImportRoutes(app, deps) {
  /**
   * deps（由 index.mjs 注入，避免反向 import 造成循环依赖）：
   * ownerOf / thumbRootFor / mediaFolderRel / uniquePath / hashFile / absToRel /
   * makeThumb / makePoster / pickDirectoryNative
   */
  const makeItemDeps = (item) => ({ ...deps, item });

  const localOnly = (req, reply) => {
    if (!isLocalMode()) {
      reply.code(403).send({ error: '批量导入只在本地安装版可用' });
      return false;
    }
    if (req.authUser?.readOnly) {
      reply.code(403).send({ error: '只读展示不能导入照片' });
      return false;
    }
    return true;
  };

  const pickStartDir = () => {
    if (lastPickDir && existsSync(lastPickDir)) return lastPickDir;
    try {
      const pictures = join(os.homedir(), 'Pictures');
      if (existsSync(pictures)) return pictures;
    } catch {
      /* ignore */
    }
    return os.homedir();
  };

  app.post('/api/import/pick-dir', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    try {
      const picked = await deps.pickDirectoryNative(pickStartDir(), '选择要导入的照片 / 视频文件夹');
      if (!picked) return { ok: true, canceled: true };
      lastPickDir = picked;
      return { ok: true, canceled: false, dir: picked, name: basename(picked) };
    } catch (e) {
      return reply
        .code(400)
        .send({ error: `打开文件夹选择框失败：${e?.message || e}（可直接粘贴路径）` });
    }
  });

  app.post('/api/import/start', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const raw = typeof req.body?.dir === 'string' ? req.body.dir.trim() : '';
    if (!raw) return reply.code(400).send({ error: '请选择照片文件夹' });
    let root;
    try {
      root = resolve(raw);
    } catch {
      return reply.code(400).send({ error: '文件夹路径不正确' });
    }
    if (!existsSync(root)) {
      return reply.code(400).send({ error: '这个文件夹不存在或不是目录' });
    }
    let rootStat = null;
    try {
      rootStat = statSync(root);
    } catch {
      return reply.code(400).send({ error: '这个文件夹读不了（权限或磁盘问题）' });
    }
    if (!rootStat.isDirectory()) {
      return reply.code(400).send({ error: '这个路径不是文件夹' });
    }
    if (dirname(root) === root) {
      return reply.code(400).send({ error: '请不要直接选择磁盘根目录，选具体的照片文件夹' });
    }
    const forbidden = [CONFIG.mediaRoot, CONFIG.dataDir, CONFIG.backupDir, CONFIG.thumbDir]
      .filter(Boolean)
      .map((p) => resolve(p));
    for (const f of forbidden) {
      if (isInsideOrEqual(f, root) || isInsideOrEqual(root, f)) {
        return reply.code(400).send({ error: '请不要选择应用自己的素材库 / 数据 / 备份目录' });
      }
    }

    const active = activeSession();
    if (active) {
      const left = remainingStats(active.id).remaining;
      if (active.status === 'scanning' || left > 0) {
        return reply.code(409).send({
          code: 'import_active',
          error: '已有一个导入还没整理完',
          session: publicSession(active),
        });
      }
      deleteSessionRow(active.id);
    }

    const id = randomUUID();
    const t = now();
    db.prepare(
      `INSERT INTO import_session
        (id, user_id, root_path, root_name, source_kind, status, total, scanned, dup_count, error_count,
         dup_samples, error_message, created_at, updated_at, finished_at)
       VALUES (?,?,?,?,?,?,0,0,0,0,NULL,NULL,?,?,NULL)`
    ).run(id, null, root, basename(root), 'scan', 'scanning', t, t);
    lastPickDir = root;
    void runScan(id);
    return { session: publicSession(getSession(id)) };
  });

  /**
   * 2026-12-06 D-587 二次修订：浏览器里批量拖入 / 选择照片 + 视频。
   * 建一个 upload 会话，源文件先落到素材库内 `.import/<session>/`（同盘、扫描器忽略、不进备份），
   * 用户在抽屉里整理、定位后才复制进正式素材目录；放弃时只删暂存目录。
   */
  app.post('/api/import/create', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const active = activeSession();
    if (active) {
      const left = remainingStats(active.id).remaining;
      if (active.status === 'scanning' || active.status === 'assigning' || left > 0) {
        return reply.code(409).send({
          code: 'import_active',
          error: '已有一个导入还没整理完',
          session: publicSession(active),
        });
      }
      deleteSessionRow(active.id);
    }
    const id = randomUUID();
    const staging = join(importStagingRoot(), id);
    mkdirSync(staging, { recursive: true });
    const t = now();
    const name = String(req.body?.name || '').trim().slice(0, 80) || '拖入的照片';
    db.prepare(
      `INSERT INTO import_session
        (id, user_id, root_path, root_name, source_kind, status, total, scanned, dup_count,
         error_count, dup_samples, error_message, created_at, updated_at, finished_at)
       VALUES (?,?,?,?,?,?,0,0,0,0,NULL,NULL,?,?,NULL)`
    ).run(id, null, staging, name, 'upload', 'ready', t, t);
    return { session: publicSession(getSession(id)) };
  });

  /** 单文件上传到导入暂存（浏览器拖入 / 选择文件；前端串行逐文件调用） */
  app.post('/api/import/upload', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const sessionId = String(req.query?.sessionId || '');
    const session = getSession(sessionId);
    if (!session || session.source_kind !== 'upload') {
      return reply.code(400).send({ error: '导入会话无效（不是拖入导入）' });
    }
    if (!['ready', 'scanning'].includes(session.status)) {
      return reply.code(409).send({ error: '这次导入正在入库，暂时不能继续添加文件' });
    }
    const staging = resolve(session.root_path);
    if (!isInsideOrEqual(importStagingRoot(), staging)) {
      return reply.code(400).send({ error: '导入暂存目录异常' });
    }
    mkdirSync(staging, { recursive: true });
    const lastModified = Number(req.query?.lastModified) || 0;
    let addedItem = null;
    let skippedInfo = null;
    let errorText = null;

    try {
      for await (const part of req.files({
        limits: { fileSize: CONFIG.maxUploadBytes },
        throwFileSizeLimit: false,
      })) {
        if (addedItem || skippedInfo || errorText) {
          part.file.resume();
          continue;
        }
        const original = part.filename || 'file';
        const ext = extname(original).toLowerCase();
        const kind = PHOTO_EXT.has(ext) ? 'photo' : VIDEO_EXT.has(ext) ? 'video' : null;
        if (!kind) {
          part.file.resume();
          errorText = `${original}：不支持的格式`;
          continue;
        }
        const itemId = randomUUID();
        const dest = join(staging, `${itemId}${ext}`);
        // 上传路径边写边算 hash：只读一遍，且能保证「后来拖入的同内容文件」一定能查到前一个
        const hasher = createHash('sha256');
        part.file.on('data', (chunk) => hasher.update(chunk));
        try {
          await pipeline(part.file, createWriteStream(dest));
        } catch (e) {
          try {
            unlinkSync(dest);
          } catch {
            /* ignore */
          }
          errorText = `${original}：${e?.message || e}`;
          continue;
        }
        if (part.file.truncated) {
          try {
            unlinkSync(dest);
          } catch {
            /* ignore */
          }
          errorText = `${original}：文件超过单文件上限（${(CONFIG.maxUploadBytes / 1024 ** 3).toFixed(0)} GB）`;
          continue;
        }
        let st = null;
        try {
          st = statSync(dest);
        } catch {
          st = null;
        }
        if (!st || st.size <= 0) {
          try {
            unlinkSync(dest);
          } catch {
            /* ignore */
          }
          errorText = `${original}：空文件`;
          continue;
        }
        const hash = hasher.digest('hex').slice(0, 16);
        if (hash) {
          const lib = findLibraryDuplicate(hash);
          const dup = db
            .prepare("SELECT id FROM import_item WHERE session_id = ? AND hash = ? AND status = 'ready' LIMIT 1")
            .get(sessionId, hash);
          if (lib || dup) {
            try {
              unlinkSync(dest);
            } catch {
              /* ignore */
            }
            const row = getSession(sessionId);
            let samples = [];
            try {
              const parsed = JSON.parse(row?.dup_samples || '[]');
              if (Array.isArray(parsed)) samples = parsed;
            } catch {
              /* ignore */
            }
            if (samples.length < 8) {
              samples.push({
                name: basename(original),
                placeName: lib?.place_name || null,
                visitDate: lib?.visit_date || null,
                batch: !lib,
              });
            }
            db.prepare(
              `UPDATE import_session
               SET total = total + 1, scanned = scanned + 1, dup_count = dup_count + 1,
                   dup_samples = ?, updated_at = ?
               WHERE id = ?`
            ).run(JSON.stringify(samples.slice(0, 8)), now(), sessionId);
            skippedInfo = {
              name: basename(original),
              placeName: lib?.place_name || null,
              visitDate: lib?.visit_date || null,
              batch: !lib,
            };
            continue;
          }
        }

        const meta = await readCaptureTime({
          abs: dest,
          name: basename(original),
          kind,
          mtimeMs: lastModified > 0 ? lastModified : st.mtimeMs,
        });
        db.prepare(
          `INSERT INTO import_item
            (id, session_id, user_id, source_path, name, kind, bytes, hash, taken_at, day,
             taken_source, duration, width, height, status, error, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        ).run(
          itemId,
          sessionId,
          null,
          dest,
          basename(original),
          kind,
          st.size,
          hash,
          meta.takenAt ?? null,
          meta.day ?? null,
          meta.source ?? null,
          meta.duration ?? null,
          meta.width ?? null,
          meta.height ?? null,
          'ready',
          null,
          now()
        );
        db.prepare(
          `UPDATE import_session
           SET total = total + 1, scanned = scanned + 1, status = 'ready', updated_at = ?
           WHERE id = ?`
        ).run(now(), sessionId);
        addedItem = itemJson(db.prepare('SELECT * FROM import_item WHERE id = ?').get(itemId));
      }
    } catch (e) {
      errorText = e?.message || String(e);
    }

    if (addedItem) {
      return {
        ok: true,
        item: addedItem,
        session: publicSession(getSession(sessionId)),
      };
    }
    if (skippedInfo) {
      return {
        ok: true,
        skipped: true,
        duplicate: skippedInfo,
        session: publicSession(getSession(sessionId)),
      };
    }
    // 失败也计入 total / scanned / error_count，UI 能显示「失败 N 个」
    db.prepare(
      `UPDATE import_session
       SET total = total + 1, scanned = scanned + 1, error_count = error_count + 1, updated_at = ?
       WHERE id = ?`
    ).run(now(), sessionId);
    return {
      ok: false,
      error: errorText || '没有收到文件',
      session: publicSession(getSession(sessionId)),
    };
  });

  app.get('/api/import/active', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    return { session: publicSession(activeSession()) };
  });

  app.get('/api/import/session/:id', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const session = getSession(req.params.id);
    if (!session) return reply.code(404).send({ error: '导入会话不存在或已结束' });
    const withItems = String(req.query?.items ?? '1') !== '0';
    let items = [];
    if (withItems) {
      items = db
        .prepare(
          `SELECT * FROM import_item
           WHERE session_id = ? AND status = 'ready'
           ORDER BY (day IS NULL) ASC, day DESC, name COLLATE NOCASE ASC
           LIMIT 20000`
        )
        .all(session.id)
        .map(itemJson);
    }
    return { session: publicSession(session), items };
  });

  app.post('/api/import/session/:id/discard', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const session = getSession(req.params.id);
    if (!session) return { ok: true };
    for (const job of assignJobs.values()) {
      if (job.sessionId === session.id && job.state === 'running') {
        return reply.code(409).send({ error: '这批照片正在入库，等它完成后再放弃' });
      }
    }
    deleteSessionRow(session.id);
    return { ok: true };
  });

  /** 服务重启导致扫描中断时，用户可以选择「继续整理已扫描到的照片」 */
  app.post('/api/import/session/:id/resume', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const session = getSession(req.params.id);
    if (!session) return reply.code(404).send({ error: '导入会话不存在' });
    const left = remainingStats(session.id).remaining;
    if (!left) return reply.code(400).send({ error: '这次导入没有可继续的照片' });
    db.prepare(`UPDATE import_session SET status='ready', error_message=NULL, updated_at=? WHERE id=?`).run(
      now(),
      session.id
    );
    return { session: publicSession(getSession(session.id)) };
  });

  app.get('/api/import/item/:id/thumb', async (req, reply) => {
    if (!isLocalMode()) return reply.code(404).send({ error: 'not found' });
    const item = db.prepare('SELECT * FROM import_item WHERE id = ?').get(String(req.params.id || ''));
    if (!item || item.status !== 'ready') return reply.code(404).send({ error: 'not found' });
    const session = getSession(item.session_id);
    if (!session) return reply.code(404).send({ error: 'not found' });
    try {
      const file = await ensureItemThumb({ ...item, deps: makeItemDeps(item) }, session);
      if (!file || !existsSync(file)) return reply.code(404).send({ error: 'no thumb' });
      return reply
        .header('content-type', 'image/webp')
        .header('cache-control', 'private, max-age=3600')
        .send(createReadStream(file));
    } catch {
      return reply.code(404).send({ error: 'no thumb' });
    }
  });

  app.post('/api/import/assign', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const body = req.body || {};
    const rawIds = Array.isArray(body.itemIds) ? body.itemIds : [];
    const itemIds = [...new Set(rawIds.map((x) => String(x || '').trim()).filter(Boolean))];
    const visitId = String(body.visitId || '').trim();
    if (!itemIds.length) return reply.code(400).send({ error: '没有选中的照片' });
    if (itemIds.length > MAX_ASSIGN_ITEMS) {
      return reply.code(400).send({ error: `一次最多入库 ${MAX_ASSIGN_ITEMS} 个文件，请分批操作` });
    }
    if (!visitId) return reply.code(400).send({ error: '缺少目标到访' });

    const visit = db
      .prepare(
        `SELECT v.id, v.date, p.id AS place_id, p.name AS place_name,
                p.province, p.city, p.county
         FROM visit v JOIN place p ON p.id = v.place_id
         WHERE v.id = ? AND v.deleted_at IS NULL AND p.deleted_at IS NULL`
      )
      .get(visitId);
    if (!visit) return reply.code(400).send({ error: '目标到访不存在或已删除' });

    const marks = itemIds.map(() => '?').join(',');
    const rows = db.prepare(`SELECT * FROM import_item WHERE id IN (${marks})`).all(...itemIds);
    if (rows.length !== itemIds.length) {
      return reply.code(400).send({ error: '有照片已不在导入列表里，请刷新后重试' });
    }
    const sessionIds = new Set(rows.map((r) => r.session_id));
    if (sessionIds.size !== 1) return reply.code(400).send({ error: '这批照片来自不同的导入，请分批操作' });
    const sessionId = rows[0].session_id;
    if (rows.some((r) => r.status !== 'ready')) {
      return reply.code(400).send({ error: '有照片状态已变化，请刷新后重试' });
    }
    if (rows.some((r) => r.day && r.day !== visit.date)) {
      return reply.code(400).send({ error: '照片的拍摄日期和目标到访日期不一致' });
    }
    for (const job of assignJobs.values()) {
      if (job.sessionId === sessionId && job.state === 'running') {
        return reply.code(409).send({ error: '这批照片正在入库，请等它完成' });
      }
    }

    purgeOldAssignJobs();
    const totalBytes = rows.reduce((n, r) => n + (Number(r.bytes) || 0), 0);
    const job = {
      id: randomUUID(),
      sessionId,
      state: 'running',
      total: rows.length,
      done: 0,
      assigned: 0,
      skipped: 0,
      failed: 0,
      totalBytes,
      doneBytes: 0,
      errors: [],
      current: null,
      startedAt: now(),
      finishedAt: null,
      mediaFolderRel: deps.mediaFolderRel,
      uniquePath: deps.uniquePath,
      absToRel: deps.absToRel,
    };
    assignJobs.set(job.id, job);
    db.prepare(`UPDATE import_session SET status='assigning', updated_at=? WHERE id=?`).run(
      now(),
      sessionId
    );
    void runAssign(job, rows, visit);
    return {
      job: {
        id: job.id,
        state: job.state,
        total: job.total,
        done: job.done,
        assigned: job.assigned,
        skipped: job.skipped,
        failed: job.failed,
        totalBytes: job.totalBytes,
        doneBytes: job.doneBytes,
        errors: job.errors,
      },
    };
  });

  app.get('/api/import/assign/:jobId', async (req, reply) => {
    if (!localOnly(req, reply)) return;
    const job = assignJobs.get(String(req.params.jobId || ''));
    if (!job) return reply.code(404).send({ error: '任务不存在或服务已重启' });
    return {
      job: {
        id: job.id,
        state: job.state,
        total: job.total,
        done: job.done,
        assigned: job.assigned,
        skipped: job.skipped,
        failed: job.failed,
        totalBytes: job.totalBytes,
        doneBytes: job.doneBytes,
        errors: job.errors,
        current: job.current,
        error: job.error || null,
      },
    };
  });
}

/**
 * 启动时收尾（在 app.listen 之前调用）：
 * - 上次进程在扫描 / 入库中途退出 → 标记 interrupted，保住已扫描的照片，让用户选择继续整理；
 * - 超过 7 天的旧会话连同缩略图缓存一起清掉。
 * - 2027-01-02 D-605：已完成（done）会话的暂存目录 / 缩略图缓存也再清一次，
 *   并清掉 `.import/` 下没有对应会话记录的孤儿目录（旧版本删除失败 / 异常退出留下的残留）。
 */
export function initImportSessions() {
  try {
    db.prepare(
      `UPDATE import_session SET status='interrupted', updated_at=?
       WHERE status IN ('scanning', 'assigning')`
    ).run(now());
    const cut = now() - SESSION_TTL_MS;
    const stale = db.prepare('SELECT id FROM import_session WHERE updated_at < ?').all(cut);
    for (const row of stale) deleteSessionRow(row.id);
    if (stale.length) console.log(`[import] 启动清理 ${stale.length} 个过期导入会话`);

    const keepStaging = new Set();
    const sessions = db
      .prepare('SELECT id, source_kind, status, root_path FROM import_session')
      .all();
    for (const s of sessions) {
      if (s.status === 'done') safeRmThumbDir(s.id);
      if (s.source_kind !== 'upload' || !s.root_path) continue;
      const rootPath = resolve(String(s.root_path));
      keepStaging.add(rootPath);
      if (s.status === 'done') safeRmStagingDir(rootPath);
    }
    const root = importStagingRoot();
    if (existsSync(root)) {
      for (const ent of readdirSync(root, { withFileTypes: true })) {
        const abs = resolve(join(root, ent.name));
        if (keepStaging.has(abs)) continue;
        safeRmStagingDir(abs);
      }
      try {
        rmdirSync(root);
      } catch {
        /* 还有保留的会话目录 / 刚删除失败，保持现状 */
      }
    }
  } catch (e) {
    console.warn('[import] 启动清理失败（不影响服务启动）：', e?.message || e);
  }
}

/** 给 设置 → 后台任务 用：正在扫描 / 入库的导入任务 */
export function listImportJobs() {
  const out = [];
  for (const [sessionId, job] of scanJobs) {
    out.push({ id: `scan:${sessionId}`, kind: 'scan', state: 'running', sessionId, startedAt: null });
  }
  for (const job of assignJobs.values()) {
    out.push({
      id: job.id,
      kind: 'assign',
      state: job.state,
      sessionId: job.sessionId,
      total: job.total,
      done: job.done,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    });
  }
  return out;
}
