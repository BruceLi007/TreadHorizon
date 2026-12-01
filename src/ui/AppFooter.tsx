import {
  ICP_NUMBER,
  ICP_QUERY_URL,
  POLICE_NUMBER,
  POLICE_QUERY_URL,
  PRIVACY_URL,
  TERMS_URL,
} from '../lib/site';
import { useT } from '../i18n';

/**
 * 登录后主界面右下角的备案 / 法律信息（2026-12-01 用户要求）。
 *
 * 主界面底部中间是时间轴、右侧是抽屉，只有右下角在常见桌面宽度下是空的；
 * 窄屏（≤1080px）隐藏 —— 访客入口页（登录页 / 欢迎页）已有完整页脚。
 * 样式见 `styles.css` 的 `.app-footer`。
 */
export default function AppFooter() {
  const t = useT();
  return (
    <div className="app-footer" aria-label={t('备案信息')}>
      <div className="app-footer-row">
        <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
          {t('隐私政策')}
        </a>
        <span aria-hidden="true">·</span>
        <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">
          {t('用户协议')}
        </a>
      </div>
      <a href={ICP_QUERY_URL} target="_blank" rel="noopener noreferrer">
        {ICP_NUMBER}
      </a>
      <a href={POLICE_QUERY_URL} target="_blank" rel="noopener noreferrer">
        <img className="app-footer-icon" src="/beian-icon.png" alt="" />
        {POLICE_NUMBER}
      </a>
    </div>
  );
}
