/* share.js —— 收尾页的「发笔记」「保存图片」
 *
 * 导出图不是只导那张卡：**整屏**——天空底 + 品牌 Logo + 中国地图（含航线 / 标点 / 标签）+ 年度卡，
 * 1080×1440（3:4，小红书图片笔记的常用比例）。
 *
 * 为什么重画而不是截 DOM：容器里 foreignObject 常被安全策略挡、还会丢字体；
 * 所以地图和 Logo 用「SVG 序列化 → Image → drawImage」，标点/航线/卡片用 canvas 重绘。
 *
 * 容器 API（以活动方 2026-12-05 代码指南 + 在线文档 §3.3–§3.5 为准）：
 *   发笔记  xhs.miniTool.postNote({ title, content, tags:'主TopicID,子TopicID', pageType:'photo_publish',
 *                                   mediaInfo:{ image_resources:[{url}] } })
 *   保存    xhs.miniTool.saveImageToPhotosAlbum({ filePath })   // 9.42+；缺失时退回 saveMediaToPhotosAlbum（9.56+）
 *   临时文件 xhs.miniTool.writeTempFile({ data: dataURI }) → { filePath:'xhsfile://tmp/...' }
 *
 * 硬结论（别再改回去）：
 *   1. **话题走 tags，传真实 TopicID**（活动代码指南原文：「真实话题 ID，多个用英文逗号分隔」）。
 *      主话题 + 恰好一个子话题 = 两个 ID。正文里不要再写 #话题，否则发布页可能叠出重复话题。
 *   2. 图片 1–18 张，url 允许 data: base64 或本地路径；**大图（本图 ~460KB PNG / ~620KB base64）
 *      先 writeTempFile 落成 xhsfile:// 再传**，文档明确建议，避免超长 base64 上行。
 *   3. 两个按钮都必须由用户点击触发；首次保存可能弹系统相册权限。
 */
(function (w) {
  var TH = w.TH || (w.TH = {});
  var U = TH.util;

  // 活动话题：主话题 + **恰好一个**子话题。换参赛方向只改 SUB 两行（TopicID 见活动 brief）。
  //   主 #年度存档小工具大赏      6b09503e000000002200f665
  //   子 #一百种方式存档2026      6b0cf8f0000000002200cf78
  //   其他子话题 ID（备选，见 README）：
  //   我的2026存档 6b0cf892000000002200cea6 / 我的年度瞬间 6590e8f700000003f02c66d
  //   存档我的春夏秋冬 6b0cf8c900000002200cf35 / 2026值得奖奖 6770997c0000000004021147
  //   2026结算时刻 6b0cf90a0000000021038033
  var TOPIC_MAIN = { id: '6b09503e000000002200f665', name: '年度存档小工具大赏' };
  var TOPIC_SUB = { id: '6b0cf8f0000000002200cf78', name: '一百种方式存档2026' };

  var W = 1080, H = 1440;
  var MAP_Y = 96, MAP_W = W, MAP_H = Math.round((W * 900) / 1600);   // 607
  var CARD_Y = 690;

  var SEASON_LINE = ['#7ea86d', '#4a9cc4', '#cf8a48', '#6d80b6'];

  function api() { return (w.xhs && w.xhs.miniTool) || null; }

  var BUSY = false;

  /** 客户端 buildVersion（末 3 位是编译号，判断版本时丢掉）——照文档 §3.6 */
  function readBuildVersion() {
    var lo = w.xhs && w.xhs.launchOptions;
    var env = lo && lo.miniToolEnv;
    var v = env && env.buildVersion;
    if (typeof v !== 'number' && typeof v !== 'string') return null;
    if (!/^[1-9]\d{6,}$/.test(String(v))) return null;
    var n = Number(v);
    return isFinite(n) ? n : null;
  }

  /**
   * 版本门控：返回 Promise<boolean>。
   * 同步拿不到 buildVersion 就试 getLaunchOptions；两处都拿不到 = 版本未知 → 放行去试（文档：未知不得推定低版本）。
   */
  function versionOk(min) {
    var v = readBuildVersion();
    if (v !== null) return Promise.resolve(Math.floor(v / 1000) >= min);
    var mt = api();
    if (!mt || typeof mt.getLaunchOptions !== 'function') return Promise.resolve(true);
    return Promise.resolve(mt.getLaunchOptions()).then(function (lo) {
      var env = lo && lo.miniToolEnv;
      var b = env && env.buildVersion;
      if (typeof b !== 'number' && typeof b !== 'string') return true;
      if (!/^[1-9]\d{6,}$/.test(String(b))) return true;
      return Math.floor(Number(b) / 1000) >= min;
    }, function () { return true; });
  }

  /** 大 base64 先落成容器临时文件（xhsfile://）；没有 writeTempFile 或失败就直接传 data URI（文档允许） */
  function toFileRef(dataUrl) {
    var mt = api();
    if (!mt || typeof mt.writeTempFile !== 'function') return Promise.resolve(dataUrl);
    return Promise.resolve(mt.writeTempFile({ data: dataUrl })).then(function (r) {
      return (r && typeof r.filePath === 'string' && r.filePath) ? r.filePath : dataUrl;
    }, function () { return dataUrl; });
  }

  /** 保存接口：老的 saveImageToPhotosAlbum（9.42+）优先，没有才用新的 saveMediaToPhotosAlbum（9.56+） */
  function pickSaver(mt) {
    if (typeof mt.saveImageToPhotosAlbum === 'function') return { media: false, min: 9420 };
    if (typeof mt.saveMediaToPhotosAlbum === 'function') return { media: true, min: 9560 };
    return null;
  }

  function errText(err) {
    var m = (err && (err.errMsg || err.message)) || '未知错误';
    return String(m).replace(/^\w+:fail\s*/, '').slice(0, 80);
  }

  /** 相册权限被拒：文档 §3.21 的 20001（单图接口同样会走 fail 回调） */
  function isDenied(err) { return !!(err && (err.errCode === 20001 || /denied|permission|auth/i.test(err.errMsg || ''))); }

  function toast(msg) {
    var el = document.getElementById('share-toast');
    if (!el) {
      el = U.el('div', 'share-toast');
      el.id = 'share-toast';
      document.getElementById('ui').appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('is-on');
    clearTimeout(el.__t);
    el.__t = setTimeout(function () { el.classList.remove('is-on'); }, 2200);
  }

  // ────────────────────────────── 资源 → Image
  function loadImg(src) {
    return new Promise(function (res) {
      if (!src) return res(null);
      var im = new Image();
      im.onload = function () { res(im); };
      im.onerror = function () { res(null); };
      im.src = src;
    });
  }

  /** 页面里所有 <style> 的文本——SVG 单独渲染时靠它还原地图配色 */
  function pageCss() {
    var out = '';
    var list = document.getElementsByTagName('style');
    for (var i = 0; i < list.length; i++) out += list[i].textContent || '';
    return out;
  }

  function svgToImage(svgMarkup, width, height) {
    return new Promise(function (res) {
      var s = svgMarkup
        .replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"')
        .replace(/<svg([^>]*?)width="[^"]*"/i, '<svg$1')
        .replace(/<svg([^>]*?)height="[^"]*"/i, '<svg$1')
        .replace(/<svg/i, '<svg width="' + width + '" height="' + height + '"');
      var im = new Image();
      im.onload = function () { res(im); };
      im.onerror = function () { res(null); };
      im.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s);
    });
  }

  var STYLE_PROPS = ['fill', 'fill-opacity', 'stroke', 'stroke-opacity', 'stroke-width',
    'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'visibility',
    'display', 'font-family', 'font-size', 'font-weight', 'text-anchor'];

  /**
   * 把「计算后的样式」写进每个元素。地图的云 / 树 / 山 / 省界全靠页面 CSS 上色，
   * 单独渲染的 SVG 拿不到那些规则（`#stage #map …` 之类，外层容器根本不在），
   * 之前就是因此被画成一坨黑块。这里逐个元素抄 style，最稳。
   */
  /** 渐变/图案引用在「SVG 当图片」渲染时不可靠（会画成黑块）→ 取中间那个 stop 的纯色代替 */
  function solidOf(urlVal) {
    var m = /url\("?'?#([^")']+)"?'?\)/.exec(urlVal);
    if (!m) return null;
    var g = document.getElementById(m[1]);
    if (!g) return null;
    var stops = g.querySelectorAll('stop');
    if (!stops.length) return null;
    var mid = stops[Math.floor(stops.length / 2)];
    var cs = getComputedStyle(mid);
    return cs.stopColor || mid.getAttribute('stop-color') || null;
  }

  function inlineStyles(live, clone) {
    var a = live.querySelectorAll('*');
    var b = clone.querySelectorAll('*');
    var n = Math.min(a.length, b.length);
    for (var i = 0; i < n; i++) {
      var cs = getComputedStyle(a[i]);
      // 带 filter 的元素（地图那层 3D 投影阴影）单渲染时滤镜失效，会变成一整块黑，
      // 直接不画——那层本来就是模糊阴影，去掉不影响观感
      var filt = cs.getPropertyValue('filter');
      if (filt && filt !== 'none') { b[i].setAttribute('display', 'none'); continue; }
      var s = '';
      for (var k = 0; k < STYLE_PROPS.length; k++) {
        var name = STYLE_PROPS[k];
        var v = cs.getPropertyValue(name);
        if (!v || v === 'none' || v === 'normal' || v === 'auto') continue;
        if (v.indexOf('url(') === 0) {
          var solid = solidOf(v);
          if (solid) v = solid;
          else continue;            // 解不出来的（pattern/mask）宁可不写，交给默认色
        }
        s += name + ':' + v + ';';
      }
      if (s) b[i].setAttribute('style', (b[i].getAttribute('style') || '') + s);
    }
  }

  /**
   * 地图底图：优先用构建时烘好的 PNG（1600×900，样式已烧进去）。
   * 兜底才走「克隆 SVG + 抄计算样式」——那条路在容器里会被滤镜 / 渐变坑到，不保证。
   */
  function mapImage(src) {
    return loadImg(src || '/share-static/assets/map-export.webp').then(function (im) {
      if (im) return im;
      // 兜底：从页面里的 SVG 克隆 + 抄计算样式（仅桌面可用，容器里会出黑块）
      var svg = document.querySelector('#map > svg');
      if (!svg) return null;
      var clone = svg.cloneNode(true);
      inlineStyles(svg, clone);
      var markup = new XMLSerializer().serializeToString(clone);
      return svgToImage(markup, 1600, 900);
    });
  }

  // 导出图的品牌 logo 用预栅格 PNG：SVG 里攀登者是一条 20KB 的复杂路径，
  // 在部分手机容器里会被丢掉，只剩「Tread Horizon」字和线；PNG 不依赖 SVG 解析。
  function logoImage(color) {
    var light = /^#f/i.test(color || '');
    return loadImg(light ? '/share-static/assets/logo-cream.png' : '/share-static/assets/logo-ink.png');
  }

  // ────────────────────────────── 画布小工具
  function drawTinted(ctx, text, cx, y, o) {
    var size = o.size, weight = o.weight || 700, color = o.color || '#33291f', num = o.num || '#1878e6';
    var parts = String(text).split(/(\d+)/);
    var widths = [], total = 0, i;
    ctx.font = weight + ' ' + size + 'px ' + (o.family || 'TM UI Maoken');
    for (i = 0; i < parts.length; i++) { widths.push(ctx.measureText(parts[i]).width); total += widths[i]; }
    var x = o.align === 'left' ? cx : cx - total / 2;
    for (i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      ctx.fillStyle = /^\d+$/.test(parts[i]) ? num : color;
      ctx.textAlign = 'left';
      ctx.fillText(parts[i], x, y);
      x += widths[i];
    }
    return total;
  }

  function measureTinted(ctx, text, o) {
    ctx.font = (o.weight || 700) + ' ' + o.size + 'px ' + (o.family || 'TM UI Maoken');
    return ctx.measureText(String(text)).width;
  }

  /** 单行文字按最大宽度收字号（从 base 往下试，最小 min），返回最终字号 */
  function fitSize(ctx, text, base, min, maxW, family, weight) {
    var s = base;
    while (s > min) {
      ctx.font = (weight || 700) + ' ' + s + 'px ' + family;
      if (ctx.measureText(String(text)).width <= maxW) break;
      s -= 1;
    }
    return s;
  }

  function roundRect(ctx, x, y, rw, rh, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + rw, y, x + rw, y + rh, r);
    ctx.arcTo(x + rw, y + rh, x, y + rh, r);
    ctx.arcTo(x, y + rh, x, y, r);
    ctx.arcTo(x, y, x + rw, y, r);
    ctx.closePath();
  }

  /** 背景：跟地图同一套天光。四季成品图靠它把四张区分开（春日出 / 夏正午 / 秋日落 / 冬午夜） */
  var SKY_BG = {
    day: { base: '#f7f3ea', glow: '206,228,246', a: 0.85 },      // 容器里正常导出用的中性天光（保持原样）
    sunrise: { base: '#fbf2e6', glow: '255,203,164', a: 0.80 },
    noon: { base: '#f3f8fc', glow: '168,212,246', a: 0.95 },
    sunset: { base: '#fbf0e2', glow: '255,176,120', a: 0.90 },
    night: { base: '#182338', glow: '72,104,160', a: 0.55 }
  };

  function drawSky(ctx, sky) {
    var s = SKY_BG[sky] || SKY_BG.day;
    ctx.fillStyle = s.base;
    ctx.fillRect(0, 0, W, H);
    // 顶部一点点天光，压住大面积平色的死板
    var g = ctx.createLinearGradient(0, 0, 0, MAP_Y + MAP_H * 0.55);
    g.addColorStop(0, 'rgba(' + s.glow + ',' + s.a + ')');
    g.addColorStop(1, 'rgba(' + s.glow + ',0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, MAP_Y + MAP_H * 0.55);
  }

  /**
   * 天光挂件：日出/正午/日落各画一个太阳，午夜画月亮 + 几颗星。
   * 让四张季节卡的「状态」一眼能分开（地图本身的配色差异在 1080 宽度下不够明显）。
   */
  function drawSkyOrb(ctx, sky) {
    var cy = sky === 'noon' ? 52 : (sky === 'sunrise' ? 78 : (sky === 'sunset' ? 74 : 56));
    var cx = W - 90;
    if (sky === 'night') {
      var mg = ctx.createRadialGradient(cx, cy, 6, cx, cy, 58);
      mg.addColorStop(0, 'rgba(238,244,255,0.50)');
      mg.addColorStop(1, 'rgba(238,244,255,0)');
      ctx.fillStyle = mg;
      ctx.beginPath(); ctx.arc(cx, cy, 58, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f7f1da';
      ctx.beginPath(); ctx.arc(cx, cy, 20, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(208,200,172,0.50)';
      ctx.beginPath(); ctx.arc(cx - 6, cy - 5, 4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(cx + 6, cy + 6, 3, 0, Math.PI * 2); ctx.fill();
      var stars = [[cx - 210, 34, 2.0], [cx - 150, 70, 1.5], [cx - 96, 26, 1.3], [cx - 40, 62, 1.1]];
      ctx.fillStyle = 'rgba(232,240,255,0.85)';
      for (var i = 0; i < stars.length; i++) {
        ctx.beginPath(); ctx.arc(stars[i][0], stars[i][1], stars[i][2], 0, Math.PI * 2); ctx.fill();
      }
      return;
    }
    var pal = {
      sunrise: ['255,236,205', '255,186,120', 24],
      noon: ['255,249,214', '255,206,92', 22],
      sunset: ['255,214,168', '255,120,72', 30]
    }[sky] || ['255,236,205', '255,186,120', 24];
    var g = ctx.createRadialGradient(cx, cy, 4, cx, cy, 76);
    g.addColorStop(0, 'rgba(' + pal[0] + ',0.95)');
    g.addColorStop(0.42, 'rgba(' + pal[1] + ',0.45)');
    g.addColorStop(1, 'rgba(' + pal[1] + ',0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, 76, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(' + pal[0] + ',1)';
    ctx.beginPath(); ctx.arc(cx, cy, pal[2], 0, Math.PI * 2); ctx.fill();
  }


  // ── 地图上的标点 / 航线 / 标签
  function mapPoint(st) {
    return { x: (st.x / 1600) * MAP_W, y: MAP_Y + (st.y / 900) * MAP_H };
  }

  function pinColor(label) {
    var c = (w.TH_MARKER && w.TH_MARKER.colors) || {};
    var keys = [];
    for (var k in c) if (c.hasOwnProperty(k)) keys.push(k);
    if (!keys.length) return '#f97316';
    var h = 0;
    for (var i = 0; i < (label || '').length; i++) h = (h * 31 + label.charCodeAt(i)) >>> 0;
    return c[keys[h % keys.length]];
  }

  function drawTriangle(ctx, x, y, color, size) {
    // 2026-12-08 用户要求：用主项目 public/marker.svg 的实际形状
    // （50,100 33.5,54 10,20 50,32 90,20 66.5,54），不再是简化三角形。
    var H = (size || 26) * 1.35;
    var k = H / 80;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(k, k);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0);        // (50,100) 底尖
    ctx.lineTo(-16.5, -46);  // (33.5,54)
    ctx.lineTo(-40, -80);    // (10,20)
    ctx.lineTo(0, -68);      // (50,32)
    ctx.lineTo(40, -80);     // (90,20)
    ctx.lineTo(16.5, -46);   // (66.5,54)
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /**
   * 同一个坐标的多站 = 主项目那套「聚合簇」：左右各一枚 ±20° / .76，中间 .80。
   * 2026-12-08 用户要求：年卡地图沿用「簇」的样式。
   */
  function drawCluster(ctx, x, y, color, size) {
    var s = size || 26;
    var slots = [[-20, 0.76], [20, 0.76], [0, 0.8]];
    for (var i = 0; i < slots.length; i++) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((slots[i][0] * Math.PI) / 180);
      ctx.scale(slots[i][1], slots[i][1]);
      drawTriangle(ctx, 0, 0, color, s);
      ctx.restore();
    }
  }

  function drawMapLayer(ctx, stations, mapImg, allStations, ghostColor, night) {
    if (mapImg) ctx.drawImage(mapImg, 0, MAP_Y, MAP_W, MAP_H);

    // 幽灵航线：整年路线淡淡铺在底下（季节卡单出时用，告诉读者「这一季在整年里的哪一段」）
    if (allStations && allStations.length > 1) {
      ctx.save();
      ctx.setLineDash([6, 10]);
      ctx.lineWidth = 3;
      ctx.strokeStyle = ghostColor || 'rgba(140,118,96,0.30)';
      for (var g = 1; g < allStations.length; g++) {
        var ga = mapPoint(allStations[g - 1]);
        var gb = mapPoint(allStations[g]);
        ctx.beginPath();
        ctx.moveTo(ga.x, ga.y);
        ctx.quadraticCurveTo((ga.x + gb.x) / 2, (ga.y + gb.y) / 2 - 26, gb.x, gb.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 航线：颜色 = 出发站的季节
    ctx.save();
    ctx.setLineDash([10, 8]);
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    for (var i = 1; i < stations.length; i++) {
      var a = mapPoint(stations[i - 1]);
      var b = mapPoint(stations[i]);
      ctx.strokeStyle = SEASON_LINE[stations[i - 1].season % 4] || SEASON_LINE[0];
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2 - 26;
      ctx.quadraticCurveTo(mx, my, b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();

    // 标点：每个去过的地点都打点；同坐标的多站按主项目的「簇」画三枚
    var groups = {};
    for (var k = 0; k < stations.length; k++) {
      var key = stations[k].x + ',' + stations[k].y;
      if (!groups[key]) groups[key] = { st: stations[k], n: 0 };
      groups[key].n++;
    }
    for (var gk in groups) {
      if (!groups.hasOwnProperty(gk)) continue;
      var grp = groups[gk];
      var gp = mapPoint(grp.st);
      var color = grp.st.color || pinColor(grp.st.label);
      if (grp.n > 1) drawCluster(ctx, gp.x, gp.y, color, 26);
      else drawTriangle(ctx, gp.x, gp.y, color, 26);
    }

    // 标签：省 + 市（避开上面，简单错位）；同坐标的簇只画一张（否则同城多站会叠出两张一样的）
    var used = [];
    var usedKey = {};
    for (var j = 0; j < stations.length; j++) {
      var pt = mapPoint(stations[j]);
      var k2 = stations[j].x + ',' + stations[j].y;
      if (usedKey[k2]) continue;
      usedKey[k2] = 1;
      var offs = [58, 96, 134];
      var oy = offs[0];
      for (var q = 0; q < offs.length; q++) {
        oy = offs[q];
        var clash = false;
        for (var u = 0; u < used.length; u++) {
          if (Math.abs(used[u].x - pt.x) < 130 && Math.abs(used[u].y - (pt.y - oy)) < 46) { clash = true; break; }
        }
        if (!clash) break;
      }
      used.push({ x: pt.x, y: pt.y - oy });
      var bw = 132, bh = 56;
      var bx = pt.x - bw / 2, by = pt.y - oy - bh;
      ctx.save();
      ctx.fillStyle = night ? 'rgba(20,30,50,0.90)' : 'rgba(255,255,255,0.94)';
      ctx.shadowColor = night ? 'rgba(0,0,0,0.38)' : 'rgba(30,50,80,0.22)';
      ctx.shadowBlur = 10;
      roundRect(ctx, bx, by, bw, bh, 12);
      ctx.fill();
      ctx.restore();
      ctx.textAlign = 'center';
      ctx.fillStyle = night ? '#9db1cd' : '#4a5a6a';
      ctx.font = '600 18px TM UI Maoken';
      ctx.fillText(stations[j].provLabel || '', pt.x, by + 24);
      ctx.fillStyle = night ? '#eef4ff' : '#17202a';
      ctx.font = '800 24px TM UI Maoken';
      ctx.fillText(stations[j].label || '', pt.x, by + 48);
    }
  }

  // ── 年度卡（画在地图下面）
  function drawCard(ctx, data) {
    var x = 48, cw = W - 96, ch = H - CARD_Y - 40;
    ctx.save();
    ctx.shadowColor = 'rgba(40,28,16,0.26)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = '#fffdf8';
    roundRect(ctx, x, CARD_Y, cw, ch, 28);
    ctx.fill();
    ctx.restore();

    // 粉色笔触带（底部渐隐）
    ctx.save();
    roundRect(ctx, x, CARD_Y, cw, ch, 28);
    ctx.clip();
    ctx.globalAlpha = 0.15;
    ctx.fillStyle = '#ff6b9f';
    for (var pass = 0; pass < 2; pass++) {
      ctx.beginPath();
      var pts = [[-40, 940 + pass * 22], [1120, 860 + pass * 22], [-40, 1120 + pass * 22], [1120, 1040 + pass * 22], [-40, 1300 + pass * 22]];
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var i = 1; i < pts.length; i++) {
        var x1 = pts[i][0], y1 = pts[i][1], px = pts[i - 1][0], py = pts[i - 1][1];
        ctx.quadraticCurveTo((px + x1) / 2, (py + y1) / 2 + (i % 2 ? 20 : -20), x1, y1);
      }
      ctx.lineTo(1120, CARD_Y + ch);
      ctx.lineTo(-40, CARD_Y + ch);
      ctx.closePath();
      ctx.fill();
    }
    var g = ctx.createLinearGradient(0, CARD_Y + ch - 150, 0, CARD_Y + ch);
    g.addColorStop(0, 'rgba(255,253,248,0)');
    g.addColorStop(1, 'rgba(255,253,248,1)');
    ctx.globalAlpha = 1;
    ctx.fillStyle = g;
    ctx.fillRect(x, CARD_Y + ch - 150, cw, 150);
    ctx.restore();

    var px = x + 36, innerW = cw - 72;

    // 标题
    ctx.textAlign = 'left';
    ctx.fillStyle = '#1878e6';
    ctx.font = '800 84px TM UI Maoken';
    ctx.fillText(data.heading || '2026', px, CARD_Y + 92);
    var headW = ctx.measureText(data.heading || '2026').width;
    var subX = px + headW + 26;
    ctx.font = '800 48px TM UI Maoken';
    if (data.subParts && data.subParts.length) {
      // 季节卡：「春」用该季航线色 + 铁蒺藜体（猫啃的「夏」在这个字号会糊成一坨），「· 我的旅迹」保持墨色
      for (var sp = 0; sp < data.subParts.length; sp++) {
        var part = data.subParts[sp];
        ctx.font = (part.weight || 800) + ' ' + (part.size || 48) + 'px ' + (part.family || 'TM UI Maoken');
        ctx.fillStyle = part.color || '#2f271e';
        ctx.fillText(part.text, subX, CARD_Y + 92);
        subX += ctx.measureText(part.text).width;
      }
    } else {
      ctx.fillStyle = '#2f271e';
      ctx.fillText(data.sub || '我的旅迹', subX, CARD_Y + 92);
    }

    ctx.fillStyle = '#8c7660';
    ctx.font = '700 30px TM UI Maoken';
    ctx.fillText(data.span || '', px, CARD_Y + 142);

    // 四张小片（有几张画几张，别留空相框；照片少时每张就更宽）
    var pics = data.photos || [];
    var picN = Math.min(4, Math.max(1, pics.length));
    var picW = innerW / picN, picH = 182, picY = CARD_Y + 166;
    for (var k = 0; k < picN; k++) {
      var cx = px + picW * k + picW / 2;
      ctx.save();
      ctx.translate(cx, picY + picH / 2);
      ctx.rotate(([-4, 2, -2, 4][k] * Math.PI) / 180);
      ctx.fillStyle = '#fff';
      ctx.shadowColor = 'rgba(40,28,16,0.2)';
      ctx.shadowBlur = 14;
      ctx.shadowOffsetY = 6;
      roundRect(ctx, -picW / 2 + 4, -picH / 2, picW - 8, picH, 4);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      var im = pics[k];
      if (im) {
        var tw = picW - 24, th = picH - 18;
        var s = Math.max(tw / im.width, th / im.height);
        var sw = tw / s, sh = th / s;
        ctx.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, -tw / 2, -th / 2 + 2, tw, th);
      }
      ctx.restore();
    }

    // 句子 + 圆章（只有一行时整体往下落一点，别在上方留一个大空档）
    var lines = data.sentence || [];
    var sy = picY + picH + 56 + (lines.length === 1 ? 34 : 0);
    for (var l = 0; l < Math.min(2, lines.length); l++) {
      var size = 52;
      while (size > 30 && measureTinted(ctx, lines[l], { size: size }) > innerW - 230) size -= 2;
      drawTinted(ctx, lines[l], px, sy + l * 70, { size: size, align: 'left' });
    }

    // 圆章
    ctx.save();
    ctx.translate(x + cw - 96, sy + 6);
    ctx.rotate((-9 * Math.PI) / 180);
    ctx.strokeStyle = '#f5281d';
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(0, 0, 62, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(0, 0, 53, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#f5281d';
    ctx.textAlign = 'center';
    ctx.font = '800 26px TM UI Maoken';
    ctx.fillText(data.heading || '2026', 0, -4);
    ctx.font = '700 20px TM UI Maoken';
    ctx.fillText('完结撒花！', 0, 26);
    ctx.restore();

    // 统计 / 最常去 / 诗：有「最常去」时从底部往上锚（三行之间留足空，诗比原来小一号、压在最下面一行）；
    // 没有这一行的卡（季节卡 / 全未定位）统计跟句子走、诗接在统计下面，不留空洞。
    var yStats, yFav, yPoem;
    if (data.fav) {
      yPoem = CARD_Y + ch - 68;
      yFav = yPoem - 58;
      yStats = yFav - 52;
    } else {
      yStats = CARD_Y + ch - 164;
      yPoem = yStats + 56;
    }
    var statsSize = fitSize(ctx, data.stats || '', 28, 20, innerW, 'TM UI Maoken', 700);
    drawTinted(ctx, data.stats || '', px, yStats, { size: statsSize, align: 'left' });
    if (data.fav) {
      var favSize = fitSize(ctx, data.fav, 28, 20, innerW, 'TM UI Maoken', 700);
      drawTinted(ctx, data.fav, px, yFav, { size: favSize, align: 'left' });
    }
    if (data.poem) {
      var poemSize = fitSize(ctx, data.poem, 28, 20, innerW, 'TM City Tiejili', 700);
      ctx.fillStyle = '#8e3c5c';
      ctx.font = '700 ' + poemSize + 'px TM City Tiejili';
      ctx.fillText(data.poem, px, yPoem);
    }

    // 卡内水印
    ctx.fillStyle = 'rgba(140,118,96,0.5)';
    ctx.font = '600 20px TM UI Maoken';
    ctx.textAlign = 'left';
    ctx.fillText('Tread Horizon · 脚步丈量世界', px, CARD_Y + ch - 20);
  }

  /**
   * 收尾卡上那两枚贴纸（飞机 / 高铁）：DOM 里是 outro.js 的 inline SVG（`.deco-plane` / `.deco-train`），
   * 这里直接取它的 innerHTML 序列化成图片再画，保证导出的贴纸和屏幕上同一份画法、同一套颜色。
   */
  function decoImage(cls) {
    var el = document.querySelector('.' + cls);
    if (!el) return Promise.resolve(null);
    var markup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">' + el.innerHTML + '</svg>';
    return svgToImage(markup, 100, 100);
  }

  /** 贴纸贴到卡片外沿：飞机在左上、高铁在右下，尺寸按卡片宽度等比（DOM 里 58px / 366px） */
  function drawDeco(ctx, plane, train) {
    var S = Math.round(984 * 58 / 366);   // ≈156
    var cardX = 48, cardW = 984, cardB = CARD_Y + 710;
    if (plane) {
      ctx.save();
      ctx.shadowColor = 'rgba(60,42,20,0.28)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 10;
      ctx.translate(cardX + 16 + S / 2, CARD_Y - 140 + S / 2);
      ctx.scale(-1, 1);
      ctx.rotate(Math.PI / 4);
      ctx.drawImage(plane, -S / 2, -S / 2, S, S);
      ctx.restore();
    }
    if (train) {
      ctx.save();
      ctx.shadowColor = 'rgba(60,42,20,0.28)';
      ctx.shadowBlur = 18;
      ctx.shadowOffsetY = 10;
      ctx.translate(cardX + cardW - 43 - S / 2, cardB + 5 - S / 2);
      ctx.rotate((22 * Math.PI) / 180);
      ctx.drawImage(train, -S / 2, -S / 2, S, S);
      ctx.restore();
    }
  }

  /**
   * 主界面品牌行那句主题标语（两行），紧挨 Logo 右侧、竖向居中 —— 比例照手机版：
   * Logo 高 52.44px 配 8px 字（0.1525），间距 10px（Logo 宽的 5.3%）。
   * 导出图 Logo 是 330×91 → 字号 91*0.1525 ≈ 14px、间距 330*0.053 ≈ 17px。
   */
  function drawBrandSlogan(ctx, sky) {
    var LOGO_X = 56, LOGO_Y = 28, LOGO_W = 330, LOGO_H = 91;
    var size = 14, lh = size * 1.3;
    var lines = ['世界辣 ~ ~ ~ 么大', '我想 · · · 总得去看一看吧 ! ! !'];
    var night = sky === 'night';
    var cx = LOGO_X + LOGO_W + Math.round(LOGO_W * 0.053);
    var cy = LOGO_Y + LOGO_H / 2;
    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = '700 ' + size + 'px TM UI Maoken';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = night ? 'rgba(6,11,26,0.45)' : 'rgba(255,255,255,0.92)';
    ctx.shadowColor = night ? 'rgba(8,16,40,0.50)' : 'rgba(66,120,155,0.28)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = night ? '#eef4ff' : '#12374f';
    for (var i = 0; i < lines.length; i++) {
      var y = cy - lh / 2 + i * lh;
      ctx.strokeText(lines[i], cx, y);
      ctx.fillText(lines[i], cx, y);
    }
    ctx.restore();
  }

  /**
   * 「全部照片」顶部：Logo + 两行主题标语作为一个整体水平居中（空白天空带里）。
   */
  function drawBrandCenter(ctx, logoImg) {
    var LOGO_W = 330, LOGO_H = 91, GAP = 17;
    var size = 14, lh = size * 1.3;
    var lines = ['世界辣 ~ ~ ~ 么大', '我想 · · · 总得去看一看吧 ! ! !'];
    ctx.save();
    ctx.font = '700 ' + size + 'px TM UI Maoken';
    var sw = 0;
    for (var k = 0; k < lines.length; k++) {
      sw = Math.max(sw, ctx.measureText(lines[k]).width);
    }
    var groupW = LOGO_W + GAP + sw;
    var x = Math.round((W - groupW) / 2), y = 30;
    if (logoImg) ctx.drawImage(logoImg, x, y, LOGO_W, LOGO_H);
    var cx = x + LOGO_W + GAP, cy = y + LOGO_H / 2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.shadowColor = 'rgba(66,120,155,0.28)';
    ctx.shadowBlur = 8;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = '#12374f';
    for (var i = 0; i < lines.length; i++) {
      var yy = cy - lh / 2 + i * lh;
      ctx.strokeText(lines[i], cx, yy);
      ctx.fillText(lines[i], cx, yy);
    }
    ctx.restore();
  }

  // ── 手牌照片展示页：真机 390×844 的 2.769 倍（1080×2336），1:1 复刻站内页
  var HAND_W = 1080, HAND_H = 2336;

  function seasonCn(s) { return ['春', '夏', '秋', '冬'][s] || ''; }
  function dotDate(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '');
    return m ? (+m[1]) + '.' + (+m[2]) + '.' + (+m[3]) : String(d || '');
  }
  function shortMD(d) {
    var m = /^\d{4}-(\d{2})-(\d{2})/.exec(d || '');
    return m ? m[1] + '.' + m[2] : '';
  }

  /** 真机那个日/月挂件：把 DOM 里的 .lb-sun-page 抄一遍计算样式再序列化，别自己画个圆 */
  function orbImage(wantSky) {
    var el = document.querySelector('.lb-sun-page');
    if (!el) return Promise.resolve(null);
    var clone = el.cloneNode(true);
    var a = el.querySelectorAll('*');
    var b = clone.querySelectorAll('*');
    var n = Math.min(a.length, b.length);
    for (var i = 0; i < n; i++) {
      var cs = getComputedStyle(a[i]);
      var s = '';
      var props = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'opacity', 'display', 'visibility', 'color'];
      for (var k = 0; k < props.length; k++) {
        var v = cs.getPropertyValue(props[k]);
        if (!v || v === 'none' || v === 'normal') continue;
        s += props[k] + ':' + v + ';';
      }
      if (s) b[i].setAttribute('style', (b[i].getAttribute('style') || '') + s);
    }
    // 只留目标天光那个挂件（页面当前是 outro 的天光，不一定是这一站的）
    var orbs = clone.querySelectorAll('.lb-orb');
    for (var j = 0; j < orbs.length; j++) {
      orbs[j].style.opacity = orbs[j].getAttribute('data-t') === wantSky ? '1' : '0';
    }
    var markup = new XMLSerializer().serializeToString(clone);
    return svgToImage(markup, 320, 300);
  }

  /** 一张手牌：白边相纸 + 底部城市 / 日期·时间（照 .hcard：9px 边、12px 城市、10px 日期） */
  function drawHandCard(ctx, img, city, date, time, cw, pad, ph, foot, logoImg) {
    var ch = pad + ph + foot;
    ctx.save();
    ctx.shadowColor = 'rgba(40,28,16,0.26)';
    ctx.shadowBlur = 44;
    ctx.shadowOffsetY = 20;
    ctx.fillStyle = '#fffdf8';
    roundRect(ctx, -cw / 2, -ch / 2, cw, ch, 33);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    var pw = cw - pad * 2;
    if (img) {
      var s = Math.max(pw / img.width, ph / img.height);
      var sw = pw / s, sh = ph / s;
      ctx.save();
      roundRect(ctx, -cw / 2 + pad, -ch / 2 + pad, pw, ph, 14);
      ctx.clip();
      ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh,
        -cw / 2 + pad, -ch / 2 + pad, pw, ph);
      ctx.restore();
    }
    var fy = ch / 2 - foot * 0.42;
    ctx.textAlign = 'left';
    ctx.fillStyle = '#3a2c1e';
    ctx.font = '700 33px TM UI Maoken';
    ctx.fillText(city || '', -cw / 2 + pad + 4, fy);
    var cityW = ctx.measureText(city || '').width;
    ctx.textAlign = 'right';
    ctx.fillStyle = '#9a8878';
    ctx.font = '600 28px TM UI Maoken';
    var dateText = shortMD(date) + (time ? '  ' + time : '');
    ctx.fillText(dateText, cw / 2 - pad - 4, fy);
    var dateW = ctx.measureText(dateText).width;
    // 城市和日期之间的空白：按实际宽度放得下就放一枚 brand（不占布局），放不下就不画
    if (logoImg) {
      var gapL = -cw / 2 + pad + 4 + cityW + 8;
      var gapR = cw / 2 - pad - 4 - dateW - 8;
      var avail = gapR - gapL;
      if (avail >= 64) {
        var lw = Math.min(150, avail);
        var lh = lw * 278.8 / 1006;
        ctx.globalAlpha = 0.92;
        ctx.drawImage(logoImg, gapL + (avail - lw) / 2, fy - lh - 2, lw, lh);
        ctx.globalAlpha = 1;
      }
    }
    ctx.restore();
  }

  /** 手牌扇形：卡片 215×291 CSS → ×2.769；PEEK .36 / ROT 10° / LIFT 16 / 邻卡 scale .86（同 cards.js） */
  function drawHand(ctx, photos, station, L, logoImg) {
    var n = photos.length;
    if (!n) return;
    var cw = L.cw, pad = L.pad, foot = L.foot;
    var ph = Math.round((cw - pad * 2) * 1.28);
    var cx = 540, cy = L.cy;
    var list = [];
    if (n >= 3) list = [{ i: 2, o: -1 }, { i: 1, o: 1 }, { i: 0, o: 0 }];
    else if (n === 2) list = [{ i: 1, o: 1 }, { i: 0, o: 0 }];
    else list = [{ i: 0, o: 0 }];
    for (var k = 0; k < list.length; k++) {
      var it = list[k];
      ctx.save();
      ctx.translate(cx + it.o * cw * 0.36, cy + (it.o ? L.lift : 0));
      ctx.rotate((it.o * 10 * Math.PI) / 180);
      if (it.o) ctx.scale(0.86, 0.86);
      var p = photos[it.i];
      var pm = (station.photos || [])[it.i] || {};
      drawHandCard(ctx, p, station.label, pm.date || station.date, pm.time || '', cw, pad, ph, foot, logoImg);
      ctx.restore();
    }
  }

  /** 站内页地图上的那枚打标点 + 省/市小标签（照 drawMapLayer 的标签画法；k 为缩放） */
  function drawStationPin(ctx, x, y, st, night, k) {
    k = k || 1;
    var color = st.color || pinColor(st.label);
    drawTriangle(ctx, x, y, color, 40 * k);
    var bw = 196 * k, bh = 82 * k, bx = x - bw / 2, by = y - 58 * k - bh;
    ctx.save();
    ctx.fillStyle = night ? 'rgba(20,30,50,0.90)' : 'rgba(255,255,255,0.94)';
    ctx.shadowColor = night ? 'rgba(0,0,0,0.38)' : 'rgba(30,50,80,0.22)';
    ctx.shadowBlur = 14 * k;
    roundRect(ctx, bx, by, bw, bh, 16 * k);
    ctx.fill();
    ctx.restore();
    ctx.textAlign = 'center';
    ctx.fillStyle = night ? '#9db1cd' : '#4a5a6a';
    ctx.font = '600 ' + Math.round(26 * k) + 'px TM UI Maoken';
    ctx.fillText(st.provLabel || '', x, by + 34 * k);
    ctx.fillStyle = night ? '#eef4ff' : '#17202a';
    ctx.font = '800 ' + Math.round(34 * k) + 'px TM UI Maoken';
    ctx.fillText(st.label || '', x, by + 70 * k);
  }

  /**
   * 站内页那一屏。两种版面：
   *   HAND_TALL=true  → 1080×2336（真机 390×844 的 2.769 倍，1:1）
   *   HAND_TALL=false → 1080×1440（3:4，元素按真机比例重排）
   */
  var HAND_TALL = false;
  var HAND_W = 1080, HAND_H = HAND_TALL ? 2336 : 1440;

  var HAND_TALL_L = {
    cw: 595, pad: 25, foot: 83, cy: 1121, lift: 44,
    date: [61, 100, 36], wo: [61, 249, 41], city: [61, 288, 160], cityGap: 28,
    orb: [360, 0, 720, 676], map: { cw: 432, chh: 900, fx: 540, fy: 1916 },
    meta: 1617, mr: 39, mf1: 42, mf2: 40, mph: 62, mpr: 31, mpo: 15, mno: 14, metaGap: 62,
    pill: [514, 104], count: 452, all: 566, left: 352, right: 728, px: [352, 728],
    nav: 1999, nf: 41, lx: 72, rx: 1008,
    brand: [210, 2040, 660, 183]
  };
  // 3:4 的两版：a=手牌 440 / 城市点 84% / meta 在标点上方；b=手牌 500 / 城市点 78% / meta 在标点下方
  var HAND_34_A = {
    cw: 440, pad: 20, foot: 64, cy: 690, lift: 22,
    date: [61, 96, 32], wo: [61, 252, 38], city: [61, 288, 140], cityGap: 22,
    orb: [620, -10, 460, 431], map: { cw: 540, chh: 720, fx: 540, fy: 1210 },
    meta: 1035, mr: 29, mf1: 32, mf2: 30, mph: 46, mpr: 23, mpo: 11, mno: 10, metaGap: 46,
    pill: [514, 78], count: 452, all: 566, left: 352, right: 728, px: [352, 728],
    nav: 1280, nf: 32, lx: 61, rx: 1019,
    brand: [340, 1290, 400, 111]
  };
  var HAND_34_B = {
    cw: 440, pad: 20, foot: 62, cy: 664, lift: 22,
    date: [61, 92, 30], wo: [61, 214, 34], city: [61, 250, 120], cityGap: 18,
    orb: [600, -10, 480, 450], map: { cw: 540, chh: 720, fx: 540, fy: 1188 },
    meta: 986, mr: 27, mf1: 30, mf2: 28, mph: 44, mpr: 22, mpo: 10, mno: 9, metaGap: 44,
    pill: [514, 76], count: 452, all: 566, left: 352, right: 728, px: [352, 728],
    nav: 1267, nf: 30, lx: 61, rx: 1019,
    brand: [340, 1280, 400, 111]
  };

  var HAND_34_V = 'b';

  /** 2026-12-08：静态图也把「翻页条 / 上一站·下一站」画出来（只显示，不交互） */
  function drawSun(ctx, x, y, r) {
    ctx.save();
    ctx.strokeStyle = '#f2b64e';
    ctx.lineWidth = 8;
    ctx.lineCap = 'round';
    for (var i = 0; i < 8; i++) {
      var a = (i / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * (r + 20), y + Math.sin(a) * (r + 20));
      ctx.lineTo(x + Math.cos(a) * (r + 40), y + Math.sin(a) * (r + 40));
      ctx.stroke();
    }
    ctx.fillStyle = '#ffd86b';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#6b4a1f';
    ctx.beginPath();
    ctx.arc(x - r * 0.3, y - r * 0.12, r * 0.08, 0, Math.PI * 2);
    ctx.arc(x + r * 0.3, y - r * 0.12, r * 0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#6b4a1f';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(x, y + r * 0.08, r * 0.34, 0.25 * Math.PI, 0.75 * Math.PI);
    ctx.stroke();
    ctx.restore();
  }

  function drawHandChrome(ctx, st, data, L, night) {
    var ink = night ? '#fffaf0' : '#3a2e22';
    var n = (data.photos || []).length || 1;
    var cur = data.index != null ? Math.min(data.index + 1, n) : Math.min(4, n);
    var my = L.meta;
    var r = L.mpr || 31;

    for (var i = 0; i < 2; i++) {
      var x = i ? L.px[1] : L.px[0];
      ctx.save();
      ctx.fillStyle = night ? 'rgba(255,250,240,0.16)' : 'rgba(255,253,248,0.92)';
      ctx.beginPath();
      ctx.arc(x, my, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ink;
      ctx.font = '700 ' + (L.mf1 || 42) + 'px TM UI Maoken';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(i ? '›' : '‹', x, my - 2);
      ctx.restore();
    }

    ctx.fillStyle = ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 ' + (L.mf2 || 40) + 'px TM UI Maoken';
    ctx.fillText(cur + ' / ' + n, L.count, my);

    var pw = (L.pill && L.pill[1]) || 104;
    var ph = L.mph || 62;
    ctx.save();
    ctx.fillStyle = night ? 'rgba(20,30,50,0.55)' : 'rgba(255,253,248,0.96)';
    roundRect(ctx, L.all - pw / 2, my - ph / 2, pw, ph, ph / 2);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.font = '700 ' + (L.mf2 || 40) + 'px TM UI Maoken';
    ctx.fillText('全部', L.all, my);
    ctx.restore();

    // 上一站 / 下一站
    ctx.fillStyle = ink;
    ctx.textBaseline = 'alphabetic';
    ctx.font = '700 ' + (L.nf || 41) + 'px TM UI Maoken';
    ctx.textAlign = 'left';
    ctx.fillText('《上一站', L.lx, L.nav);
    ctx.textAlign = 'right';
    ctx.fillText('下一站》', L.rx, L.nav);

    if (!night) {
      // 3:4 / 高版都用同一套挂件区常量，取右上角
      var ox = L.orb ? L.orb[0] + L.orb[2] * 0.45 : 760;
      var oy = L.orb ? L.orb[1] + L.orb[3] * 0.42 : 268;
      drawSun(ctx, ox, oy, HAND_TALL ? 58 : 50);
    }
  }

  function handPng(data) {
    var st = data.station || {};
    var sky = ['sunrise', 'noon', 'sunset', 'night'][st.sky != null ? st.sky : (st.season || 0)] || 'sunrise';
    var L = HAND_TALL ? HAND_TALL_L : (HAND_34_V === 'a' ? HAND_34_A : HAND_34_B);
    return Promise.all([
      mapImage(data.mapSrc || ('/share-static/assets/map-export-' + sky + '.webp')),
      logoImage(sky === 'night' ? '#f2f6ff' : '#3a2e22'),
      orbImage(sky),
      logoImage('#3a2e22')
    ]).then(function (res) {
      var mapImg = res[0], logoImg = res[1], orbImg = res[2], cardLogo = res[3];
      var cv = document.createElement('canvas');
      cv.width = HAND_W; cv.height = HAND_H;
      var ctx = cv.getContext('2d');
      var night = sky === 'night';
      var skyBase = { sunrise: '#fbf2e6', noon: '#f3f8fc', sunset: '#fbf0e2', night: '#182338' }[sky] || '#f7f3ea';

      // 天空铺满整张（drawSky 只按 1080×1440 铺，长图会留透明底）
      ctx.fillStyle = skyBase;
      ctx.fillRect(0, 0, HAND_W, HAND_H);
      drawSky(ctx, sky);

      // 地图：按站坐标裁一块铺满，站在画面 fy 高处（真机站内页：手牌在上、城市点在下方地图）
      if (mapImg) {
        // 底图现在烘成 2×（3200×1800）：同一点按 mapImg.width/1600 放大，
        // 3:4 手牌裁 1080×1440 正好 1:1，不再从 540×720 放大 2×。
        var ms = mapImg.width / 1600;
        var mw = L.map.cw * ms, mh = L.map.chh * ms;
        var fx = L.map.fx, fy = L.map.fy;
        // 不夹边：地图跟着走，标点永远固定在同一处（fx, fy）
        var mx = (st.x || 800) * ms - fx / HAND_W * mw;
        var my = (st.y || 450) * ms - fy / HAND_H * mh;
        ctx.drawImage(mapImg, mx, my, mw, mh, 0, 0, HAND_W, HAND_H);
        var fade = HAND_TALL ? 760 : 520;
        var sg = ctx.createLinearGradient(0, 0, 0, fade);
        sg.addColorStop(0, skyBase);
        sg.addColorStop(0.55, skyBase);
        // 透明端必须用同色 alpha 0；用 rgba(0,0,0,0) 会在渐变中段变成一条灰黑带
        var hx = skyBase.replace('#', '');
        sg.addColorStop(1, 'rgba(' + parseInt(hx.substr(0, 2), 16) + ',' +
          parseInt(hx.substr(2, 2), 16) + ',' + parseInt(hx.substr(4, 2), 16) + ',0)');
        ctx.fillStyle = sg;
        ctx.fillRect(0, 0, HAND_W, fade);

        drawStationPin(ctx, fx, fy, st, night, HAND_TALL ? 1 : 0.8);
      }

      // 日/月挂件（真机 SVG）
      if (orbImg) ctx.drawImage(orbImg, L.orb[0], L.orb[1], L.orb[2], L.orb[3]);

      // 头部
      ctx.textAlign = 'left';
      ctx.fillStyle = night ? 'rgba(255,250,240,0.92)' : 'rgba(58,46,34,0.82)';
      ctx.font = '700 ' + L.date[2] + 'px TM UI Maoken';
      ctx.fillText(dotDate(st.date) + ' · ' + seasonCn(st.season), L.date[0], L.date[1]);
      ctx.fillStyle = night ? '#fffaf0' : '#3a2e22';
      ctx.font = '700 ' + L.wo[2] + 'px TM UI Maoken';
      ctx.fillText('我在', L.wo[0], L.wo[1]);
      var wowo = ctx.measureText('我在').width;
      ctx.font = '400 ' + L.city[2] + 'px TM City Tiejili';
      ctx.fillText(st.label || '', L.city[0] + wowo + L.cityGap, L.city[1]);

      drawHand(ctx, data.photos || [], st, L, null);

      // 2026-12-08 用户要求：静态图也显示翻页条 / 上一站·下一站（图片不需要交互）
      drawHandChrome(ctx, st, data, L, night);

      // 底部品牌
      if (logoImg) ctx.drawImage(logoImg, L.brand[0], L.brand[1], L.brand[2], L.brand[3]);

      return cv.toDataURL('image/png');
    });
  }

  /**
   * 「全部照片」墙：1080×1440，一张纸卡里铺开整年照片（保存图片时多存这一张）。
   * 照片按站序平铺；张数多时自动从 4 列加到 10 列，保证一张图装下。
   */
  function allPng(data) {
    var stations = data.stations || [];
    var thumbs = [], seen = {};
    for (var s = 0; s < stations.length; s++) {
      var ps = stations[s].photos || [];
      for (var k = 0; k < ps.length; k++) {
        var t = ps[k].thumb;
        if (t && !seen[t]) { seen[t] = 1; thumbs.push(t); }
      }
    }
    return logoImage('#3a2e22').then(function (logoImg) {
      var cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      var ctx = cv.getContext('2d');
      drawSky(ctx, 'day');
      drawBrandCenter(ctx, logoImg);

      var x = 48, cw = W - 96, y = 150, ch = H - y - 32;
      ctx.save();
      ctx.shadowColor = 'rgba(40,28,16,0.24)';
      ctx.shadowBlur = 40;
      ctx.shadowOffsetY = 12;
      ctx.fillStyle = '#fffdf8';
      roundRect(ctx, x, y, cw, ch, 28);
      ctx.fill();
      ctx.restore();

      var px = x + 36, innerW = cw - 72;
      ctx.textAlign = 'left';
      ctx.fillStyle = '#1878e6';
      ctx.font = '800 84px TM UI Maoken';
      ctx.fillText('2026', px, y + 92);
      var hw = ctx.measureText('2026').width;
      ctx.fillStyle = '#2f271e';
      ctx.font = '800 48px TM UI Maoken';
      ctx.fillText('全部照片', px + hw + 26, y + 92);
      ctx.fillStyle = '#8c7660';
      ctx.font = '700 30px TM UI Maoken';
      ctx.fillText(thumbs.length + ' 张 · ' + (data.span || ''), px, y + 142);

      var n = thumbs.length;
      var top = y + 182, areaH = ch - 182 - 52;
      // 张数少时用更少的列、更大的图；多了再逐步加列
      var cols = n ? Math.max(1, Math.min(10, Math.ceil(Math.sqrt(n)))) : 4;
      var cell = 0, rows = 1, gap = 12;
      for (; cols <= 10; cols++) {
        cell = (innerW - gap * (cols - 1)) / cols;
        rows = Math.ceil(n / cols);
        if (rows * cell + gap * (rows - 1) <= areaH) break;
      }
      if (cols > 10) {
        cols = 10;
        cell = (innerW - gap * (cols - 1)) / cols;
        rows = Math.ceil(n / cols);
        cell = Math.min(cell, (areaH - gap * (rows - 1)) / rows);
      }
      if (cell > 420) cell = 420;
      var gridW = cols * cell + gap * (cols - 1);
      var gridH = rows * cell + gap * (rows - 1);
      var gx = px + Math.max(0, (innerW - gridW) / 2);
      var gy = top + Math.max(0, (areaH - gridH) / 2);

      return new Promise(function (resolve) {
        var i = 0;
        function finish() {
          ctx.fillStyle = 'rgba(140,118,96,0.5)';
          ctx.font = '600 20px TM UI Maoken';
          ctx.textAlign = 'left';
          ctx.fillText('Tread Horizon · 脚步丈量世界', px, y + ch - 22);
          resolve(cv.toDataURL('image/png'));
        }
        function next() {
          if (i >= n) { finish(); return; }
          var idx = i;
          var cx = gx + (idx % cols) * (cell + gap);
          var cy = gy + Math.floor(idx / cols) * (cell + gap);
          ctx.save();
          roundRect(ctx, cx, cy, cell, cell, 10);
          ctx.clip();
          ctx.fillStyle = '#e8f1f8';
          ctx.fillRect(cx, cy, cell, cell);
          ctx.restore();
          loadImg(thumbs[idx]).then(function (im) {
            if (im) {
              ctx.save();
              roundRect(ctx, cx, cy, cell, cell, 10);
              ctx.clip();
              var sc = Math.max(cell / im.width, cell / im.height);
              var sw = cell / sc, sh = cell / sc;
              ctx.drawImage(im, (im.width - sw) / 2, (im.height - sh) / 2, sw, sh, cx, cy, cell, cell);
              ctx.restore();
              ctx.save();
              roundRect(ctx, cx + 1.5, cy + 1.5, cell - 3, cell - 3, 9);
              ctx.strokeStyle = 'rgba(255,255,255,0.9)';
              ctx.lineWidth = 3;
              ctx.stroke();
              ctx.restore();
            }
            i++;
            next();
          });
        }
        next();
      });
    });
  }

  // ────────────────────────────── 对外
  /**
   * data: { stations, photos:[Image], heading, sub, span, sentence:[], stats, fav, poem }
   * 返回 Promise<dataURL>（1080×1440 PNG）
   */
  function cardPng(data) {
    var sky = data.sky || 'day';
    return Promise.all([
      mapImage(data.mapSrc),
      logoImage(sky === 'night' ? '#f2f6ff' : '#3a2e22'),
      decoImage('deco-plane'),
      decoImage('deco-train')
    ]).then(function (res) {
      var mapImg = res[0], logoImg = res[1], planeImg = res[2], trainImg = res[3];
      var cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      var ctx = cv.getContext('2d');

      drawSky(ctx, sky);
      if (sky !== 'day') drawSkyOrb(ctx, sky);

      // 主题标语：紧挨 Logo 右侧、竖向居中，比例对齐主项目手机版品牌行
      drawBrandSlogan(ctx, sky);

      // Logo（左上）。标语已经单独放在右上角，这里只画 Logo。
      if (logoImg) ctx.drawImage(logoImg, 56, 28, 330, 91);
      else {
        ctx.fillStyle = sky === 'night' ? '#f2f6ff' : '#3a2e22';
        ctx.font = '800 40px TM UI Maoken';
        ctx.textAlign = 'left';
        ctx.fillText('Tread Horizon', 56, 82);
      }

      drawMapLayer(ctx, data.stations || [], mapImg, data.allStations || null,
        data.ghostColor || null, sky === 'night');
      drawCard(ctx, data);
      drawDeco(ctx, planeImg, trainImg);

      return cv.toDataURL('image/png');
    });
  }

  function collectPhotos(flat, pick, limit) {
    var list = Array.isArray(pick) && pick.length ? pick : null;
    var srcs = [];
    if (list) {
      for (var i = 0; i < list.length && srcs.length < limit; i++) {
        if (flat[list[i]]) srcs.push(flat[list[i]].thumb);
      }
    }
    for (var k = 0; k < flat.length && srcs.length < limit; k++) srcs.push(flat[k].thumb);
    return srcs.slice(0, limit);
  }

  function startBusy() {
    if (BUSY) return false;
    BUSY = true;
    toast('正在生成图片…');
    return true;
  }
  function endBusy() { BUSY = false; }

  var TITLE = '2026 我的旅迹';

  /** 正文兜底：把任何 #话题 文本剔掉（话题统一走 tags，避免发布页叠出重复话题） */
  function noteContent(ctxData) {
    return String(ctxData.shareText || '')
      .replace(/#[^\s#]+/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }

  // 四季卡的文案/天光/地图（和离线 make-cards 同一套；地图是构建时预烘的四张）
  var SEASONS = [
    { key: 0, name: '春', sky: 'sunrise', color: '#7ea86d', poem: '花开一页，山河初醒。' },
    { key: 1, name: '夏', sky: 'noon', color: '#4a9cc4', poem: '日头很长，路也很长。' },
    { key: 2, name: '秋', sky: 'sunset', color: '#cf8a48', poem: '把山色，收进相册。' },
    { key: 3, name: '冬', sky: 'night', color: '#6d80b6', poem: '雪落之前，正好赶到。' }
  ];

  /**
   * 一次导出整组：items = [{kind:'card', data}, {kind:'hand', station, photos}]。
   * 逐张生成（不并发，手机内存顶得住），progress(n,total) 用来更新 toast。
   */
  function exportSet(items, progress) {
    var out = [];
    var i = 0;
    function step() {
      if (i >= items.length) return Promise.resolve(out);
      var it = items[i];
      i++;
      if (progress) progress(i, items.length);
      var p = it.kind === 'hand' ? handPng(it) :
        (it.kind === 'all' ? allPng(it) : cardPng(it.data));
      return p.then(function (url) {
        out.push({ kind: it.kind, url: url });
        return step();
      });
    }
    return step();
  }

  function refsAll(urls) {
    var refs = [];
    var chain = Promise.resolve();
    urls.forEach(function (u) {
      chain = chain.then(function () { return toFileRef(u).then(function (r) { refs.push(r); }); });
    });
    return chain.then(function () { return refs; });
  }

  function postNote(items) {
    var mt = api();
    if (!mt || typeof mt.postNote !== 'function') { toast('请在 App 内使用'); return; }
    if (!startBusy()) return;
    exportSet(items, function (n, total) { toast('正在生成图片 ' + n + '/' + total + '…'); })
      .then(function (list) {
        return refsAll(list.map(function (x) { return x.url; })).then(function (refs) {
          return mt.postNote({
            title: TITLE,
            content: noteContent(items[0] && items[0].data),
            // 主话题 + 恰好一个子话题：真实 TopicID，英文逗号分隔（活动代码指南）
            tags: TOPIC_MAIN.id + ',' + TOPIC_SUB.id,
            pageType: 'photo_publish',
            mediaInfo: { image_resources: refs.map(function (u) { return { url: u }; }) }
          });
        });
      }).then(function () {
        endBusy();
        toast('已打开发布页 · ' + items.length + ' 张图 + 两个话题');
      }, function (err) {
        endBusy();
        toast('发笔记失败：' + errText(err));
      });
  }

  function saveImage(items) {
    var mt = api();
    var saver = mt && pickSaver(mt);
    if (!saver) { toast('请在 App 内使用'); return; }
    if (!startBusy()) return;
    versionOk(saver.min).then(function (ok) {
      if (!ok) {
        endBusy();
        toast('请升级小红书 App 后再保存');
        return null;
      }
      var total = 0;
      return exportSet(items, function (n, all) {
        total = all;
        toast('正在生成图片 ' + n + '/' + all + '…');
      }).then(function (list) {
        var chain = Promise.resolve();
        list.forEach(function (it, idx) {
          chain = chain.then(function () {
            return toFileRef(it.url).then(function (ref) {
              toast('正在保存 ' + (idx + 1) + '/' + list.length + '…');
              if (saver.media) {
                return mt.saveMediaToPhotosAlbum({ items: [{ type: 'image', filePath: ref }] }).then(function (res) {
                  var bad = ((res && res.results) || []).filter(function (r) { return r.errCode !== 0; })[0];
                  if (bad) throw { errCode: bad.errCode, errMsg: bad.errMsg };
                  return res;
                });
              }
              return mt.saveImageToPhotosAlbum({ filePath: ref });
            });
          });
        });
        return chain.then(function () {
          endBusy();
          toast('已保存 ' + list.length + ' 张到相册');
        });
      });
    }).then(null, function (err) {
      endBusy();
      toast(isDenied(err) ? '未获得相册权限，请在系统设置里允许' : '保存失败：' + errText(err));
    });
  }

  /** 容器能力自查（CDP / 真机排查用，不参与 UI） */
  function diag() {
    var mt = api();
    var v = readBuildVersion();
    var names = ['postNote', 'writeTempFile', 'saveImageToPhotosAlbum',
      'saveMediaToPhotosAlbum', 'getLaunchOptions'];
    return {
      hasXhs: !!w.xhs,
      hasMiniTool: !!mt,
      buildVersion: v,
      clientVersion: v === null ? null : Math.floor(v / 1000),
      methods: mt ? names.filter(function (k) { return typeof mt[k] === 'function'; }) : []
    };
  }

  TH.Share = {
    cardPng: cardPng,
    handPng: handPng,
    allPng: allPng,
    exportSet: exportSet,
    postNote: postNote,
    saveImage: saveImage,
    collectPhotos: collectPhotos,
    seasons: SEASONS,
    topics: { main: TOPIC_MAIN, sub: TOPIC_SUB },
    loadImg: loadImg,
    toast: toast,
    diag: diag
  };
})(typeof window !== 'undefined' ? window : this);
