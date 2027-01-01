import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { MediaItem, PlaceDetail, Visit } from '../lib/types';
import type { ShareSource } from './shareSource';
import {
  colorOf,
  fmtDot,
  loadAnchors,
  makeFit,
  mapSrcOf,
  seasonOf,
  shortCity,
  shortProv,
  type MapAnchor,
} from './mapProjection';
import './StaticShare.css';

/**
 * 2026-12-08 静态分享（D-590 / share.mode='static'）：
 * 复用 annual-report（小红书「年度存档」）的 canvas 渲染器：
 *   - TH.Share.cardPng：1 张 1080×1440 年度存档卡；
 *   - TH.Share.handPng：每个到访一张 1080×1440 手牌页（含翻页条 / 上一站·下一站，纯静态）。
 * 渲染器在 share.html 里以经典脚本加载（public/share-static/share.js）。
 */

declare global {
  interface Window {
    TH?: {
      Share?: {
        cardPng(data: Record<string, unknown>): Promise<string>;
        handPng(data: Record<string, unknown>): Promise<string>;
        loadImg(src: string): Promise<HTMLImageElement | null>;
      };
    };
  }
}

const POEM = '此去山野万里，步步有痕，愿今后依然远方！';

interface Stop {
  place: PlaceDetail;
  visit: Visit;
  photos: MediaItem[];
  x: number;
  y: number;
  color: string;
  season: number;
  label: string;
  provLabel: string;
}

const load = (src: string) => window.TH?.Share?.loadImg(src) ?? Promise.resolve(null);

interface Props {
  source: ShareSource;
  title?: string;
  /** 2027-01-01 D-602：全部形态分享的展示形式切换 */
  viewSwitch?: ReactNode;
}

export default function StaticShare({ source, title, viewSwitch }: Props) {
  const [items, setItems] = useState<{ key: string; url: string; caption: string }[]>([]);
  const [progress, setProgress] = useState(0);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const doneRef = useRef(false);

  /**
   * 2026-12-14 用户实测「看不到完整图片、不能上滑」：全局 styles.css 的 `body{overflow:hidden}`
   * 是给正式版地图用的；静态分享是长图列表，挂载期间必须把页面纵向滚动放开。
   */
  useEffect(() => {
    document.documentElement.dataset.shareScroll = '1';
    return () => {
      delete document.documentElement.dataset.shareScroll;
    };
  }, []);

  useEffect(() => {
    if (doneRef.current) return;
    doneRef.current = true;
    void (async () => {
      try {
        if (!window.TH?.Share) throw new Error('年度存档渲染器未加载，请刷新页面重试');
        const renderer = window.TH.Share;

        await Promise.all([
          document.fonts.load('700 40px "TM UI Maoken"'),
          document.fonts.load('800 40px "TM UI Maoken"'),
          document.fonts.load('400 40px "TM City Tiejili"'),
        ]);
        await document.fonts.ready;

        const anchors: MapAnchor[] = await loadAnchors();
        const fit = makeFit(anchors);

        const stops: Stop[] = [];
        for (const p of source.manifest.places) {
          const detail = source.details.get(p.id);
          if (!detail) continue;
          for (const v of detail.visits) {
            const photos = v.media.filter((m) => m.kind === 'photo');
            if (!photos.length) continue;
            const pt = fit(detail.lng, detail.lat);
            stops.push({
              place: detail,
              visit: v,
              photos,
              x: Math.round(pt.x * 10) / 10,
              y: Math.round(pt.y * 10) / 10,
              color: colorOf(shortCity(detail) || detail.name),
              season: seasonOf(v.date),
              label: shortCity(detail),
              provLabel: shortProv(detail.province),
            });
          }
        }
        stops.sort((a, b) => (a.visit.date < b.visit.date ? -1 : a.visit.date > b.visit.date ? 1 : 0));
        if (!stops.length) throw new Error('这次分享里没有带照片的到访');

        const totalPhotos = stops.reduce((n, s) => n + s.photos.length, 0);
        const days = Math.max(
          1,
          Math.round(
            (new Date(stops[stops.length - 1].visit.date).getTime() -
              new Date(stops[0].visit.date).getTime()) /
              86400000
          ) + 1
        );
        const provinces = new Set(stops.map((s) => s.provLabel).filter(Boolean));
        const cities = new Set(stops.map((s) => s.label).filter(Boolean));

        // 年度卡高光照片：每个地点取第一张，最多 4 张
        const picked: MediaItem[] = [];
        const seenPlace = new Set<string>();
        for (const s of stops) {
          if (seenPlace.has(s.place.id)) continue;
          seenPlace.add(s.place.id);
          picked.push(s.photos[0]);
          if (picked.length >= 4) break;
        }
        const highlightImgs = (
          await Promise.all(picked.map((m) => load(source.thumbUrl(m.id))))
        ).filter(Boolean) as HTMLImageElement[];

        const cityCount = new Map<string, number>();
        for (const s of stops) cityCount.set(s.label, (cityCount.get(s.label) || 0) + 1);
        const top = [...cityCount.entries()].sort((a, b) => b[1] - a[1])[0];
        const m1 = Number(stops[0].visit.date.slice(5, 7)) || 0;
        const m2 = Number(stops[stops.length - 1].visit.date.slice(5, 7)) || 0;

        const cardData = {
          heading: stops[stops.length - 1].visit.date.slice(0, 4),
          sub: '我的旅迹',
          span: `${fmtDot(stops[0].visit.date)} — ${fmtDot(stops[stops.length - 1].visit.date)}`,
          sentence: [
            `从 ${m1} 月的${stops[0].label}出发，`,
            `在 ${m2} 月的${stops[stops.length - 1].label}收尾。`,
          ],
          stats:
            `历经 ${days} 天 · 踏过 ${provinces.size} 省 · 到访 ${cities.size} 城 · ` +
            `抵达 ${stops.length} 站 · 定格照片 ${totalPhotos} 张`,
          fav: top && top[1] > 1 ? `最常去${top[0]} · 到访 ${top[1]} 次` : '',
          poem: POEM,
          photos: highlightImgs,
          stations: stops.map((s) => ({
            label: s.label,
            provLabel: s.provLabel,
            x: s.x,
            y: s.y,
            date: s.visit.date,
            season: s.season,
            color: s.color,
          })),
          mapSrc: '/share-static/assets/map-export-noon.webp',
        };

        const cardUrl = await renderer.cardPng(cardData);
        setItems([
          {
            key: 'card',
            url: cardUrl,
            caption: `${cardData.heading} 我的旅迹 · ${stops.length} 站 · ${totalPhotos} 张照片`,
          },
        ]);

        setTotal(stops.length);
        for (let i = 0; i < stops.length; i++) {
          const s = stops[i];
          const first = await Promise.all(s.photos.slice(0, 3).map((m) => load(source.thumbUrl(m.id))));
          const imgs: (HTMLImageElement | null)[] = first.slice(0, 3);
          while (imgs.length < s.photos.length) imgs.push(imgs[0]);
          const station = {
            label: s.label,
            provLabel: s.provLabel,
            date: s.visit.date,
            season: s.season,
            sky: s.season,
            x: s.x,
            y: s.y,
            color: s.color,
            photos: s.photos.map((m) => ({ date: s.visit.date, time: '' })),
          };
          const url = await renderer.handPng({
            station,
            photos: imgs,
            index: 0,
            mapSrc: mapSrcOf(s.season),
          });
          setItems((prev) => [
            ...prev,
            {
              key: `v-${s.visit.id}`,
              url,
              caption: `${s.label} · ${s.visit.date} · ${s.photos.length} 张`,
            },
          ]);
          setProgress(i + 1);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    })();
  }, [source]);

  const heading = title?.trim() || `${new Date().getFullYear()} 我的旅迹`;
  const counts = source.manifest.counts;

  return (
    <div className="static-share">
      <header className="static-head">
        {viewSwitch ? <div className="static-view-switch">{viewSwitch}</div> : null}
        <div className="static-brand">TREAD HORIZON · 年度存档</div>
        <h1>{heading}</h1>
        <p>
          分享自 {source.displayName || 'Traveler'} · {counts.places} 个地点 · {counts.visits} 次到访 ·{' '}
          {counts.photos} 张照片
        </p>
        <p className="static-hint">
          {error
            ? '生成失败，请刷新重试。'
            : total
              ? `已生成 ${progress} / ${total} 张手牌页${progress === total ? ' · 长按或右键可保存' : '…'}`
              : '正在生成年度卡…'}
        </p>
      </header>

      {error && <div className="static-error">{error}</div>}

      <main className="static-list">
        {items.map((it) => (
          <figure key={it.key} className="static-item">
            <img src={it.url} alt={it.caption} />
            <figcaption>
              <span>{it.caption}</span>
              <a href={it.url} download={`${it.caption.replace(/[\\/:*?"<>|]/g, '_')}.png`}>
                保存这张
              </a>
            </figcaption>
          </figure>
        ))}
        {!items.length && !error && <div className="static-loading">正在生成第一张…</div>}
      </main>
    </div>
  );
}
