import type { Dict } from '../index';

/**
 * 英文词条 · 通用域（Lead 维护）：顶栏 HUD / 标语 / App 全局 toast 与启动失败页 /
 * 设置窗口框架 / 设置 → 通用（语言 / 外观 / 字体 / 图标配色）。
 *
 * 写法：一行一条 `'中文原文': 'English',`，key 必须与代码里 t('…') 的中文逐字一致
 * （包括标点、空格、「」等）；插值占位符 {n} 等两边都要有。
 * 注意：SettingsModal / GeneralSettings 里有些 key 是「常量 → 渲染处 t(常量)」，
 * 静态脚本检测不到，改文案时两边要一起改（TABS / THEME_LEVEL_LABEL / APP_FONTS）。
 */
const dict: Dict = {
  '默认使用导出时填写的标题': 'Defaults to the title filled in when exporting',
  '分享标题沿用本地导出时填写的标题，这里不再单独填写。': 'The share title comes from the title you filled in when exporting locally; no separate title here.',
  '自定义…': 'Custom…',
  '自定义时长（小时）': 'Custom duration (hours)',
  '小时': 'hours',
  '自定义时效需要在 1–8760 小时之间。': 'Custom duration must be between 1 and 8760 hours.',
  '已上传的分享链接、访问统计与撤销': 'Uploaded share links, view stats and revoke',
  '已上传的分享链接：有效期、访问统计与撤销都在这里。': 'Uploaded share links: expiry, view stats and revoke all live here.',
  '展开全部 {n} 份': 'Show all {n}',
  '详情': 'Details',
  '收起': 'Collapse',
  '选择文件': 'Choose file',
  '未选择文件': 'No file selected',
  // ── 设置窗口框架（SettingsModal）──
  '设置': 'Settings',
  '设置分类': 'Settings sections',
  '关闭设置': 'Close settings',
  '拖动调整设置窗口大小；双击恢复默认大小': 'Drag to resize the settings window; double-click to reset',
  '拖动调整大小（双击恢复默认）': 'Drag to resize (double-click to reset)',
  '通用': 'General',
  '备份与恢复': 'Backup & Restore',
  '导出到备份目录 / 从备份恢复 / 备份提醒': 'Export to backup folder, restore and backup reminders',
  '素材库': 'Media Library',
  '素材库路径、重新关联与视频封面': 'Library path, relinking and video covers',
  '回收站': 'Trash',
  '已删除的地点 / 到访 / 照片视频': 'Deleted places, visits, photos and videos',
  '天地图 Key': 'Map Key',
  '天地图 Key（Key 只存本机）': 'Tianditu key (key stays on this device)',
  '安全': 'Security',
  '秘密基地密码': 'Secret spot password',
  '关于': 'About',
  '版本、运行环境与数据位置': 'Version, environment and data location',
  '{n} 项待处理': '{n} pending',

  // ── 设置 → 通用：语言（D-138）──
  '语言': 'Language',
  '界面语言，点一下立即生效。语言偏好只保存在这台电脑的浏览器里。':
    'UI language — applied instantly. The language preference is stored only in this browser on this computer.',
  '界面语言': 'UI language',

  // ── 设置 → 通用：主题标语（D-146 / D-147；D-147 起一句话 + 单输入框）──
  '主题': 'Theme',
  '顶栏标语': 'Top-bar slogan',
  '标语': 'Slogan',
  '显示在顶栏大按钮组上方，作为这个应用的主题标语（一句话）。留空则不显示标语。自定义内容不随界面语言翻译；窄屏时不显示标语。':
    'Shown above the big button group in the top bar as the theme line of this app (one sentence). Leave it empty to hide the slogan. Custom text is not translated with the UI language. On narrow screens the slogan is hidden.',
  '顶栏标语预览': 'Slogan preview',
  '留空 → 顶栏不显示标语': 'Empty → the top-bar slogan is hidden',
  '恢复默认标语': 'Reset to default',
  '当前使用默认文案': 'Using the default text',
  '已自定义（只存本机）': 'Customized (this browser only)',
  '最多 40 字': 'Up to 40 characters',
  '外观明暗、界面语言、主题与字体': 'Appearance, language, theme and font',

  // ── 设置 → 通用：外观 ──
  '外观': 'Appearance',
  '跟随操作系统的深浅色自动切换': 'Follow the system light/dark setting automatically',
  '跟随系统': 'Follow system',
  '左右拖动选择界面明暗：最左「纯白」、最右「纯黑」，中间是「浅色 / 深色」，共 4 档。 偏好只存在本机浏览器里，下一次打开自动沿用。':
    'Drag to pick the UI brightness: far left is Pure white, far right is Pure black, with Light and Dark in between — 4 levels. The preference is stored only in this browser and reused next time.',
  '界面明暗档位（纯白 / 浅色 / 深色 / 纯黑）': 'UI brightness level (pure white / light / dark / pure black)',
  '纯白': 'Pure white',
  '浅色': 'Light',
  '深色': 'Dark',
  '纯黑': 'Pure black',
  '跟随系统：当前显示「{level}」（随 Windows 设置 → 个性化 → 颜色 变化）；拖动滑块会退出跟随系统。':
    'Following system: currently showing "{level}" (tracks Windows Settings → Personalization → Colors); dragging the slider turns this off.',
  '当前：{level}': 'Current: {level}',

  // ── 设置 → 通用：字体 ──
  '字体': 'Font',
  '微软雅黑': 'Microsoft YaHei',
  '宋体': 'SimSun',
  '黑体': 'SimHei',
  '楷体': 'KaiTi',
  // D-140 / D-227 / D-298：随仓库发布的 SIL OFL 字体（喵咛狗爬黑为默认；嗷呜碎瘾黑 2026-11-08 D-299 已删除）
  '喵咛狗爬黑': 'Miorning Goupa Hei',
  // D-298：用户提供的 6 款 SIL OFL 1.1 界面字体
  '猫啃什锦黑': 'Maoken Assorted Sans',
  '荆南波波黑': 'Jingnan Bobo Hei',
  '游趣体': 'Child Fun Sans',
  '铁蒺藜体': 'Tiejili',
  '呆萌手写体': 'Dymon Handwriting',
  '字魂扁桃体': 'ZiHun Almond',
  // D-142：界面字号三档
  '字号': 'Text size',
  '界面字号': 'UI text size',
  '小': 'Small',
  '中': 'Medium',
  '大': 'Large',
  // D-168 追加：界面字重（常规 / 加粗）
  '字重': 'Weight',
  '界面字重': 'UI font weight',
  '常规': 'Regular',
  '加粗': 'Bold',
  '只改界面文字大小与粗细，不动图片 / 图标 / 布局比例':
    'Only scales UI text size and weight — images, icons and layout stay the same',
  '选择界面文字使用的常规字体，点一下立即生效。代码和等宽数字仍保持等宽字体。':
    'Choose the regular font for UI text — clicking applies instantly. Code and tabular numbers keep a monospace font.',
  '界面字体': 'UI font',
  'Tread Horizon Aa 2026': 'Tread Horizon Aa 2026',
  '当前：{font} · 预览：山河远阔，人间烟火。 2026.11.04':
    'Current: {font} · Preview: wide rivers and mountains, everyday life. 2026.11.04',

  // ── 到访照片每行张数（只在地点侧栏顶部快捷切换；D-165 从设置里移除）──
  '到访照片每行张数': 'Photos per row for visits',
  '{n} 张': '{n} per row',

  // ── App：启动 / 添加足迹 ──
  '地点不存在或已删除': 'This place does not exist or has been deleted',
  '没有需要补全地区的地点': 'No places need their region filled in',
  '已补全 {ok} 个地点，{failed} 个识别失败（可稍后再试）':
    'Filled in {ok} places; {failed} could not be identified (try again later)',
  '已补全 {ok} 个地点的省 / 市 / 区': 'Filled in province / city / district for {ok} places',
  '补全地区失败：{msg}': 'Failed to fill in regions: {msg}',
  '请先放大（缩放 ≥ 6）再点选位置': 'Zoom in (zoom ≥ 6) before picking a location',
  '暂不支持国外到访记录': 'Overseas visits are not supported yet',
  '已退出添加足迹': 'Add visit canceled',
  '还没有设置家：打开一个地点 → 编辑 → 设为家':
    'No home set yet: open a place → Edit → Set as home',
  '已飞到家的位置：{name}': 'Flew to home: {name}',
  '未命名地点': 'Untitled place',
  '已保存 · 侧栏里可以拖入照片': 'Saved · drop photos into the sidebar',
  '保存失败：{msg}': 'Save failed: {msg}',

  // ── App：上传队列（F-MED-10）──
  '正在上传…': 'Uploading…',
  '已存在（同内容），跳过': 'Already exists (same content), skipped',
  // 2026-11-10 D-354（用户要求）：上传查重扩展到同账号全库，提示重复照片已存在于哪个地点 · 到访
  '已存在（{place} · {date}），跳过':
    'Already exists in {place} · {date}, skipped',
  '上传失败': 'Upload failed',
  '已取消': 'Canceled',
  '上传结束：': 'Upload finished: ',
  '成功 {n}': '{n} succeeded',
  '跳过 {n}': '{n} skipped',
  '失败 {n}': '{n} failed',

  // ── App：顶栏 HUD / 按钮 ──
  '脚步丈量世界': 'Every step, a wider horizon',
  '世界辣 ~ ~ ~ 么大': 'The world is so ~ ~ ~ big',
  '我想 · · · 总得去看一看吧 ! ! !': 'I want · · · to go see it all ! ! !',
  '收起搜索': 'Hide search',
  '搜索地址 / 足迹': 'Search addresses / footprints',
  '退出添加足迹（Esc）': 'Cancel add visit (Esc)',
  '添加足迹（搜地名定位，或直接在地图上点选）':
    'Add visit (search a place, or click on the map)',
  '+ 添加足迹': '+ Add visit',
  '总览（回到全国视野）': 'Overview (back to the whole country)',
  '总览': 'Overview',
  '飞到家的位置：{name}': 'Fly to home: {name}',
  '还没有设置家（打开一个地点 → 编辑 → 设为家）':
    'No home set (open a place → Edit → Set as home)',
  '家': 'Home',
  'My旅迹（去过 / 想去）': 'My Trail (visited / want to go)',
  'My旅迹': 'My Trail',
  '统计模式（省份点亮 / 年份 / 排行）': 'Stats mode (province lighting / years / ranking)',
  '统计模式（城市点亮 / 年份 / 排行）': 'Stats mode (city lighting / years / ranking)',
  // 2026-11-16 D-490：市界图层（MapView）
  '市界数据为空': 'City boundary data is empty',
  '市界数据加载失败：{msg}': 'Failed to load city boundaries: {msg}',
  '统计': 'Stats',
  '照片墙（全部照片按时间铺开）': 'Photo wall (all photos arranged by date)',
  '照片墙': 'Photo wall',
  '设置 · 该备份了：{text}': 'Settings · backup due: {text}',
  '该备份了：{text}': 'Backup due: {text}',
  '地图缩放': 'Map zoom',
  '地图控件': 'Map controls',
  '放大地图': 'Zoom in',
  '缩小地图': 'Zoom out',
  '显示标记封面缩略图': 'Show marker cover thumbnails',
  '隐藏标记封面缩略图': 'Hide marker cover thumbnails',
  '设置 · 发现新版本 {v}': 'Settings · new version {v} available',
  '设置 · 该备份了：{text} · 发现新版本 {v}':
    'Settings · backup due: {text} · new version {v} available',
  '该备份了：{text} · 发现新版本 {v}': 'Backup due: {text} · new version {v} available',
  '添加第一个地方': 'Add your first place',

  // ── App：备份提醒 / 恢复 / 合并 / 隐私 / 删除 toast ──
  '从未备份过（当前 {n} 个地点）': 'No backup yet ({n} places)',
  '距离上次备份已 {days} 天（提醒阈值 {threshold} 天）':
    '{days} days since the last backup (reminder threshold: {threshold} days)',
  '已移到回收站 · 可在顶栏恢复': 'Moved to Trash · restore it from the top bar',
  '已删除 · 可在顶栏「回收站」恢复': 'Deleted · restore it from Trash in the top bar',
  '已合并 · 到访和照片都迁到目标地点了':
    'Merged · visits and photos moved to the target place',
  '已从备份恢复，但刷新地图失败：{msg}':
    'Restored from backup, but refreshing the map failed: {msg}',
  '已从备份恢复 · 地图和清单已刷新': 'Restored from backup · map and lists refreshed',
  '只看和「{name}」一起去过的地方': 'Only showing places you visited with "{name}"',
  '只看和「{names}」等 {n} 人一起去过的地方':
    'Only showing places you visited with "{names}" and {n} others',
  '已经是最早 / 最晚时间了': 'Already at the earliest / latest time',

  // ── App：启动失败页 ──
  '启动失败': 'Failed to start',
  ' 或 ': ' or ',
  '。': '.',
  '正在连接天地图…': 'Connecting to Tianditu…',

  // ── 登录 / 邀请码注册页（M6 P2-1，D-200）──
  '登录': 'Sign in',
  '邀请码注册': 'Sign up with invite code',
  '登录或注册': 'Sign in or sign up',
  '隐私政策': 'Privacy Policy',
  '用户协议': 'Terms of Service',
  '注册即表示你已阅读并同意以下条款。': 'By signing up, you confirm that you have read and agree to the terms below.',
  '备案信息': 'Filing information',
  '用户名': 'Username',
  '显示名（可选）': 'Display name (optional)',
  '邀请码': 'Invite code',
  '登录中…': 'Signing in…',
  '注册中…': 'Signing up…',
  '注册': 'Sign up',
  '还没有账号？向管理员索要邀请码后注册。':
    'No account yet? Ask the admin for an invite code, then sign up.',
  '邀请码由管理员生成，一次性使用；注册后自动登录。':
    'Invite codes are created by the admin and can be used only once; you are signed in right after signing up.',
  // 2026-11-08 D-311 / D-312：表单改用应用内联校验，不再依赖浏览器原生「请填写此字段」气泡
  '请输入用户名': 'Please enter your username',
  '请输入密码': 'Please enter your password',
  '请填写邀请码': 'Please enter an invite code',
  '密码至少 8 位': 'Password must be at least 8 characters',
  '请填写天地图 Key': 'Please enter the Tianditu key',
  '请填写地图Key': 'Enter your map key',
  '配置天地图 Key': 'Set your Tianditu key',

  // ── 2026-11-09 D-335：云端只读样板展示（登录页入口 / 顶栏只读标识 / 秘密基地对访客隐藏）──
  '浏览样板展示（只读）': 'Browse the demo (read-only)',
  '无需密码，只能浏览；维护者请用下方账号密码登录。':
    'No password needed — browse only. Maintainers: sign in with the account below.',
  '进入样板展示中…': 'Entering the demo…',
  // 2026-12-03：入口改成直接打开「我的分享」链接
  '看看我的足迹分享（只读）': 'View my travel shares (read-only)',
  '无需密码，只能浏览，不能修改；': 'No password needed — browse only, no edits.',
  '样板展示 · 只读': 'Demo · Read-only',
  '退出': 'Exit',
  '秘密基地内容不对访客展示': 'Secret spot content is hidden from visitors.',

  // ── 通知 / 提示（M6 P2-1）──
  '当前没有登录账号。': 'No account is currently signed in.',

  // ── 2026-11-14 D-417：卡在 Key 引导页时「换一个账号登录」（回登录页）──
  '当前登录：{name}': 'Signed in as {name}',
  '换一个账号登录': 'Sign in with another account',

  // ── 配置天地图 Key 引导页（M6 P2-4，D-205）──
  '你的账号还没有配置天地图 Key。每个账号使用自己的 Key，地图才能加载。':
    'Your account has no Tianditu key yet. Each account uses its own key for the map to load.',
  // ── 本地模式首次启动配置天地图 Key 引导页（2026-11-07，D-238）──
  '这台电脑还没有配置天地图 Key，填一次就能加载地图。':
    'This computer has no Tianditu key yet. Add one once and the map will load.',
  'Key 只保存在这台电脑上。': 'The key is stored only on this computer.',
  '天地图 Key（32 位）': 'Tianditu key (32 characters)',
  '保存并继续': 'Save and continue',
  'Key 只保存在你自己的账号下，其他账号看不到。': 'The key is stored only under your own account; no other account can see it.',
  // 2026-11-09 D-335：只读样板访客的 Key 只存本次会话
  '这是只读样板展示：填你自己的天地图 Key 才能加载地图（每个访客各用各的）。':
    'This is a read-only demo: enter your own Tianditu key to load the map (each visitor uses their own).',
  'Key 只保存在本次浏览会话里，不会保存到展示账号。':
    'The key is stored only in this browsing session, not in the demo account.',

  // ── 天地图 Key 申请教程 PDF（2026-11-07，D-222）──
  '不知道怎么申请？': 'Not sure how to apply? ',
  '查看《天地图 Key 申请教程》': 'Read the Tianditu key guide',

  // ── 顶栏账号头像 / 名称（2026-11-07，D-224）──
  '更换头像': 'Change avatar',
  '用户头像': 'User avatar',
  '打开设置 · 账号': 'Open Settings · Account',
  '请选择图片文件': 'Please choose an image file',
  '图片太大，请选择 10MB 以内的图片': 'The image is too large — choose one under 10 MB',
  '头像已更新': 'Avatar updated',
  '头像上传失败：{msg}': 'Avatar upload failed: {msg}',

  // ── 自定义日期选择器（2026-11-07，D-247）──
  '选择日期': 'Choose date',
  '选择年月': 'Choose month and year',
  '选择年份': 'Choose year',
  '上个月': 'Previous month',
  '下个月': 'Next month',
  '上一年': 'Previous year',
  '下一年': 'Next year',
  '上十年': 'Previous decade',
  '下十年': 'Next decade',

  // ── 上传单文件上限（2026-11-07，D-248）──
  '有 {n} 个文件超过单文件上限（{gb} GB），已跳过':
    'Skipped {n} file(s) larger than the single-file limit ({gb} GB)',

  // ── 照片墙按月分组（2026-11-07，D-251）──
  '未知月份': 'Unknown month',
  // ── 照片墙多选删除（2026-11-07，D-255）──
  '选择': 'Select',
  '取消全选': 'Deselect all',
  '删除所选': 'Delete selected',
  '点击选择': 'Click to select',
  '已选 {n} 张': '{n} selected',
  '删除选中的 {n} 张照片/视频？': 'Delete the selected {n} photos/videos?',
  '会移到回收站，可恢复。': 'They will be moved to Trash and can be restored.',
  '有 {n} 张删除失败，请重试': 'Failed to delete {n} item(s); please try again.',

  // ── 回收站恢复 / 彻底删除确认弹窗（2026-11-07，D-256）──
  '恢复后会回到原来的位置。': 'It will be restored to its original position.',
  '清空回收站？': 'Empty Trash?',
  '彻底删除 {n} 项，释放约 {size}？': 'Permanently delete {n} item(s) and free about {size}?',
  '删除的记录、照片 / 视频副本和缩略图缓存会被': 'The deleted records, photo/video copies and thumbnail caches will be',
  '确认': 'Confirm',

  // ── 照片墙按月全选（2026-11-07，D-257）──
  '全选本月': 'Select this month',
  '取消本月': 'Deselect this month',

  // ── 登录页：折叠卡 / 地图打标签（2026-11-08，D-272）──
  '开始记录我的旅迹': 'Start recording my journey',

  // ── 设置 → 后台任务（2026-11-15，D-431）：上传 / 备份 / 分享 / 回收站 分类汇总 ──
  '进行中 {n} 个': '{n} running',
  '最近 {n} 个': '{n} recent',
  '空闲': 'idle',
  '暂无任务。': 'No tasks.',
  '当前账号没有可查看的后台任务。': 'This account has no background tasks to show.',
  '刷新': 'Refresh',
  '正在后台运行 {n} 个任务；关掉设置、切换页面或刷新都不会中断。':
    '{n} task(s) running in the background — closing settings, switching pages or refreshing won’t stop them.',
  '这些任务在后台运行，关掉设置、切换页面或刷新都不会中断。':
    'These tasks run in the background — closing settings, switching pages or refreshing won’t stop them.',
  '本机队列：按地点 · 到访分组，可取消 / 重试': 'Local queue, grouped by place / visit — cancel or retry',
  '失败 {n} 个': '{n} failed',
  '上传队列': 'Upload queue',
  '备份导出': 'Backup export',
  '备份恢复': 'Backup restore',
  '备份包检查': 'Backup package check',
  '已完成': 'Done',
  '校验中': 'Validating',
  '已恢复': 'Restored',
  '分享包导出': 'Share package export',
  '{n} 张照片': '{n} photos',
  '回收站恢复': 'Trash restore',
  '回收站彻底删除': 'Trash purge',
  '恢复 {p} 地点 · {v} 到访 · {m} 媒体': 'Restored {p} place(s) · {v} visit(s) · {m} media',
  '彻底删除 {p} 地点 · {v} 到访 · {m} 媒体': 'Permanently deleted {p} place(s) · {v} visit(s) · {m} media',
  '上传': 'Upload',
  '备份': 'Backup',
  '分享': 'Share',
  '备份导出 / 备份恢复 / 备份包检查': 'Export / restore / package check',
  '本地分享包导出': 'Local share package export',
  '批量恢复 / 彻底删除': 'Batch restore / permanent delete',
  '展开全部 {n} 个': 'Show all {n}',

  // ── 2026-11-15 D-438：云端分享包上传变成后台任务 ──
  '云端分享上传': 'Cloud share upload',
  '已上传': 'Uploaded',
  '本地分享包导出 / 云端上传': 'Local share export / cloud upload',
  '取消上传': 'Cancel upload',
  '已取消上传': 'Upload canceled',
  '分享包已上传，可在 设置 → 我的分享 查看': 'Share package uploaded — see Settings → My shares',
  '可以关掉这个窗口，上传会在后台继续；可在 设置 → 后台任务 查看进度或取消。':
    'You can close this window — the upload keeps running in the background. See Settings → Background tasks for progress or to cancel.',

  // ── 2026-11-15 D-439：到访内照片多选（批量移到回收站）──
  '选照片': 'Select photos',
  '已选 {n} 个': '{n} selected',
  '多选这次到访里的照片，批量移到回收站': 'Select photos in this visit to move them to Trash',
  '有 {n} 个文件删除失败：{msg}': '{n} file(s) could not be deleted: {msg}',

  // ── 2026-11-15 D-439：把照片移动到别的省 / 市 / 地点 / 到访 ──
  '移动到…': 'Move to…',
  '移动 {n} 个文件到…': 'Move {n} files to…',
  '全部省份': 'All provinces',
  '搜索地点 / 省 / 市': 'Search place / province / city',
  '没有匹配的地点': 'No matching places',
  '还没有可移动到的地点': 'No other places to move to yet',
  '这个省还没有其它地点': 'No other places in this province',
  '这个市还没有其它地点': 'No other places in this city',
  '这个地点还没有到访记录，换一个地点吧': 'This place has no visits yet — choose another place',
  '先选一次到访': 'Pick a visit first',
  '移动到这次到访': 'Move to this visit',
  '移动中…': 'Moving…',
  '移动失败，请重试': 'Move failed — please try again',
  '已移动 {n} 个文件': 'Moved {n} files',
  '有 {n} 个文件移动失败：{msg}': '{n} file(s) could not be moved: {msg}',

  // ── 2026-11-15 D-445：分享选照片时右上角放大观看 ──
  '放大观看': 'View larger',

  // ── 2026-11-15 D-446：我的分享显示分享时间 ──
  '分享于 {time}': 'Shared {time}',

  // ── 2026-11-17：欢迎页四时段（日出 / 中午 / 日落 / 午夜）──
  '欢迎页时段': 'Welcome screen time of day',
  '自动（跟随当前时间）': 'Auto (follows local time)',
  // 2026-11-17 D-521：设置里放成 5 段的分段控件，用短标签「自动」
  '自动': 'Auto',
  '日出': 'Sunrise',
  '中午': 'Noon',
  '日落': 'Sunset',
  '午夜': 'Midnight',

  // ── 2026-11-15 D-447：复制分享链接的结果提示 ──
  '链接已复制': 'Link copied',
  '复制失败，请手动复制': 'Copy failed — please copy manually',
  '读取到访失败：{msg}': 'Could not load visits: {msg}',
  '正在读取…': 'Loading…',
  '{n} 个文件': '{n} files',

  // ── 2026-11-18 D-522：云端只读展示（按钮灰化 + 空库一行提示）──
  '云端为只读展示：请在本地客户端添加足迹': 'Cloud is display-only — add places from the local app',
  '云端为只读展示：分享请从本地客户端发起': 'Cloud is display-only — share from the local app',
  '云端为只读展示：请在本地客户端添加照片 / 视频':
    'Cloud is display-only — add photos/videos from the local app',
  '还没有内容 · 去本地客户端 设置 → 云端账号 → 立即同步':
    'Nothing here yet · Sync from the local app: Settings → Cloud account',

  // ── 2026-11-18 D-523 / D-524：云端账号、分享直传、分享管理 ──
  '云端账号': 'Cloud account',
  '云端地址': 'Cloud URL',
  '登录云端': 'Sign in to cloud',
  '未登录': 'Not signed in',
  '已登录 · {name}': 'Signed in · {name}',
  '已连接': 'Connected',
  '连不上云端': 'Cannot reach cloud',
  '登录云端后上传': 'Sign in to upload',
  '上传到云端{name}': 'Upload to cloud{name}',
  '只在本机保存会话凭证，不保存密码':
    'Only the session token is stored locally; your password is never saved',
  '建议用 https 地址；公网 http 下密码是明文传输。':
    'Use https if possible; over plain http your password is sent in plain text.',
  '用你在云端官网注册的账号登录。登录后，本地分享可以直接上传到云端（只传缩略图，不上传原图）。':
    'Sign in with the account you registered on the cloud site. After that, local shares can upload directly (thumbnails only).',
  '云端已用 {used} / {quota} · {n} 份分享': 'Cloud usage {used} / {quota} · {n} shares',
  '云端已用 {used} / {quota} · 剩余 {free} · {n} 份分享':
    'Cloud usage {used} / {quota} · {free} left · {n} shares',
  '账号空间': 'Account space',
  '剩余 {free}（上限 {quota}，已用 {used}）': '{free} left (quota {quota}, used {used})',
  '未获取到': 'Unavailable',
  '本次约 {size}，超过账号剩余空间 {free}；可以减少照片，或先在云端扩容。':
    'About {size} selected — more than the {free} left on your account. Remove some photos or expand the quota on the cloud first.',
  '已用 {used} / 上限 {quota} · 剩余 {free} · {n} 份 · 打开 {views} 次 · 访客 {visitors} 人':
    'Used {used} / quota {quota} · {free} left · {n} shares · {views} views · {visitors} visitors',
  '同步到云端': 'Sync to cloud',
  '主页快照': 'Home snapshot',
  '主页快照 · 只保留一份': 'Home snapshot · only one is kept',
  '只保留一份': 'Only one',
  '把全部地点 / 到访 / 照片的缩略图同步到云端，登录云端看到的就是这一份；视频与秘密基地不参与。':
    'Syncs thumbnails of all places / visits / photos; the cloud shows exactly this snapshot. Videos and secret places are excluded.',
  '正在生成缩略图… {done} / {total}': 'Generating thumbnails… {done} / {total}',
  '取消同步': 'Cancel sync',
  '上次同步 {time} · {places} 地点 · {visits} 到访 · {photos} 张照片 · {size}':
    'Last sync {time} · {places} places · {visits} visits · {photos} photos · {size}',
  '还没有同步过': 'Never synced',
  '本地有未同步的改动（当前 {places} 地点 / {visits} 到访 / {photos} 张照片）':
    'Local changes not synced yet ({places} places / {visits} visits / {photos} photos)',
  '立即同步': 'Sync now',
  '立即同步（覆盖云端）': 'Sync now (replaces cloud)',
  '会覆盖云端现有的主页快照；上限 = 账号容量。':
    'Replaces the current home snapshot; limited by your account quota.',
  '上传的是 1280 长边缩略图，不含原图 / 视频 / 秘密基地；上传后可在云端「我的分享」里设访问密码。':
    'Only 1280px WebP thumbnails are uploaded — no originals, videos, or secret places. Set an access password later in “My shares” on the cloud.',
  '正在生成缩略图…': 'Generating thumbnails…',
  '正在上传到云端…': 'Uploading to cloud…',
  '上传在后台进行，关掉这个窗口也不会中断。':
    'Uploading runs in the background; closing this window will not stop it.',
  '已上传到云端': 'Uploaded to cloud',
  '分享包 {size}': 'Package {size}',
  '还没有登录云端账号：登录后就能直接上传（设置 → 云端账号）。':
    'You are not signed in to the cloud yet — sign in to upload directly (Settings → Cloud account).',
  '这条分享已经出现在云端「设置 → 我的分享」里，可以在那里预览、设密码、撤销或删除。':
    'This share now appears in the cloud under Settings → My shares; preview it, set a password, revoke or delete it there.',
  '默认第一张': 'Defaults to the first photo',
  '上传封面照片…': 'Upload a cover photo…',
  '正在上传封面…': 'Uploading cover…',
  '请先选择一个地点，再上传封面照片': 'Select a place first, then upload a cover photo.',
  '上传封面失败：{msg}': 'Cover upload failed: {msg}',
  '没有返回照片': 'no photo returned',
  '图片': 'Images',
  '封面从本地选一张照片，上传后会加到这个地点的照片里；默认打开「图片」文件夹。':
    'Pick a local photo for the cover; it is added to this place’s photos. The Pictures folder opens by default.',
  '分享链接': 'Share links',
  '{n} 份': '{n} shares',
  '占用 {size} · {n} 份 · 打开 {views} 次 · 访客 {visitors} 人':
    'Using {size} · {n} shares · {views} views · {visitors} visitors',
  '已设密码': 'Password set',
  '设密码': 'Set password',
  '改密码': 'Change password',
  '重新上线': 'Bring back online',
  '已过期，不能重新上线': 'Expired — cannot be brought back online',
  '查看（{n}）': 'View ({n})',
  '删除于 {time} · {size}': 'Deleted {time} · {size}',
  '回收站是空的。': 'The recycle bin is empty.',
  '设置访问密码': 'Set access password',
  '访问密码': 'Access password',
  '留空 = 公开': 'Leave empty = public',
  '留空保存 = 取消密码，任何人拿到链接都能看。':
    'Save with an empty value to remove the password; anyone with the link can view it.',
  '保存': 'Save',
  '同步于 {time} · {places} 地点 · {visits} 到访 · {photos} 张照片 · {size}':
    'Synced {time} · {places} places · {visits} visits · {photos} photos · {size}',
  '还没有同步内容：请在本地客户端 设置 → 云端账号 里同步。':
    'Nothing synced yet — sync from the local app: Settings → Cloud account.',

  // ── 2026-11-18 D-526 ~ D-530：分享成功提示 / 分享回收站并入回收站 / 同步二次确认 / 云端头像 / 词条补齐 ──
  '分享已上传到云端': 'Share uploaded to cloud',
  '同步到云端？': 'Sync to cloud?',
  '开始同步': 'Start sync',
  '会用本地全部足迹覆盖云端现有的主页快照（只保留一份）。':
    'This replaces the current home snapshot on the cloud with all local footprints (only one is kept).',
  '视频与秘密基地不参与；当前 {places} 地点 / {visits} 到访 / {photos} 张照片。':
    'Videos and secret places are excluded. Now: {places} places / {visits} visits / {photos} photos.',
  '登录云端账号、同步主页快照': 'Sign in to your cloud account and sync the home snapshot',
  '后台任务': 'Background tasks',
  '{places} 个地点 · {photos} 张照片 · {size}': '{places} places · {photos} photos · {size}',
  ' · {n} 份分享': ' · {n} shares',
  ' · 已设密码': ' · password set',
  '恢复后为「已撤销」，可在「我的分享」里重新上线':
    'Restored as “revoked”; bring it back online in My shares',
  '恢复到「我的分享」（状态为已撤销）': 'Restore to My shares (as revoked)',
  '彻底删除分享与文件，无法恢复': 'Permanently delete this share and its files',
  '已恢复分享「{title}」（状态为已撤销，可在「我的分享」里重新上线）':
    'Restored “{title}” as revoked — bring it back online in My shares',
  '已彻底删除分享「{title}」': 'Permanently deleted “{title}”',
  '恢复分享失败：{msg}': 'Failed to restore the share: {msg}',
  '彻底删除分享失败：{msg}': 'Failed to delete the share permanently: {msg}',
  '彻底删除分享「{title}」？': 'Permanently delete share “{title}”?',
  '这份分享的分享包和缩略图会被': 'This share’s package and thumbnails will be ',
  '；链接会立即失效。': '; the link stops working immediately.',
  '删除的分享会进 设置 → 回收站，在那里恢复或彻底删除。':
    'Deleted shares go to Settings → Recycle bin, where you can restore or delete them permanently.',
  '回收站里没有分享。': 'No deleted shares.',
  '分享只能单条恢复或彻底删除。': 'Shares can only be restored or deleted permanently one at a time.',
  '恢复后为「已撤销」，可在「我的分享」里重新上线。':
    'Restored as “revoked”; bring it back online in My shares.',
  '已移到回收站（设置 → 回收站 里可以恢复或彻底删除）':
    'Moved to the recycle bin (Settings → Recycle bin to restore or delete permanently)',
  '手机版为只读展示：请在电脑端添加足迹':
    'The mobile layout is view-only — add footprints on your computer',
  '手机版为只读展示：请在电脑端添加照片 / 视频':
    'The mobile layout is view-only — add photos / videos on your computer',
  '还没有内容 · 请在电脑端添加足迹': 'Nothing here yet · Add footprints on your computer',
  // 2026-11-19 D-536：云端同步进「后台任务」
  '云端同步': 'Cloud sync',
  '主页快照同步到云端（关设置不中断）': 'Home snapshot upload to the cloud (keeps running after closing Settings)',
  '打包中': 'Packing',
  '已同步': 'Synced',
  '{p} 地点 · {v} 到访 · {m} 照片': '{p} places · {v} visits · {m} photos',
  // 2026-11-19 D-541（同步：上传字节进度 / 复用打包 / 已用时长）
  '正在上传… {pct}%（{done} / {total}）': 'Uploading… {pct}% ({done} / {total})',
  '正在打包成 zip… {pct}%（{done} / {total}）': 'Packing zip… {pct}% ({done} / {total})',
  '正在打包成 zip…': 'Packing zip…',
  '打包成 zip': 'Packing zip',
  '打包中 {pct}%': 'Packing {pct}%',
  '已建立 {n} 张预览缓存（下次同步 / 分享会更快）':
    'Cached {n} previews (next sync / share will be faster)',
  // D-547：打包过程中实时显示命中 / 新建（cached 以前只在结束时才写）
  '命中已有预览缓存 {n} 张（无需重新解码）':
    'Reused {n} cached previews (no re-decode needed)',
  '上传中 {pct}%': 'Uploading {pct}%',
  '复用上次打包': 'reused previous package',
  '复用上次打包好的结果，不用重新生成缩略图':
    'Reusing the package from last time — thumbnails are not regenerated',
  '已用 {n} 分钟': '{n} min elapsed',
  // 2026-11-19 D-537（同步完成提示）
  '已同步到云端：{p} 地点 · {v} 到访 · {m} 张照片':
    'Synced to the cloud: {p} places · {v} visits · {m} photos',
  '同步失败：{msg}': 'Sync failed: {msg}',

  // ── 2026-12-15 D-598：本地版「我的分享」（云端历史分享 + 继续编辑）──
  '云端历史分享；可在本地继续编辑': 'Cloud share history — continue editing locally',
  '这里列出云端账号里的历史分享；点「继续编辑」会把当时选的照片带进本地选择，补充后再分享。重新分享会生成新链接，原分享保持不变。':
    'These are the shares in your cloud account. “Continue editing” brings the photos selected back into a local share selection so you can add more and share again. Re-sharing creates a new link; the original share stays unchanged.',
  '登录云端账号后，可以在这里查看云端的历史分享，并在本地继续编辑。':
    'Sign in to your cloud account to view your cloud share history and continue editing it locally.',
  '去登录云端账号': 'Sign in to cloud account',
  '正在读取云端分享…': 'Loading cloud shares…',
  '读取云端分享失败：{error}': 'Failed to load cloud shares: {error}',
  '云端还没有分享。': 'No cloud shares yet.',
  '继续编辑': 'Continue editing',
  '本地分享入口未接入，请刷新页面后重试':
    'The local share entry is not connected — refresh the page and try again.',
  '已带出历史分享的 {n} 张照片；补充后确认分享会生成新链接':
    'Loaded {n} photos from the share; add more if you like — confirming will create a new link',
  '已带出历史分享的 {n} 张照片（{m} 张本地已不存在，已跳过）；补充后确认分享会生成新链接':
    'Loaded {n} photos from the share ({m} no longer exist locally and were skipped); add more if you like — confirming will create a new link',
  '已从历史分享「{title}」带出勾选和设置；上传会生成新链接，原分享保持不变。':
    'Loaded the selection and settings from the share “{title}”; uploading creates a new link and leaves the original share unchanged.',
  '重新分享会生成新链接，原分享保持不变；设密码、改有效期、撤销或删除请到云端版「我的分享」操作。':
    'Re-sharing creates a new link; the original share stays unchanged. Set passwords, change expiry, revoke or delete shares in “My shares” on the cloud.',

  // ── 2026-12-15 D-599：照片多选按住鼠标拖动框选 ──
  '按住鼠标拖动可框选': 'Drag with the mouse to box-select',
};

export default dict;
