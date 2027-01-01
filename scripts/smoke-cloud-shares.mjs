/**
 * 本地版「我的分享 → 继续编辑」冒烟（2026-12-15 D-598）
 *
 *   node scripts/smoke-cloud-shares.mjs
 *
 * 全隔离：云端 multi 实例（默认 :4210）+ 本地 local 实例（默认 :4211），
 * DATA_DIR / MEDIA_ROOT 都指向临时目录，STARTER_DATA=0；不碰真实 data/、.dev-media/、.env.local。
 *
 * 覆盖：本地登录云端账号 → 本地直传旧分享（cards）→ 本地列出云端历史分享 →
 * 继续编辑取回勾选 / 标题 / 模式 / 封面 → 本地删除一张分享照片后 missing 正确且不带回删除的照片 →
 * 另存一份新分享生成新 id / 新链接，旧分享保持不动（旧链接媒体数不变）。
 */
import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLOUD_PORT = Number(process.env.SMOKE_CLOUD_SHARES_PORT || 4210);
const LOCAL_PORT = Number(process.env.SMOKE_CLOUD_SHARES_LOCAL_PORT || 4211);
const CLOUD = `http://127.0.0.1:${CLOUD_PORT}`;
const LOCAL = `http://127.0.0.1:${LOCAL_PORT}`;

let pass = 0;
let fail = 0;
const failures = [];
const check = (label, cond, extra = '') => {
  if (cond) pass++;
  else {
    fail++;
    failures.push(label + (extra ? `（${extra}）` : ''));
  }
  console.log(`  ${cond ? '✅' : '❌'} ${label}${extra ? '  ' + extra : ''}`);
};
const eq = (label, a, b) => {
  const x = JSON.stringify(a);
  const y = JSON.stringify(b);
  check(label, x === y, x === y ? '' : `实际=${x} 期望=${y}`);
};
const section = (t) => console.log(`\n── ${t} ──`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = mkdtempSync(join(tmpdir(), 'th-cloud-shares-'));
const cloudData = join(tmp, 'cloud-data');
const cloudMedia = join(tmp, 'cloud-media');
const localData = join(tmp, 'local-data');
const localMedia = join(tmp, 'local-media');
for (const d of [cloudData, cloudMedia, localData, localMedia]) mkdirSync(d, { recursive: true });
const logs = { cloud: join(tmp, 'cloud.log'), local: join(tmp, 'local.log') };
const children = [];
let logFds = [];

const readLogs = (name) => {
  try {
    return readFileSync(logs[name], 'utf8');
  } catch {
    return '';
  }
};

function startInstance(name, port, env) {
  const fd = openSync(logs[name], 'a');
  logFds.push(fd);
  const child = spawn(process.execPath, ['server/index.mjs'], {
    cwd: ROOT,
    env: {
      ...process.env,
      STARTER_DATA: '0',
      PORT: String(port),
      ...env,
    },
    stdio: ['ignore', fd, fd],
    windowsHide: true,
  });
  children.push(child);
  return child;
}

async function waitReady(base, label) {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(base + '/api/health');
      if (r.ok) return;
    } catch {
      /* not ready */
    }
    await sleep(200);
  }
  throw new Error(`${label} 没起来：\n` + readLogs(label).slice(-3000));
}

const req = async (base, path, { method = 'GET', body } = {}) => {
  const headers = body && !(body instanceof FormData) ? { 'content-type': 'application/json' } : undefined;
  const payload = body && !(body instanceof FormData) ? JSON.stringify(body) : body;
  const r = await fetch(base + path, { method, headers, body: payload });
  const text = await r.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: r.status, body: data };
};
const post = (base, path, body) => req(base, path, { method: 'POST', body });
const del = (base, path) => req(base, path, { method: 'DELETE' });

const ZJ = { province: '浙江省', city: '杭州市', county: '西湖区', province_code: '330000', city_code: '330100', county_code: '330106' };
const BJ = { province: '北京市', city: '北京市', county: '东城区', province_code: '110000', city_code: '110100', county_code: '110101' };
const SC = { province: '四川省', city: '成都市', county: '武侯区', province_code: '510000', city_code: '510100', county_code: '510107' };

const makeJpg = (r, g, b) =>
  sharp({ create: { width: 120, height: 90, channels: 3, background: { r, g, b } } })
    .jpeg({ quality: 80 })
    .toBuffer();

async function uploadPhoto(visitId, name, rgb) {
  const fd = new FormData();
  fd.append('files', new Blob([await makeJpg(...rgb)], { type: 'image/jpeg' }), name);
  return req(LOCAL, `/api/media/upload?visitId=${encodeURIComponent(visitId)}`, { method: 'POST', body: fd });
}

async function waitShareJob(jobId) {
  let last = null;
  for (let i = 0; i < 200; i++) {
    const r = await req(LOCAL, `/api/share/export/status/${jobId}`);
    last = r.body;
    if (last?.state && last.state !== 'running') return last;
    await sleep(200);
  }
  return last;
}

try {
  startInstance('cloud', CLOUD_PORT, {
    DATA_DIR: cloudData,
    MEDIA_ROOT: cloudMedia,
    MEDIA_ROOT_DEV: cloudMedia,
    AUTH_MODE: 'multi',
    ADMIN_USERNAME: 'editadm',
    ADMIN_PASSWORD: 'editpass123',
  });
  startInstance('local', LOCAL_PORT, {
    DATA_DIR: localData,
    MEDIA_ROOT: localMedia,
    MEDIA_ROOT_DEV: localMedia,
    AUTH_MODE: 'local',
  });
  await Promise.all([waitReady(CLOUD, 'cloud'), waitReady(LOCAL, 'local')]);

  section('1) 本地造数 + 登录云端账号');
  const p1 = await post(LOCAL, '/api/places', { name: '西湖', lng: 120.15, lat: 30.25, kind: 'visited', date: '2024-06-15', ...ZJ });
  const p2 = await post(LOCAL, '/api/places', { name: '故宫', lng: 116.397, lat: 39.916, kind: 'visited', date: '2024-10-01', ...BJ });
  const p3 = await post(LOCAL, '/api/places', { name: '成都', lng: 104.06, lat: 30.66, kind: 'visited', date: '2023-05-01', ...SC });
  check('本地建 3 个地点', p1.status === 200 && p2.status === 200 && p3.status === 200);
  const v1 = p1.body?.visits?.[0]?.id;
  const v2 = p2.body?.visits?.[0]?.id;
  const v3 = p3.body?.visits?.[0]?.id;
  const upIds = [];
  for (const [visit, name, rgb] of [
    [v1, 'a1.jpg', [20, 30, 40]],
    [v1, 'a2.jpg', [50, 60, 70]],
    [v2, 'b1.jpg', [80, 90, 100]],
    [v3, 'c1.jpg', [110, 120, 130]],
  ]) {
    const up = await uploadPhoto(visit, name, rgb);
    upIds.push(up.body?.added?.[0]?.id || '');
  }
  check('本地上传 4 张照片', upIds.every(Boolean), upIds);
  const [a1, a2, b1, c1] = upIds;

  const login = await post(LOCAL, '/api/cloud/login', {
    baseUrl: CLOUD,
    username: 'editadm',
    password: 'editpass123',
  });
  check('本地登录云端账号', login.status === 200 && login.body?.configured === true, login.body?.error || '');

  section('2) 本地直传旧分享（仅手牌 / cards）');
  const startOld = await post(LOCAL, '/api/share/export/start', {
    placeIds: [p1.body.id, p2.body.id],
    mediaIds: [a1, a2, b1],
    includeNotes: true,
    includeCompanions: true,
    title: '历史分享·旧',
    dir: '',
    cloud: true,
    coverMediaId: a1,
    displayName: '测试分享者',
    mode: 'cards',
    expiresIn: '24h',
  });
  check('启动旧分享任务', startOld.status === 200 && Boolean(startOld.body?.jobId), startOld.body?.error || '');
  const oldJob = await waitShareJob(startOld.body.jobId);
  eq('旧分享任务 done', oldJob?.state, 'done');
  check('旧分享得到 cloudId / cloudUrl', Boolean(oldJob?.cloudId) && String(oldJob?.cloudUrl || '').includes('/s/'), oldJob?.error || oldJob?.cloudUrl);
  const oldId = oldJob.cloudId;
  const oldToken = String(oldJob.cloudUrl || '').split('/s/')[1] || '';

  section('3) 本地列出云端历史分享');
  const list = await req(LOCAL, '/api/cloud/shares');
  eq('本地 /api/cloud/shares → 200', list.status, 200);
  const oldRow = (list.body?.items || []).find((x) => x.id === oldId);
  check('列表里有旧分享', Boolean(oldRow), list.body?.error || '');
  eq('旧分享标题 / 模式 / 媒体数', [oldRow?.title, oldRow?.mode, oldRow?.mediaCount], ['历史分享·旧', 'cards', 3]);
  check('旧分享封面可用', oldRow?.hasCover === true);
  const coverRes = await fetch(LOCAL + `/api/cloud/shares/${oldId}/cover`);
  const coverBuf = Buffer.from(await coverRes.arrayBuffer());
  check('本地代理封面 → 200 image', coverRes.status === 200 && /image\//.test(coverRes.headers.get('content-type') || '') && coverBuf.length > 0, coverRes.status);

  section('4) 继续编辑：带回勾选 / 标题 / 模式 / 封面');
  const edit = await req(LOCAL, `/api/cloud/shares/${oldId}/edit`);
  eq('本地 /edit → 200', edit.status, 200);
  eq('edit.title / edit.mode', [edit.body?.title, edit.body?.mode], ['历史分享·旧', 'cards']);
  eq('带出 3 张照片', [...(edit.body?.mediaIds || [])].sort(), [a1, a2, b1].sort());
  eq('带出 2 个地点', [...(edit.body?.placeIds || [])].sort(), [p1.body.id, p2.body.id].sort());
  eq('coverId = 旧封面', edit.body?.coverId, a1);
  eq('missingPhotos / missingPlaces = 0', [edit.body?.missingPhotos, edit.body?.missingPlaces], [0, 0]);

  section('5) 本地删除一张分享照片后，missing 正确、不带回已删照片');
  const delB1 = await del(LOCAL, `/api/media/${b1}`);
  eq('删除本地 b1 → 200', delB1.status, 200);
  const edit2 = await req(LOCAL, `/api/cloud/shares/${oldId}/edit`);
  eq('删除后 edit → 200', edit2.status, 200);
  eq('只带回 2 张照片', [...(edit2.body?.mediaIds || [])].sort(), [a1, a2].sort());
  eq('missingPhotos = 1', edit2.body?.missingPhotos, 1);
  eq('删光照片的普通地点不再被勾（只剩 p1）', [...(edit2.body?.placeIds || [])].sort(), [p1.body.id].sort());
  const oldRow2 = (await req(LOCAL, '/api/cloud/shares')).body?.items?.find((x) => x.id === oldId);
  eq('云端旧分享副本未被改动（仍 3 张）', oldRow2?.mediaCount, 3);

  section('6) 另存为新分享：新 id / 新链接，旧分享保持不动');
  const startNew = await post(LOCAL, '/api/share/export/start', {
    placeIds: [p1.body.id, p3.body.id],
    mediaIds: [a1, a2, c1],
    includeNotes: true,
    includeCompanions: true,
    title: '重新分享·新',
    dir: '',
    cloud: true,
    coverMediaId: a2,
    displayName: '测试分享者',
    mode: 'all',
    expiresIn: '24h',
  });
  const newJob = await waitShareJob(startNew.body?.jobId);
  eq('新分享任务 done', newJob?.state, 'done');
  check('新分享 id 不同于旧分享', Boolean(newJob?.cloudId) && newJob.cloudId !== oldId, { oldId, newId: newJob?.cloudId });
  check('新分享 token 不同于旧分享', String(newJob?.cloudUrl || '') !== `http://127.0.0.1:${CLOUD_PORT}/s/${oldToken}`, newJob?.cloudUrl);
  const afterList = await req(LOCAL, '/api/cloud/shares');
  const items = afterList.body?.items || [];
  eq('云端现在有 2 份分享', items.length, 2);
  check('旧分享仍在且标题 / 模式不变', items.some((x) => x.id === oldId && x.title === '历史分享·旧' && x.mode === 'cards'));
  check('旧分享状态仍有效 / 链接不变', items.some((x) => x.id === oldId && x.status === 'ok' && x.token === oldToken));
  check('新分享出现在列表（全部形态）', items.some((x) => x.id === newJob.cloudId && x.title === '重新分享·新' && x.mode === 'all'));
  const editNew = await req(LOCAL, `/api/cloud/shares/${newJob.cloudId}/edit`);
  eq('新分享继续编辑 → mode 保留 all', [editNew.status, editNew.body?.mode], [200, 'all']);
} catch (e) {
  console.error('\n💥', e?.stack || e);
  console.error('\ncloud.log 末尾：\n' + readLogs('cloud').slice(-2000));
  console.error('\nlocal.log 末尾：\n' + readLogs('local').slice(-3000));
  process.exitCode = 1;
} finally {
  for (const c of children) {
    try {
      c.kill();
    } catch {
      /* ignore */
    }
  }
  await sleep(400);
  for (const fd of logFds) {
    try {
      closeSync(fd);
    } catch {
      /* ignore */
    }
  }
  try {
    rmSync(tmp, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  console.log(`\n结果：${pass} PASS / ${fail} FAIL`);
  if (fail) {
    console.log('失败项：\n- ' + failures.join('\n- '));
    process.exitCode = 1;
  }
}
