import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { isPhoneLayout, onPhoneLayoutChange } from './settings/types';
import type { MediaItem, PhotoWallData, PhotoWallItem, PhotoWallQuery } from '../lib/types';
import { useLang, useT, useTp, type TPfn } from '../i18n';
import SortToggle, { type SortOrder } from './SortToggle';
import Segmented from './Segmented';
import Lightbox from './Lightbox';
import CloseIcon from './CloseIcon';
import ConfirmDialog from './ConfirmDialog';
import { useDragSelect } from './useDragSelect';
import './PhotoWall.css';

/**
 * 照片墙（F-BRW-04 / F-BRW-05 正向）
 *
 * - 自己分页拉 /api/photos：limit=60 + offset 递增，IntersectionObserver 哨兵无限滚动，到底停止。
 * - 顶部年份 chip（响应里的 years）+ 全部；可选省份下拉；focus.placeId 时默认只看该地点（可清除）。
 * - 按月分组倒序（2026年11月 / 2026年10月…，组内日期倒序）；缩略图懒加载；视频 ▶ 角标 + 时长；hover 显示日期 · 地点名 · 省市区。
 * - 点击一张 → onPick(place.id, media.id)，由 App 负责关面板 / 飞地点 / 开侧栏。
 * - focus.mediaId：加载到它就滚动过去并高亮；没加载到就保留 focus.placeId 过滤，不报错。
 */

interface Props {
  onClose: () => void;
  onPick: (placeId: string, mediaId: string) => void;
  focus?: { mediaId?: string; placeId?: string } | null;
  /** 批量删除后通知 App 刷新回收站角标 / 地点媒体计数 */
  onChanged?: () => void;
  /** 2026-11-09 D-335：只读样板会话——隐藏「选择 / 批量删除」写入口，只保留浏览与灯箱预览 */
  readOnly?: boolean;
  /**
   * 2026-12-15：分享页（`/s/<token>`）隐藏「类型」筛选 —— 分享包只导出照片、不含视频，
   * 留着「视频」选项只会永远为空。本地 / 云端正式界面不传，照常显示。
   */
  hideTypeFilter?: boolean;
}

/** 照片墙类型筛选：全部 / 只看照片 / 只看视频（对应 `/api/photos?kind=`） */
type KindFilter = 'all' | 'photo' | 'video';

/** 每页条数（与服务端约定） */
const PAGE_SIZE = 60;
/** focus.mediaId 不在首屏时，自动往后翻页找它的最大次数（防止目标已删时无限请求） */
const MAX_AUTO_FOLLOW = 8;

/** 照片墙窗口尺寸偏好（D-136）：只存本机浏览器，关掉重开也沿用上次缩放 */
const PW_SIZE_KEY = 'tm-photowall-size';

const clampPhotoWallSize = (w: number, h: number) => {
  const maxW = Math.max(560, window.innerWidth - 32);
  const maxH = Math.max(400, window.innerHeight - 32);
  return {
    w: Math.min(Math.max(w, 640), maxW),
    h: Math.min(Math.max(h, 420), maxH),
  };
};

const readPhotoWallSize = (): { w: number; h: number } | null => {
  try {
    const raw = localStorage.getItem(PW_SIZE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (Number.isFinite(v?.w) && Number.isFinite(v?.h)) {
      return clampPhotoWallSize(Number(v.w), Number(v.h));
    }
  } catch {
    /* 隐私模式 / 旧数据损坏：按默认大小 */
  }
  return null;
};

const savePhotoWallSize = (s: { w: number; h: number } | null) => {
  try {
    if (s) localStorage.setItem(PW_SIZE_KEY, JSON.stringify(s));
    else localStorage.removeItem(PW_SIZE_KEY);
  } catch {
    /* 写不进去就算了，只影响记忆 */
  }
};

/** 照片墙每行照片张数（2026-11-06 用户要求；本机偏好，刷新 / 重开记住）。
 *  2026-11-15 D-488（用户反馈「照片每行只让改手机版，电脑版不改」）：
 *  **只有手机版（≤820px，与应用其它手机断点一致）改成 2 / 4 / 6、默认 4**；
 *  电脑端 / 安装版保持原来的 4 / 6 / 8 / 10、默认 6，逐字不动。 */
const PW_COLS_KEY = 'tm-photowall-cols';
/** 手机版档位（D-472 / D-484） */
const PW_COLS_MOBILE = [2, 4, 6] as const;
/** 电脑版档位（v2.0.7 原样） */
const PW_COLS_DESKTOP = [4, 6, 8, 10] as const;
const PW_COLS_MOBILE_DEFAULT = 4;
const PW_COLS_DESKTOP_DEFAULT = 6;

/** 当前视口可选的每行张数档位（断点判定统一走 lib/viewport 的 isPhoneLayout） */
const photoWallColOptions = (): readonly number[] =>
  isPhoneLayout() ? PW_COLS_MOBILE : PW_COLS_DESKTOP;

/** 当前视口的默认每行张数（手机 4、电脑 6） */
const photoWallColDefault = (): number =>
  isPhoneLayout() ? PW_COLS_MOBILE_DEFAULT : PW_COLS_DESKTOP_DEFAULT;

const readPhotoWallCols = (): number => {
  try {
    const n = Number(localStorage.getItem(PW_COLS_KEY));
    if (photoWallColOptions().includes(n)) return n;
  } catch {
    /* 隐私模式 / 旧数据损坏：用默认 */
  }
  return photoWallColDefault();
};

const fmtDuration = (s?: number | null): string => {
  if (s == null || !Number.isFinite(s) || s <= 0) return '';
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
};

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 分组键：YYYY-MM（2026-11-07 D-251 用户要求照片墙按月分隔）；拿不到日期就归「未知月份」 */
const monthOf = (it: PhotoWallItem): string => {
  if (it.date && /^\d{4}-\d{2}/.test(it.date)) return it.date.slice(0, 7);
  const d = new Date(it.created_at);
  if (!Number.isFinite(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const dateText = (it: PhotoWallItem): string => (it.date ? it.date.replace(/-/g, '.') : '');

const regionOf = (place: PhotoWallItem['place'], tp: TPfn): string =>
  [tp(place.province), place.city, place.county].filter(Boolean).join(' · ');

/** 一格：缩略图 / 视频角标 + 时长；点图片本身 = 预览，点下面的「在地图中查看」才飞地点 */
function Tile({
  item,
  active,
  selectMode,
  selected,
  onPick,
  onPreview,
  onToggleSelect,
  register,
}: {
  item: PhotoWallItem;
  active: boolean;
  selectMode: boolean;
  selected: boolean;
  onPick: (placeId: string, mediaId: string) => void;
  onPreview: (mediaId: string) => void;
  onToggleSelect: (mediaId: string) => void;
  register: (id: string, el: HTMLElement | null) => void;
}) {
  const t = useT();
  const tp = useTp();
  const [broken, setBroken] = useState(false);
  const dur = fmtDuration(item.duration);
  const region = regionOf(item.place, tp);
  const when = dateText(item);
  const preview = () => onPreview(item.id);
  const activate = () => (selectMode ? onToggleSelect(item.id) : preview());
  const kindLabel = t(item.kind === 'video' ? '视频||type' : '照片||type');
  const namePart = item.place.name ? ` · ${item.place.name}` : '';

  return (
    <div
      ref={(el) => register(item.id, el)}
      role="button"
      tabIndex={0}
      className={
        'pw-tile' +
        (active ? ' is-target' : '') +
        (selectMode ? ' select-mode' : '') +
        (selected ? ' is-selected' : '')
      }
      data-drag-id={item.id}
      data-selected={selectMode && selected ? '1' : '0'}
      title={
        selectMode
          ? t('点击选择')
          : `${when}${namePart}${region ? t('（{region}）', { region }) : ''} · ${t('点击预览')}`
      }
      aria-label={
        selectMode
          ? t('点击选择')
          : t('{kind} {when} {name}：点击预览，下方按钮在地图中查看', {
              kind: kindLabel,
              when,
              name: item.place.name,
            })
      }
      aria-pressed={selectMode ? selected : undefined}
      onClick={activate}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activate();
        }
      }}
    >
      {!broken ? (
        <img
          src={api.thumbUrl(item.id)}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setBroken(true)}
        />
      ) : (
        <span className="pw-broken">{item.kind === 'video' ? '▶' : t('未能加载')}</span>
      )}

      {item.kind === 'video' && !broken && <span className="pw-play">▶</span>}
      {item.kind === 'video' && dur && <span className="pw-dur">{dur}</span>}

      {selectMode && (
        <span className={selected ? 'pw-check on' : 'pw-check'} aria-hidden="true">
          {selected ? '✓' : ''}
        </span>
      )}

      <span className="pw-meta">
        <span className="pw-meta-line">
          {when}
          {namePart}
        </span>
        {region && <span className="pw-meta-sub">{region}</span>}
        <span className="pw-meta-hint">{selectMode ? t('点击选择') : t('点击预览')}</span>
      </span>

      {!selectMode && (
        <button
          type="button"
          className="pw-map-btn"
          onClick={(e) => {
            e.stopPropagation();
            onPick(item.place.id, item.id);
          }}
          title={t('在地图中查看这个地点')}
        >
          {t('在地图中查看')}
        </button>
      )}

      {active && <span className="pw-target-flag">{t('目标照片')}</span>}
    </div>
  );
}

export default function PhotoWall({
  onClose,
  onPick,
  focus,
  onChanged,
  readOnly = false,
  hideTypeFilter = false,
}: Props) {
  const t = useT();
  const tp = useTp();
  const lang = useLang();
  const focusMediaId = focus?.mediaId ?? null;

  // ── 多选删除（2026-11-07 D-255 用户要求）──
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [bulkError, setBulkError] = useState<string | null>(null);

  const exitSelectMode = useCallback(() => {
    setSelectMode(false);
    setSelectedIds([]);
    setConfirmBulk(false);
    setBulkError(null);
  }, []);

  const toggleSelect = useCallback((id: string) => {
    setConfirmBulk(false);
    setBulkError(null);
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }, []);

  /** 2026-12-15 D-599：选择模式下在滚动区按住鼠标拖动，框选多格（起点决定选中 / 取消） */
  const dragSelect = useDragSelect({
    enabled: selectMode && !readOnly,
    onSelect: (ids, select) => {
      setConfirmBulk(false);
      setBulkError(null);
      setSelectedIds((prev) => {
        if (select) {
          const next = new Set(prev);
          for (const id of ids) next.add(id);
          return [...next];
        }
        const drop = new Set(ids);
        return prev.filter((id) => !drop.has(id));
      });
    },
  });

  // ── 筛选 ──
  const [placeFilter, setPlaceFilter] = useState<string | null>(focus?.placeId ?? null);
  const [year, setYear] = useState<string | null>(null);
  const [province, setProvince] = useState<string | null>(null);
  /** 类型筛选（2026-12-15 用户要求：筛选显示照片 / 视频）；默认全部 */
  const [kind, setKind] = useState<KindFilter>('all');
  /** 排序方向：desc = 最新/最近在前（默认），asc = 最早在前；只影响展示顺序，不影响分页请求 */
  const [order, setOrder] = useState<SortOrder>('desc');
  /** 递增以强制重拉第一页（错误重试 / focus 变化） */
  const [reload, setReload] = useState(0);
  /** 当前正在预览的媒体 id（点图片打开灯箱预览；不直接飞地点） */
  const [previewId, setPreviewId] = useState<string | null>(null);

  // ── 右下角拖拽缩放（D-135；D-136 记住上次大小）：size=null 时用 CSS 默认的自适应大小 ──
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(readPhotoWallSize);
  const [resizing, setResizing] = useState(false);
  const dragRef = useRef<{ sx: number; sy: number; w: number; h: number } | null>(null);

  /** 2026-11-15 D-459（用户反馈）：手机上点一下右下角缩放点，照片墙被撑到 560px、
      缩放点跑到屏幕外点不到了。窄屏直接忽略上次拖拽尺寸，也不允许再拖。 */
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 820px)').matches
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 820px)');
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (narrow) return;
    const el = panelRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const s = clampPhotoWallSize(r.width, r.height);
    setSize(s);
    dragRef.current = { sx: e.clientX, sy: e.clientY, w: s.w, h: s.h };
    setResizing(true);
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const moveResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d) return;
    setSize(clampPhotoWallSize(d.w + (e.clientX - d.sx), d.h + (e.clientY - d.sy)));
  };

  const endResize = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    setResizing(false);
  };

  // 浏览器窗口变小 / 旋转时，把拖拽过的尺寸夹回可视范围
  useEffect(() => {
    const onWinResize = () => setSize((cur) => (cur ? clampPhotoWallSize(cur.w, cur.h) : cur));
    window.addEventListener('resize', onWinResize);
    return () => window.removeEventListener('resize', onWinResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 尺寸变化后写回 localStorage（拖拽结束时 resizing 变 false 才会写，避免拖动中狂写）；
  // size=null（双击复位）时删除记录，下次打开回到自适应默认。
  useEffect(() => {
    if (!resizing) savePhotoWallSize(size);
  }, [size, resizing]);

  // ── 每行照片张数（2026-11-06 用户要求；本机偏好，刷新 / 重开记住）──
  const [cols, setCols] = useState<number>(readPhotoWallCols);
  useEffect(() => {
    try {
      localStorage.setItem(PW_COLS_KEY, String(cols));
    } catch {
      /* 写不进去就算了，只影响记忆 */
    }
  }, [cols]);

  // 2026-11-15 D-488：跨断点时把每行张数换到该视口合法的档位 ——
  // 例：手机选 2 张后把窗口拉宽成电脑版（2 不在 4/6/8/10 里）→ 回到电脑默认 6；反向同理回到手机默认 4。
  useEffect(
    () =>
      onPhoneLayoutChange(() =>
        setCols((cur) => (photoWallColOptions().includes(cur) ? cur : photoWallColDefault()))
      ),
    []
  );

  // ── 数据 ──
  const [items, setItems] = useState<PhotoWallItem[]>([]);
  const [total, setTotal] = useState(0);
  const [yearChips, setYearChips] = useState<{ year: string; count: number }[]>([]);
  /** 省份下拉选项（D-359）：来自服务端当前筛选下的全量省份聚合，不再只从已加载页里凑 */
  const [provinceOptions, setProvinceOptions] = useState<{ name: string; count: number }[]>([]);
  const [firstLoading, setFirstLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── refs：分页 / 竞态 / 目标照片 ──
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const tileRefs = useRef(new Map<string, HTMLElement>());
  const genRef = useRef(0);
  const busyRef = useRef(false);
  const doneRef = useRef(false);
  const itemsRef = useRef<PhotoWallItem[]>([]);
  const autoFollowRef = useRef(focus?.mediaId ? MAX_AUTO_FOLLOW : 0);
  const didScrollRef = useRef(false);

  const focusKey = `${focus?.placeId ?? ''}|${focus?.mediaId ?? ''}`;
  const firstFocusRef = useRef(true);

  const registerTile = useCallback((id: string, el: HTMLElement | null) => {
    if (el) tileRefs.current.set(id, el);
    else tileRefs.current.delete(id);
  }, []);

  // ── 多选删除（D-255）：全选当前已加载 / 批量移入回收站 ──
  const allLoadedSelected = items.length > 0 && items.every((it) => selectedIds.includes(it.id));

  const toggleSelectAll = () => {
    setConfirmBulk(false);
    setBulkError(null);
    setSelectedIds(allLoadedSelected ? [] : items.map((it) => it.id));
  };

  /** 按月全选 / 取消本月（D-257 用户要求） */
  const toggleMonthSelect = (list: PhotoWallItem[]) => {
    setConfirmBulk(false);
    setBulkError(null);
    const ids = list.map((it) => it.id);
    const all = ids.length > 0 && ids.every((id) => selectedIds.includes(id));
    setSelectedIds((prev) =>
      all ? prev.filter((id) => !ids.includes(id)) : [...new Set([...prev, ...ids])]
    );
  };

  const deleteSelected = async () => {
    if (!selectedIds.length || deleting) return;
    setDeleting(true);
    setBulkError(null);
    const ids = [...selectedIds];
    const failed = new Set<string>();
    for (const id of ids) {
      try {
        await api.deleteMedia(id);
      } catch {
        failed.add(id);
      }
    }
    const okIds = ids.filter((id) => !failed.has(id));
    if (okIds.length) {
      const removed = itemsRef.current.filter((it) => okIds.includes(it.id));
      const next = itemsRef.current.filter((it) => !okIds.includes(it.id));
      itemsRef.current = next;
      setItems(next);
      setTotal((n) => Math.max(0, n - okIds.length));
      setYearChips((prev) =>
        prev.map((y) => {
          const hit = removed.filter((it) => it.date?.startsWith(y.year)).length;
          return hit ? { ...y, count: Math.max(0, y.count - hit) } : y;
        })
      );
      if (previewId && okIds.includes(previewId)) setPreviewId(null);
      onChanged?.();
    }
    setDeleting(false);
    setConfirmBulk(false);
    if (failed.size) {
      setSelectedIds([...failed]);
      setBulkError(t('有 {n} 张删除失败，请重试', { n: failed.size }));
    } else {
      exitSelectMode();
    }
  };

  /**
   * D-358（用户要求）：灯箱里删除当前照片 / 视频（移到回收站，可恢复）。
   * 与批量删除同一套本地状态更新（列表 / 总数 / 年份计数），并让灯箱停到相邻项。
   */
  const deletePreviewItem = async (item: MediaItem) => {
    await api.deleteMedia(item.id);
    const old = itemsRef.current;
    const idx = old.findIndex((it) => it.id === item.id);
    const removed = idx >= 0 ? old[idx] : null;
    const next = old.filter((it) => it.id !== item.id);
    itemsRef.current = next;
    setItems(next);
    setTotal((n) => Math.max(0, n - 1));
    if (removed) {
      setYearChips((prev) =>
        prev.map((y) =>
          removed.date && removed.date.startsWith(y.year)
            ? { ...y, count: Math.max(0, y.count - 1) }
            : y
        )
      );
    }
    setSelectedIds((prev) => prev.filter((id) => id !== item.id));
    if (previewId === item.id) {
      if (next.length === 0) setPreviewId(null);
      else setPreviewId(next[Math.min(Math.max(idx, 0), next.length - 1)].id);
    }
    onChanged?.();
  };

  const buildQuery = useCallback(
    (offset: number): PhotoWallQuery => ({
      limit: PAGE_SIZE,
      offset,
      ...(year ? { from: `${year}-01-01`, to: `${year}-12-31` } : {}),
      ...(province ? { province } : {}),
      ...(placeFilter ? { place_id: placeFilter } : {}),
      ...(kind === 'all' ? {} : { kind }),
    }),
    [year, province, placeFilter, kind]
  );

  /** 把一页响应合并进列表（分页只在筛选变化时重置，所以 offset 0 = 全新一页） */
  const ingest = useCallback(
    (d: PhotoWallData, offset: number) => {
      const list = Array.isArray(d.items) ? d.items : [];
      const next = offset === 0 ? list : [...itemsRef.current, ...list];
      itemsRef.current = next;
      setItems(next);

      const realTotal = typeof d.total === 'number' ? d.total : next.length;
      setTotal(realTotal);

      // 年份 chip：只在没有选年份时刷新（选了年份后响应里的 years 只剩那一年，不能覆盖）
      if (!year) setYearChips(Array.isArray(d.years) ? d.years : []);

      // 省份下拉（D-359）：服务端按当前其它筛选聚合**全部**有素材的省份（不受省份筛选本身影响），
      // 不再只从已加载的几页 item 里凑——库里几千张照片时老实现只有第一页那几个省可选。
      if (Array.isArray(d.provinces)) setProvinceOptions(d.provinces);

      const end = list.length === 0 || list.length < PAGE_SIZE || next.length >= realTotal;
      doneRef.current = end;
      setDone(end);
    },
    [year]
  );

  // ── 第一页：筛选变化 / 重试 / focus 变化时重置分页 ──
  useEffect(() => {
    const gen = ++genRef.current;
    busyRef.current = true;
    doneRef.current = false;
    itemsRef.current = [];
    autoFollowRef.current = focus?.mediaId ? MAX_AUTO_FOLLOW : 0;
    didScrollRef.current = false;

    setItems([]);
    setTotal(0);
    setDone(false);
    setError(null);
    setFirstLoading(true);
    setLoadingMore(false);
    scrollRef.current?.scrollTo({ top: 0 });

    api
      .photos(buildQuery(0))
      .then((d) => {
        if (gen !== genRef.current) return;
        busyRef.current = false;
        ingest(d, 0);
        setFirstLoading(false);
      })
      .catch((e: any) => {
        if (gen !== genRef.current) return;
        busyRef.current = false;
        doneRef.current = true;
        setDone(true);
        setError(e?.message || String(e) || t('加载失败'));
        setFirstLoading(false);
      });
    // focus 变化走下面的 focusKey effect（会改筛选 + 触发 reload）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildQuery, ingest, reload]);

  // ── 下一页 ──
  const loadMore = useCallback(() => {
    if (busyRef.current || doneRef.current || firstLoading) return;
    const gen = genRef.current;
    const offset = itemsRef.current.length;
    if (offset === 0) return;
    busyRef.current = true;
    setLoadingMore(true);
    api
      .photos(buildQuery(offset))
      .then((d) => {
        if (gen !== genRef.current) return;
        busyRef.current = false;
        ingest(d, offset);
        setLoadingMore(false);
      })
      .catch((e: any) => {
        if (gen !== genRef.current) return;
        busyRef.current = false;
        setLoadingMore(false);
        setError(e?.message || String(e) || t('加载失败'));
      });
  }, [buildQuery, ingest, firstLoading]);

  // ── 无限滚动：哨兵进入视野就翻页 ──
  useEffect(() => {
    const root = scrollRef.current;
    const el = sentinelRef.current;
    if (!root || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((x) => x.isIntersecting)) loadMore();
      },
      { root, rootMargin: '600px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore]);

  // ── 首屏不满一屏 / 哨兵贴着视口：继续拉，直到填满（或到底） ──
  useEffect(() => {
    if (firstLoading || done || error) return;
    const root = scrollRef.current;
    const el = sentinelRef.current;
    if (!root || !el) return;
    const rr = root.getBoundingClientRect();
    const er = el.getBoundingClientRect();
    if (er.top < rr.bottom + 240) loadMore();
  }, [items.length, firstLoading, done, error, loadMore]);

  // ── focus.mediaId 的自动追页（目标可能不在第一页） ──
  const targetInList = focusMediaId ? items.some((it) => it.id === focusMediaId) : false;

  useEffect(() => {
    if (!focusMediaId || targetInList || firstLoading || done || loadingMore || error) return;
    if (autoFollowRef.current <= 0) return;
    autoFollowRef.current -= 1;
    loadMore();
  }, [focusMediaId, targetInList, firstLoading, done, loadingMore, error, items.length, loadMore]);

  // ── 找到目标照片后滚动过去（只滚一次；高亮由 is-target 常驻） ──
  useEffect(() => {
    if (!focusMediaId || !targetInList || didScrollRef.current) return;
    const el = tileRefs.current.get(focusMediaId);
    if (!el) return;
    didScrollRef.current = true;
    const timer = window.setTimeout(() => {
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [focusMediaId, targetInList, items.length]);

  // ── focus 在打开期间变化：重设筛选并按新的目标重新定位 ──
  useEffect(() => {
    if (firstFocusRef.current) {
      firstFocusRef.current = false;
      return;
    }
    setPlaceFilter(focus?.placeId ?? null);
    setYear(null);
    setProvince(null);
    setKind('all');
    setReload((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  // ── Esc 关闭（预览灯箱打开时交给灯箱自己处理，避免把照片墙一起关掉）──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || previewId) return;
      if (selectMode) {
        if (confirmBulk) setConfirmBulk(false);
        else exitSelectMode();
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, previewId, selectMode, confirmBulk, exitSelectMode]);

  // 筛选 / 排序变化后，已选项可能已不在当前视图里：清空选择，避免误删看不见的照片
  useEffect(() => {
    setSelectedIds([]);
    setConfirmBulk(false);
    setBulkError(null);
  }, [year, province, placeFilter, kind, order]);

  // 打开时把焦点给滚动容器，方向键 / PageDown 可直接翻
  useEffect(() => {
    scrollRef.current?.focus({ preventScroll: true });
  }, []);

  // ── 分组：按月倒序（2026年11月 / 2026年10月…），组内日期倒序 ──
  const groups = useMemo(() => {
    const map = new Map<string, PhotoWallItem[]>();
    for (const it of items) {
      const k = monthOf(it) || t('未知月份');
      const arr = map.get(k);
      if (arr) arr.push(it);
      else map.set(k, [it]);
    }
    const entries = [...map.entries()];
    // 排序方向：desc = 最新月份在前；asc = 从早到晚。
    // 「未知月份」不参与方向反转，永远排在最后。
    const dir = order === 'desc' ? -1 : 1;
    entries.sort((a, b) => {
      const an = /^\d{4}-\d{2}$/.test(a[0]) ? a[0] : null;
      const bn = /^\d{4}-\d{2}$/.test(b[0]) ? b[0] : null;
      if (an === null && bn === null) return 0;
      if (an === null) return 1;
      if (bn === null) return -1;
      return an.localeCompare(bn) * dir;
    });
    // 组内同样按 date desc（再 created_at）排序，asc 时整体反转
    for (const [, arr] of entries) {
      arr.sort((a, b) => {
        const cmp = (a.date || '').localeCompare(b.date || '');
        return (cmp !== 0 ? cmp : a.created_at - b.created_at) * dir;
      });
    }
    return entries;
  }, [items, order, t]);

  // focus 地点名（item 加载到之后才能拿到；没加载到就显示「该地点」）
  const placeName = useMemo(() => {
    if (!placeFilter) return null;
    const hit = items.find((it) => it.place?.id === placeFilter);
    return hit?.place.name || null;
  }, [items, placeFilter]);

  const hasFilter = year !== null || province !== null || placeFilter !== null || kind !== 'all';

  /** 省份下拉选项（D-359）：按中文名排序（服务端按码位排序，这里换成拼音顺序保持原习惯）；选项带张数 */
  const provinceSelectOptions = useMemo(
    () => provinceOptions.slice().sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN')),
    [provinceOptions]
  );

  /** 月份分组标题：中文「2026年11月」，英文「Nov 2026」；无日期归「未知月份」 */
  const groupLabel = (key: string): string => {
    if (!/^\d{4}-\d{2}$/.test(key)) return t('未知月份');
    const [y, m] = key.split('-');
    const mi = Number(m);
    return lang === 'en' ? `${MONTHS_EN[mi - 1]} ${y}` : `${y}年${mi}月`;
  };

  const resetFilters = () => {
    setYear(null);
    setProvince(null);
    setPlaceFilter(null);
    setKind('all');
  };

  /** 预览灯箱：在当前已加载列表里定位；筛选/重载后找不到就自动关闭 */
  const previewIndex = previewId ? items.findIndex((it) => it.id === previewId) : -1;

  return (
    <>
      <div className="pw-overlay" onClick={onClose} role="presentation">
      <div
        ref={panelRef}
        className={
          'pw-panel' +
          (resizing ? ' resizing' : '') +
          (selectMode ? ' select-mode' : '')
        }
        style={!narrow && size ? { width: size.w, height: size.h, maxHeight: 'none' } : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={t('照片墙')}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pw-head">
          <div className="pw-title">
            {t('照片墙')}
            {total > 0 && (
              <span className="pw-count">{t('共 {total} 张', { total })}</span>
            )}
          </div>
          <div className="pw-head-actions">
            {items.length > 0 && !readOnly && (
              <button
                type="button"
                className={selectMode ? 'pw-select-btn on' : 'pw-select-btn'}
                onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                disabled={deleting}
              >
                {selectMode ? t('完成') : t('选择')}
              </button>
            )}
            <button
              className="icon pw-close"
              onClick={onClose}
              aria-label={t('关闭照片墙')}
              title={t('关闭（Esc）')}
            >
              <CloseIcon />
            </button>
          </div>
        </div>

        <div className="pw-filters">
          {/* 2026-11-10 D-353（用户反馈「时间多了，年份表太长了」）：
              年份从一排横向 chip 改成下拉选择（选项 = 全部 + 各年份及张数），与右侧「省份」下拉一致。 */}
          <label className="pw-year">
            <span>{t('年份')}</span>
            <select
              aria-label={t('按年份筛选')}
              value={year ?? ''}
              onChange={(e) => setYear(e.target.value || null)}
            >
              <option value="">{t('全部')}</option>
              {yearChips.map((y) => (
                <option key={y.year} value={y.year}>
                  {t('{year}（{n} 张）', {
                    year: y.year,
                    n: y.count > 99 ? '99+' : y.count,
                  })}
                </option>
              ))}
            </select>
          </label>

          {/* 2026-12-15 用户要求：照片墙可筛选只看照片 / 只看视频（服务端 /api/photos?kind=）。
              分享页隐藏 —— 分享包只导出照片、不含视频。 */}
          {!hideTypeFilter && (
            <label className="pw-kind">
              <span>{t('类型')}</span>
              <select
                aria-label={t('按类型筛选')}
                value={kind}
                onChange={(e) => setKind(e.target.value as KindFilter)}
              >
                <option value="all">{t('全部')}</option>
                <option value="photo">{t('照片')}</option>
                <option value="video">{t('视频')}</option>
              </select>
            </label>
          )}

          <div className="pw-cols">
            <span className="pw-cols-label">{t('照片每行')}</span>
            <Segmented
              size="sm"
              variant="radio"
              ariaLabel={t('照片墙每行张数')}
              options={photoWallColOptions().map((n) => ({ id: String(n), label: t('{n} 张', { n }) }))}
              value={String(cols)}
              onChange={(id) => setCols(Number(id))}
            />
          </div>

          <div className="pw-filters-right">
            {placeFilter && (
              <button
                type="button"
                className="pw-chip pw-chip-place"
                title={t('清除地点筛选')}
                onClick={() => setPlaceFilter(null)}
              >
                {t('只看{place} ×', {
                  place: placeName ? t('「{name}」', { name: placeName }) : t('该地点'),
                })}
              </button>
            )}
            {(provinceOptions.length > 0 || province) && (
              <label className="pw-province">
                <span>{t('省份')}</span>
                <select value={province ?? ''} onChange={(e) => setProvince(e.target.value || null)}>
                  <option value="">{t('全部')}</option>
                  {provinceSelectOptions.map((p) => (
                    <option key={p.name} value={p.name}>
                      {t('{province}（{n} 张）', {
                        province: tp(p.name),
                        n: p.count > 99 ? '99+' : p.count,
                      })}
                    </option>
                  ))}
                  {/* 2026-12-15：当前省份在「类型 / 年份」切换后可能一条都不剩、服务端聚合里不再返回；
                      仍把已选省份留在下拉里（0 张），否则筛选明明生效、下拉却是空白。 */}
                  {province && !provinceSelectOptions.some((p) => p.name === province) && (
                    <option value={province}>
                      {t('{province}（{n} 张）', { province: tp(province), n: 0 })}
                    </option>
                  )}
                </select>
              </label>
            )}
            <SortToggle
              order={order}
              onChange={setOrder}
              title={order === 'desc' ? t('切换排序：最新在前') : t('切换排序：最早在前')}
            />
          </div>
        </div>

        <div className="pw-scroll" ref={scrollRef} tabIndex={-1} {...dragSelect}>
          {firstLoading && <div className="pw-state">{t('正在加载照片…')}</div>}

          {!firstLoading && error && items.length === 0 && (
            <div className="pw-state pw-state-error">
              <p>{t('照片加载失败：{error}', { error })}</p>
              <button type="button" className="pw-retry" onClick={() => setReload((n) => n + 1)}>
                {t('重试')}
              </button>
            </div>
          )}

          {!firstLoading && !error && items.length === 0 && (
            <div className="pw-state">
              <p>
              {kind === 'video'
                ? t('当前筛选下没有视频。')
                : hasFilter
                  ? t('当前筛选下没有照片。')
                  : t('还没有照片。')}
            </p>
              {hasFilter && (
                <button type="button" className="pw-retry" onClick={resetFilters}>
                  {t('清空筛选')}
                </button>
              )}
            </div>
          )}

          {groups.map(([key, list]) => (
            <section className="pw-group" key={key} aria-label={groupLabel(key)}>
              <h3 className="pw-group-title">
                {groupLabel(key)}
                <span className="pw-group-n">
                  {list.length} {t('张')}
                </span>
                {selectMode && (
                  <button
                    type="button"
                    className="pw-group-select"
                    onClick={() => toggleMonthSelect(list)}
                  >
                    {list.every((it) => selectedIds.includes(it.id)) ? t('取消本月') : t('全选本月')}
                  </button>
                )}
              </h3>
              <div
                className="pw-grid"
                style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
              >
                {list.map((it) => (
                  <Tile
                    key={it.id}
                    item={it}
                    active={it.id === focusMediaId}
                    selectMode={selectMode}
                    selected={selectedIds.includes(it.id)}
                    onPick={onPick}
                    onPreview={setPreviewId}
                    onToggleSelect={toggleSelect}
                    register={registerTile}
                  />
                ))}
              </div>
            </section>
          ))}

          <div className="pw-sentinel" ref={sentinelRef} />

          <div className="pw-foot">
            {loadingMore && <span>{t('正在加载更多…')}</span>}
            {!firstLoading && !loadingMore && error && items.length > 0 && (
              <span className="pw-foot-err">
                {t('加载失败：{error}', { error })}
                <button
                  type="button"
                  className="pw-retry"
                  onClick={() => {
                    setError(null);
                    loadMore();
                  }}
                >
                  {t('重试')}
                </button>
              </span>
            )}
            {!firstLoading && !loadingMore && !error && done && items.length > 0 && (
              <span>
                {items.length < total
                  ? t('已加载 {loaded} / {total} 张', { loaded: items.length, total })
                  : t('共 {n} 张 · 已经到底了', { n: items.length })}
              </span>
            )}
            {!firstLoading && !loadingMore && !error && !done && items.length > 0 && (
              <span>{t('向下滚动加载更多')}</span>
            )}
            {done && focusMediaId && !targetInList && (
              <span className="pw-foot-note">{t('没有在当前筛选里找到目标照片')}</span>
            )}
          </div>
        </div>

        {!readOnly && selectMode && (
          <div className="pw-bulkbar">
            <span className="pw-bulk-count">{t('已选 {n} 张', { n: selectedIds.length })}</span>
            <span className="pw-bulk-hint">{t('按住鼠标拖动可框选')}</span>
            <button
              type="button"
              className="text-btn"
              onClick={toggleSelectAll}
              disabled={!items.length}
            >
              {allLoadedSelected ? t('取消全选') : t('全选')}
            </button>
            {bulkError && <span className="pw-bulk-err">{bulkError}</span>}
            <span className="pw-bulk-spacer" />
            <button
              type="button"
              className="text-btn"
              onClick={exitSelectMode}
              disabled={deleting}
            >
              {t('取消')}
            </button>
            <button
              type="button"
              className="danger-btn"
              onClick={() => setConfirmBulk(true)}
              disabled={!selectedIds.length || deleting}
            >
              {t('删除所选')}
            </button>
          </div>
        )}

        {/* 右下角拖拽缩放：拖动改变大小，双击恢复默认（D-135） */}
        <div
          className="pw-resize"
          role="separator"
          aria-label={t('拖动调整照片墙大小；双击恢复默认大小')}
          title={t('拖动调整大小（双击恢复默认）')}
          onPointerDown={startResize}
          onPointerMove={moveResize}
          onPointerUp={endResize}
          onPointerCancel={endResize}
          onDoubleClick={() => setSize(null)}
        >
          <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true" focusable="false">
            <g stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
              <path d="M12 6.6 6.6 12" />
              <path d="M12 9.8 9.8 12" />
            </g>
          </svg>
        </div>
      </div>
      </div>

      {!readOnly && confirmBulk && (
        <ConfirmDialog
          title={t('删除选中的 {n} 张照片/视频？', { n: selectedIds.length })}
          danger
          busy={deleting}
          busyText={t('删除中…')}
          confirmText={t('确认删除')}
          onCancel={() => setConfirmBulk(false)}
          onConfirm={() => void deleteSelected()}
        >
          <p>{t('会移到回收站，可恢复。')}</p>
        </ConfirmDialog>
      )}

      {previewIndex >= 0 && (
        <Lightbox
          items={items}
          index={previewIndex}
          onClose={() => setPreviewId(null)}
          onIndex={(i) => {
            const next = items[i];
            if (next) setPreviewId(next.id);
          }}
          onDelete={readOnly ? undefined : deletePreviewItem}
        />
      )}
    </>
  );
}
