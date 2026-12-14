import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { api } from '../lib/api';
import type { MediaItem, PlaceDetail, Visit } from '../lib/types';
import { useT } from '../i18n';
import CloseIcon from './CloseIcon';
import './HandCards.css';

/**
 * 手牌展示（D-590，创意来自小红书「年度存档」小工具）：
 * 这次到访的照片像摊在手心里的一叠相纸 —— 中间一张正面、左右各露一张斜边；
 * 左右滑 / 点两侧切一张，点中间进放大，点「全部 N 张」进照片墙。
 *
 * 数据：`place.visits` 里**有照片的到访**按日期升序 = 站点；一次到访的照片 = 手牌。
 * 分享页与本地正式界面共用（`api.thumbUrl` / `api.previewUrl` 在分享页被 guestApi 改写）。
 */
interface Props {
  /** 单地点模式：从这里的地点到访里生成站点 */
  place?: PlaceDetail;
  /** 从哪次到访打开（地点详情里的「手牌」按钮传 v.id；地图浮钮传最近一次） */
  initialVisitId?: string;
  /** 2026-12-08：跨地点队列（仅手牌分享用），优先于 place */
  queue?: { place: PlaceDetail; visit: Visit }[];
  initialIndex?: number;
  onClose: () => void;
  /**
   * 2026-12-08（仅手牌分享 v2）：嵌在年度存档地图里的手牌层 ——
   * 背景从透明渐变到暗、整组内容压在底部，地图和当前标点留在上面。
   */
  variant?: 'modal' | 'map';
  /** 受控站索引（地图点标点 / 上一站·下一站都由外层管）；不传则组件自己管 */
  index?: number;
  onIndexChange?: (index: number) => void;
  /** 地图版用：当前站的天光（给照片计数行换浅色字） */
  sky?: string;
}

const photosOf = (v: Visit): MediaItem[] => (v.media || []).filter((m) => m.kind === 'photo');
const shortDate = (d: string) => (d ? d.slice(5).replace('-', '.') : '');
const byDate = (a: Visit, b: Visit) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

/** 日期 · 省 · 市（直辖市 / 港澳的省市同名时只留一个，2026-12-08） */
const placeLine = (p: PlaceDetail, date: string): string =>
  [...new Set([date, p.province, p.city].filter(Boolean) as string[])].join(' · ');

export default function HandCards({
  place: placeProp,
  initialVisitId,
  queue,
  initialIndex,
  onClose,
  variant = 'modal',
  index,
  onIndexChange,
  sky,
}: Props) {
  const t = useT();
  const mapSheet = variant === 'map';
  const stations = useMemo<{ place: PlaceDetail; visit: Visit }[]>(() => {
    if (queue && queue.length) return queue;
    if (!placeProp) return [];
    return [...placeProp.visits]
      .filter((v) => photosOf(v).length > 0)
      .sort(byDate)
      .map((v) => ({ place: placeProp, visit: v }));
  }, [placeProp, queue]);
  const [vIdxState, setVIdxState] = useState(() => {
    if (queue && queue.length) return Math.max(0, Math.min(initialIndex ?? 0, queue.length - 1));
    if (!placeProp) return 0;
    const list = [...placeProp.visits].filter((v) => photosOf(v).length > 0).sort(byDate);
    return Math.max(0, list.findIndex((v) => v.id === initialVisitId));
  });
  /** 2026-12-08：支持受控站索引 —— 地图点标点 / 「下一站」都从外层改（地图要跟着飞） */
  const controlled = typeof index === 'number';
  const vIdx = controlled
    ? Math.max(0, Math.min(index as number, Math.max(0, stations.length - 1)))
    : vIdxState;
  const setVIdx = useCallback(
    (next: number) => {
      setVIdxState(next);
      onIndexChange?.(next);
    },
    [onIndexChange]
  );
  const cur = stations[Math.min(vIdx, Math.max(0, stations.length - 1))];
  const visit: Visit | undefined = cur?.visit;
  const placeOf: PlaceDetail | undefined = cur?.place;
  const photos = useMemo(() => (visit ? photosOf(visit) : []), [visit]);

  const [idx, setIdx] = useState(0);
  const [viewer, setViewer] = useState<number | null>(null);
  const [wall, setWall] = useState(false);
  const [w, setW] = useState(390);
  const [h, setH] = useState(800);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef({ x: 0, y: 0, active: false, decided: false, horizontal: false, dx: 0 });
  const suppress = useRef(false);

  /** 换站：照片回到第一张、关掉放大 / 照片墙 */
  useEffect(() => {
    setIdx(0);
    setViewer(null);
    setWall(false);
  }, [vIdx]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      setW(el.clientWidth);
      setH(el.clientHeight);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /** 遮罩打开时锁住页面滚动（分享页 / 本地都一样） */
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const goPhoto = useCallback(
    (d: number) =>
      setIdx((i) => Math.min(Math.max(0, i + d), Math.max(0, photos.length - 1))),
    [photos.length]
  );
  /** 2026-12-14（地图版照小红书工具）：点任意一张手牌进放大页；关掉后手牌停在最后看的那张 */
  const closeViewer = useCallback(() => {
    if (mapSheet && viewer !== null) setIdx(viewer);
    setViewer(null);
  }, [mapSheet, viewer]);
  const goVisit = useCallback(
    (d: number) => {
      const next = Math.min(Math.max(0, vIdx + d), Math.max(0, stations.length - 1));
      if (next !== vIdx) setVIdx(next);
    },
    [vIdx, stations.length, setVIdx]
  );

  /** Esc 分层：放大 → 照片墙 → 收起；左右方向键切照片 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (viewer !== null) closeViewer();
        else if (wall) setWall(false);
        else onClose();
        return;
      }
      if (e.key === 'ArrowRight') {
        if (viewer !== null) setViewer((i) => Math.min((i ?? 0) + 1, photos.length - 1));
        else goPhoto(1);
      } else if (e.key === 'ArrowLeft') {
        if (viewer !== null) setViewer((i) => Math.max((i ?? 0) - 1, 0));
        else goPhoto(-1);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [viewer, wall, photos.length, goPhoto, onClose, closeViewer]);

  const stageW = Math.min(w || 390, 760);
  const stageH = h || 800;
  /**
   * 2026-12-08 用户实测：整体放大一档后再「稍小一点」——
   * 桌面卡片最大约 386（原 300），手机约 217（原 214）；字号沿用现有 --fs-* 层级。
   * 尺寸按可用高度收（扣掉上下文字 / 按钮占位），保证放大后仍完整落在视口里。
   */
  const wide = stageW > 480;
  const byWidth = Math.round(stageW * (wide ? 0.62 : 0.58));
  // 上下文字 / 按钮占位（按现有字号层级估）：有笔记再多留一行；地图内嵌版更紧凑
  const chromeH = mapSheet ? 300 : 372 + (visit?.note ? 46 : 0);
  const byHeight = Math.round(((stageH - chromeH - 8) - 39) / 1.28 + 18);
  // 2026-12-08 用户实测：放大后再「稍小一点」——桌面 ×0.92、手机 ×0.96
  // 2026-12-14 地图版照小红书工具：卡宽 = 屏宽 × 0.55（手机 390 → 215），桌面封顶 320；
  // 卡组中心在屏高 48%、计数行贴在卡组下方 16px（CSS 里按 --hc-h 算）。
  const mapByHeight = Math.round((stageH * 0.62 - 16) / 1.28);
  const fitW = mapSheet
    ? Math.min(Math.round(stageW * 0.55), 280, mapByHeight)
    : Math.min(byWidth, wide ? 420 : 228, byHeight);
  const cardW = Math.max(150, Math.round(fitW * (mapSheet ? 1 : wide ? 0.92 : 0.96)));
  const photoH = Math.round((cardW - 18) * 1.28);
  const cardH = 9 + photoH + 30;
  const fanVars = { '--hc-w': `${cardW}px`, '--hc-h': `${cardH}px` } as CSSProperties;

  const onDown = (e: React.PointerEvent) => {
    drag.current = {
      x: e.clientX,
      y: e.clientY,
      active: true,
      decided: false,
      horizontal: false,
      dx: 0,
    };
    suppress.current = false;
  };
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d.active) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.decided) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      d.decided = true;
      d.horizontal = Math.abs(dx) > Math.abs(dy) * 1.2;
    }
    if (d.horizontal) d.dx = dx;
  };
  const onUp = () => {
    const d = drag.current;
    if (!d.active) return;
    d.active = false;
    if (!d.horizontal) return;
    if (Math.abs(d.dx) > 8) suppress.current = true;
    if (d.dx < -40) goPhoto(1);
    else if (d.dx > 40) goPhoto(-1);
  };

  const cardStyle = (off: number): CSSProperties => {
    const ax = Math.abs(off);
    if (ax > 1) {
      return {
        opacity: 0,
        zIndex: 1,
        pointerEvents: 'none',
        transform: `translate3d(${(off > 0 ? 1 : -1) * cardW * 0.9}px, 26px, 0) rotate(${
          (off > 0 ? 1 : -1) * 14
        }deg) scale(.9)`,
      };
    }
    return {
      opacity: 1,
      zIndex: 30 - ax * 10,
      transform: `translate3d(${off * cardW * 0.36}px, ${ax * 16}px, 0) rotate(${
        off * 10
      }deg) scale(${1 - ax * 0.14})`,
    };
  };

  const close = (
    <button type="button" className="hc-close" onClick={onClose} aria-label={t('关闭')}>
      <CloseIcon size={22} />
    </button>
  );

  const rootClass = mapSheet ? 'hc-root is-map' : 'hc-root';

  if (!stations.length || !visit || !placeOf) {
    return (
      <div className={rootClass} role="dialog" aria-modal="true" aria-label={t('手牌看照片')}>
        <div className="hc-backdrop" onClick={onClose} />
        <div className="hc-stage" ref={stageRef} onClick={(e) => e.target === e.currentTarget && onClose()}>
          <div className="hc-empty">{t('这次到访还没有照片')}</div>
          {close}
        </div>
      </div>
    );
  }

  const from = Math.max(0, idx - 2);
  const to = Math.min(photos.length, idx + 3);
  const prevVisit = stations[vIdx - 1]?.visit;
  const nextVisit = stations[vIdx + 1]?.visit;

  return (
    <div
      className={rootClass}
      role="dialog"
      aria-modal="true"
      aria-label={t('手牌看照片')}
      data-sky={sky}
      style={mapSheet ? fanVars : undefined}
    >
      {!mapSheet && <div className="hc-backdrop" onClick={onClose} />}
      <div
        className={wall ? 'hc-stage is-wall-open' : 'hc-stage'}
        ref={stageRef}
        onClick={mapSheet ? undefined : (e) => e.target === e.currentTarget && onClose()}
      >
        {!mapSheet && (
          <header className="hc-head">
            <div className="hc-kicker">
              {placeLine(placeOf, visit.date)}
            </div>
            <h2 className="hc-title">{placeOf.name}</h2>
            <div className="hc-sub">
              {[
                placeOf.county,
                queue && queue.length
                  ? t('第 {n} / {total} 站', { n: vIdx + 1, total: stations.length })
                  : t('第 {n} / {total} 次到访', { n: vIdx + 1, total: stations.length }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </header>
        )}

        <div
          className="hc-fan"
          style={fanVars}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          {photos.slice(from, to).map((p, i) => {
            const abs = from + i;
            const off = abs - idx;
            return (
              <div
                key={p.id}
                className={off === 0 ? 'hc-card is-center' : 'hc-card'}
                style={cardStyle(off)}
                onClick={() => {
                  if (suppress.current) {
                    suppress.current = false;
                    return;
                  }
                  // 2026-12-14 地图版照小红书工具：点任意一张都进放大页（关掉后停在那张）
                  if (mapSheet) {
                    setViewer(abs);
                    return;
                  }
                  if (off === 0) setViewer(idx);
                  else setIdx(abs);
                }}
              >
                <div className="hc-photo" style={{ height: photoH }}>
                  <img src={api.thumbUrl(p.id)} alt="" draggable={false} />
                </div>
                <div className="hc-foot">
                  <b>{placeOf.name}</b>
                  <em>{shortDate(visit.date)}</em>
                </div>
              </div>
            );
          })}
        </div>

        <div className="hc-meta">
          <button
            type="button"
            className="hc-nav"
            onClick={() => goPhoto(-1)}
            disabled={idx <= 0}
            aria-label={t('上一张')}
          >
            ‹
          </button>
          <span className="hc-count">
            {mapSheet && photos.length === 1
              ? `共 ${photos.length} 张`
              : `${idx + 1} / ${photos.length}`}
          </span>
          <button type="button" className="hc-all" onClick={() => setWall(true)}>
            {mapSheet ? '全部' : t('全部 {n} 张', { n: photos.length })}
          </button>
          <button
            type="button"
            className="hc-nav"
            onClick={() => goPhoto(1)}
            disabled={idx >= photos.length - 1}
            aria-label={t('下一张')}
          >
            ›
          </button>
        </div>

        {!mapSheet && visit.note ? <p className="hc-note">{visit.note}</p> : null}

        {!mapSheet && stations.length > 1 && (
          <div className="hc-stations">
            <button
              type="button"
              className="hc-station"
              disabled={!prevVisit}
              onClick={() => goVisit(-1)}
            >
              {t('上一站')}
            </button>
            <span className="hc-station-mid">
              {vIdx + 1} / {stations.length}
            </span>
            <button
              type="button"
              className="hc-station next"
              disabled={!nextVisit}
              onClick={() => goVisit(1)}
            >
              {t('下一站')}
            </button>
          </div>
        )}

        {/* 2026-12-08 用户要求：关闭 X 从右上挪到整组内容正下方居中；地图版的 ✕ 在地图层右上 */}
        {!mapSheet && close}
      </div>

      {viewer !== null && photos[viewer] && (
        <div
          className="hc-viewer"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeViewer();
          }}
        >
          <button
            type="button"
            className="hc-close hc-viewer-close"
            onClick={closeViewer}
            aria-label={t('关闭')}
          >
            <CloseIcon size={22} />
          </button>
          <div className="hc-viewer-box">
            <img src={api.previewUrl(photos[viewer].id)} alt="" />
            <div className="hc-viewer-cap">
              <b>{placeOf.name}</b>
              <em>{visit.date}</em>
              <span>
                {viewer + 1} / {photos.length}
              </span>
            </div>
          </div>
          <button
            type="button"
            className="hc-viewer-nav l"
            onClick={() => setViewer((i) => Math.max(0, (i ?? 0) - 1))}
            disabled={viewer <= 0}
            aria-label={t('上一张')}
          >
            ‹
          </button>
          <button
            type="button"
            className="hc-viewer-nav r"
            onClick={() => setViewer((i) => Math.min(photos.length - 1, (i ?? 0) + 1))}
            disabled={viewer >= photos.length - 1}
            aria-label={t('下一张')}
          >
            ›
          </button>
        </div>
      )}

      {wall && (
        <div className="hc-wall" role="dialog" aria-modal="true">
          <div className="hc-wall-window">
            {/* 2026-12-08 用户要求：全部照片的标题 / 字号 / 关闭位置和手牌页保持一致 */}
            <header className="hc-head">
              <div className="hc-kicker">
                {placeLine(placeOf, visit.date)}
              </div>
              <h2 className="hc-title">{placeOf.name}</h2>
              <div className="hc-sub">
                {t('全部 {n} 张', { n: photos.length })} · {t('点一张回到那张')}
              </div>
            </header>
            <div className="hc-wall-scroll">
              <div className="hc-wall-grid">
                {photos.map((p, i) => (
                  <button
                    type="button"
                    key={p.id}
                    className={i === idx ? 'hc-wall-item cur' : 'hc-wall-item'}
                    onClick={() => {
                      setWall(false);
                      setIdx(i);
                    }}
                  >
                    <img src={api.thumbUrl(p.id)} alt="" loading="lazy" />
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              className="hc-close hc-wall-close"
              onClick={() => setWall(false)}
              aria-label={t('关闭')}
            >
              <CloseIcon size={22} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
