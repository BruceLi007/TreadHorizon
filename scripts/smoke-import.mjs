/**
 * 2026-12-06 D-587：批量导入（照片 + 视频）后端回归
 *
 * 全隔离：临时 DATA_DIR + 临时 MEDIA_ROOT + 4197 端口独立实例；跑完删临时目录。
 * 覆盖：
 *  - 旧版文件夹扫描 / EXIF 拍摄日 / 视频容器时间 / 文件名 / 修改时间兜底 / 未知日期；
 *  - 内容查重（库内 + 批内）、大小预筛（不撞大小不算 hash）；
 *  - 新版浏览器拖入 upload 会话：multipart 上传 / 暂存目录 / 边写边 hash 去重 / 原文件名入库 / 暂存清理；
 *  - 缩略图 / 视频封面按需生成；
 *  - 分配入库（建地点/到访后）→ 文件复制、media 行、taken_at、照片墙可见、源文件不动；
 *  - 跨天分配拒绝、活动会话冲突、放弃导入清理、空文件夹报错、禁止选素材库目录。
 */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.SMOKE_IMPORT_PORT || 4197);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = join(ROOT, '.tmp', 'smoke-import');
const DATA = join(TMP, 'data');
const MEDIA = join(TMP, 'media');
const SRC = join(TMP, 'photos');
const FOLDER_SRC = join(TMP, 'folder-date');
const EMPTY = join(TMP, 'empty');
const UPLOAD_JPG = join(TMP, 'upload', 'upload-photo.jpg');
const LOG = join(TMP, 'server.log');

let pass = 0;
let fail = 0;
const failures = [];
function check(name, ok, detail) {
  if (ok) {
    pass += 1;
    console.log(`  ✓ ${name}`);
  } else {
    fail += 1;
    failures.push(name);
    console.log(`  ✗ ${name}${detail === undefined ? '' : `  [${JSON.stringify(detail)}]`}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function request(path, opts) {
  const r = await fetch(BASE + path, opts);
  const text = await r.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: r.status, body, headers: r.headers };
}

const postJson = (path, body) =>
  request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
  });

/** 模拟浏览器拖入后的单文件上传（multipart，一次一个文件） */
async function uploadImportFile(sessionId, filePath, fileName) {
  const fd = new FormData();
  fd.append('file', new Blob([readFileSync(filePath)], { type: 'image/jpeg' }), fileName);
  return request(
    `/api/import/upload?sessionId=${encodeURIComponent(sessionId)}&lastModified=${Date.now()}`,
    { method: 'POST', body: fd }
  );
}

async function waitHealth() {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await request('/api/health');
      if (r.body?.ok) return r.body;
    } catch {
      /* 还没起来 */
    }
    await sleep(200);
  }
  return null;
}

async function waitScan(sessionId) {
  let session = null;
  let items = [];
  for (let i = 0; i < 150; i++) {
    const r = await request(`/api/import/session/${sessionId}`);
    session = r.body?.session || null;
    items = r.body?.items || [];
    if (session && session.status !== 'scanning') return { session, items };
    await sleep(200);
  }
  return { session, items };
}

async function waitJob(jobId) {
  let job = null;
  for (let i = 0; i < 200; i++) {
    const r = await request(`/api/import/assign/${jobId}`);
    job = r.body?.job || null;
    if (job && job.state !== 'running') return job;
    await sleep(200);
  }
  return job;
}

async function makeFixtures() {
  mkdirSync(SRC, { recursive: true });
  mkdirSync(EMPTY, { recursive: true });

  const base = join(SRC, 'base.jpg');
  await sharp({ create: { width: 120, height: 80, channels: 3, background: '#336699' } })
    .jpeg()
    .toFile(base);
  // EXIF DateTimeOriginal → 2023-05-01
  await sharp(base)
    .withExif({ IFD2: { DateTimeOriginal: '2023:05:01 10:00:00', OffsetTimeOriginal: '+08:00' } })
    .jpeg()
    .toFile(join(SRC, 'a-2023-05-01.jpg'));
  // 同内容副本（批内查重）
  copyFileSync(join(SRC, 'a-2023-05-01.jpg'), join(SRC, 'a-copy.jpg'));

  // 文件名日期 → 2024-10-02
  await sharp({ create: { width: 100, height: 60, channels: 3, background: '#996633' } })
    .jpeg()
    .toFile(join(SRC, '2024-10-02_westlake.jpg'));

  // 修改时间兜底 → 2025-03-04
  const mtimeJpg = join(SRC, 'no-date.jpg');
  await sharp({ create: { width: 90, height: 50, channels: 3, background: '#669933' } })
    .jpeg()
    .toFile(mtimeJpg);
  const old = new Date('2025-03-04T08:00:00');
  utimesSync(mtimeJpg, old, old);

  // 未知日期：mtime 2101（超出 1900~2100 的合法范围）
  const unknown = join(SRC, 'unknown-date.jpg');
  await sharp({ create: { width: 80, height: 50, channels: 3, background: '#993366' } })
    .jpeg()
    .toFile(unknown);
  const epoch = new Date('2101-01-01T00:00:00Z');
  utimesSync(unknown, epoch, epoch);

  // 视频：容器时间 2026-08-09T20:00Z，但文件名是 2026-08-08 22:54（本地时间优先）
  const video = join(SRC, 'VID_20260808_225408.mp4');
  await new Promise((resolvePromise, reject) => {
    const ff = spawn(
      'ffmpeg',
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=blue:s=160x120:d=1',
        '-metadata',
        'creation_time=2026-08-09T20:00:00Z',
        '-pix_fmt',
        'yuv420p',
        video,
      ],
      { stdio: 'ignore', windowsHide: true }
    );
    ff.on('exit', (code) => (code === 0 ? resolvePromise() : reject(new Error('ffmpeg exit ' + code))));
    ff.on('error', reject);
  });

  writeFileSync(join(SRC, 'notes.txt'), 'not media');

  // 没有 EXIF、文件名也没有日期，但所在文件夹叫 2022-07-08_trip → 用文件夹名兜底
  const folder = join(FOLDER_SRC, '2022-07-08_trip');
  mkdirSync(folder, { recursive: true });
  const folderJpg = join(folder, 'PXL_0001.jpg');
  await sharp({ create: { width: 70, height: 40, channels: 3, background: '#336699' } })
    .jpeg()
    .toFile(folderJpg);
  const future2 = new Date('2101-01-01T00:00:00Z');
  utimesSync(folderJpg, future2, future2);

  // 拖入上传路径用：内容不与扫描用例重复，EXIF 日期 2023-06-01
  mkdirSync(dirname(UPLOAD_JPG), { recursive: true });
  await sharp({ create: { width: 110, height: 70, channels: 3, background: '#663399' } })
    .withExif({ IFD2: { DateTimeOriginal: '2023:06:01 09:30:00', OffsetTimeOriginal: '+08:00' } })
    .jpeg()
    .toFile(UPLOAD_JPG);
}

async function main() {
  rmSync(TMP, { recursive: true, force: true });
  mkdirSync(DATA, { recursive: true });
  mkdirSync(MEDIA, { recursive: true });
  // D-605：启动时清理旧版本留下的 .import 孤儿目录
  mkdirSync(join(MEDIA, '.import', 'orphan-old'), { recursive: true });
  writeFileSync(join(MEDIA, '.import', 'orphan-old', 'leftover.jpg'), 'orphan');
  await makeFixtures();

  const logFd = openSync(LOG, 'a');
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      STARTER_DATA: '0',
      PORT: String(PORT),
      DATA_DIR: DATA,
      MEDIA_ROOT: MEDIA,
      MEDIA_ROOT_DEV: MEDIA,
    },
    stdio: ['ignore', logFd, logFd],
    windowsHide: true,
  });
  const logs = () => {
    try {
      return readFileSync(LOG, 'utf8');
    } catch {
      return '';
    }
  };

  try {
    const health = await waitHealth();
    check('隔离实例在线', Boolean(health?.ok), logs().slice(-800));
    if (!health?.ok) throw new Error('server did not start');
    check('启动清掉 .import 孤儿目录', !existsSync(join(MEDIA, '.import', 'orphan-old')));
    check('孤儿目录清掉后空 .import 根也一并收掉', !existsSync(join(MEDIA, '.import')));

    // 1) 开始扫描
    const started = await postJson('/api/import/start', { dir: SRC });
    check('start 返回 200 + scanning', started.status === 200 && started.body?.session?.status === 'scanning', started.body);
    const sid = started.body?.session?.id;
    const first = await waitScan(sid);
    const session = first.session;
    const items = first.items;

    check('扫描完成 status=ready', session?.status === 'ready', session);
    check('扫描总数 = 7', session?.total === 7, session?.total);
    check('扫描全部处理', session?.scanned === 7, session?.scanned);
    check('批内同内容只留 1 张（duplicates=1）', session?.duplicates === 1, session?.duplicates);
    check('就绪数量 = 6', items.length === 6, items.map((x) => x.name));
    check('重复样例标记为本批次', session?.duplicateSamples?.[0]?.batch === true, session?.duplicateSamples);

    const byName = new Map(items.map((x) => [x.name, x]));
    check('EXIF 拍摄日 = 2023-05-01', byName.get('a-2023-05-01.jpg')?.day === '2023-05-01', byName.get('a-2023-05-01.jpg'));
    check('文件名日期 = 2024-10-02', byName.get('2024-10-02_westlake.jpg')?.day === '2024-10-02');
    check('修改时间兜底 = 2025-03-04', byName.get('no-date.jpg')?.day === '2025-03-04');
    check('未知日期 = null', byName.get('unknown-date.jpg')?.day === null);
    const video = byName.get('VID_20260808_225408.mp4');
    check('视频存在且 kind=video', video?.kind === 'video', video);
    check('视频优先用文件名里的本地日期', video?.day === '2026-08-08', video?.day);
    check('视频时长 ≈ 1s', Math.abs(Number(video?.duration) - 1) < 0.3, video?.duration);
    check('视频 mime / 封面 URL 存在', typeof video?.thumbUrl === 'string');

    // 2) 缩略图 / 封面按需生成
    const thumb = await fetch(BASE + byName.get('a-2023-05-01.jpg').thumbUrl);
    check('照片缩略图 200 + webp', thumb.status === 200 && thumb.headers.get('content-type') === 'image/webp');
    const vthumb = await fetch(BASE + video.thumbUrl);
    check('视频封面 200 + webp', vthumb.status === 200 && vthumb.headers.get('content-type') === 'image/webp');

    // 3) items=0 不返回列表
    const summaryOnly = await request(`/api/import/session/${sid}?items=0`);
    check(
      'items=0 只回会话摘要',
      summaryOnly.status === 200 && Array.isArray(summaryOnly.body?.items) && summaryOnly.body.items.length === 0
    );

    // 3b) 中断续做：服务重启会把 scanning / assigning 标成 interrupted；resume 应把已扫描项接回来
    const dbw = new DatabaseSync(join(DATA, 'travel.db'));
    dbw.prepare("UPDATE import_session SET status='interrupted' WHERE id=?").run(sid);
    dbw.close();
    const resumed = await postJson(`/api/import/session/${sid}/resume`, {});
    check(
      'interrupted 会话可 resume 回 ready',
      resumed.status === 200 && resumed.body?.session?.status === 'ready',
      resumed.body
    );

    // 4) 活动会话占用
    const conflict = await postJson('/api/import/start', { dir: SRC });
    check('已有会话再次 start → 409', conflict.status === 409 && conflict.body?.code === 'import_active', conflict.status);

    // 5) 禁止选择素材库 / 数据目录
    const forbidden = await postJson('/api/import/start', { dir: MEDIA });
    check('选素材库目录被拒', forbidden.status === 400, forbidden.body);

    // 6) 建地点 + 到访（走现有接口，和前端一致）
    const place = await postJson('/api/places', {
      name: '测试地点',
      lng: 120.15,
      lat: 30.28,
      province: '浙江省',
      city: '杭州市',
      county: '西湖区',
      kind: 'visited',
      date: '2023-05-01',
    });
    check('建地点成功', place.status === 200 && Boolean(place.body?.id));
    const visit = place.body?.visits?.find((v) => v.date === '2023-05-01');
    check('自动创建当天到访', Boolean(visit?.id));

    // 7) 跨天分配拒绝
    const crossDay = await postJson('/api/import/assign', {
      itemIds: [byName.get('a-2023-05-01.jpg').id, byName.get('2024-10-02_westlake.jpg').id],
      visitId: visit.id,
    });
    check('跨天分配被拒（400）', crossDay.status === 400, crossDay.body);

    // 8) 正常分配
    const assign = await postJson('/api/import/assign', {
      itemIds: [byName.get('a-2023-05-01.jpg').id],
      visitId: visit.id,
    });
    check('分配任务启动', assign.status === 200 && Boolean(assign.body?.job?.id));
    const job = await waitJob(assign.body?.job?.id);
    check('分配任务完成', job?.state === 'done' && job?.assigned === 1 && job?.failed === 0, job);

    const after = await request(`/api/import/session/${sid}`);
    check('分配后会话 remaining = 5', after.body?.session?.remaining === 5, after.body?.session?.remaining);
    check('分配后列表少 1 张', after.body?.items?.length === 5);

    const destDir = join(MEDIA, '浙江省', '杭州市', '西湖区', '2023-05-01_测试地点');
    check('素材按「省/市/区/日期_地点」落盘', existsSync(destDir), destDir);
    check('源文件仍在（只复制，不移动）', existsSync(join(SRC, 'a-2023-05-01.jpg')));

    const db = new DatabaseSync(join(DATA, 'travel.db'), { readOnly: true });
    const mediaRows = db.prepare('SELECT id, kind, rel_path, hash, bytes, taken_at, thumb FROM media').all();
    check('media 行 = 1', mediaRows.length === 1, mediaRows);
    const media = mediaRows[0];
    check('media.hash 已补算', typeof media?.hash === 'string' && media.hash.length === 16, media?.hash);
    check('media.taken_at 写入 EXIF 时间', Number(media?.taken_at) === 1682906400000, media?.taken_at);
    check('media.rel_path 含日期_地点', String(media?.rel_path || '').includes('2023-05-01_测试地点'), media?.rel_path);
    check('media.thumb 已从导入缓存搬过来', typeof media?.thumb === 'string' && media.thumb.endsWith('.webp'));
    db.close();

    const photos = await request(`/api/photos?place_id=${place.body.id}`);
    check('照片墙能看到入库照片', photos.body?.total === 1 && photos.body?.items?.[0]?.date === '2023-05-01', photos.body?.total);
    const mediaThumb = await fetch(`${BASE}/api/media/${media.id}/thumb`);
    check('入库后缩略图可读', mediaThumb.status === 200);

    // 9) 第二次导入：库内查重（a + a-copy 都命中）
    await postJson(`/api/import/session/${sid}/discard`, {});

    // 8b) 文件夹名兜底（EXIF / 文件名都没有日期，父文件夹叫 2022-07-08_trip）
    const folderStart = await postJson('/api/import/start', { dir: FOLDER_SRC });
    const folderScan = await waitScan(folderStart.body.session.id);
    check(
      '文件夹名兜底 = 2022-07-08',
      folderScan.items.length === 1 && folderScan.items[0].day === '2022-07-08',
      folderScan.items.map((x) => x.day)
    );
    check('文件夹兜底来源标记为 folder', folderScan.items[0]?.takenSource === 'folder', folderScan.items[0]?.takenSource);
    await postJson(`/api/import/session/${folderStart.body.session.id}/discard`, {});

    const started2 = await postJson('/api/import/start', { dir: SRC });
    check('第二次导入 start 200', started2.status === 200);
    const second = await waitScan(started2.body.session.id);
    check('第二次扫描 duplicates = 2', second.session?.duplicates === 2, second.session?.duplicates);
    check('第二次就绪 = 5', second.items.length === 5, second.items.length);
    check(
      '重复样例带「地点 · 日期」',
      second.session?.duplicateSamples?.some((x) => x.placeName === '测试地点' && x.visitDate === '2023-05-01'),
      second.session?.duplicateSamples
    );

    // 10) 未知日期项允许并入用户选定的到访（day=null）
    const unknownItem = second.items.find((x) => !x.day);
    check('未知日期项存在', Boolean(unknownItem));
    const place2 = await postJson('/api/places', {
      name: '未知日期地点',
      lng: 120.2,
      lat: 30.3,
      province: '浙江省',
      city: '杭州市',
      county: '西湖区',
      kind: 'visited',
      date: '2024-10-02',
    });
    const visit2 = place2.body?.visits?.find((v) => v.date === '2024-10-02');
    const assignUnknown = await postJson('/api/import/assign', {
      itemIds: [unknownItem.id],
      visitId: visit2.id,
    });
    const jobUnknown = await waitJob(assignUnknown.body?.job?.id);
    check('未知日期项可并入指定日期', jobUnknown?.state === 'done' && jobUnknown?.assigned === 1, jobUnknown);

    // 11) 失败保留：源文件被移走 → 该项留在列表里带 error，剩余数量不变
    const baseItem = second.items.find((x) => x.name === 'base.jpg');
    check('失败用例找到 base.jpg', Boolean(baseItem));
    const place3 = await postJson('/api/places', {
      name: '失败用例地点',
      lng: 120.3,
      lat: 30.4,
      province: '浙江省',
      city: '杭州市',
      county: '西湖区',
      kind: 'visited',
      date: baseItem.day,
    });
    const visit3 = place3.body?.visits?.find((v) => v.date === baseItem.day);
    unlinkSync(join(SRC, 'base.jpg'));
    const assignFail = await postJson('/api/import/assign', {
      itemIds: [baseItem.id],
      visitId: visit3.id,
    });
    const jobFail = await waitJob(assignFail.body?.job?.id);
    check('源文件缺失 → 入库任务失败而不是崩溃', jobFail?.state === 'done' && jobFail?.failed === 1, jobFail);
    const afterFail = await request(`/api/import/session/${started2.body.session.id}`);
    const failedItem = afterFail.body?.items?.find((x) => x.id === baseItem.id);
    check('失败项保留在列表并带 error', Boolean(failedItem?.error), failedItem);
    check('失败项仍计入剩余数量', afterFail.body?.session?.remaining === 4, afterFail.body?.session?.remaining);

    // 12) 放弃导入：删会话 + 缩略图缓存；原文件不动
    const discard = await postJson(`/api/import/session/${started2.body.session.id}/discard`, {});
    check('放弃导入返回 ok', discard.status === 200 && discard.body?.ok === true);
    const gone = await request(`/api/import/session/${started2.body.session.id}`);
    check('放弃后会话 404', gone.status === 404);
    check('放弃后源文件仍在', existsSync(join(SRC, 'VID_20260808_225408.mp4')));
    const active = await request('/api/import/active');
    check('放弃后没有活动会话', active.body?.session === null, active.body?.session);

    // 12) 空文件夹 → error
    const empty = await postJson('/api/import/start', { dir: EMPTY });
    const emptySession = (await waitScan(empty.body.session.id)).session;
    check('空文件夹 → status=error', emptySession?.status === 'error', emptySession?.status);
    check('空文件夹提示可读', typeof emptySession?.error === 'string' && emptySession.error.length > 0);
    await postJson(`/api/import/session/${empty.body.session.id}/discard`, {});

    // 13) 浏览器拖入 / 选择文件路径：建 upload 会话 → 暂存上传 → 去重 → 入库 → 暂存清理
    const upCreate = await postJson('/api/import/create', { name: '拖入测试' });
    check(
      'create 建 upload 会话',
      upCreate.status === 200 && upCreate.body?.session?.sourceKind === 'upload',
      upCreate.body?.session
    );
    const upSid = upCreate.body.session.id;
    const upStaging = join(MEDIA, '.import', upSid);
    const up1 = await uploadImportFile(upSid, UPLOAD_JPG, '拖入照片.jpg');
    check(
      '拖入照片上传成功（EXIF 日期）',
      up1.status === 200 && up1.body?.item?.day === '2023-06-01' && up1.body?.item?.name === '拖入照片.jpg',
      up1.body
    );
    check('上传文件落在 .import 暂存目录', existsSync(upStaging), upStaging);
    const up2 = await uploadImportFile(upSid, UPLOAD_JPG, '重复副本.jpg');
    check('同内容再次拖入 → skipped', up2.status === 200 && up2.body?.skipped === true, up2.body);
    check('上传去重计数 = 1', up2.body?.session?.duplicates === 1, up2.body?.session?.duplicates);
    const upSession = await request(`/api/import/session/${upSid}`);
    check('上传会话就绪 1 个', upSession.body?.session?.remaining === 1 && upSession.body?.items?.length === 1);

    const upPlace = await postJson('/api/places', {
      name: '拖入地点',
      lng: 120.35,
      lat: 30.45,
      province: '浙江省',
      city: '杭州市',
      county: '西湖区',
      kind: 'visited',
      date: '2023-06-01',
    });
    const upVisit = upPlace.body?.visits?.find((v) => v.date === '2023-06-01');
    const upAssign = await postJson('/api/import/assign', {
      itemIds: [up1.body.item.id],
      visitId: upVisit.id,
    });
    const upJob = await waitJob(upAssign.body?.job?.id);
    check('拖入照片入库成功', upJob?.state === 'done' && upJob?.assigned === 1, upJob);

    const db2 = new DatabaseSync(join(DATA, 'travel.db'), { readOnly: true });
    const upMedia = db2
      .prepare("SELECT rel_path, bytes FROM media WHERE rel_path LIKE '%拖入照片.jpg'")
      .all();
    db2.close();
    check(
      '入库保留原文件名（不是 UUID）',
      upMedia.length === 1 && String(upMedia[0].rel_path).endsWith('拖入照片.jpg'),
      upMedia
    );
    check('全部入库后暂存目录已清理', !existsSync(upStaging), upStaging);
    check('全部入库后 .import 空根也一并清理', !existsSync(join(MEDIA, '.import')));
    check('拖入会话状态 done', (await request(`/api/import/session/${upSid}`)).body?.session?.status === 'done');

    check('服务端日志无 EMFILE / unhandled', !/EMFILE|UnhandledPromiseRejection/i.test(logs()));
  } finally {
    try {
      child.kill();
    } catch {
      /* ignore */
    }
    await sleep(400);
    rmSync(TMP, { recursive: true, force: true });
  }

  console.log('');
  console.log(`RESULT: ${fail === 0 ? 'PASS' : 'FAIL'} · ${pass} 通过 / ${fail} 失败`);
  if (fail) console.log('失败项：\n' + failures.map((x) => '  - ' + x).join('\n'));
  process.exitCode = fail === 0 ? 0 : 1;
}

main().catch((e) => {
  console.error('SMOKE CRASH:', e);
  process.exitCode = 1;
});
