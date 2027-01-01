/**
 * 2027-01-01 D-602：「全部形态」分享（share.mode='all'）的展示形式切换。
 *
 * 同一份 manifest / 照片同时提供 整体（site）· 仅手牌（cards）· 静态展示（static）；
 * 切换只改访客端渲染器与地址栏 ?view=，不会再上传或复制照片。
 */

export type ShareView = 'site' | 'cards' | 'static';

const ITEMS: { id: ShareView; label: string; title: string }[] = [
  { id: 'site', label: '整体', title: '整体分享：地图 · 时间轴 · My旅迹 · 照片墙' },
  { id: 'cards', label: '手牌', title: '仅手牌分享：地图标点 + 逐站翻牌' },
  { id: 'static', label: '静态', title: '静态展示：年度卡 + 每站手牌图' },
];

interface Props {
  view: ShareView;
  onChange: (view: ShareView) => void;
  /** 展示形式文字标签；传空串可只显示三个按钮 */
  label?: string;
  className?: string;
}

export default function ShareViewSwitch({ view, onChange, label = '展示', className = '' }: Props) {
  return (
    <div
      className={className ? `share-view-switch ${className}` : 'share-view-switch'}
      role="tablist"
      aria-label="展示形式"
    >
      {label ? (
        <span className="share-view-switch-label" aria-hidden="true">
          {label}
        </span>
      ) : null}
      {ITEMS.map((it) => (
        <button
          key={it.id}
          type="button"
          role="tab"
          aria-selected={view === it.id}
          className={view === it.id ? 'on' : ''}
          title={it.title}
          onClick={() => {
            if (view !== it.id) onChange(it.id);
          }}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
