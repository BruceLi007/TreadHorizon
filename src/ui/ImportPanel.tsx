import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { DraftState } from '../App';
import type { ImportAssignJob, ImportItem, ImportSession, Place, PlaceDetail, Poi } from '../lib/types';
import { api } from '../lib/api';
import { useLang, useT, useTp } from '../i18n';
import { collectFolderDrop } from '../lib/folderDrop';
import Segmented from './Segmented';
import CloseIcon from './CloseIcon';
import DatePicker from './DatePicker';
import './ImportPanel.css';

/** 导入面板的三个视图：全部照片 / 按天整理 / 定位地点 */
export type ImportView = 'list' | 'days' | 'locate';
export interface ImportTarget {
  itemIds: string[];
  /** 拍摄日；null = 未知日期（定位时手选） */
  day: string | null;
}

interface Props {
  session: ImportSession | null;
  items: ImportItem[];
  places: Place[];
  loading: boolean;
  error: string | null;
  view: ImportView;
  target: ImportTarget | null;
  draft: DraftState | null;
  job: ImportAssignJob | null;
  busy: boolean;
  /** 拖入 / 选择文件的逐文件进度 */
  uploading: { total: number; done: number; failed: number; current: string; pct: number } | null;
  onClose: () => void;
  onUploadFiles: (files: File[], name?: string) => void;
  onDiscard: () => void;
  onResume: () => void;
  onStartOrganize: () => void;
  onBackToList: () => void;
  onLocate: (itemIds: string[], day: string | null) => void;
  onCancelLocate: () => void;
  onPickExisting: (place: Place) => void;
  onClearDraft: () => void;
  onConfirm: (opts: { date: string; place: Place | null }) => void;
  onDraftChange: (patch: Partial<DraftState>) => void;
  onPickPoi: (poi: Poi) => void;
  onSearchPoi: (q: string) => Promise<Poi[]>;
  onFlyTo: (lng: number, lat: number, zoom?: number) => void;
}

const today = () => new Date().toISOString().slice(0, 10);

const COLS_KEY = 'tm-import-cols';
const COLS = [4, 6, 8] as const;
const readCols = (): number => {
  try {
    const n = Number(localStorage.getItem(COLS_KEY));
    if ((COLS as readonly number[]).includes(n)) return n;
  } catch {
    /* 隐私模式 */
  }
  return 6;
};
const saveCols = (n: number) => {
  try {
    localStorage.setItem(COLS_KEY, String(n));
  } catch {
    /* ignore */
  }
};

const fmtDuration = (s?: number | null): string => {
  if (s == null || !Number.isFinite(s) || s <= 0) return '';
  const m = Math.floor(s / 60);
  const sec = Math.round(s % 60);
  return `${m}:${String(sec).padStart(2, '0')}`;
};

/** 某一天的标题：2024年10月2日 周三 / Oct 2, 2024 (Wed) */
function dayLabel(
  day: string,
  lang: string,
  tr: (key: string, vars?: Record<string, string | number>) => string
): string {
  const [y, m, d] = day.split('-').map((x) => Number(x));
  const dt = new Date(y, m - 1, d);
  if (!Number.isFinite(dt.getTime())) return day.replace(/-/g, '.');
  if (lang === 'en') {
    return dt.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      weekday: 'short',
    });
  }
  const week = dt.toLocaleDateString('zh-CN', { weekday: 'short' });
  return tr('{y}年{m}月{d}日 {week}', { y, m, d, week });
}

function matchesPlace(p: Place, q: string): boolean {
  const kw = q.trim().toLowerCase();
  if (!kw) return true;
  return [p.name, p.province, p.city, p.county]
    .filter(Boolean)
    .some((x) => String(x).toLowerCase().includes(kw));
}

function Tile({
  item,
  selected,
  selectable,
  onToggle,
}: {
  item: ImportItem;
  selected: boolean;
  selectable: boolean;
  onToggle: () => void;
}) {
  const t = useT();
  const [broken, setBroken] = useState(false);
  const cls = 'import-tile' + (selected ? ' on' : '') + (selectable ? ' selectable' : '');
  const body = (
    <>
      {broken ? (
        <span className="import-tile-fallback">
          {item.kind === 'video' ? t('视频（暂无封面）') : t('照片（暂无缩略图）')}
        </span>
      ) : (
        <img
          src={item.thumbUrl}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setBroken(true)}
        />
      )}
      {item.kind === 'video' && (
        <span className="import-tile-badge">▶ {fmtDuration(item.duration)}</span>
      )}
      {selected && <span className="import-tile-check" aria-hidden="true">✓</span>}
      {item.error && (
        <span className="import-tile-error" title={item.error} aria-label={item.error}>
          !
        </span>
      )}
    </>
  );
  if (!selectable) {
    return (
      <div className={cls} title={item.error || item.name}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      className={cls}
      onClick={onToggle}
      title={item.error || item.name}
      aria-pressed={selected}
    >
      {body}
    </button>
  );
}

export default function ImportPanel({
  session,
  items,
  places,
  loading,
  error,
  view,
  target,
  draft,
  job,
  busy,
  uploading,
  onClose,
  onUploadFiles,
  onDiscard,
  onResume,
  onStartOrganize,
  onBackToList,
  onLocate,
  onCancelLocate,
  onPickExisting,
  onClearDraft,
  onConfirm,
  onDraftChange,
  onPickPoi,
  onSearchPoi,
  onFlyTo,
}: Props) {
  const t = useT();
  const tp = useTp();
  const lang = useLang();
  const [cols, setCols] = useState<number>(readCols);
  const [selected, setSelected] = useState<{ day: string | null; ids: string[] } | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [q, setQ] = useState('');
  const [pois, setPois] = useState<Poi[]>([]);
  const [searching, setSearching] = useState(false);
  const [chosenPlace, setChosenPlace] = useState<Place | null>(null);
  const [chosenDetail, setChosenDetail] = useState<PlaceDetail | null>(null);
  const [chosenLoading, setChosenLoading] = useState(false);
  const [chosenError, setChosenError] = useState<string | null>(null);
  const chosenReq = useRef(0);
  const [locateDate, setLocateDate] = useState(today());
  const searchTimer = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const canUpload =
    !busy &&
    !uploading &&
    !loading &&
    view === 'list' &&
    (!session || session.sourceKind === 'upload');

  const pickFiles = () => fileInputRef.current?.click();

  const handleFileList = (list: FileList | null) => {
    const files = Array.from(list || []);
    if (files.length) onUploadFiles(files);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDrop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (!canUpload) return;
    const items = Array.from(e.dataTransfer.items || []);
    let files: File[] = [];
    let name: string | undefined;
    try {
      if (items.length) {
        const r = await collectFolderDrop(items);
        files = [...r.folders.flatMap((f) => f.files), ...r.looseFiles];
        if (r.folders.length === 1 && r.folders[0].name) name = r.folders[0].name;
      } else {
        files = Array.from(e.dataTransfer.files || []);
      }
    } catch {
      files = Array.from(e.dataTransfer.files || []);
    }
    if (files.length) onUploadFiles(files, name);
  };

  useEffect(() => saveCols(cols), [cols]);

  // 分配成功后 items 会变少：把已不存在的选中项清掉
  useEffect(() => {
    setSelected((prev) => {
      if (!prev) return null;
      const alive = new Set(items.map((x) => x.id));
      const ids = prev.ids.filter((id) => alive.has(id));
      return ids.length ? { ...prev, ids } : null;
    });
  }, [items]);

  useEffect(() => {
    if (view !== 'days' && view !== 'list') setSelected(null);
  }, [view]);

  // 进入定位视图：重置选择 / 搜索；未知日期默认今天
  useEffect(() => {
    if (view !== 'locate' || !target) return;
    setChosenPlace(null);
    setChosenDetail(null);
    setChosenLoading(false);
    setChosenError(null);
    chosenReq.current += 1;
    setQ('');
    setPois([]);
    setLocateDate(target.day || today());
  }, [view, target]);

  // 地名搜索（防抖 500ms）；已有地点是在本地列表里过滤
  useEffect(() => {
    if (view !== 'locate' || chosenPlace || draft) return;
    if (searchTimer.current) window.clearTimeout(searchTimer.current);
    const kw = q.trim();
    if (!kw) {
      setPois([]);
      setSearching(false);
      return;
    }
    searchTimer.current = window.setTimeout(async () => {
      setSearching(true);
      try {
        const r = await onSearchPoi(kw);
        setPois(r.slice(0, 20));
      } catch {
        setPois([]);
      } finally {
        setSearching(false);
      }
    }, 500);
    return () => {
      if (searchTimer.current) window.clearTimeout(searchTimer.current);
    };
  }, [q, view, chosenPlace, draft, onSearchPoi]);

  const groups = useMemo(() => {
    const map = new Map<string | null, ImportItem[]>();
    for (const it of items) {
      const k = it.day;
      const arr = map.get(k);
      if (arr) arr.push(it);
      else map.set(k, [it]);
    }
    const keys = [...map.keys()].sort((a, b) => {
      if (a === null && b === null) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return b.localeCompare(a);
    });
    for (const k of keys) {
      map.get(k)!.sort((a, b) => {
        const ta = Number(a.takenAt) || 0;
        const tb = Number(b.takenAt) || 0;
        return ta !== tb ? ta - tb : a.name.localeCompare(b.name, 'zh-Hans-CN');
      });
    }
    return keys.map((k) => ({ day: k, items: map.get(k)! }));
  }, [items]);

  const selectedCount = selected?.ids.length || 0;

  const toggle = useCallback((it: ImportItem) => {
    const day = it.day ?? null;
    setSelected((prev) => {
      if (!prev || prev.day !== day) return { day, ids: [it.id] };
      const has = prev.ids.includes(it.id);
      const ids = has ? prev.ids.filter((x) => x !== it.id) : [...prev.ids, it.id];
      return ids.length ? { day, ids } : null;
    });
  }, []);

  const selectAll = (day: string | null) => {
    const list = items.filter((x) => (x.day ?? null) === day);
    setSelected((prev) => (prev && prev.day === day && prev.ids.length === list.length ? null : { day, ids: list.map((x) => x.id) }));
  };

  const title =
    view === 'list' ? t('导入照片') : view === 'days' ? t('按天整理') : t('定位地点');
  const canBack = view === 'days' || view === 'locate';

  const assignRunning = job?.state === 'running';
  const assignPct =
    job && job.totalBytes > 0
      ? Math.min(100, Math.round((job.doneBytes / job.totalBytes) * 100))
      : job && job.total > 0
        ? Math.min(100, Math.round((job.done / job.total) * 100))
        : 0;

  const selectedDayLabel = selected ? (selected.day ? dayLabel(selected.day, lang, t) : t('未知日期')) : '';

  /**
   * 选中「我的地点」后先读取它的到访信息，让用户看清楚「并入哪一次 / 还是新建」再确认。
   * 用户可能在请求返回前换了另一个地点：用递增序号丢弃旧响应。
   */
  const loadExistingPlace = useCallback(async (p: Place) => {
    const seq = ++chosenReq.current;
    setChosenLoading(true);
    setChosenError(null);
    setChosenDetail(null);
    try {
      const d = await api.place(p.id);
      if (seq === chosenReq.current) setChosenDetail(d);
    } catch (e: any) {
      if (seq === chosenReq.current) setChosenError(e?.message || String(e));
    } finally {
      if (seq === chosenReq.current) setChosenLoading(false);
    }
  }, []);

  const clearChosen = useCallback(() => {
    chosenReq.current += 1;
    setChosenPlace(null);
    setChosenDetail(null);
    setChosenLoading(false);
    setChosenError(null);
    setQ('');
  }, []);

  const renderUploadProgress = () => {
    if (!uploading) return null;
    const basis = uploading.done + (uploading.current ? uploading.pct : 0);
    const pct =
      uploading.total > 0 ? Math.min(100, Math.round((basis / uploading.total) * 100)) : 0;
    return (
      <div className="import-progress">
        <div className="import-progress-track">
          <div className="import-progress-bar" style={{ width: `${pct}%` }} />
        </div>
        <div className="import-progress-text">
          {t('正在导入 {done} / {total}', { done: uploading.done, total: uploading.total })}
          {uploading.failed > 0 && (
            <span className="import-progress-meta">{t('失败 {n}', { n: uploading.failed })}</span>
          )}
          {uploading.current && <span className="import-progress-meta">{uploading.current}</span>}
        </div>
      </div>
    );
  };

  const renderProgress = () => {
    if (!session) return null;
    if (session.status === 'scanning') {
      const pct = session.total > 0 ? Math.round((session.scanned / session.total) * 100) : 0;
      return (
        <div className="import-progress">
          <div className="import-progress-track">
            <div
              className={'import-progress-bar' + (session.total > 0 ? '' : ' indeterminate')}
              style={session.total > 0 ? { width: `${pct}%` } : undefined}
            />
          </div>
          <div className="import-progress-text">
            {t('正在读取拍摄时间… {done} / {total}', {
              done: session.scanned,
              total: session.total || '—',
            })}
            <span className="import-progress-meta">
              {t('已就绪 {n}', { n: session.remaining })}
              {session.duplicates > 0 ? ' · ' + t('重复 {n}', { n: session.duplicates }) : ''}
              {session.errors > 0 ? ' · ' + t('失败 {n}', { n: session.errors }) : ''}
            </span>
          </div>
        </div>
      );
    }
    if (session.status === 'assigning' || assignRunning) {
      return (
        <div className="import-progress">
          <div className="import-progress-track">
            <div className="import-progress-bar" style={{ width: `${assignPct}%` }} />
          </div>
          <div className="import-progress-text">
            {t('正在入库 {done} / {total}', {
              done: job?.done ?? 0,
              total: job?.total ?? 0,
            })}
            {job?.current ? <span className="import-progress-meta">{job.current}</span> : null}
          </div>
        </div>
      );
    }
    return null;
  };

  const renderDuplicates = () => {
    if (!session || session.duplicates <= 0) return null;
    const samples = (session.duplicateSamples || []).slice(0, 3);
    return (
      <div className="import-note">
        {t('已跳过 {n} 个重复（照片库里已有，或本批次重复）', { n: session.duplicates })}
        {samples.length > 0 && (
          <span className="import-note-detail">
            {' '}
            {samples
              .map((s) =>
                s.batch
                  ? t('本批次重复')
                  : `${s.placeName || t('未知地点')} · ${String(s.visitDate || '').replace(/-/g, '.')}`
              )
              .join(' · ')}
          </span>
        )}
      </div>
    );
  };

  const renderList = () => {
    const importedCount = session
      ? Math.max(0, (Number(session.total) || 0) - (Number(session.duplicates) || 0) - (Number(session.errors) || 0))
      : 0;

    if (!session) {
      return (
        <div className="import-body">
          <div className="import-intro">
            <div className="import-intro-icon" aria-hidden="true">🖼️</div>
            <h2 className="import-intro-title">{t('批量导入照片和视频')}</h2>
            {loading ? (
              <p className="import-loading">{t('正在准备…')}</p>
            ) : (
              <div
                className={'import-dropzone' + (dragOver ? ' on' : '')}
                role="button"
                tabIndex={0}
                onClick={pickFiles}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    pickFiles();
                  }
                }}
              >
                <div className="import-drop-icon" aria-hidden="true">⬆</div>
                <div className="import-drop-title">{t('把照片 / 视频拖到这里')}</div>
                <div className="import-drop-sub">{t('或点击选择文件（可一次选多张）')}</div>
              </div>
            )}
            <p className="import-intro-text">
              {t('应用会读取每张照片 / 视频的拍摄时间，按天整理后让你逐天、逐批钉到地图上。')}
            </p>
            <p className="import-intro-text">{t('原文件全程只读；只有你定位并确认后，才会复制进素材库。')}</p>
            {error && <p className="import-error">{error}</p>}
          </div>
        </div>
      );
    }

    return (
      <>
        <div className="import-body">
          <div className="import-folder">
            <span className="import-folder-icon" aria-hidden="true">📥</span>
            <span className="import-folder-name" title={session.rootPath || session.rootName}>
              {session.rootName}
            </span>
            <span className="import-folder-meta">
              {t('已导入 {n} 个', { n: importedCount })} · {t('待整理 {n} 个', { n: session.remaining })}
            </span>
          </div>

          {session.sourceKind !== 'upload' && (
            <div className="import-legacy">
              <div>
                {t('这次导入来自旧版「选择文件夹」；新版改为把照片 / 视频拖进来。')}
              </div>
              <button
                type="button"
                className="ghost tiny"
                onClick={() => setConfirmDiscard(true)}
                disabled={busy}
              >
                {t('放弃并改用拖入')}
              </button>
            </div>
          )}

          {renderUploadProgress()}
          {canUpload && (
            <div
              className={'import-drop-row' + (dragOver ? ' on' : '')}
              role="button"
              tabIndex={0}
              onClick={pickFiles}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  pickFiles();
                }
              }}
            >
              <span className="import-drop-row-plus" aria-hidden="true">＋</span>
              {t('把更多照片 / 视频拖进来，或选择文件')}
            </div>
          )}
          {renderProgress()}
          {renderDuplicates()}
          {session.errors > 0 && (
            <div className="import-note">{t('{n} 个文件读取失败，已跳过', { n: session.errors })}</div>
          )}
          {session.status === 'error' && (
            <div className="import-error-box">
              <p>{session.error || t('这次导入没有可用的照片')}</p>
              {session.remaining > 0 && (
                <button type="button" className="primary" onClick={onResume} disabled={busy}>
                  {t('继续整理已读取的照片')}
                </button>
              )}
              <button type="button" className="ghost" onClick={onDiscard}>
                {t('放弃这次导入')}
              </button>
            </div>
          )}
          {session.status === 'interrupted' && (
            <div className="import-error-box">
              <p>{t('上次导入在读取文件时被中断（服务重启 / 关闭），已经读到 {n} 个文件。', { n: session.remaining })}</p>
              {session.remaining > 0 && (
                <button type="button" className="primary" onClick={onResume} disabled={busy}>
                  {t('继续整理已读取的照片')}
                </button>
              )}
            </div>
          )}

          <div className="import-toolbar">
            <span className="import-toolbar-title">{t('全部文件')}</span>
            <label className="import-cols">
              <span>{t('每行')}</span>
              <Segmented
                size="sm"
                variant="radio"
                ariaLabel={t('导入照片每行张数')}
                options={COLS.map((n) => ({ id: String(n), label: t('{n} 张', { n }) }))}
                value={String(cols)}
                onChange={(id) => setCols(Number(id))}
              />
            </label>
          </div>

          {items.length > 0 ? (
            <div className="import-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
              {items.map((it) => (
                <Tile key={it.id} item={it} selected={false} selectable={false} onToggle={() => undefined} />
              ))}
            </div>
          ) : (
            session.status !== 'scanning' && (
              <p className="import-empty">{t('这里还没有可整理的照片。')}</p>
            )
          )}
        </div>

        <div className="panel-foot import-foot">
          {confirmDiscard ? (
            <>
              <button type="button" className="ghost" onClick={() => setConfirmDiscard(false)} disabled={busy}>
                {t('取消')}
              </button>
              <button
                type="button"
                className="primary danger"
                onClick={() => {
                  setConfirmDiscard(false);
                  onDiscard();
                }}
                disabled={busy}
              >
                {t('确定放弃（不动原图）')}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="ghost" onClick={() => setConfirmDiscard(true)} disabled={busy}>
                {t('放弃导入')}
              </button>
              {session.status === 'interrupted' || session.status === 'error' ? (
                <button type="button" className="primary" onClick={onClose} disabled={busy}>
                  {t('关闭')}
                </button>
              ) : (
                <button
                  type="button"
                  className="primary"
                  onClick={onStartOrganize}
                  disabled={
                    session.status === 'scanning' ||
                    session.remaining === 0 ||
                    busy ||
                    Boolean(uploading)
                  }
                >
                  {uploading
                    ? t('正在导入…')
                    : session.status === 'scanning'
                      ? t('正在整理…')
                      : t('开始整理（{n} 个）', { n: session.remaining })}
                </button>
              )}
            </>
          )}
        </div>
      </>
    );
  };

  const renderDays = () => {
    if (!session) return null;
    if (!items.length) {
      return (
        <div className="import-body">
          <div className="import-done">
            <div className="import-done-icon" aria-hidden="true">✓</div>
            <h2>{t('全部整理完成')}</h2>
            <p>{t('这次导入的 {n} 个照片 / 视频都已经钉到地图上了。', { n: session.total - session.duplicates })}</p>
            <button type="button" className="primary" onClick={onClose}>
              {t('完成')}
            </button>
          </div>
        </div>
      );
    }
    return (
      <>
        <div className="import-body">
          <div className="import-toolbar">
            <span className="import-toolbar-title">
              {t('还剩 {n} 个 · {d} 天', { n: session.remaining, d: groups.length })}
            </span>
            <label className="import-cols">
              <span>{t('每行')}</span>
              <Segmented
                size="sm"
                variant="radio"
                ariaLabel={t('导入照片每行张数')}
                options={COLS.map((n) => ({ id: String(n), label: t('{n} 张', { n }) }))}
                value={String(cols)}
                onChange={(id) => setCols(Number(id))}
              />
            </label>
          </div>
          {renderProgress()}

          <div className="import-days">
            {groups.map((g) => {
              const allSelected = selected?.day === g.day && selected.ids.length === g.items.length;
              return (
                <section className="import-day" key={g.day ?? 'unknown'}>
                  <div className="import-day-head">
                    <div className="import-day-title">
                      {g.day ? dayLabel(g.day, lang, t) : t('未知日期')}
                      <span className="import-day-count">{t('{n} 个', { n: g.items.length })}</span>
                    </div>
                    <div className="import-day-actions">
                      <button
                        type="button"
                        className="ghost tiny"
                        onClick={() => selectAll(g.day)}
                        disabled={busy}
                      >
                        {allSelected ? t('取消全选') : t('全选')}
                      </button>
                      <button
                        type="button"
                        className="ghost tiny"
                        onClick={() => onLocate(g.items.map((x) => x.id), g.day)}
                        disabled={busy || assignRunning}
                      >
                        {t('定位地点')}
                      </button>
                    </div>
                  </div>
                  <div
                    className="import-grid"
                    style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
                  >
                    {g.items.map((it) => (
                      <Tile
                        key={it.id}
                        item={it}
                        selected={Boolean(selected?.ids.includes(it.id))}
                        selectable
                        onToggle={() => toggle(it)}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </div>

        <div className="panel-foot import-foot">
          <button type="button" className="ghost" onClick={onBackToList} disabled={busy || assignRunning}>
            {t('返回总览')}
          </button>
          {selectedCount > 0 ? (
            <button
              type="button"
              className="primary"
              onClick={() => selected && onLocate(selected.ids, selected.day)}
              disabled={busy || assignRunning}
              title={selectedDayLabel}
            >
              {t('为选中的 {n} 个定位', { n: selectedCount })}
            </button>
          ) : (
            <button type="button" className="ghost" onClick={onClose} disabled={assignRunning}>
              {t('收起到后台')}
            </button>
          )}
        </div>
      </>
    );
  };

  const renderLocate = () => {
    if (!target) return null;
    const count = target.itemIds.length;
    const day = target.day;
    const finalDate = day || locateDate;
    const sameVisit = chosenDetail?.visits.find((v) => v.date === finalDate) || null;
    const recentVisits = (chosenDetail?.visits || [])
      .slice()
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))
      .slice(0, 5);
    const placeMatches = places
      .filter((p) => p.kind !== 'wishlist')
      .filter((p) => matchesPlace(p, q))
      .sort((a, b) => {
        const ad = a.last_date || '';
        const bd = b.last_date || '';
        if (day) {
          const am = ad === day ? 1 : 0;
          const bm = bd === day ? 1 : 0;
          if (am !== bm) return bm - am;
        }
        return bd.localeCompare(ad);
      })
      .slice(0, 40);

    const canConfirm =
      Boolean(finalDate) &&
      !busy &&
      !assignRunning &&
      (draft
        ? true
        : Boolean(chosenPlace && chosenDetail && !chosenLoading && !chosenError));

    return (
      <>
        <div className="import-body">
          {renderProgress()}
          <div className="import-locate-summary">
            <div className="import-locate-day">
              {day ? dayLabel(day, lang, t) : t('未知日期')}
              <span className="import-day-count">{t('{n} 个', { n: count })}</span>
            </div>
            {!day && (
              <label className="import-date">
                <span>{t('这些照片是哪一天拍的？')}</span>
                <DatePicker value={locateDate} onChange={setLocateDate} />
              </label>
            )}
          </div>

          {chosenPlace ? (
            <div className="import-place-chosen">
              <div className="import-place-chosen-head">
                <div className="import-place-chosen-main">
                  <div className="import-place-chosen-name">{chosenPlace.name}</div>
                  <div className="import-place-chosen-meta">
                    {[tp(chosenPlace.province || ''), chosenPlace.city, chosenPlace.county]
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
                <button
                  type="button"
                  className="ghost tiny"
                  onClick={clearChosen}
                  disabled={busy}
                >
                  {t('重新选择地点')}
                </button>
              </div>

              {chosenLoading && <p className="import-hint">{t('正在读取这个地点的到访…')}</p>}
              {chosenError && (
                <div className="import-error-box">
                  <p>{t('读取到访失败：{msg}', { msg: chosenError })}</p>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => void loadExistingPlace(chosenPlace)}
                  >
                    {t('重试')}
                  </button>
                </div>
              )}

              {chosenDetail && (
                <div className="import-visit-info">
                  <div className="import-visit-title">
                    {sameVisit ? t('这一天已有到访') : t('这一天还没有到访')}
                  </div>
                  {sameVisit ? (
                    <>
                      <div className="import-visit-date">
                        {dayLabel(sameVisit.date, lang, t)}
                        {sameVisit.title ? (
                          <span className="import-visit-sub"> · {sameVisit.title}</span>
                        ) : null}
                      </div>
                      {sameVisit.note && <p className="import-visit-note">{sameVisit.note}</p>}
                      <div className="import-visit-meta">
                        {t('已有 {n} 个照片 / 视频', { n: sameVisit.media.length })}
                      </div>
                      <p className="import-hint">
                        {t('确认后这 {n} 个会并入这次到访，不会新建。', { n: count })}
                      </p>
                    </>
                  ) : (
                    <p className="import-hint">
                      {t('确认后会新建一次 {date} 的到访。', { date: dayLabel(finalDate, lang, t) })}
                    </p>
                  )}

                  {recentVisits.length > 0 && (
                    <div className="import-visit-recent">
                      <div className="import-list-title">{t('这个地点最近的到访')}</div>
                      {recentVisits.map((v) => (
                        <div className="import-visit-row" key={v.id}>
                          <span className="import-visit-row-date">{v.date.replace(/-/g, '.')}</span>
                          <span className="import-visit-row-title">{v.title || '—'}</span>
                          <span className="import-visit-row-n">{t('{n} 个', { n: v.media.length })}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              <p className="import-hint">
                {t('已有地点不会移动位置；如果位置不对，请搜地名新建一个地点。')}
              </p>
            </div>
          ) : draft ? (
            <div className="import-draft">
              <label className="import-field">
                <span>{t('地点名称')}</span>
                <input
                  value={draft.name}
                  onChange={(e) => onDraftChange({ name: e.target.value, nameTouched: true })}
                  placeholder={t('未命名地点')}
                />
              </label>
              <div className="import-draft-meta">
                {[draft.addr?.province, draft.addr?.city, draft.addr?.county].filter(Boolean).join(' · ') || t('定位中…')}
              </div>
              <div className="import-draft-coords">
                {draft.lng.toFixed(5)}, {draft.lat.toFixed(5)}
              </div>
              <p className="import-hint">
                {t('拖动地图上的打标箭头精调位置；松手后名称 / 行政区会自动更新。')}
              </p>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  onClearDraft();
                  setQ('');
                }}
              >
                {t('重新输入地名')}
              </button>
            </div>
          ) : (
            <>
              <div className="import-search">
                <input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t('搜地名，或直接在上面选一个已有地点')}
                  autoFocus
                  spellCheck={false}
                />
              </div>

              {placeMatches.length > 0 && (
                <div className="import-place-list">
                  <div className="import-list-title">{t('我的地点')}</div>
                  {placeMatches.map((p) => (
                    <button
                      type="button"
                      key={p.id}
                      className="import-place-row"
                      onClick={() => {
                        setChosenPlace(p);
                        onPickExisting(p);
                        onFlyTo(p.lng, p.lat, 13);
                        void loadExistingPlace(p);
                      }}
                    >
                      <span className="import-place-name">{p.name}</span>
                      <span className="import-place-meta">
                        {[p.province, p.city, p.county].filter(Boolean).join(' · ')}
                      </span>
                      {p.last_date && (
                        <span className="import-place-date">{p.last_date.replace(/-/g, '.')}</span>
                      )}
                    </button>
                  ))}
                </div>
              )}

              {(searching || pois.length > 0) && (
                <div className="import-place-list">
                  <div className="import-list-title">{searching ? t('搜索中…') : t('地图上的地名（新建地点）')}</div>
                  {pois.map((p, i) => (
                    <button
                      type="button"
                      key={`${p.name}-${p.lnglat}-${i}`}
                      className="import-place-row"
                      onClick={() => {
                        onPickPoi(p);
                        setPois([]);
                        setQ(p.name);
                      }}
                    >
                      <span className="import-place-name">{p.name}</span>
                      <span className="import-place-meta">{p.address || '—'}</span>
                    </button>
                  ))}
                </div>
              )}

              {!q.trim() && (
                <p className="import-hint">
                  {t('输入地名会同时搜索「我的地点」和天地图地名；选天地图结果后地图上会出现可拖动的打标箭头。')}
                </p>
              )}
            </>
          )}
        </div>

        <div className="panel-foot import-foot">
          <button type="button" className="ghost" onClick={onCancelLocate} disabled={assignRunning}>
            {t('返回按天整理')}
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => onConfirm({ date: finalDate, place: chosenPlace })}
            disabled={!canConfirm}
          >
            {assignRunning
              ? t('正在入库…')
              : chosenPlace
                ? sameVisit
                  ? t('确认并入「{name}」这 {n} 个', { name: chosenPlace.name, n: count })
                  : t('确认并新建到访，加入这 {n} 个', { n: count })
                : t('保存并加入这 {n} 个', { n: count })}
          </button>
        </div>
      </>
    );
  };

  return (
    <aside
      className={'panel import-panel' + (dragOver ? ' drag-over' : '')}
      aria-label={t('导入照片')}
      onDragOver={(e) => {
        if (!canUpload) return;
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false);
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      <div className="panel-head">
        {canBack && (
          <button
            type="button"
            className="icon import-back"
            onClick={view === 'locate' ? onCancelLocate : onBackToList}
            aria-label={t('返回')}
            title={t('返回')}
            disabled={assignRunning}
          >
            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
              <path
                d="M10 3 5 8l5 5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        )}
        <span className="title">{title}</span>
        <button className="icon" onClick={onClose} aria-label={t('关闭')} title={t('关闭')}>
          <CloseIcon />
        </button>
      </div>

      {error && <div className="import-error-bar">{error}</div>}

      {view === 'list' && renderList()}
      {view === 'days' && renderDays()}
      {view === 'locate' && renderLocate()}

      {job?.state === 'done' && job.failed > 0 && view === 'locate' && (
        <div className="import-error-bar">
          {t('有 {n} 个文件入库失败，可以在列表里重试或放弃', { n: job.failed })}
        </div>
      )}

      <input
        ref={fileInputRef}
        className="import-file-input"
        type="file"
        multiple
        accept="image/*,video/*,.heic,.heif,.jpg,.jpeg,.png,.webp,.gif,.bmp,.mp4,.mov,.m4v,.webm,.avi,.mkv"
        onChange={(e) => handleFileList(e.target.files)}
      />
    </aside>
  );
}
