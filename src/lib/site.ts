/**
 * 站点常量（2026-11-14 D-416 / 补充六、七）。
 * - 官网地址：随安装包发布，用户不需要在任何设置里填写。
 * - 测试期曾是 http://60.205.95.110:8080（已关闭）；2026-12-01 起正式域名 https://treadhorizon.com。
 * - 留空时「去官网登录 / 注册」按钮不显示，只显示文案。
 */
export const OFFICIAL_SITE_URL = 'https://treadhorizon.com';

/**
 * 备案号（2026-12-01 用户提供）：
 * 首页（本地版欢迎页）/ 登录页的页脚展示，点击到官方查询系统。
 * 备案号是固定事实、不随界面语言翻译，所以不进 i18n 字典。
 */
export const ICP_NUMBER = '浙ICP备2026102077号-1';
export const ICP_QUERY_URL = 'https://beian.miit.gov.cn/';

/** 公安联网备案（2026-12-01 用户提供；公安备案查询页带 code 参数直达该主体） */
export const POLICE_NUMBER = '浙公网安备33080302000357号';
export const POLICE_QUERY_URL =
  'https://beian.mps.gov.cn/#/query/webSearch?code=33080302000357';

/** 法律页（2026-12-01 用户要求；静态页，随发布包发布） */
export const PRIVACY_URL = '/privacy.html';
export const TERMS_URL = '/terms.html';

/**
 * 分享页专用天地图 Key（2026-12-01 用户提供，并明确要求「公开、让分享链接的访客直接用」）。
 *
 * - 访客打开 `/s/<token>` 不再需要自己申请 / 填写 Key；填过自己 Key 的仍优先用访客自己的；
 * - 浏览器端 Key 天然随前端可见（瓦片 URL 必带 tk），白名单只能按域名限制，防不住有心人；
 * - 额度有限：用超后分享页底图会降级，访客仍可在欢迎卡「更换地图 Key」里填自己的；
 * - 天地图控制台的白名单必须包含实际分享域名（`treadhorizon.com` / `www.treadhorizon.com`；
 *   本地联调再加 `localhost` / `127.0.0.1`），否则 Referer 校验不过、底图加载不出来。
 */
export const SHARE_TDT_KEY = 'e60e5dba6930c47daa57f8af39d017d7';
