import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MediaItem, PlaceDetail, Visit } from '../lib/types';
import CloseIcon from '../ui/CloseIcon';
import LoginSkyOrb from '../ui/LoginSkyOrb';
import {
  fmtDotNoPad,
  MAP_H,
  MAP_W,
  mapSrcOf,
  provColor,
  SEASON_CN,
  SKIES,
  type Sky,
} from './mapProjection';
import './ShareMap.css';

/**
 * 2026-12-08（D-591 追加，用户反馈）：仅手牌分享 = **年度存档插画地图 + 城市标点**。
 * 2026-12-14 按用户手机实测「和小红书工具完全不一样」重做视觉与相机：
 *   - 天空 = 主项目欢迎页的四套天光（LoginBackdrop.css 的 `.lb-sky-*`）+ 日月挂件（`LoginSkyOrb`）；
 *   - 地图 = annual-report 的 `map-export-{sunrise,noon,sunset,night}.webp`，按站点季节切换；
 *   - 相机：全览 `k = 宽 × 1.026 / 1600`、地图上边压屏高 36%；站内页 `k = 屏宽 / 640`、标点压屏高 84%
 *     （照 annual-report `map.js` 的 `fullCam()` / `focusStation()`）；
 *   - 标点：76×30 省色底卡 + 68×23 白条（省 7px / 市 11px）、同城多站 = 三枚簇、当前站只显示当前标点标签；
 *   - 站内页头部「日期 · 季节 / 我在 + 城市（铁蒺藜体）」、底部「《上一站 / 下一站》」文字按钮 + 品牌角标，
 *     都不再压暗地图 —— 和年度存档小工具的站内页同一套。
 * 底图 / 锚点仿射 / 取色见 mapProjection.ts；不依赖 annual-report 的运行时。
 */

export interface MapStop {
  place: PlaceDetail;
  visit: Visit;
  photos: MediaItem[];
  x: number;
  y: number;
  city: string;
  province: string;
  color: string;
  season: number;
}

interface Props {
  stops: MapStop[];
  heading: string;
  activeIndex: number | null;
  onOpen: (index: number) => void;
  onBack: () => void;
  /** 站内页右上角 ✕：收起手牌、回地图全览 */
  onCloseCards: () => void;
  /** 最后一站的「看这一年》」：回封面（年度存档卡） */
  onFinish: () => void;
}

interface Cam {
  k: number;
  u: number;
  v: number;
}

interface Pin {
  id: string;
  city: string;
  province: string;
  x: number;
  y: number;
  color: string;
  count: number;
  firstIndex: number;
}

const clamp = (n: number, a: number, b: number) => Math.min(Math.max(n, a), b);
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const MIN_K = 0.2;
const MAX_K = 3;

/** 相机夹取（annual-report map.js apply() 的口径：视口比地图小才夹，地图比视口大时允许露天空） */
function clampCam(c: Cam, w: number, h: number): Cam {
  const k = clamp(c.k, MIN_K, MAX_K);
  const halfW = w / 2 / k;
  const halfH = h / 2 / k;
  return {
    k,
    u: 2 * halfW < MAP_W ? clamp(c.u, halfW, MAP_W - halfW) : c.u,
    v: 2 * halfH < MAP_H ? clamp(c.v, halfH, MAP_H - halfH) : c.v,
  };
}

/** 主项目 marker.svg 的轮廓（static 分享的 canvas 画的是同一份） */
const MARKER_POINTS = '50,100 33.5,54 10,20 50,32 90,20 66.5,54';

function Marker({ color }: { color: string }) {
  return (
    <span className="cm-pin-mark" aria-hidden="true">
      <svg viewBox="0 0 100 100" width="30" height="30">
        <polygon points={MARKER_POINTS} fill={color} />
      </svg>
    </span>
  );
}

export default function ShareMap({
  stops,
  heading,
  activeIndex,
  onOpen,
  onBack,
  onCloseCards,
  onFinish,
}: Props) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  /** 先用窗口尺寸画第一帧，ResizeObserver 起来后再校正（避免地图从 k=1 闪一下） */
  const [size, setSize] = useState(() => ({
    w: typeof window === 'undefined' ? 390 : window.innerWidth,
    h: typeof window === 'undefined' ? 844 : window.innerHeight,
  }));
  const [cam, setCam] = useState<Cam>({ k: 1, u: MAP_W / 2, v: MAP_H / 2 });
  const camRef = useRef(cam);
  camRef.current = cam;
  const rafRef = useRef(0);
  const [hasOpened, setHasOpened] = useState(false);
  const initedRef = useRef(false);
  const prevActive = useRef<number | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  /** 四季底图预先解码进缓存：切站（换季节）时换 src 不会白一下 */
  useEffect(() => {
    for (let i = 0; i < SKIES.length; i++) {
      const im = new Image();
      im.src = mapSrcOf(i);
    }
  }, []);

  /** 同城多站合成一个标点（annual-report 的「簇」口径） */
  const pins = useMemo<Pin[]>(() => {
    const out: Pin[] = [];
    const at = new Map<string, number>();
    stops.forEach((s, i) => {
      const key = s.city || s.place.name;
      const found = at.get(key);
      if (found == null) {
        at.set(key, out.length);
        out.push({
          id: key,
          city: s.city || s.place.name,
          province: s.province,
          x: s.x,
          y: s.y,
          color: s.color,
          count: 1,
          firstIndex: i,
        });
      } else {
        const p = out[found];
        p.x = (p.x * p.count + s.x) / (p.count + 1);
        p.y = (p.y * p.count + s.y) / (p.count + 1);
        p.count += 1;
      }
    });
    return out;
  }, [stops]);

  const photoCount = useMemo(() => stops.reduce((n, s) => n + s.photos.length, 0), [stops]);

  /** 全览取景：照 annual-report 欢迎页手机档（k = 宽 × 1.026 / 1600，地图上边压屏高 36%） */
  const overview = useMemo<Cam | null>(() => {
    if (!size.w || !size.h) return null;
    const k = Math.max(
      0.16,
      Math.min((size.w * 1.026) / MAP_W, (size.h * 0.62) / MAP_H)
    );
    return { k, u: MAP_W / 2, v: (size.h / 2 - size.h * 0.36) / k };
  }, [size]);

  const flyTo = useCallback((to: Cam, ms = 700) => {
    cancelAnimationFrame(rafRef.current);
    const from = camRef.current;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setCam(to);
      return;
    }
    const t0 = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      const e = ease(p);
      setCam({
        k: from.k + (to.k - from.k) * e,
        u: from.u + (to.u - from.u) * e,
        v: from.v + (to.v - from.v) * e,
      });
      if (p < 1) rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, []);

  /**
   * 相机：
   *  - 全览 = 欢迎页原件的全图取景（地图浮在天空中）；
   *  - 打开手牌 = annual-report focusStation：k = 屏宽 / 640、标点压屏高 84%（地图在屏幕下半部，天空在上）；
   *  - 收起 = 飞回全览。
   */
  useEffect(() => {
    if (!overview || !size.w) return;
    const prev = prevActive.current;
    prevActive.current = activeIndex;
    if (activeIndex == null) {
      if (!initedRef.current) {
        initedRef.current = true;
        setCam(overview);
        return;
      }
      if (prev != null) flyTo(overview, 760);
      return;
    }
    initedRef.current = true;
    const stop = stops[activeIndex];
    if (!stop) return;
    const k = clamp(size.w / 640, 0.45, 1.35);
    const targetY = size.h * 0.84;
    flyTo(
      clampCam({ k, u: stop.x, v: stop.y + (size.h / 2 - targetY) / k }, size.w, size.h),
      1150
    );
    setHasOpened(true);
  }, [activeIndex, overview, size, stops, flyTo]);

  const tx = size.w / 2 - cam.k * cam.u;
  const ty = size.h / 2 - cam.k * cam.v;

  const stop = activeIndex != null ? stops[activeIndex] : null;
  const skySeason = stop ? stop.season : stops[0]?.season ?? 1;
  const sky: Sky = SKIES[((skySeason | 0) % 4 + 4) % 4];

  const activePinId = stop ? stop.city || stop.place.name : '';

  /** 标签防重叠：全览里屏幕距离太近的只留标点；站内页只留当前站标签 */
  const labelSet = useMemo(() => {
    const kept: { x: number; y: number }[] = [];
    const set = new Set<string>();
    for (const p of [...pins].sort((a, b) => a.y - b.y)) {
      if (activeIndex != null) {
        if (p.id === activePinId) set.add(p.id);
        continue;
      }
      const sx = p.x * cam.k + tx;
      const sy = p.y * cam.k + ty;
      if (kept.some((q) => Math.abs(q.x - sx) < 66 && Math.abs(q.y - sy) < 30)) continue;
      kept.push({ x: sx, y: sy });
      set.add(p.id);
    }
    return set;
  }, [pins, cam.k, tx, ty, activeIndex, activePinId]);

  const brandLogo = sky === 'night' || sky === 'sunset' ? 'logo-cream.png' : 'logo-ink.png';

  return (
    <div
      className={activeIndex != null ? 'cm-root is-cards' : 'cm-root'}
      data-sky={sky}
      ref={rootRef}
      role="application"
      aria-label="年度地图"
    >
      {/* 天空：主项目欢迎页四套天光（按站点季节切），地图是透明底插画浮在天空上 */}
      <div className="cm-sky" aria-hidden="true">
        {SKIES.map((t) => (
          <div key={t} className={`lb-sky-layer lb-sky-${t}${t === sky ? ' is-on' : ''}`} />
        ))}
      </div>

      <div className="cm-canvas">
        <div
          className="cm-layer"
          style={{ transform: `translate3d(${tx}px, ${ty}px, 0) scale(${cam.k})` }}
        >
          <img
            className="cm-map-img"
            src={mapSrcOf(stop ? stop.season : skySeason)}
            width={MAP_W}
            height={MAP_H}
            alt=""
            draggable={false}
          />
        </div>

        <div className="cm-pins">
          {pins.map((p) => {
            const sx = p.x * cam.k + tx;
            const sy = p.y * cam.k + ty;
            const on = p.id === activePinId;
            const cluster = p.count > 1;
            return (
              <button
                key={p.id}
                type="button"
                className={`cm-pin${on ? ' is-on' : ''}${cluster ? ' is-cluster' : ''}${
                  labelSet.has(p.id) ? ' has-label' : ''
                }`}
                style={{ transform: `translate3d(${sx}px, ${sy}px, 0)` }}
                aria-label={`${p.province}${p.city} · ${p.count} 站`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpen(p.firstIndex);
                }}
              >
                {cluster ? (
                  <span className="cm-cluster" aria-hidden="true">
                    <span className="cm-cl-slot cl-l">
                      <Marker color={p.color} />
                    </span>
                    <span className="cm-cl-slot cl-r">
                      <Marker color={p.color} />
                    </span>
                    <span className="cm-cl-slot cl-c">
                      <Marker color={p.color} />
                    </span>
                  </span>
                ) : (
                  <Marker color={p.color} />
                )}
                <span className="cm-pin-card" style={{ background: provColor(p.province) }}>
                  <span className="cm-pin-strip">
                    <em>{p.province}</em>
                    <b>{p.city}</b>
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 日月挂件（主项目欢迎页原件）：跟着天光换 */}
      <LoginSkyOrb time={sky} />

      {activeIndex == null && (
        <>
          <header className="cm-top">
            <button type="button" className="cm-back" onClick={onBack} aria-label="返回封面">
              ‹
            </button>
            <div className="cm-heading">
              <p className="cm-kicker">TREAD HORIZON · 年度存档</p>
              <h1>{heading}</h1>
              <p className="cm-sub">
                {stops.length} 站 · {pins.length} 城 · {photoCount} 张照片
              </p>
            </div>
          </header>

          <p className={hasOpened ? 'cm-hint is-off' : 'cm-hint'}>点地图上的标点，翻这次到访的手牌</p>
        </>
      )}

      {stop && (
        <>
          {/* 站内页头部：日期 · 季节 ／ 我在 + 城市（铁蒺藜体），照 annual-report 的 #hud */}
          <header className="cm-hud">
            <p className="cm-hud-date">
              {fmtDotNoPad(stop.visit.date)} · {SEASON_CN[stop.season % 4]}
            </p>
            <p className="cm-hud-line">
              <em>我在</em>
              <b className="cm-hud-city">{stop.city}</b>
            </p>
          </header>

          <button
            type="button"
            className="cm-card-close"
            onClick={onCloseCards}
            aria-label="收起手牌，回到地图"
          >
            <CloseIcon size={20} />
          </button>

          <div className="cm-stnav">
            <button
              type="button"
              className="cm-stnav-btn prev"
              disabled={activeIndex === 0}
              onClick={() => onOpen((activeIndex as number) - 1)}
            >
              《上一站
            </button>
            {activeIndex! >= stops.length - 1 ? (
              <button type="button" className="cm-stnav-btn next is-last" onClick={onFinish}>
                看这一年》
              </button>
            ) : (
              <button
                type="button"
                className="cm-stnav-btn next"
                onClick={() => onOpen((activeIndex as number) + 1)}
              >
                下一站》
              </button>
            )}
          </div>

          <div className="cm-brand" aria-hidden="true">
            <img src={`/share-static/assets/${brandLogo}`} alt="" />
          </div>
        </>
      )}
    </div>
  );
}
