/**
 * 手牌图标（D-590）：三张卡牌轮廓，中间一张不透明、压住后面两张。
 *
 * - 中卡填充用 CSS 变量 `--hand-face`（由按钮 / 列表底色决定），这样白钮、深钮、
 *   列表按钮里都不会“漏”出后面两张的线；
 * - 描边跟随 currentColor；小尺寸（17px）时调用方传更粗的 strokeWidth，
 *   视觉粗细才和 27px 那档一致。
 */
export default function HandIcon({
  size,
  strokeWidth = 1.05,
}: {
  size?: number;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="3.2" y="5.2" width="8" height="12.2" rx="1.4" transform="rotate(-10 7.2 12)" />
      <rect x="12.8" y="5.2" width="8" height="12.2" rx="1.4" transform="rotate(10 16.8 12)" />
      <rect
        x="8"
        y="4.2"
        width="8"
        height="12.2"
        rx="1.4"
        style={{ fill: 'var(--hand-face, #fff)' }}
      />
    </svg>
  );
}
