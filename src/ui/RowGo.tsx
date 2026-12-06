/**
 * 行尾「可进入」箭头（D-588，2026-12-06 用户反馈）：
 * 地点列表的行只有两段文字，看起来像静态说明，用户不知道可以点。
 * 这里统一在可跳转的行尾放一个常显的 ›（悬停随整行变亮 / 右移 2px），
 * 和省市分组行的 ▾（展开）形成「▾ 展开 / › 进入」的层级语言。
 *
 * 纯装饰：读屏忽略（aria-hidden），点击由整行负责。
 * 只用于「点了会跳走 / 打开」的行；勾选类行（合并候选、分享多选）不要用。
 */
export default function RowGo() {
  return (
    <span className="row-go" aria-hidden="true">
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
        <path
          d="M6 3.5 10.5 8 6 12.5"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
