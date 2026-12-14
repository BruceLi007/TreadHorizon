/**
 * 2026-12-08（D-591 追加）：分享页「年度存档」插画地图的公共工具。
 *
 * 静态分享（canvas）和仅手牌分享（交互地图）共用同一套口径，全部来自 annual-report
 * （小红书「年度存档」小工具）：
 *   - map-anchors.json：真实经纬度 → 地图像素的标定锚点；
 *   - 「最近 3 锚点局部仿射」投影（annual-report `app/src/map.js` 的 fit()）；
 *   - 十二色相环按地点稳定取色；
 *   - 拍摄月份 → 四季天光（sunrise / noon / sunset / night 四张地图底图）。
 * 只复制数据与算法，不依赖 annual-report 的运行时（它的 map.js / pins.js 假设了
 * 欢迎页自己的 DOM 与 app.css）。
 */

export const MAP_W = 1600;
export const MAP_H = 900;

/** 四季天光：索引与 annual-report map.js 的 SKY 一致 */
export const SKIES = ['sunrise', 'noon', 'sunset', 'night'] as const;
export type Sky = (typeof SKIES)[number];

/** 十二色相环：按城市名稳定取色，不同城市基本不撞色（与静态分享同一套） */
export const PALETTE = [
  '#ef4444',
  '#f97316',
  '#eab308',
  '#84cc16',
  '#22c55e',
  '#34d399',
  '#22d3ee',
  '#38bdf8',
  '#6366f1',
  '#a78bfa',
  '#e879f9',
  '#fb7185',
];

export function colorOf(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return PALETTE[h % PALETTE.length];
}

/** 3-5 春 / 6-8 夏 / 9-11 秋 / 12,1,2 冬 → 0..3（对应 SKIES） */
export function seasonOf(date: string): number {
  const m = Number(date.slice(5, 7)) || 1;
  if (m >= 3 && m <= 5) return 0;
  if (m >= 6 && m <= 8) return 1;
  if (m >= 9 && m <= 11) return 2;
  return 3;
}

/** 地点名 → 城市短名（「杭州市」→「杭州」；没有 city 就用地点名） */
export function shortCity(p: { city?: string | null; name?: string }): string {
  return (p.city || p.name || '').replace(/市$/, '').trim() || p.name || '';
}

/** 省级名去掉行政区后缀（「浙江省」→「浙江」；「广西壮族自治区」→「广西」） */
export function shortProv(v?: string | null): string {
  return (v || '')
    .replace(/(壮族|回族|维吾尔)?自治区$/, '')
    .replace(/(特别行政区|省|市)$/, '')
    .trim();
}

/** 年度存档原件标点卡的省份底色（annual-report pins.js 的 PROV_COLORS，34 省 + 海外） */
export const PROV_COLORS: Record<string, string> = {
  北京: '#f6c8c8',
  天津: '#f7d3c0',
  河北: '#f3d9b8',
  山西: '#efdcc0',
  内蒙古: '#dfe6c4',
  辽宁: '#d7e4cc',
  吉林: '#cfe3d0',
  黑龙江: '#c8dedb',
  上海: '#cfe0ef',
  江苏: '#d3e2f0',
  浙江: '#d8e6ee',
  安徽: '#dfe7e2',
  福建: '#d5e6d8',
  江西: '#e2e7cd',
  山东: '#e8e2c8',
  河南: '#eeddc4',
  湖北: '#e7dfcb',
  湖南: '#e3e2cb',
  广东: '#dfe7d0',
  广西: '#dbe6d4',
  海南: '#d5e8dd',
  重庆: '#e8dcd0',
  四川: '#e4dfd2',
  贵州: '#e0e4d2',
  云南: '#dde6d2',
  西藏: '#d9e3ef',
  陕西: '#ece0c8',
  甘肃: '#eee1c6',
  青海: '#dde4ee',
  宁夏: '#e9e2cc',
  新疆: '#e9ddc8',
  台湾: '#d8e5e4',
  香港: '#dfe2ea',
  澳门: '#e2e2e6',
  海外: '#e6e2ea',
};

export const provColor = (prov: string): string => PROV_COLORS[prov] || '#e9e2d0';

/** 春 / 夏 / 秋 / 冬（跟 annual-report 的 SEASON_CN 一致） */
export const SEASON_CN = ['春', '夏', '秋', '冬'] as const;

/** 2026.6.15（不补零，年度存档站内页的日期写法） */
export function fmtDotNoPad(d: string): string {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(d || '');
  return m ? `${m[1]}.${Number(m[2])}.${Number(m[3])}` : '';
}

/** 2026.12.08 这种点分日期（年度卡 / 手牌页都用） */
export const fmtDot = (d: string): string => (d ? d.replace(/-/g, '.') : '');

export interface MapAnchor {
  x: number;
  y: number;
  lng: number;
  lat: number;
}

/**
 * 经纬度 → 地图像素：取最近的 3 个锚点做局部仿射
 * （annual-report `app/src/map.js` 的 fit()，8 城已验证落位正确）。
 */
export function makeFit(anchors: MapAnchor[]): (lng: number, lat: number) => { x: number; y: number } {
  const dist = (aLng: number, aLat: number, bLng: number, bLat: number) => {
    const dy = aLat - bLat;
    const dx = (aLng - bLng) * Math.cos(((aLat + bLat) / 2) * Math.PI / 180);
    return Math.sqrt(dx * dx + dy * dy);
  };
  return (lng, lat) => {
    const near = anchors
      .slice()
      .sort((a, b) => dist(lng, lat, a.lng, a.lat) - dist(lng, lat, b.lng, b.lat))
      .slice(0, 3);
    if (near.length < 3) return { x: MAP_W / 2, y: MAP_H / 2 };
    const [p1, p2, p3] = near;
    const d = (p2.lng - p1.lng) * (p3.lat - p1.lat) - (p3.lng - p1.lng) * (p2.lat - p1.lat);
    if (Math.abs(d) < 1e-9) return { x: p1.x, y: p1.y };
    const u = lng - p1.lng;
    const v = lat - p1.lat;
    const a2 = (u * (p3.lat - p1.lat) - v * (p3.lng - p1.lng)) / d;
    const b2 = (v * (p2.lng - p1.lng) - u * (p2.lat - p1.lat)) / d;
    return {
      x: p1.x + a2 * (p2.x - p1.x) + b2 * (p3.x - p1.x),
      y: p1.y + a2 * (p2.y - p1.y) + b2 * (p3.y - p1.y),
    };
  };
}

let anchorsPromise: Promise<MapAnchor[]> | null = null;

/** 读 map-anchors.json（和静态分享共用 public/share-static/ 里的那份） */
export function loadAnchors(): Promise<MapAnchor[]> {
  if (!anchorsPromise) {
    anchorsPromise = fetch('/share-static/assets/map-anchors.json').then((r) => {
      if (!r.ok) throw new Error('地图锚点加载失败');
      return r.json() as Promise<MapAnchor[]>;
    });
  }
  return anchorsPromise;
}

/** 四季底图地址（public/share-static/assets/ 里随包发布） */
export const mapSrcOf = (season: number): string =>
  `/share-static/assets/map-export-${SKIES[((season | 0) % 4 + 4) % 4]}.webp`;
