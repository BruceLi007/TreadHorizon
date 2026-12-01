import { ICP_NUMBER, ICP_QUERY_URL, POLICE_NUMBER, POLICE_QUERY_URL, PRIVACY_URL, TERMS_URL } from '../lib/site';
import { useT } from '../i18n';

/**
 * 首页（本地版欢迎页）/ 登录页的页脚（2026-12-01 用户要求，2026-12-01 补公安备案与法律页）。
 *
 * 两行：上行「隐私政策 · 用户协议」，下行「ICP 备案号 | 公安联网备案号（带官方图标）」。
 * 四个备案 / 协议相关链接都新标签打开；备案号与链接是固定事实，不进 i18n 字典。
 * 样式见 `LoginPage.css` 的 `.site-footer`（4 个时段配色、手机让开底部按钮、375/390 单行不溢出）。
 */
export default function SiteFooter() {
  const t = useT();
  return (
    <div className="site-footer">
      <div className="site-footer-policies">
        <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">
          {t('隐私政策')}
        </a>
        <span className="site-footer-dot" aria-hidden="true">
          ·
        </span>
        <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">
          {t('用户协议')}
        </a>
      </div>
      <div className="site-footer-filings">
        <a className="site-footer-icp" href={ICP_QUERY_URL} target="_blank" rel="noopener noreferrer">
          {ICP_NUMBER}
        </a>
        <span className="site-footer-sep" aria-hidden="true">
          |
        </span>
        <a className="site-footer-police" href={POLICE_QUERY_URL} target="_blank" rel="noopener noreferrer">
          <img className="site-footer-police-icon" src="/beian-icon.png" alt="" />
          {POLICE_NUMBER}
        </a>
      </div>
    </div>
  );
}
