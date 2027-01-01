/**
 * 分享页的欢迎页（2026-12-14 从 ShareEntry 抽出）：
 * 正式欢迎页 LocalEntryPage（Q 版 3D 中国地图 + 天光 + 省卡片 + 品牌 / 页脚）
 * + 分享信息卡（分享自 / 标题 / 时段 / 计数 / 失效 / 地图 Key）。
 *
 * 整体分享和仅手牌分享共用：
 * - 整体分享：点按钮进入只读 App（正文地图 / 照片墙）；
 * - 仅手牌分享：点按钮直接打开最早到访点的手牌（见 CardsShare）。
 * 仅手牌用的是离线插画地图，所以 showKey=false，不显示天地图 Key 入口。
 */
import { useEffect, useState, type ReactNode } from 'react';
import LocalEntryPage from '../ui/LocalEntryPage';
import { useSkyTime, type SkyTimeState } from '../ui/skyTime';
import { SHARE_TDT_KEY } from '../lib/site';
import type { ShareLang } from './i18n';
import ShareKeyDialog from './ShareKeyDialog';
import { SHARE_KEY_STORAGE } from './guestApi';
import type { ShareSource } from './shareSource';
import './share.css';

const readKey = () => {
  try {
    return localStorage.getItem(SHARE_KEY_STORAGE) || '';
  } catch {
    return '';
  }
};

/** 访客自己填过 Key 用他的，否则用分享页内置的公开 Key（见 site.ts 的 SHARE_TDT_KEY） */
const hasAnyKey = () => Boolean(readKey() || SHARE_TDT_KEY);

interface Props {
  source: ShareSource;
  title?: string;
  onEnter: () => void;
  ctaLabel?: string;
  /** 是否显示「填写 / 更换地图 Key」入口；仅手牌分享不需要 */
  showKey?: boolean;
  /** 由外层受控的时段；不传则本组件自己按观者本机时间选 */
  sky?: SkyTimeState;
  lang?: ShareLang;
  /** 欢迎信息卡里的附加提示（仅手牌：准备中 / 无照片 / 加载失败） */
  notice?: ReactNode;
  /** 2027-01-01 D-602：全部形态分享在欢迎卡里嵌入展示形式切换 */
  viewSwitch?: ReactNode;
}

export default function ShareWelcome({
  source,
  title,
  onEnter,
  ctaLabel = '开始浏览',
  showKey = true,
  sky: controlledSky,
  lang = 'zh',
  notice,
  viewSwitch,
}: Props) {
  const ownSky = useSkyTime();
  const sky = controlledSky ?? ownSky;
  const [keyOpen, setKeyOpen] = useState(false);
  const [hasKey, setHasKey] = useState(hasAnyKey);

  // 量一下「开始浏览」按钮宽度，写进 --share-btn-w，让信息卡按按钮中心对齐（字号不同宽度会变）
  useEffect(() => {
    const measure = () => {
      const btn = document.querySelector<HTMLElement>('.login-launch');
      if (btn) {
        document.documentElement.style.setProperty('--share-btn-w', `${btn.offsetWidth}px`);
      }
    };
    measure();
    const timer = window.setInterval(measure, 600);
    window.addEventListener('resize', measure);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', measure);
    };
  }, []);

  const range = (() => {
    const r = source.manifest.range;
    if (r?.from && r?.to) return r;
    const dates = source.manifest.places
      .flatMap((p) => p.visits.map((v) => v.date))
      .filter(Boolean)
      .sort();
    return dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null;
  })();

  const exp = source.expiresAt
    ? new Date(source.expiresAt).toLocaleString('zh-CN', { hour12: false })
    : '';

  return (
    <div className="share-cover">
      <LocalEntryPage
        onEnter={onEnter}
        sky={sky}
        ctaLabel={ctaLabel}
        overlay={
          <>
            <div className="share-welcome-card">
              <p className="share-welcome-by">
                分享自 <b>{source.displayName || 'Traveler'}</b>
              </p>
              {title ? <p className="share-welcome-title">{title}</p> : null}
              {range ? (
                <p className="share-welcome-range">
                  {range.from === range.to ? `时段 ${range.from}` : `时段 ${range.from} ~ ${range.to}`}
                </p>
              ) : null}
              <p className="share-welcome-meta">
                {`${source.manifest.counts.places} 个地点 · ${source.manifest.counts.visits} 次到访 · ${source.manifest.counts.photos} 张照片`}
                {exp ? ` · ${exp} 失效` : ' · 长期有效'}
              </p>
              {notice ? <p className="share-welcome-notice">{notice}</p> : null}
              {viewSwitch ? <div className="share-welcome-switch">{viewSwitch}</div> : null}
              {showKey ? (
                <button
                  type="button"
                  className="share-welcome-key"
                  onClick={() => setKeyOpen(true)}
                >
                  {hasKey ? '更换地图 Key' : '填写地图 Key'}
                </button>
              ) : null}
            </div>
            {showKey && keyOpen && (
              <ShareKeyDialog
                lang={lang}
                hasKey={hasKey}
                onClose={() => {
                  setHasKey(hasAnyKey());
                  setKeyOpen(false);
                }}
              />
            )}
          </>
        }
      />
    </div>
  );
}
