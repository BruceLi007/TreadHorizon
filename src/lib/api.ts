import { tr } from '../i18n';
import type {
  AccountSummary,
  Addr,
  AdminUserInfo,
  AuthMe,
  AuthSessionResult,
  AuthUser,
  BackgroundTasks,
  BackupDirInfo,
  BackupDirResult,
  BackupExportJobStatus,
  BackupExportStart,
  BackupInspectJobStatus,
  BackupInspectResult,
  BackupInspectStart,
  BackupRestoreJobStatus,
  BackupRestoreResult,
  BackupRestoreStart,
  BackupStatus,
  Companion,
  DuplicateScanResult,
  HomePoint,
  ImportAssignJob,
  ImportItem,
  ImportSession,
  ImportUploadResult,
  InviteInfo,
  MergeResult,
  PhotoWallData,
  PhotoWallQuery,
  Place,
  PlaceDetail,
  Poi,
  ProvinceLightData,
  CityLightData,
  PurgeTrashResult,
  QuotaOverview,
  QuotaRequestInfo,
  RestoreTrashResult,
  RevealResult,
  SecretStatus,
  StatsData,
  StatsQuery,
  TrashCount,
  TrashData,
  TrashDuplicatesResult,
  TrashJob,
  TrashJobStart,
  TrashSelection,
  UpdateCheckResult,
  UploadResult,
} from './types';

/** 同行人参数：多选时拼成逗号分隔（后端按 OR 匹配任意一人） */
const companionQs = (companion?: string | string[] | null) =>
  Array.isArray(companion) ? companion.join(',') : companion ?? '';

/** 把查询对象拼成 query string：跳过空值，数字转字符串 */
function qs(obj: Record<string, unknown>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null || v === '') continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

async function json<T = any>(r: Response): Promise<T> {
  if (!r.ok) {
    let msg = r.statusText;
    try {
      const b = await r.json();
      if (b?.error) msg = b.error;
    } catch {}
    throw new Error(msg);
  }
  return r.json() as Promise<T>;
}

export const api = {
  health: () =>
    fetch('/api/health').then((r) =>
      json<{
        ok: boolean;
        /** 账号模式（M6 P2-1，D-200）：local = 单机无账号 / multi = 云端多用户 */
        authMode: string;
        /** 以下字段在 multi 模式按角色分层（P2-4，D-205）：普通用户没有服务器路径 / ffmpeg / 全局数据 */
        hasTk?: boolean;
        mediaRoot?: string;
        dataDir?: string;
        version?: string;
        mode?: string;
        ffmpeg?: boolean;
        stats?: Record<string, number>;
        /** 仅管理员：所有账号合计的数据量 */
        globalStats?: Record<string, number>;
      }>(r)
    ),
  config: () =>
    fetch('/api/config').then((r) =>
      json<{
        tdtTk: string;
        home: HomePoint | null;
        maxUploadBytes: number;
        /** 2026-11-09 D-329：秘密基地初始密码（设置 → 安全 提示用；用户可自行修改） */
        starterSecretPassword?: string;
        /** 2026-11-10：设置 → 素材库 展示支持上传的格式（与后端上传白名单同源） */
        mediaFormats?: { photos: string[]; videos: string[] };
      }>(r)
    ),

  /**
   * 保存家的位置（M5.1）：一个独立坐标点，写 data/config.json.home。
   * 只有一个家；再次保存 = 覆盖。返回归一化后的点。
   */
  setHome: (lng: number, lat: number) =>
    fetch('/api/config/home', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lng, lat }),
    }).then((r) => json<{ ok: boolean; home: HomePoint }>(r)),

  /** 清除旧版「家坐标」（2026-11-04：家迁移为 place.home 地点后调用一次） */
  clearHome: () =>
    fetch('/api/config/home', { method: 'DELETE' }).then((r) =>
      json<{ ok: boolean; home: null }>(r)
    ),

  /**
   * 保存天地图 Key（M5）：只写本机 data/config.json，后端不回显 key。
   * 原生下载/地图加载仍走 GET /api/config（既有设计）。
   */
  setTdtKey: (key: string) =>
    fetch('/api/config/tdt-key', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key }),
    }).then((r) => json<{ ok: boolean; hasTk: boolean }>(r)),

  /** 素材库状态 */
  library: () =>
    fetch('/api/library').then((r) =>
      json<{
        root: string;
        /** 是否自定义过素材库路径（普通用户；未自定义时 root 为空串，不暴露服务器路径） */
        customized?: boolean;
        total: number;
        deleted: number;
        missing: number;
        thumbMissing: number;
        sample: string[];
      }>(r)
    ),

  /** 切换素材库根目录（multi = 只改自己账号的路径；local = 服务器默认路径；切换后服务端自动同步素材） */
  setLibraryRoot: (root: string) =>
    fetch('/api/library/root', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ root }),
    }).then((r) =>
      json<{
        ok?: boolean;
        root?: string;
        customized?: boolean;
        synced?: { files: number; moved: number; skipped: number; bytes: number; mode: string };
        error?: string;
      }>(r)
    ),

  /** 恢复默认素材库位置（multi：清掉自己的自定义路径，并把素材同步回默认位置） */
  resetLibraryRoot: () =>
    fetch('/api/library/root', { method: 'DELETE' }).then((r) =>
      json<{
        ok?: boolean;
        root?: string;
        customized?: boolean;
        synced?: { files: number; moved: number; skipped: number; bytes: number; mode: string };
        error?: string;
      }>(r)
    ),

  /** 在服务器所在机器上打开当前账号的素材库文件夹（资源管理器） */
  openLibraryFolder: () =>
    fetch('/api/library/reveal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    }).then((r) => json<{ ok?: boolean; error?: string }>(r)),

  /** 按文件名/大小/哈希把记录和磁盘文件重新对上 */
  relink: () =>
    fetch('/api/library/relink', { method: 'POST' }).then((r) =>
      json<{
        root: string;
        scanned: number;
        matched: number;
        byName: number;
        byHash: number;
        stillMissing: number;
        ms: number;
        error?: string;
      }>(r)
    ),

  /** 地名搜索（服务端代理，带限流与缓存） */
  search: (q: string) =>
    fetch(`/api/search?q=${encodeURIComponent(q)}`).then((r) =>
      json<{ results: Poi[]; error?: string }>(r)
    ),

  /** 坐标 → 省市区 */
  reverse: (lng: number, lat: number) =>
    fetch(`/api/reverse?lng=${lng}&lat=${lat}`).then((r) =>
      json<{ address: Addr | null; error?: string }>(r)
    ),

  /** 地点列表；companion 非空时只留有该同行人的到访的地点（F-BRW-06，多选=并集） */
  places: (companion?: string | string[] | null) =>
    fetch(`/api/places${qs({ companion: companionQs(companion) })}`).then((r) => json<Place[]>(r)),
  /** 本地搜索：地点名 或 到访笔记（F-BRW-02） */
  searchPlaces: (q: string) =>
    fetch(`/api/places?q=${encodeURIComponent(q)}`).then((r) => json<Place[]>(r)),
  place: (id: string) => fetch(`/api/places/${id}`).then((r) => json<PlaceDetail>(r)),

  // ── 2026-12-06 D-587：批量导入（照片 + 视频；仅本地安装版） ──
  /** 打开系统的「选择文件夹」对话框（服务端原生对话框）；取消返回 canceled:true */
  importPickDir: () =>
    fetch('/api/import/pick-dir', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).then((r) =>
      json<{ ok: boolean; canceled?: boolean; dir?: string; name?: string }>(r)
    ),
  /** 开始扫描一个文件夹（也可直接传路径，前端在原生对话框不可用时兜底） */
  importStart: (dir: string) =>
    fetch('/api/import/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dir }),
    }).then((r) => json<{ session: ImportSession }>(r)),
  /** 当前未完成的导入会话（用于「上次还有 N 张待整理」提醒） */
  importActive: () =>
    fetch('/api/import/active').then((r) => json<{ session: ImportSession | null }>(r)),
  /** 建一个「拖入 / 选择文件」导入会话（源文件先放服务端暂存） */
  importCreate: (name?: string) =>
    fetch('/api/import/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: name || '' }),
    }).then((r) => json<{ session: ImportSession }>(r)),
  /** 单文件上传到导入暂存（拖入 / 选择文件；逐文件进度与取消） */
  importUploadOne: (
    sessionId: string,
    file: File,
    onProgress?: (ratio: number) => void,
    registerAbort?: (abort: () => void) => void
  ) =>
    new Promise<ImportUploadResult>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const qs = new URLSearchParams({
        sessionId,
        lastModified: String(file.lastModified || 0),
      });
      xhr.open('POST', `/api/import/upload?${qs.toString()}`);
      xhr.upload.onprogress = (e) => {
        if (onProgress && e.lengthComputable && e.total > 0) {
          onProgress(Math.min(1, e.loaded / e.total));
        }
      };
      xhr.onload = () => {
        let body: any = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          /* 非 JSON 响应 */
        }
        if (xhr.status >= 200 && xhr.status < 300 && body) {
          resolve(body as ImportUploadResult);
          return;
        }
        const err: any = new Error(
          body?.error || tr('导入失败（HTTP {status}）', { status: xhr.status })
        );
        err.status = xhr.status;
        reject(err);
      };
      xhr.onerror = () => reject(new Error(tr('网络错误，导入失败')));
      xhr.onabort = () => {
        const err: any = new Error(tr('已取消'));
        err.aborted = true;
        reject(err);
      };
      const fd = new FormData();
      fd.append('file', file, file.name);
      registerAbort?.(() => xhr.abort());
      xhr.send(fd);
    }),
  importSession: (id: string, withItems = true) =>
    fetch(`/api/import/session/${encodeURIComponent(id)}${withItems ? '' : '?items=0'}`).then((r) =>
      json<{ session: ImportSession; items: ImportItem[] }>(r)
    ),
  importDiscard: (id: string) =>
    fetch(`/api/import/session/${encodeURIComponent(id)}/discard`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).then((r) => json<{ ok: boolean }>(r)),
  importResume: (id: string) =>
    fetch(`/api/import/session/${encodeURIComponent(id)}/resume`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).then((r) => json<{ session: ImportSession }>(r)),
  /** 把一批导入项入库到某次到访；返回后台任务，前端轮询进度 */
  importAssign: (itemIds: string[], visitId: string) =>
    fetch('/api/import/assign', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ itemIds, visitId }),
    }).then((r) => json<{ job: ImportAssignJob }>(r)),
  importAssignStatus: (jobId: string) =>
    fetch(`/api/import/assign/${encodeURIComponent(jobId)}`).then((r) =>
      json<{ job: ImportAssignJob }>(r)
    ),

  /** 时间轴过滤（F-BRW-03）；companion 与时间区间取交集（F-BRW-06，多选=并集） */
  mapVisits: (from: string, to: string, companion?: string | string[] | null) =>
    fetch(`/api/map/visits${qs({ from, to, companion: companionQs(companion) })}`).then((r) =>
      json<Place[]>(r)
    ),
  timeline: () =>
    fetch('/api/timeline').then((r) =>
      json<{
        first: string | null;
        last: string | null;
        buckets: { q: string; n: number }[];
        dates?: string[];
      }>(r)
    ),

  createPlace: (body: Record<string, unknown>) =>
    fetch('/api/places', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<PlaceDetail>(r)),

  updatePlace: (id: string, body: Record<string, unknown>) =>
    fetch(`/api/places/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<PlaceDetail>(r)),

  deletePlace: (id: string) =>
    fetch(`/api/places/${id}`, { method: 'DELETE' }).then((r) => json(r)),

  addVisit: (placeId: string, body: Record<string, unknown>) =>
    fetch(`/api/places/${placeId}/visits`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<PlaceDetail>(r)),

  /** 编辑到访（F-VST-03） */
  updateVisit: (id: string, body: Record<string, unknown>) =>
    fetch(`/api/visits/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<PlaceDetail>(r)),

  /** 删除到访（F-VST-04）：lastVisit 表示这是不剩最后一次 */
  deleteVisit: (id: string) =>
    fetch(`/api/visits/${id}`, { method: 'DELETE' }).then((r) =>
      json<{ ok: boolean; placeId: string; lastVisit: boolean }>(r)
    ),

  /**
   * 单文件上传（F-MED-10）：返回逐文件结果，支持进度回调和中止。
   * 一次只传一个文件，前端队列负责串行、进度、取消与失败重试。
   */
  uploadOne: (
    visitId: string,
    file: File,
    onProgress?: (ratio: number) => void,
    registerAbort?: (abort: () => void) => void
  ) =>
    new Promise<UploadResult>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/media/upload?visitId=${encodeURIComponent(visitId)}`);
      xhr.upload.onprogress = (e) => {
        if (onProgress && e.lengthComputable && e.total > 0) {
          onProgress(Math.min(1, e.loaded / e.total));
        }
      };
      xhr.onload = () => {
        let body: any = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          /* 非 JSON 响应 */
        }
        if (xhr.status >= 200 && xhr.status < 300 && body) {
          resolve(body as UploadResult);
          return;
        }
        const err: any = new Error(
          body?.error || tr('上传失败（HTTP {status}）', { status: xhr.status })
        );
        err.status = xhr.status;
        reject(err);
      };
      xhr.onerror = () => reject(new Error(tr('网络错误，上传失败')));
      xhr.onabort = () => {
        const err: any = new Error(tr('已取消'));
        err.aborted = true;
        reject(err);
      };
      const fd = new FormData();
      fd.append('files', file, file.name);
      registerAbort?.(() => xhr.abort());
      xhr.send(fd);
    }),

  deleteMedia: (id: string) =>
    fetch(`/api/media/${id}`, { method: 'DELETE' }).then((r) => json(r)),

  /** 2026-11-10 D-355（用户要求）：扫描同账号全库里的重复素材（同内容 hash，只读，不删除） */
  duplicateMedia: () =>
    fetch('/api/media/duplicates').then((r) => json<DuplicateScanResult>(r)),

  /** 把所选的重复副本软删进回收站（服务端保证每组至少保留 1 份） */
  trashDuplicateMedia: (ids: string[]) =>
    fetch('/api/media/duplicates/trash', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids }),
    }).then((r) => json<TrashDuplicatesResult>(r)),

  /** 打开本地文件夹（F-MED-09）：服务端调资源管理器，绝对路径不下发前端 */
  revealMedia: (id: string) =>
    fetch(`/api/media/${id}/reveal`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    }).then((r) => json<RevealResult>(r)),

  /** 合并重复地点（F-PLC-08）：省市不一致时返回 needConfirm，需 force 重试 */
  mergePlaces: async (fromId: string, intoId: string, force = false): Promise<MergeResult> => {
    const r = await fetch('/api/places/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fromId, intoId, force }),
    });
    let body: any = null;
    try {
      body = await r.json();
    } catch {
      /* ignore */
    }
    if (r.status === 409 && body?.needConfirm) {
      return { needConfirm: true, ...body };
    }
    if (!r.ok) throw new Error(body?.error || r.statusText);
    return { ok: true, place: body?.place as PlaceDetail };
  },

  /** 移动媒体到别的到访（F-MED-05） */
  updateMedia: (id: string, body: Record<string, unknown>) =>
    fetch(`/api/media/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json(r)),

  /** 回收站（F-SYS-07）：只含地点/到访；媒体物理删除不入回收站（D-34） */
  trash: () => fetch('/api/trash').then((r) => json<TrashData>(r)),

  /** 顶栏角标：数量口径与 /api/trash 一致 */
  trashCount: () => fetch('/api/trash/count').then((r) => json<TrashCount>(r)),

  /** 恢复单个/批量（地点会连同同一次删除的到访一起恢复） */
  restoreTrash: (items: TrashSelection[]) =>
    fetch('/api/trash/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items }),
    }).then((r) => json<RestoreTrashResult>(r)),

  /**
   * 彻底删除（不可恢复）：删数据库记录 + B 库原片 + 缩略图/预览/封面帧缓存，立即释放空间。
   * A 原件永远不动；前端负责确认框。
   */
  purgeTrash: (items: TrashSelection[]) =>
    fetch('/api/trash/purge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items, confirm: true }),
    }).then((r) => json<PurgeTrashResult>(r)),

  /**
   * 回收站后台任务（2026-11-12 D-400）：批量恢复 / 彻底删除可能跑几十秒，
   * 改成服务端任务后关掉设置 / 切页 / 刷新都不中断，重开可以接回进度与结果。
   */
  startTrashRestore: (items: TrashSelection[]) =>
    fetch('/api/trash/restore/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items }),
    }).then((r) => json<TrashJobStart>(r)),

  startTrashPurge: (items: TrashSelection[]) =>
    fetch('/api/trash/purge/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items, confirm: true }),
    }).then((r) => json<TrashJobStart>(r)),

  /** 当前账号最近的回收站任务（running 用于接回；done 可用于补发结果提示） */
  trashJobs: () => fetch('/api/trash/jobs').then((r) => json<TrashJob[]>(r)),

  trashJobStatus: (jobId: string) =>
    fetch(`/api/trash/jobs/${encodeURIComponent(jobId)}`).then((r) => json<TrashJob>(r)),

  thumbUrl: (id: string) => `/api/media/${id}/thumb`,
  previewUrl: (id: string) => `/api/media/${id}/preview`,
  origUrl: (id: string) => `/api/media/${id}/orig`,

  // ── M3：统计（F-STA / D-60） ──

  /** 统计（按筛选/粒度/分组）；默认全量，不跟随时间轴/随行筛选 */
  stats: (q: StatsQuery = {}) => fetch(`/api/stats${qs(q as Record<string, unknown>)}`).then((r) => json<StatsData>(r)),

  /** 省份点亮：全量口径（地图着色用，独立于统计面板筛选） */
  statsProvinces: () =>
    fetch('/api/stats/provinces').then((r) => json<ProvinceLightData>(r)),

  /** 城市点亮（2026-11-16 D-490）：统计模式热力图按地级市着色 */
  statsCities: () =>
    fetch('/api/stats/cities').then((r) => json<CityLightData>(r)),

  // ── M3：照片墙（F-BRW-04） ──

  photos: (q: PhotoWallQuery = {}) =>
    fetch(`/api/photos${qs(q as Record<string, unknown>)}`).then((r) => json<PhotoWallData>(r)),

  // ── M3：随行人员筛选（F-BRW-06） ──

  companions: () =>
    fetch('/api/companions').then((r) => json<{ items: Companion[] }>(r)),

  // ── M3：秘密基地（F-PLC-11） ──

  /** 是否已设置密码 + 秘密基地数量（只返回布尔，不下发哈希） */
  secretStatus: () => fetch('/api/secret/status').then((r) => json<SecretStatus>(r)),

  /** 设置 / 修改 / 清除秘密基地密码（修改需旧密码；reset:true = 设置页「重置密码」，不需要旧密码） */
  setSecretPassword: (body: { oldPassword?: string; newPassword: string; reset?: boolean }) =>
    fetch('/api/secret/password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<{ ok: boolean; configured: boolean }>(r)),

  /** 验证秘密基地密码（成功一次后当前会话解锁） */
  verifySecret: (password: string) =>
    fetch('/api/secret/verify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    }).then((r) => json<{ ok: boolean; configured?: boolean }>(r)),

  /**
   * 云端版秘密基地解锁（2026-11-09 D-332，多用户模式）：
   * 验证当前账号的登录密码（云端版不再使用单独的「秘密基地密码」）。
   */
  unlockSecretWithAccountPassword: (password: string) =>
    fetch('/api/secret/unlock', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    }).then((r) => json<{ ok: boolean }>(r)),

  // ── M6 P2-1：账号 / 会话 / 邀请码（2026-11-06，D-200） ──

  /** 当前模式 + 登录用户；启动时先调它，multi 且 user=null → 显示登录页 */
  authMe: () =>
    fetch('/api/auth/me', { cache: 'no-store' }).then((r) => json<AuthMe>(r)),

  /** 登录（成功后服务端下发 HttpOnly 会话 Cookie） */
  login: (username: string, password: string) =>
    fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username, password }),
    }).then((r) => json<AuthSessionResult>(r)),

  /**
   * 浏览样板展示（2026-11-09 D-335）：无需密码，服务端创建「只读会话」。
   * 成功后整页 reload 重新走启动流程；该会话只能看、不能改任何数据。
   */
  demoLogin: () =>
    fetch('/api/auth/demo', { method: 'POST' }).then((r) => json<AuthSessionResult>(r)),

  /** 邀请码注册（成功后直接登录） */
  register: (body: {
    inviteCode: string;
    username: string;
    password: string;
    displayName?: string;
  }) =>
    fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<AuthSessionResult>(r)),

  /** 登出（清 Cookie） */
  logout: () =>
    fetch('/api/auth/logout', { method: 'POST' }).then((r) => json<{ ok: boolean }>(r)),

  // ── 账号头像（2026-11-07 D-224，顶栏头像 + 名称）──

  /** 当前账号头像 URL（v = avatarUpdatedAt，用于破缓存）；没有头像时服务端 404 */
  avatarUrl: (v?: number) => `/api/account/avatar${v ? `?v=${v}` : ''}`,
  /** 云端账号头像的本地代理（2026-11-18 D-528；跨域 + 登录态，必须走本地服务） */
  cloudAvatarUrl: (v?: number) => `/api/cloud/avatar${v ? `?v=${v}` : ''}`,

  /** 上传 / 替换自己的头像（服务端统一转 128×128 webp，10MB 上限） */
  uploadAvatar: async (file: File) => {
    const fd = new FormData();
    fd.append('file', file, file.name);
    const r = await fetch('/api/account/avatar', { method: 'POST', body: fd });
    return json<{ ok: boolean; avatarUpdatedAt: number }>(r);
  },

  /** 修改自己的显示名（2026-11-07 D-224：顶栏头像旁的名称；1~40 字） */
  updateProfile: (displayName: string) =>
    fetch('/api/account/profile', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName }),
    }).then((r) => json<{ ok: boolean; user: AuthUser }>(r)),

  /** 修改自己的密码（需要旧密码） */
  changePassword: (oldPassword: string, newPassword: string) =>
    fetch('/api/auth/password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ oldPassword, newPassword }),
    }).then((r) => json<{ ok: boolean }>(r)),

  /** 管理员：邀请码列表 */
  adminInvites: () =>
    fetch('/api/admin/invites').then((r) => json<{ items: InviteInfo[] }>(r)),

  /** 管理员：生成一次性邀请码（明文 code 只返回这一次） */
  adminCreateInvite: (body: { days?: number; note?: string } = {}) =>
    fetch('/api/admin/invites', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<{ invite: InviteInfo; code: string }>(r)),

  /** 管理员：作废未使用的邀请码 */
  adminRevokeInvite: (id: string) =>
    fetch(`/api/admin/invites/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) =>
      json<{ ok: boolean }>(r)
    ),

  // ── M6 P2-3：账号用量 / 用户管理 / 用户数据导出（2026-11-06，D-204）──

  /** 当前账号 + 配额 + 用量（D-310 起云端 multi 按配额拦截上传，可申请扩容） */
  accountSummary: () => fetch('/api/account/summary').then((r) => json<AccountSummary>(r)),

  /** 我的配额 + 扩容申请记录（D-310；设置 → 账号的「申请扩容」板块） */
  quotaOverview: () => fetch('/api/account/quota-requests').then((r) => json<QuotaOverview>(r)),

  /** 提交扩容申请：requestedBytes = 希望调整到的配额（字节） */
  submitQuotaRequest: (requestedBytes: number, reason = '') =>
    fetch('/api/account/quota-requests', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requestedBytes, reason }),
    }).then((r) => json<{ ok: boolean; request: QuotaRequestInfo }>(r)),

  /** 取消自己的待审批扩容申请 */
  cancelQuotaRequest: (id: string) =>
    fetch(`/api/account/quota-requests/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) =>
      json<{ ok: boolean }>(r)
    ),

  /** 管理员：扩容申请列表（默认只看 pending） */
  adminQuotaRequests: (status: 'pending' | 'all' = 'pending') =>
    fetch(`/api/admin/quota-requests?status=${encodeURIComponent(status)}`).then((r) =>
      json<{ items: QuotaRequestInfo[] }>(r)
    ),

  /** 管理员：批准（可选 quotaBytes，不传按申请值）/ 拒绝扩容申请 */
  adminDecideQuotaRequest: (
    id: string,
    body: { action: 'approve' | 'reject'; quotaBytes?: number; note?: string }
  ) =>
    fetch(`/api/admin/quota-requests/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<{ ok: boolean; request: QuotaRequestInfo; quotaBytes?: number }>(r)),

  /** 管理员：账号列表（含状态 / 配额 / 用量 / 最近登录） */
  adminUsers: () => fetch('/api/admin/users').then((r) => json<{ items: AdminUserInfo[] }>(r)),

  /** 管理员：改显示名 / 禁用启用 / 调整配额（quotaBytes=0 表示用服务端默认，D-310 起默认 1 GiB） */
  adminUpdateUser: (
    id: string,
    patch: { displayName?: string; status?: 'active' | 'disabled'; quotaBytes?: number }
  ) =>
    fetch(`/api/admin/users/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    }).then((r) => json<{ ok: boolean; user: AdminUserInfo }>(r)),

  /** 管理员：重置某个账号的登录密码（不需要旧密码） */
  adminResetPassword: (id: string, newPassword: string) =>
    fetch(`/api/admin/users/${encodeURIComponent(id)}/password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ newPassword }),
    }).then((r) => json<{ ok: boolean }>(r)),

  /**
   * 下载我的数据到本地（2026-11-11 D-369：云端普通用户取消备份 / 恢复，只保留导出 / 下载）：
   * zip 下载地址（GET 带 Cookie，直接给 <a href> 用）；thumbs 默认包含，media 需显式勾选。
   */
  userExportUrl: (opts: { thumbs?: boolean; media?: boolean } = {}) => {
    const p = new URLSearchParams();
    p.set('thumbs', opts.thumbs === false ? '0' : '1');
    p.set('media', opts.media ? '1' : '0');
    return `/api/account/export?${p.toString()}`;
  },

  // ── M4：备份 / 恢复 / 提醒（F-SYS-03/04/05） ──

  /** 备份状态与提醒（F-SYS-05 + v2）：上次备份 / 阈值 / 稍后 / 数据量 / 素材体积预估 */
  backupStatus: () => fetch('/api/backup/status').then((r) => json<BackupStatus>(r)),

  /**
   * 两阶段导出（F-SYS-03 v2）：先 start 拿 jobId/预估，再按 500ms 轮询 exportStatus。
   * 2026-11-11 用户拍板：本地模式打包完成后 zip 直接保存到「备份目录」，
   * 前端不再触发浏览器下载（只显示 savedPath / savedName 并提供「打开备份目录」）。
   */
  startBackupExport: (body: { includeThumbs: boolean; includeMedia: boolean }) =>
    fetch('/api/backup/export/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<BackupExportStart>(r)),

  /**
   * 导出任务进度（两阶段导出）：state=building/done/error/canceled。
   * 2026-11-11 用户拍板：本地模式 done 时 savedPath / savedName **一定有值**（zip 已在备份目录），
   * 失败则 state=error（savedPath 为空，saveError 带原因）；multi 模式保持旧浏览器下载行为。
   */
  exportStatus: (jobId: string) =>
    fetch(`/api/backup/export/status/${encodeURIComponent(jobId)}`).then((r) =>
      json<BackupExportJobStatus>(r)
    ),

  /** 取消 building 中的导出 / 清理 done 的临时 zip */
  cancelBackupExport: (jobId: string) =>
    fetch(`/api/backup/export/${encodeURIComponent(jobId)}`, { method: 'DELETE' }).then((r) =>
      json<{ ok: boolean }>(r)
    ),

  /**
   * 原生下载 URL（保留但 2026-11-11 起**前端不再调用**）：本地导出只落「备份目录」，
   * 云端（multi）也不再提供应用内备份入口；服务端 download 接口仍可用（兼容 smoke / 运维脚本）。
   */
  backupDownloadUrl: (jobId: string) =>
    `/api/backup/export/download/${encodeURIComponent(jobId)}`,

  /** 校验备份包（F-SYS-04）：multipart 字段名 file，返回 token + 摘要（token 10 分钟内有效） */
  inspectBackup: (file: File) => {
    const fd = new FormData();
    fd.append('file', file, file.name);
    return fetch('/api/backup/inspect', { method: 'POST', body: fd }).then((r) =>
      json<BackupInspectResult>(r)
    );
  },

  /**
   * 备份包检查后台任务（2026-11-12 D-401）：
   * start 建任务 → uploadBackupInspect 上传（XHR 进度）→ inspectJobStatus 轮询校验结果。
   * 上传完成后服务端继续校验，关设置 / 切页 / 刷新都不丢结果；重开设置可从 backgroundTasks 接回。
   */
  startBackupInspect: () =>
    fetch('/api/backup/inspect/start', { method: 'POST' }).then((r) => json<BackupInspectStart>(r)),

  uploadBackupInspect: (
    jobId: string,
    file: File,
    onProgress?: (ratio: number) => void,
    registerAbort?: (abort: () => void) => void
  ) =>
    new Promise<{ jobId: string; state: string; bytes: number }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/backup/inspect/upload/${encodeURIComponent(jobId)}`);
      xhr.upload.onprogress = (e) => {
        if (onProgress && e.lengthComputable && e.total > 0) {
          onProgress(Math.min(1, e.loaded / e.total));
        }
      };
      xhr.onload = () => {
        let body: any = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          /* 非 JSON 响应 */
        }
        if (xhr.status >= 200 && xhr.status < 300 && body) {
          resolve(body);
          return;
        }
        const err: any = new Error(body?.error || tr('上传失败（HTTP {status}）', { status: xhr.status }));
        err.status = xhr.status;
        reject(err);
      };
      xhr.onerror = () => reject(new Error(tr('网络错误，上传失败')));
      xhr.onabort = () => {
        const err: any = new Error(tr('已取消'));
        err.aborted = true;
        reject(err);
      };
      const fd = new FormData();
      fd.append('file', file, file.name);
      registerAbort?.(() => xhr.abort());
      xhr.send(fd);
    }),

  inspectJobStatus: (jobId: string) =>
    fetch(`/api/backup/inspect/status/${encodeURIComponent(jobId)}`).then((r) =>
      json<BackupInspectJobStatus>(r)
    ),

  /**
   * 从备份恢复（F-SYS-04）：后端行级事务替换。
   * 失败 500 时数据已回滚，err.rolledBack = true 表示「当前数据未被修改」。
   */
  restoreBackup: async (token: string): Promise<BackupRestoreResult> => {
    const r = await fetch('/api/backup/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token, confirm: true }),
    });
    let body: any = null;
    try {
      body = await r.json();
    } catch {
      /* 非 JSON 响应 */
    }
    if (!r.ok) {
      const err: any = new Error(
        body?.error || tr('恢复失败（HTTP {status}）', { status: r.status })
      );
      err.status = r.status;
      err.rolledBack = body?.rolledBack === true;
      throw err;
    }
    return body as BackupRestoreResult;
  },

  /** 稍后提醒（F-SYS-05）：默认 1 天（24 小时），返回最新 status */
  snoozeBackup: (days = 1) =>
    fetch('/api/backup/snooze', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ days }),
    }).then((r) => json<BackupStatus>(r)),

  // ── 2026-11-11 D-364：备份目录（仅本地安装版）──

  /** 当前备份目录 + 默认目录 + 平台 */
  backupDir: () => fetch('/api/backup/dir').then((r) => json<BackupDirInfo>(r)),

  /** 手动设置备份目录（原生选择框不可用时的兜底） */
  setBackupDirPath: (path: string) =>
    fetch('/api/backup/dir', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path }),
    }).then((r) => json<BackupDirResult>(r)),

  /** 弹出系统「选择文件夹」对话框并切换（用户取消时 canceled=true） */
  pickBackupDir: () => fetch('/api/backup/dir/pick', { method: 'POST' }).then((r) => json<BackupDirResult>(r)),

  /** 在系统文件管理器里打开备份目录 */
  openBackupDir: () => fetch('/api/backup/dir/open', { method: 'POST' }).then((r) => json<{ ok: boolean; dir: string }>(r)),

  // ── 2026-11-11 D-365：后台任务（关掉设置 / 刷新页面不中断，重开可继续看）──

  /** 当前 + 最近的后台任务（导出 / 恢复） */
  backgroundTasks: () => fetch('/api/background-tasks').then((r) => json<BackgroundTasks>(r)),

  /** 启动后台恢复任务（服务端继续跑；客户端只轮询 status） */
  startBackupRestore: (token: string) =>
    fetch('/api/backup/restore/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token }),
    }).then((r) => json<BackupRestoreStart>(r)),

  /** 后台恢复任务状态 */
  restoreJobStatus: (jobId: string) =>
    fetch(`/api/backup/restore/status/${encodeURIComponent(jobId)}`).then((r) =>
      json<BackupRestoreJobStatus>(r)
    ),

  /** 修改提醒阈值（F-SYS-05）：只允许 {7,14,30,60,90}，返回最新 status */
  updateBackupSettings: (reminderDays: number) =>
    fetch('/api/backup/settings', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reminderDays }),
    }).then((r) => json<BackupStatus>(r)),

  /** 本地模式：检查 GitHub 上是否有新版本（2026-11-08 D-319；云端不需要，服务器更新后刷新即新版） */
  checkUpdate: (force = false) =>
    fetch(`/api/update/check${force ? '?force=1' : ''}`).then((r) => json<UpdateCheckResult>(r)),

  // ── 2026-11-14 D-416：本地分享包导出（P4）──

  /** 弹出系统「选择文件夹」对话框（仅本地安装版；取消返回 canceled=true） */
  pickShareDir: () =>
    fetch('/api/share/export/pick-dir', { method: 'POST' }).then((r) =>
      json<{ ok: boolean; canceled?: boolean; dir?: string }>(r)
    ),

  /** 启动分享包导出（后台任务；返回 jobId） */
  startShareExport: (body: ShareExportStartInput) =>
    fetch('/api/share/export/start', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => json<{ jobId: string; total: number }>(r)),

  /** 分享导出进度（running → done / error / canceled） */
  shareExportStatus: (jobId: string) =>
    fetch(`/api/share/export/status/${encodeURIComponent(jobId)}`).then((r) =>
      json<ShareExportStatus>(r)
    ),

  /** 取消分享导出 */
  cancelShareExport: (jobId: string) =>
    fetch(`/api/share/export/cancel/${encodeURIComponent(jobId)}`, { method: 'POST' }).then((r) =>
      json<{ ok: boolean }>(r)
    ),

  /** 在资源管理器里打开分享包所在目录 */
  revealShareDir: (dir: string) =>
    fetch('/api/share/export/reveal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dir }),
    }).then((r) => json<{ ok: boolean; dir: string }>(r)),

  // ── 2026-11-14 D-416：云端「我的分享」（P5）──

  /**
   * 上传分享包（multipart：file / expiresIn / password / title）。
   *
   * 2026-11-15 D-438：改用 XHR —— ① 能拿到上传进度（fetch 没有 upload progress）；
   * ② 由 App 层调用、不依赖弹窗生命周期，所以关掉分享弹窗 / 切到设置都不会中断。
   */
  importShareWithProgress: (
    file: File,
    fields: { expiresIn: string; expiresHours?: number; password?: string; title?: string },
    opts: { onProgress?: (pct: number) => void; signal?: AbortSignal } = {}
  ) =>
    new Promise<{ id: string; token: string; url: string; expiresAt: number | null; counts: ShareCounts }>(
      (resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/shares/import');
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable && e.total > 0) {
            // 传到 100% 之后服务端还要校验/落库，先在 99 停一下，等响应回来再置 100
            opts.onProgress?.(Math.min(99, Math.max(1, Math.round((e.loaded / e.total) * 100))));
          }
        };
        xhr.onload = () => {
          let body: any = null;
          try {
            body = JSON.parse(xhr.responseText);
          } catch {
            body = null;
          }
          if (xhr.status >= 200 && xhr.status < 300 && body) {
            opts.onProgress?.(100);
            resolve(body);
          } else {
            reject(new Error(body?.error || `上传失败（HTTP ${xhr.status}）`));
          }
        };
        xhr.onerror = () => reject(new Error('网络错误，分享包上传中断'));
        xhr.onabort = () => reject(Object.assign(new Error('已取消上传'), { name: 'AbortError' }));
        if (opts.signal) {
          if (opts.signal.aborted) {
            xhr.abort();
            return;
          }
          opts.signal.addEventListener('abort', () => xhr.abort(), { once: true });
        }
        const fd = new FormData();
        fd.append('file', file, file.name);
        fd.append('expiresIn', fields.expiresIn);
        if (fields.expiresIn === 'custom' && fields.expiresHours) {
          fd.append('expiresHours', String(fields.expiresHours));
        }
        if (fields.password) fd.append('password', fields.password);
        // 标题总是带上（可能为空）：服务端看到这个字段就以它为准，否则回退到包内 manifest.title
        fd.append('title', fields.title ?? '');
        xhr.send(fd);
      }
    ),

  /** 我的分享列表 */
  myShares: () => fetch('/api/shares').then((r) => json<{ items: MyShareRow[] }>(r)),

  /* ───────── 2026-12-15 D-598：本地版「设置 → 我的分享」（云端历史分享）───────── */

  /** 本地版读取云端「我的分享」列表（本地服务用存着的云端会话转发） */
  cloudShares: () =>
    fetch('/api/cloud/shares', { cache: 'no-store' }).then((r) =>
      json<{ items: MyShareRow[] }>(r)
    ),

  /** 本地版继续编辑：取云端旧分享 manifest，映射成本地可用的勾选 */
  cloudShareEdit: (id: string) =>
    fetch(`/api/cloud/shares/${encodeURIComponent(id)}/edit`, { cache: 'no-store' }).then((r) =>
      json<CloudShareEdit>(r)
    ),

  /** 本地版历史分享列表的封面（经本地服务代理云端账号封面接口） */
  cloudShareCoverUrl: (id: string, v?: number | null) =>
    `/api/cloud/shares/${encodeURIComponent(id)}/cover${v ? `?v=${v}` : ''}`,

  /** 分享回收站列表（2026-11-18 D-524） */
  sharesTrash: () =>
    fetch('/api/shares?trash=1').then((r) => json<{ items: MyShareRow[] }>(r)),

  /** 撤销一份分享（只下线，媒体保留；可重新上线） */
  revokeShare: (id: string) =>
    fetch(`/api/shares/${encodeURIComponent(id)}/revoke`, { method: 'POST' }).then((r) =>
      json<{ ok: boolean; id: string; status: string }>(r)
    ),

  /** 重新上线（撤销 / 过期未删的分享） */
  onlineShare: (id: string) =>
    fetch(`/api/shares/${encodeURIComponent(id)}/online`, { method: 'POST' }).then((r) =>
      json<{ ok: boolean; id: string; status: string }>(r)
    ),

  /** 删除 = 移进分享回收站（可恢复） */
  trashShare: (id: string) =>
    fetch(`/api/shares/${encodeURIComponent(id)}`, { method: 'DELETE' }).then((r) =>
      json<{ ok: boolean; id: string; trashed: boolean }>(r)
    ),

  /** 从回收站恢复（恢复成「已撤销」，要上线再调 onlineShare） */
  restoreShare: (id: string) =>
    fetch(`/api/shares/${encodeURIComponent(id)}/restore`, { method: 'POST' }).then((r) =>
      json<{ ok: boolean; id: string; status: string }>(r)
    ),

  /** 彻底删除（不可恢复，释放空间） */
  purgeShare: (id: string) =>
    fetch(`/api/shares/${encodeURIComponent(id)}/purge`, { method: 'DELETE' }).then((r) =>
      json<{ ok: boolean; id: string; purged: boolean }>(r)
    ),

  /** 设置 / 清空分享访问密码（空串 = 公开） */
  setSharePassword: (id: string, password: string) =>
    fetch(`/api/shares/${encodeURIComponent(id)}/password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    }).then((r) => json<{ ok: boolean; hasPassword: boolean }>(r)),

  /**
   * 修改分享有效期（2026-12-02 D-576）：口径与导入一致，从「现在」起算。
   * `expiresIn` = 1h / 24h / 7d / forever / custom（custom 时带 expiresHours，1–8760）。
   * 已过期但没删的分享改到未来会立刻恢复可用；已撤销的仍保持 revoked。
   */
  setShareExpiry: (id: string, fields: { expiresIn: string; expiresHours?: number }) =>
    fetch(`/api/shares/${encodeURIComponent(id)}/expires`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(fields),
    }).then((r) =>
      json<{ ok: boolean; id: string; expiresAt: number | null; status: string }>(r)
    ),

  /** 账号看自己分享的封面（带登录态，密码分享也能看） */
  shareCoverUrl: (id: string, v?: number | null) =>
    `/api/shares/${encodeURIComponent(id)}/cover${v ? `?v=${v}` : ''}`,

  /** 主页快照元信息（云端「我的分享」里显示一行；不存在返回 {exists:false}） */
  snapshotInfo: () =>
    fetch('/api/snapshot', { cache: 'no-store' }).then((r) =>
      json<{
        exists: boolean;
        syncedAt?: number | null;
        bytes?: number;
        places?: number;
        visits?: number;
        photos?: number;
        appVersion?: string;
      }>(r)
    ),

  /* ───────── 2026-11-18 D-523/D-525：本地客户端 ↔ 云端账号 ───────── */

  cloudStatus: () => fetch('/api/cloud/status', { cache: 'no-store' }).then((r) => json<CloudStatus>(r)),

  cloudLogin: (baseUrl: string, username: string, password: string) =>
    fetch('/api/cloud/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ baseUrl, username, password }),
    }).then((r) => json<CloudStatus>(r)),

  cloudLogout: () =>
    fetch('/api/cloud/logout', { method: 'POST' }).then((r) => json<{ ok: boolean }>(r)),

  cloudSyncStart: (displayName?: string) =>
    fetch('/api/cloud/sync', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ displayName: displayName || '' }),
    }).then((r) => json<{ jobId: string }>(r)),

  cloudSyncStatus: (jobId: string) =>
    fetch(`/api/cloud/sync/${encodeURIComponent(jobId)}`).then((r) => json<CloudSyncJob>(r)),

  cloudSyncCancel: (jobId: string) =>
    fetch(`/api/cloud/sync/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }).then((r) =>
      json<{ ok: boolean }>(r)
    ),

  /** 分享用量 + 统计汇总 */
  shareUsage: () =>
    fetch('/api/shares/usage').then((r) =>
      json<{
        sharesBytes: number;
        shareCount: number;
        quotaBytes: number;
        mediaBytes: number;
        views: number;
        visitors: number;
      }>(r)
    ),
};

export interface ShareCounts {
  places: number;
  visits: number;
  photos: number;
}

export interface MyShareRow {
  id: string;
  token: string;
  title: string;
  url: string;
  createdAt: number;
  expiresAt: number | null;
  revokedAt: number | null;
  /** 2026-11-18 D-524：非空 = 已删进回收站 */
  deletedAt?: number | null;
  status: 'ok' | 'revoked' | 'expired' | 'missing' | 'deleted';
  hasSecret: boolean;
  hasPassword: boolean;
  /** 有没有封面（取图走 shareCoverUrl(id)） */
  hasCover?: boolean;
  /** 2026-12-08：分享展示形式 site / cards / static；2027-01-01 D-602 起多 all（一份数据三种视图） */
  mode?: 'site' | 'cards' | 'static' | 'all';
  bytes: number;
  itemCount: number;
  mediaCount: number;
  viewCount: number;
  visitorCount: number;
  lastViewAt: number | null;
}

/** 2026-12-15 D-598：本地版「我的分享 → 继续编辑」从云端旧分享映射回的本地勾选 */
export interface CloudShareEdit {
  id: string;
  title: string;
  mode: 'site' | 'cards' | 'static' | 'all';
  status: string;
  /** 旧分享的封面照片；本地已不存在时为 null */
  coverId: string | null;
  /** 本地仍存在的地点 / 照片 id（可直接进分享选择态） */
  placeIds: string[];
  mediaIds: string[];
  /** 旧分享里本地已不存在的数量（提示用） */
  missingPhotos: number;
  missingPlaces: number;
}

/** 本地客户端看云端账号的状态（2026-11-18 D-523） */
export interface CloudStatus {
  configured: boolean;
  baseUrl?: string;
  /** avatarUpdatedAt 来自云端 /api/auth/me（0 = 没设头像，用显示名首字母） */
  user?: { username: string; displayName: string; avatarUpdatedAt?: number } | null;
  lastSync?: { at: number; places: number; visits: number; photos: number; bytes: number } | null;
  fingerprint?: { places: number; visits: number; photos: number; maxUpdated: number };
  reachable?: boolean;
  usage?: {
    sharesBytes: number;
    shareCount: number;
    quotaBytes: number;
    mediaBytes: number;
    views: number;
    visitors: number;
  } | null;
  relogin?: boolean;
  error?: string;
}

/** 本地同步任务状态（2026-11-18 D-525；2026-11-19 D-541 加上传字节进度 / 复用标记） */
export interface CloudSyncJob {
  jobId: string;
  state: 'running' | 'done' | 'error' | 'canceled';
  phase: 'pack' | 'zip' | 'upload';
  total: number;
  done: number;
  /** 打包产物 zip 的字节数 */
  bytes: number;
  /** 已上传字节（上传阶段用；D-541） */
  uploaded?: number;
  /** 是否复用了上次失败留下的打包结果（D-541） */
  reused?: boolean;
  /** 2026-11-20 D-544：写 zip 阶段的字节进度 / 本次写回的 1600 预览缓存条数 */
  zipDone?: number;
  zipTotal?: number;
  cached?: number;
  /** D-547：本次直接命中已有缓存的张数（实时累加） */
  cacheHits?: number;
  /** 账号配额 / 分享占用 / 本次可用字节（D-542：包大小上限 = 账号配额 - 分享占用） */
  quotaBytes?: number | null;
  sharesBytes?: number | null;
  limitBytes?: number | null;
  /** 打包后解压口径的字节数（云端按它卡配额；D-542） */
  uncompressed?: number;
  photos: number;
  places: number;
  visits: number;
  error: string | null;
}

export interface ShareExportStartInput {
  placeIds: string[];
  mediaIds: string[];
  includeNotes: boolean;
  includeCompanions: boolean;
  title: string;
  dir: string;
  displayName?: string;
  /** 2026-11-18 D-524：直传云端（不写本地目录，zip 生成后立刻上传，成功后删临时文件） */
  cloud?: boolean;
  /** 用户选的封面（选中照片的 id；不传则取第一张） */
  coverMediaId?: string;
  /** 直传时的有效期：1h / 24h / 7d / forever / custom */
  expiresIn?: string;
  expiresHours?: number;
  /** 2026-12-08：分享展示形式 site（整体）/ cards（仅手牌）/ static（静态图）；D-602 多 all（全部形态） */
  mode?: 'site' | 'cards' | 'static' | 'all';
}

export interface ShareExportStatus {
  jobId: string;
  state: 'running' | 'done' | 'error' | 'canceled';
  phase?: 'export' | 'pack' | 'zip' | 'upload';
  total: number;
  done: number;
  skipped: number;
  bytes: number;
  /** 直传云端时的已上传字节 / 账号可用空间（2026-11-19 D-543） */
  uploaded?: number;
  /** 2026-11-20 D-544：写 zip 的字节进度 / 本次写回的预览缓存条数 */
  zipDone?: number;
  zipTotal?: number;
  cached?: number;
  /** D-547：本次直接命中已有缓存的张数（实时累加） */
  cacheHits?: number;
  limitBytes?: number | null;
  usedBytes?: number | null;
  savedPath: string | null;
  savedName: string | null;
  /** 直传云端成功后的分享链接 / id */
  cloudUrl?: string | null;
  cloudId?: string | null;
  error: string | null;
}
