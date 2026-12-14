import { useEffect, useMemo, useState } from 'react';
import type { MediaItem, PlaceDetail, Visit } from '../lib/types';
import HandCards from '../ui/HandCards';
import ShareMap, { type MapStop } from './ShareMap';
import {
  colorOf,
  loadAnchors,
  makeFit,
  seasonOf,
  shortCity,
  shortProv,
  SKIES,
} from './mapProjection';
import type { ShareSource } from './shareSource';
import './CardsShare.css';

/**
 * 2026-12-08 仅手牌分享（share.mode='cards'）：
 *   封面（年度存档风：年份 / 时段 / 3 个数字）→
 *   **年度存档插画地图**（城市标点；复用 annual-report 的底图 / 锚点 / 相机）→
 *   点标点弹出手牌（HandCards 的 map 变体，地图留在上面）→「上一站 / 下一站」联动飞图。
 * 手牌数据仍是这次分享里「有照片的到访」按日期升序。
 */

interface Stop {
  place: PlaceDetail;
  visit: Visit;
  photos: MediaItem[];
}

const photosOf = (v: Visit): MediaItem[] => (v.media || []).filter((m) => m.kind === 'photo');

interface Props {
  source: ShareSource;
  title?: string;
}

export default function CardsShare({ source, title }: Props) {
  const [view, setView] = useState<'cover' | 'map'>('cover');
  const [active, setActive] = useState<number | null>(null);
  const [stops, setStops] = useState<MapStop[] | null>(null);
  const [error, setError] = useState('');

  const queue = useMemo<Stop[]>(() => {
    const list: Stop[] = [];
    for (const p of source.manifest.places) {
      const detail = source.details.get(p.id);
      if (!detail) continue;
      for (const v of detail.visits) {
        const photos = photosOf(v);
        if (!photos.length) continue;
        list.push({ place: detail, visit: v, photos });
      }
    }
    list.sort((a, b) => (a.visit.date < b.visit.date ? -1 : a.visit.date > b.visit.date ? 1 : 0));
    return list;
  }, [source]);

  /** 经纬度 → 年度存档地图像素（和静态分享同一套锚点仿射） */
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const anchors = await loadAnchors();
        const fit = makeFit(anchors);
        const mapped = queue.map<MapStop>((s) => {
          const pt = fit(s.place.lng, s.place.lat);
          const city = shortCity(s.place);
          return {
            place: s.place,
            visit: s.visit,
            photos: s.photos,
            x: Math.round(pt.x * 10) / 10,
            y: Math.round(pt.y * 10) / 10,
            city,
            province: shortProv(s.place.province),
            color: colorOf(city || s.place.name),
            season: seasonOf(s.visit.date),
          };
        });
        if (alive) setStops(mapped);
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [queue]);

  const counts = source.manifest.counts;
  const range = source.manifest.range;
  const year = queue.length ? queue[queue.length - 1].visit.date.slice(0, 4) : '';
  const heading = title?.trim() || (year ? `${year} 我的旅迹` : '我的旅迹');
  const places = [...new Set(queue.map((s) => shortCity(s.place)))];
  const pinCount = stops ? new Set(stops.map((s) => s.city)).size : 0;
  const activeSky =
    active != null && stops && stops[active]
      ? SKIES[((stops[active].season | 0) % 4 + 4) % 4]
      : undefined;

  if (view === 'map' && stops && stops.length) {
    return (
      <div className="cards-share-map">
        <ShareMap
          stops={stops}
          heading={heading}
          activeIndex={active}
          onOpen={setActive}
          onBack={() => {
            setActive(null);
            setView('cover');
          }}
          onCloseCards={() => setActive(null)}
          onFinish={() => {
            setActive(null);
            setView('cover');
          }}
        />
        {active !== null && (
          <HandCards
            variant="map"
            queue={queue}
            index={active}
            onIndexChange={setActive}
            onClose={() => setActive(null)}
            sky={activeSky}
          />
        )}
      </div>
    );
  }

  return (
    <div className="cards-share">
      <div className="cards-share-inner">
        <div className="cards-share-kicker">TREAD HORIZON · 年度存档</div>
        <h1>{heading}</h1>
        {range ? (
          <p className="cards-share-range">
            {range.from === range.to ? range.from : `${range.from} — ${range.to}`}
          </p>
        ) : null}
        <p className="cards-share-places">{places.slice(0, 8).join(' · ')}</p>
        <div className="cards-share-nums">
          <div>
            <b>{counts.places}</b>
            <span>地点</span>
          </div>
          <div>
            <b>{queue.length}</b>
            <span>到访</span>
          </div>
          <div>
            <b>{counts.photos}</b>
            <span>照片</span>
          </div>
        </div>
        <div className="cards-share-actions">
          {queue.length ? (
            <button
              type="button"
              className="cards-share-go"
              disabled={!stops}
              onClick={() => setView('map')}
            >
              {stops ? (
                <>
                  开始翻阅 <span aria-hidden="true">→</span>
                </>
              ) : (
                '正在准备地图…'
              )}
            </button>
          ) : (
            <p className="cards-share-empty">这次分享里没有带照片的到访。</p>
          )}
        </div>
        {error ? (
          <p className="cards-share-error">{error}</p>
        ) : (
          <p className="cards-share-hint">
            {pinCount
              ? `地图上有 ${pinCount} 个标点，点开就是一叠手牌`
              : '正在准备年度地图…'}
          </p>
        )}
        <p className="cards-share-by">由 {source.displayName || 'Traveler'} 分享</p>
      </div>
    </div>
  );
}
