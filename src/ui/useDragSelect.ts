import { useCallback, useEffect, useRef } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';

/**
 * 2026-12-15 D-599：照片网格「按住鼠标拖动框选」。
 *
 * 用法：把返回的 `onPointerDown` / `onClickCapture` 展开到网格容器上；
 * 每个可选中的格子带 `data-drag-id="<id>"` 和 `data-selected="1|0"`。
 * - 只响应鼠标左键（触屏滚动不参与）；从哪个格子按下，就以它的当前选中态决定这次是「选中」还是「取消选中」；
 * - 拖动超过 5px 才算框选，移动时实时给命中格加临时高亮 `.drag-select-hit` / `.drag-select-hit-off`，
 *   松手才一次性调用 `onSelect(ids, select)`（避免拖动中反复改 React 选中态）；
 * - 框选完成后吞掉紧跟着的 click，避免把起点那格又切换一次；
 * - 容器内若已有别的拖拽（如侧栏 / 照片墙的其它手势）互不影响，只监听自己的 pointerdown。
 */
export interface DragSelectOptions {
  enabled: boolean;
  /** 拖完后的批量选择：ids 按 DOM 顺序，select=true 选中 / false 取消选中 */
  onSelect: (ids: string[], select: boolean) => void;
  /** 命中项选择器，默认 `[data-drag-id]` */
  itemSelector?: string;
  /** 起点命中这些元素时不启动框选（如格子里的放大按钮） */
  ignoreSelector?: string;
}

export function useDragSelect(options: DragSelectOptions): {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  onClickCapture: (e: ReactMouseEvent<HTMLElement>) => void;
} {
  const optRef = useRef(options);
  optRef.current = options;
  /** 刚拖完那一下的 click 要吞掉 */
  const swallowRef = useRef(false);
  const swallowTimerRef = useRef<number | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(
    () => () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      if (swallowTimerRef.current != null) window.clearTimeout(swallowTimerRef.current);
    },
    []
  );

  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLElement>) => {
    const opts = optRef.current;
    if (!opts.enabled || e.pointerType !== 'mouse' || e.button !== 0) return;
    const container = e.currentTarget;
    const target = e.target as Element | null;
    if (!target) return;
    if (opts.ignoreSelector && target.closest(opts.ignoreSelector)) return;
    const item = target.closest<HTMLElement>('[data-drag-id]');
    if (!item || !container.contains(item)) return;
    const itemSelector = opts.itemSelector || '[data-drag-id]';
    if (!item.matches(itemSelector)) return;

    // 上一轮还没收尾（极少数情况），先清掉
    cleanupRef.current?.();
    cleanupRef.current = null;

    const selectMode = item.getAttribute('data-selected') !== '1';
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    let lastX = startX;
    let lastY = startY;
    let started = false;
    let raf = 0;
    let hitEls: HTMLElement[] = [];
    let hitKey = '';
    let overlay: HTMLDivElement | null = null;
    const prevUserSelect = document.body.style.userSelect;
    const highlightClass = selectMode ? 'drag-select-hit' : 'drag-select-hit-off';

    const hitTest = (): HTMLElement[] => {
      const left = Math.min(startX, lastX);
      const right = Math.max(startX, lastX);
      const top = Math.min(startY, lastY);
      const bottom = Math.max(startY, lastY);
      const out: HTMLElement[] = [];
      for (const el of container.querySelectorAll<HTMLElement>(itemSelector)) {
        if (!container.contains(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (r.left < right && r.right > left && r.top < bottom && r.bottom > top) out.push(el);
      }
      return out;
    };

    const clearHighlight = () => {
      for (const el of hitEls) el.classList.remove('drag-select-hit', 'drag-select-hit-off');
      hitEls = [];
      hitKey = '';
    };

    const drawOverlay = () => {
      if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = 'drag-select-marquee';
        document.body.appendChild(overlay);
      }
      overlay.style.display = 'block';
      overlay.style.left = `${Math.min(startX, lastX)}px`;
      overlay.style.top = `${Math.min(startY, lastY)}px`;
      overlay.style.width = `${Math.abs(lastX - startX)}px`;
      overlay.style.height = `${Math.abs(lastY - startY)}px`;
    };

    const updateHits = () => {
      const hits = hitTest();
      const key = hits.map((el) => el.dataset.dragId || '').join('\u0001');
      if (key === hitKey) return;
      for (const el of hitEls) el.classList.remove('drag-select-hit', 'drag-select-hit-off');
      hitEls = hits;
      hitKey = key;
      for (const el of hitEls) el.classList.add(highlightClass);
    };

    const cleanup = (apply: boolean) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      overlay?.remove();
      overlay = null;
      document.body.style.userSelect = prevUserSelect;
      const hits = apply && started ? hitTest() : [];
      const ids = hits.map((el) => el.dataset.dragId || '').filter(Boolean);
      clearHighlight();
      cleanupRef.current = null;
      if (apply && started) {
        if (ids.length) optRef.current.onSelect(ids, selectMode);
        swallowRef.current = true;
        if (swallowTimerRef.current != null) window.clearTimeout(swallowTimerRef.current);
        swallowTimerRef.current = window.setTimeout(() => {
          swallowRef.current = false;
        }, 0);
      }
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      lastX = ev.clientX;
      lastY = ev.clientY;
      if (!started) {
        if (Math.hypot(lastX - startX, lastY - startY) < 5) return;
        started = true;
        document.body.style.userSelect = 'none';
      }
      ev.preventDefault();
      drawOverlay();
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        updateHits();
      });
    };

    const onUp = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      lastX = ev.clientX;
      lastY = ev.clientY;
      cleanup(true);
    };

    const onCancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      cleanup(false);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    cleanupRef.current = () => cleanup(false);
  }, []);

  const onClickCapture = useCallback((e: ReactMouseEvent<HTMLElement>) => {
    if (!swallowRef.current) return;
    swallowRef.current = false;
    e.preventDefault();
    e.stopPropagation();
  }, []);

  return { onPointerDown, onClickCapture };
}
