/**
 * 拍摄时间解析（2026-12-06，批量导入用）
 *
 * 目标：从「照片 EXIF / 视频容器标签 / 文件名 / 文件修改时间」里拿到**拍摄当地日期**（YYYY-MM-DD）
 * 和一个毫秒时间戳，供「添加足迹 → 导入照片」按天分组使用。
 *
 * 约定（和产品口径一致）：
 * - 照片以 EXIF 的 DateTimeOriginal 为准；它是**拍摄地本地时间**，所以直接取字符串里的日期，
 *   不按服务器时区换算（旅行途中跨时区时，用户记住的是当地那一天）。
 * - 视频优先 `com.apple.quicktime.creationdate`（带 +0800 时区偏移，iPhone 会有），
 *   其次文件名里的日期，再次 `creation_time`（通常是 UTC，按本机时区换算成本地日期），
 *   最后文件修改时间。
 * - 文件名兜底只认明确的日期形态（2024-10-02 / 20241002 / IMG_20241002_153651），
 *   避免把版本号、随机数当日期。
 * - 所有日期都做 1900~2100 的合法性校验；非法一律返回 null，由调用方归「未知日期」。
 *
 * 本模块只依赖 node:path / Buffer，不碰数据库，方便单测。
 */

const MIN_YEAR = 1900;
const MAX_YEAR = 2100;

/** 数字日期是否合法（含闰年 / 大小月，用 UTC 回读校验） */
export function validDay(y, m, d) {
  const year = Number(y);
  const month = Number(m);
  const day = Number(d);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < MIN_YEAR || year > MAX_YEAR) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

const pad2 = (n) => String(n).padStart(2, '0');

/** 毫秒时间戳 → 本机时区的 YYYY-MM-DD（文件时间兜底用） */
export function localDay(ms) {
  const d = new Date(Number(ms));
  if (!Number.isFinite(d.getTime())) return null;
  const y = d.getFullYear();
  if (y < MIN_YEAR || y > MAX_YEAR) return null;
  return `${y}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * 解析 `YYYY:MM:DD HH:MM:SS` / `YYYY-MM-DD HH:MM:SS`（EXIF 标准格式）。
 * 只给日期也接受（时分秒按 00:00:00）。返回 { day, takenAt, hms } 或 null。
 */
export function parseExifDateTime(text) {
  const s = String(text ?? '').trim();
  const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})(?:[ T](\d{2}):(\d{2}):(\d{2}))?/.exec(s);
  if (!m) return null;
  const [, y, mo, d, hh, mi, ss] = m;
  if (!validDay(y, mo, d)) return null;
  const h = hh === undefined ? 0 : Number(hh);
  const min = mi === undefined ? 0 : Number(mi);
  const sec = ss === undefined ? 0 : Number(ss);
  if (h > 23 || min > 59 || sec > 60) return null;
  const day = `${y}-${mo}-${d}`;
  // takenAt 用「把 EXIF 里的本地时间当本机本地时间」的 epoch；只用于排序 / 落库参考，
  // 分组始终用上面的 day 字符串（跨时区也不会错天）。
  const takenAt = new Date(Number(y), Number(mo) - 1, Number(d), h, min, Math.min(59, sec)).getTime();
  return { day, takenAt, hms: `${pad2(h)}:${pad2(min)}:${pad2(sec)}` };
}

/**
 * 解析 TIFF / EXIF 缓冲，返回 { day, takenAt, offset, tag } 或 null。
 * 支持 sharp `metadata().exif` 的两种形态：以 `Exif\0\0` 开头，或直接是 TIFF header。
 * 只读 DateTimeOriginal(0x9003) / DateTimeDigitized(0x9004) / DateTime(0x0132)
 * 和 OffsetTimeOriginal(0x9011)；不解析 GPS / 缩略图。
 */
export function parseExifDates(input) {
  let buf = Buffer.isBuffer(input) ? input : input ? Buffer.from(input) : null;
  if (!buf || buf.length < 8) return null;
  // 部分写入器会多带 2 个字节的填充，按标准 6 字节跳过即可
  if (buf.length >= 6 && buf.toString('latin1', 0, 6) === 'Exif\0\0') buf = buf.subarray(6);
  else if (buf.length >= 4 && buf.toString('latin1', 0, 4) === 'Exif') buf = buf.subarray(4);
  if (buf.length < 8) return null;

  const order = buf.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return null;
  const le = order === 'II';
  const u16 = (o) => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o) => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  if (u16(2) !== 42) return null;

  const tags = new Map();
  const seen = new Set();

  const readAsciiValue = (entryOff, type, count) => {
    if (type !== 2 || !Number.isFinite(count) || count <= 0 || count > 4096) return null;
    const pos = count <= 4 ? entryOff + 8 : u32(entryOff + 8);
    if (pos < 0 || pos + count > buf.length) return null;
    return buf
      .toString('latin1', pos, pos + count)
      .replace(/\0.*$/, '')
      .trim();
  };

  const walk = (ifdOffset) => {
    if (!Number.isFinite(ifdOffset) || ifdOffset <= 0 || ifdOffset + 2 > buf.length) return;
    if (seen.has(ifdOffset)) return;
    seen.add(ifdOffset);
    const n = u16(ifdOffset);
    if (n <= 0 || n > 500) return;
    for (let i = 0; i < n; i++) {
      const e = ifdOffset + 2 + i * 12;
      if (e + 12 > buf.length) return;
      const tag = u16(e);
      const type = u16(e + 2);
      const count = u32(e + 4);
      if (tag === 0x8769 && type === 4) {
        walk(count <= 1 ? u32(e + 8) : 0);
        continue;
      }
      if (tag === 0x0132 || tag === 0x9003 || tag === 0x9004 || tag === 0x9011) {
        const v = readAsciiValue(e, type, count);
        if (v && !tags.has(tag)) tags.set(tag, v);
      }
    }
  };

  walk(u32(4));

  const dateText = tags.get(0x9003) || tags.get(0x9004) || tags.get(0x0132) || null;
  if (!dateText) return null;
  const parsed = parseExifDateTime(dateText);
  if (!parsed) return null;
  const offset = tags.get(0x9011) || null;
  const tag = tags.has(0x9003) ? 'DateTimeOriginal' : tags.has(0x9004) ? 'DateTimeDigitized' : 'DateTime';
  return { day: parsed.day, takenAt: parsed.takenAt, offset, tag };
}

/**
 * 从文件名猜日期。只认明确的形态，宁可返回 null 也不猜。
 * 返回 { day, takenAt, source: 'filename' } 或 null。
 */
export function dateFromFileName(name) {
  const base = String(name ?? '').replace(/\.[^.\\/]+$/, '');
  if (!base) return null;

  const make = (y, mo, d, h, mi, s) => {
    if (!validDay(y, mo, d)) return null;
    const hh = h === undefined ? 0 : Number(h);
    const mm = mi === undefined ? 0 : Number(mi);
    const ss = s === undefined ? 0 : Number(s);
    if (hh > 23 || mm > 59 || ss > 60) return null;
    return {
      day: `${y}-${pad2(Number(mo))}-${pad2(Number(d))}`,
      takenAt: new Date(Number(y), Number(mo) - 1, Number(d), hh, mm, Math.min(59, ss)).getTime(),
      source: 'filename',
    };
  };

  // 1) IMG_20241002_153651 / VID_20241002_153651 / PXL_20241002_153651123
  let m = /(?:IMG|VID|PXL|DSC|GOPR|DJI|MVIMG|Screenshot|Screen)[-_ ]?(20\d{2})(\d{2})(\d{2})[-_ ]?(\d{2})(\d{2})(\d{2})/i.exec(base);
  if (m) {
    const r = make(m[1], m[2], m[3], m[4], m[5], m[6]);
    if (r) return r;
  }

  // 2) 2024-10-02 / 2024_10_02 / 2024.10.02（可带时间）
  m = /(20\d{2})[-_.](\d{1,2})[-_.](\d{1,2})(?:[ T_\-.](\d{1,2})[.:\-]?(\d{2})(?:[.:\-]?(\d{2}))?)?/.exec(base);
  if (m) {
    const r = make(m[1], m[2], m[3], m[4], m[5], m[6]);
    if (r) return r;
  }

  // 3) 纯 8 位：20241002（前后不能再接数字）
  m = /(?:^|[^0-9])(20\d{2})(\d{2})(\d{2})(?:[^0-9]|$)/.exec(base);
  if (m) {
    const r = make(m[1], m[2], m[3]);
    if (r) return r;
  }

  return null;
}

/**
 * 解析视频容器里的日期字符串：
 *  - `2024-10-02T10:00:00+0800` / `2024-10-02T02:00:00.000000Z` / `2024-10-02 10:00:00`
 * 带偏移的按字符串里的日期取「拍摄地当天」；Z 结尾按本机时区换算；无时区按本地时间。
 * 返回 { day, takenAt, source: 'container' } 或 null。
 */
export function parseCreationDate(text) {
  const s = String(text ?? '').trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (!m) return null;
  const [, y, mo, d, hh, mi, ss, tz] = m;
  if (!validDay(y, mo, d)) return null;
  const h = Number(hh);
  const min = Number(mi);
  const sec = Math.min(59, Number(ss));
  if (h > 23 || min > 59) return null;
  if (tz === 'Z') {
    const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), h, min, sec);
    const day = localDay(ms);
    return day ? { day, takenAt: ms, source: 'container' } : null;
  }
  if (tz) {
    const sign = tz[0] === '-' ? -1 : 1;
    const digits = tz.slice(1).replace(':', '');
    const offMin = Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4));
    const ms = Date.UTC(Number(y), Number(mo) - 1, Number(d), h, min, sec) - sign * offMin * 60000;
    return { day: `${y}-${mo}-${d}`, takenAt: ms, source: 'container' };
  }
  const ms = new Date(Number(y), Number(mo) - 1, Number(d), h, min, sec).getTime();
  return { day: `${y}-${mo}-${d}`, takenAt: ms, source: 'container' };
}

/** 文件名 + 8 位日期在路径里常见，导出给导入模块做统一兜底 */
export function dayFromFileMeta({ name, mtimeMs } = {}) {
  const byName = dateFromFileName(name);
  if (byName) return byName;
  const ms = Number(mtimeMs);
  if (!Number.isFinite(ms)) return null;
  const day = localDay(ms);
  return day ? { day, takenAt: ms, source: 'mtime' } : null;
}
