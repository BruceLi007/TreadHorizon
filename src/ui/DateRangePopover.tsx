/**
 * 2026-12-02 D-573（用户要求）：「时间轴上那个日期区间，让我可以点开选时间区间」。
 *
 * 设计要点：
 * - 时间轴头部原来的纯文本区间（`<span class="tl-range">`）改成按钮：外观不变（同样是
 *   `2026.01.22 – 2026.07.23` 点分隔），只多一个很淡的小箭头提示「可点」。
 * - 点开的面板里「起始日期 / 结束日期」各挂一个 DatePicker（D-247 的自定义选择器，
 *   年月日三级钻取），选完点「应用」一次性生效——不边选边刷新，避免出现 from > to 的中间态。
 * - 应用前统一夹到 [min, max]（最早/最晚到访）并保证 from ≤ to（选反了就交换）。
 * - 「全部时间」等价于点时间轴右侧的「全部」：清掉区间、回到全量。
 * - 弹层 Portal 到 body（避免被 `.timeline` 的半透明 / 圆角裁切），开在按钮正上方
 *   （时间轴贴屏幕底）；点外面或 Esc 关闭。DatePicker 自己也 Portal，所以点它里面不算「点外面」。
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import DatePicker from './DatePicker';
import { useT } from '../i18n';
import './DateRangePopover.css';

interface Props {
  /** 当前区间（ISO 'YYYY-MM-DD'） */
  from: string;
  to: string;
  /** 可选边界：最早 / 最晚到访日（ISO） */
  min: string;
  max: string;
  /** 应用区间：已夹到 [min, max]、且保证 from ≤ to */
  onApply: (from: string, to: string) => void;
  /** 「全部时间」：清掉区间回到全量 */
  onClear: () => void;
  /** 展开状态（时间轴据此保持不透明） */
  onOpenChange?: (open: boolean) => void;
}

/** 时间轴上的显示口径：2026.01.22（点分隔） */
const dotted = (iso: string) => iso.slice(0, 10).replace(/-/g, '.');

export default function DateRangePopover({
  from,
  to,
  min,
  max,
  onApply,
  onClear,
  onOpenChange,
}: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [draftFrom, setDraftFrom] = useState(from);
  const [draftTo, setDraftTo] = useState(to);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const setOpenState = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };

  const close = (focusBack = false) => {
    setOpenState(false);
    if (focusBack) window.setTimeout(() => btnRef.current?.focus(), 0);
  };

  const openPop = () => {
    setDraftFrom(from);
    setDraftTo(to);
    setOpenState(true);
  };

  // 弹层定位：开在按钮正上方（时间轴贴屏幕底），左右夹进视口；窗口尺寸 / 滚动时重算
  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const update = () => {
      const el = btnRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const width = 252;
      const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
      setPos({ left, top: r.top - 8 });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [open]);

  // 点外面 / Esc 关闭；DatePicker 的弹层也在 body 上，点它里面不算「点外面」
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popRef.current?.contains(target) || btnRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest('.date-pop')) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // 日期选择器开着时先让它自己关（它的 Esc 监听也在 document 上，这里不能跟着一起关）
      if (document.querySelector('.date-pop')) return;
      e.stopPropagation();
      close(true);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** 应用：夹到边界内 + 选反了自动交换 */
  const apply = () => {
    const clamp = (v: string) => (v < min ? min : v > max ? max : v);
    const a = clamp(draftFrom);
    const b = clamp(draftTo);
    onApply(a <= b ? a : b, a <= b ? b : a);
    close(true);
  };

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={open ? 'tl-range tl-range-btn on' : 'tl-range tl-range-btn'}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={t('点击选择时间区间')}
        onClick={() => (open ? close() : openPop())}
      >
        {dotted(from)} – {dotted(to)}
        <svg
          className="tl-range-caret"
          width="10"
          height="10"
          viewBox="0 0 10 10"
          aria-hidden="true"
        >
          <path
            d="M2.2 3.7 5 6.5l2.8-2.8"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={popRef}
            className="dr-pop"
            role="dialog"
            aria-label={t('选择时间区间')}
            style={{ left: pos.left, top: pos.top }}
          >
            <div className="dr-title">{t('选择时间区间')}</div>
            <div className="dr-field">
              <span className="dr-label">{t('起始日期')}</span>
              <DatePicker value={draftFrom} onChange={setDraftFrom} />
            </div>
            <div className="dr-field">
              <span className="dr-label">{t('结束日期')}</span>
              <DatePicker value={draftTo} onChange={setDraftTo} />
            </div>
            <div className="dr-foot">
              <button
                type="button"
                className="ghost dr-btn"
                onClick={() => {
                  onClear();
                  close(true);
                }}
              >
                {t('全部时间')}
              </button>
              <button type="button" className="primary dr-btn" onClick={apply}>
                {t('应用')}
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
