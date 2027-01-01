import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { MediaItem, PlaceDetail, Visit } from '../lib/types';
import HandCards from '../ui/HandCards';
import ShareMap, { type MapStop } from './ShareMap';
import ShareWelcome from './ShareWelcome';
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
 *   2026-12-14（用户要求）首页改成**正式欢迎页**（LocalEntryPage 的整张 Q 版 3D 中国地图 +
 *   天光 / 省卡片 / 品牌 / 按钮；复用 ShareWelcome），点「开始翻阅」后**直接打开分享里
 *   最早到访点的手牌**，不再先停在年度存档封面 / 地图全览。
 *   收起手牌（✕）后仍可看年度存档插画地图（城市标点），点标点切到对应到访的手牌。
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
  /** 2027-01-01 D-602：全部形态分享的展示形式切换 */
  viewSwitch?: ReactNode;
}

export default function CardsShare({ source, title, viewSwitch }: Props) {
  const [view, setView] = useState<'welcome' | 'map'>('welcome');
  const [active, setActive] = useState<number | null>(null);
  const [stops, setStops] = useState<MapStop[] | null>(null);
  const [error, setError] = useState('');
  /** 用户在地图锚点还没加载完就点了「开始翻阅」：加载完自动进最早一站 */
  const [enterPending, setEnterPending] = useState(false);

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

  const year = queue.length ? queue[queue.length - 1].visit.date.slice(0, 4) : '';
  const heading = title?.trim() || (year ? `${year} 我的旅迹` : '我的旅迹');
  const activeSky =
    active != null && stops && stops[active]
      ? SKIES[((stops[active].season | 0) % 4 + 4) % 4]
      : undefined;

  /** 用户点了欢迎页「开始翻阅」：地图数据就绪就直接进最早到访点的手牌 */
  const enter = () => {
    if (error || !queue.length) return;
    if (stops && stops.length) {
      setActive(0);
      setView('map');
    } else {
      setEnterPending(true);
    }
  };

  useEffect(() => {
    if (!enterPending) return;
    if (error) {
      setEnterPending(false);
      return;
    }
    if (stops && stops.length) {
      setEnterPending(false);
      setActive(0);
      setView('map');
    }
  }, [enterPending, error, stops]);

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
            setView('welcome');
          }}
          onCloseCards={() => setActive(null)}
          onFinish={() => {
            setActive(null);
            setView('welcome');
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
        {viewSwitch ? <div className="share-view-dock">{viewSwitch}</div> : null}
      </div>
    );
  }

  return (
    <ShareWelcome
      source={source}
      title={title?.trim() || heading}
      onEnter={enter}
      ctaLabel={error ? '地图加载失败' : queue.length ? '开始翻阅' : '暂无可翻阅手牌'}
      showKey={false}
      viewSwitch={viewSwitch}
      notice={
        error
          ? `地图加载失败：${error}`
          : queue.length
            ? undefined
            : '这次分享里没有带照片的到访。'
      }
    />
  );
}
