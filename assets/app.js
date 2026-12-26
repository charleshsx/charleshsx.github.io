/* C–Hue · 光谱导航版前端（2026-12-19 由「何思贤摄影作品小站」改名）
   ----------------------------------------------------------------
   同一份代码同时服务两种运行方式：
     在线（Flask 服务）→ 从 /api/... 取数据
     离线（静态导出）  → 从 window.__PW__ 取数据
   两者数据形状一致，渲染逻辑只有一套，不会出现「在线改了、离线没同步」的脱节。

   封面页：站名 + 通栏色带 + 进入按钮。悬停某段色带 → 该色相飞至画面最左端、
          其余色段收拢淡出、该色最佳照片以帘幕揭示、底色换成该色相的莫兰迪色。
   内容页：顶端等宽色带（悬停即筛选）+ 稀疏错落的图墙。

   ── 关于这份代码里的两个「必须这样做」──
   ① 悬停判定一律用**位置驱动**（mousemove + 缓存矩形），不用 mouseover。
      因为 mouseover 在同一个元素上只会触发一次，鼠标移出再移回同一段色带
      时不会再触发，表现为「鼠标明明在色块上却什么都不显示」。
   ② 动画只用 transform / opacity（合成层属性）。整屏元素的 background-color
      过渡、大图上的 clip-path 动画，都会变成每帧整屏重绘，是卡顿的直接来源。
   ---------------------------------------------------------------- */
(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  var STATIC = !!(window.__PW__ && window.__PW__.photos);
  var MEDIA = STATIC ? '' : '/media/';     // 在线走 /media/，离线用同目录相对路径

  var MOR_S = 0.18, MOR_L = 0.875;         // 莫兰迪旋钮：只调这两个数

  /* 内容页排版（方案 G）
     —— 每行 2–3 张；行宽只占容器的一部分并左右交替，保证「错落」。
     实测（2560 视口 / 268 张真实数据）：161 行 → 112 行，
     文档总高 113,129px → 63,172px（−44%），图片占可视面积 24.4% → 21.4%（Tom Hull 实测 23%）。 */
  var FILL_PAIR   = [0.80, 0.72, 0.86, 0.76];   // 2 张行：行宽 = 容器宽 × 该比例
  var FILL_SINGLE = [0.52, 0.46, 0.58, 0.50];   // 单图行（只会出现在收尾那一行）
  var MODE        = [2, 2, 3, 2, 3];            // 行的节奏 = 这一行最多放几张
  var ALIGN       = ['center', 'left', 'right', 'center', 'left'];
  var ROW_MAX_H   = 520;    // 行高上限，防止竖构图独占一行时过高
  /* ↓ R2 / R4 竖构图参数（2026-09-13）
     竖图的显示宽度 = 行高 × 该图比例，所以「让竖图大一点」只能靠抬高行高；
     行高又是由「容器宽 × 行宽比例」推出来的 —— 两个旋钮都要动才有效。 */
  var PORTRAIT_AR = 0.95;          // 宽高比低于它算竖构图
  var ROW_MAX_H_V = 900;           // R2：整行都是竖图时的行高上限
  var ROW_MAX_H_MIX = 820;         // R4：行里含竖图时的行高上限
  var ROW_FILL_V = 0.80;           // R2：纯竖图行的行宽比例下限
  var ROW_FILL_MIX_BOOST = 0.12;   // R4：含竖图的行，行宽比例再 +12%
  var BAND_HOLD   = 560;    // 退出展示态后，色带淡回期间不接受点击的时长

  var M = { title: '', families: [], heroes: {}, photos: [], sections: [],
            stats: null, img: { thumb: 1080, preview: 2560 } };
  var S = {
    family: '', section: 'pick', topic: '', q: '', sort: 'gradient', lastList: [],
    coverFam: '', panelFrom: null, coverToken: 0,
    bandRest: null, holdTimer: null,
    lbList: [], lbIndex: -1, srcEl: null, scrollY: 0, barTimer: null,
    lbPrevFocus: null, origToken: 0, origBlob: '',
    orig: false, zoom: 1, zx: 0, zy: 0, zr: null, zoomTimer: null,
    reduce: false, routedHash: null
  };

  /* ============================================================ 小工具 */

  function hexToHsl(hex) {
    var h = String(hex || '#888888').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var r = parseInt(h.substr(0, 2), 16) / 255,
        g = parseInt(h.substr(2, 2), 16) / 255,
        b = parseInt(h.substr(4, 2), 16) / 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b),
        l = (mx + mn) / 2, d = mx - mn, hh = 0, s = 0;
    if (d) {
      s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      if (mx === r) hh = (g - b) / d + (g < b ? 6 : 0);
      else if (mx === g) hh = (b - r) / d + 2;
      else hh = (r - g) / d + 4;
      hh *= 60;
    }
    return [hh, s, l];
  }

  function hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360;
    function ch(n) {
      var k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
      return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)))));
    }
    return '#' + [ch(0), ch(8), ch(4)].map(function (x) {
      return ('0' + x.toString(16)).slice(-2);
    }).join('').toUpperCase();
  }

  function morandi(hex) {                  // 与后端 config.morandi 完全同一套算法
    var c = hexToHsl(hex);
    return hslToHex(c[0], MOR_S, MOR_L);
  }

  function esc(s) {
    return (s == null ? '' : String(s)).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fam(key) {
    for (var i = 0; i < M.families.length; i++) {
      if (M.families[i].key === key) return M.families[i];
    }
    return { key: key, name: key, hex: '#999999', mor: '#EFEFEF', count: 0 };
  }

  /* 合法色相 key 才算数。fam() 对未知 key 会回一个 count=0 的占位对象，
     不能拿「有没有返回值」判断（P1-5：无效 ?family= 不该把画面清成空态）。 */
  function isFamily(key) {
    for (var i = 0; i < M.families.length; i++) {
      if (M.families[i].key === key) return true;
    }
    return false;
  }

  /* 相册显示名（P2-3）：去掉「专题/」「色相精选/」「全量图库/」这条板块目录前缀；
     色相精选里叶子名就等于色相名（红 / 绿…），返回空避免 caption 出现「红 · 红」。 */
  function albumLabel(p) {
    var a = String((p && p.album) || '').replace(/^(专题|色相精选|全量图库)\//, '');
    if (a === fam(p.family).name) a = '';
    return a;
  }
  /* 卡片 hover / 聚焦小条（P2-8）：相册 · 年份 · 主色 */
  function photoTip(p) {
    var a = albumLabel(p), y = String(p.shot_at || '').slice(0, 4), bits = [];
    if (a) bits.push(a);
    if (y && y !== a) bits.push(y);
    bits.push(String(p.hex || '').toUpperCase());
    return bits.join(' · ');
  }
  /* 卡片 / 色段的无障碍名称（P1-4） */
  function photoLabel(p) {
    var bits = [fam(p.family).name], a = albumLabel(p);
    if (a) bits.push(a);
    if (p.shot_at) bits.push(dateOf(p.shot_at));
    return '查看照片：' + bits.join(' · ');
  }

  /* 标题与分享元信息（P2-9）：按视图更新 document.title / description / og:*。
     灯箱打开时由 paintLb 临时把标题换成当前照片，关闭后 applyViewMeta 恢复。 */
  function setMeta(attr, key, val) {
    var m = document.head.querySelector('meta[' + attr + '="' + key + '"]');
    if (!m) { m = document.createElement('meta'); m.setAttribute(attr, key); document.head.appendChild(m); }
    m.setAttribute('content', val);
  }
  /* C–Hue 品牌口径（2026-12-19 改名）：站名 / 口号 / 署名集中在这里，页签、摘要与分享元信息都从这组常量取。
     封面字标与页头图形标是 index.html 里的静态标记，不在这里拼。 */
  var BRAND = { name: 'C–Hue', tagline: '看见色相', by: 'charleshe' };
  var BRAND_DESC = 'C–Hue 摄影作品集：以颜色为索引，按色相精选、专题与全量图库浏览。';

  function applyViewMeta() {
    var base = M.title || BRAND.name;
    var t = base + ' · ' + BRAND.tagline + ' — ' + BRAND.by;   // 封面页签：C–Hue · 看见色相 — charleshe
    var desc = BRAND_DESC;
    var onWorks = (location.hash || '').indexOf('#works') === 0;
    if (onWorks) {
      if (isTopicDetail()) {
        t = (S.topic || '专题') + ' · 专题 — ' + base;
        desc = base + ' · 专题「' + (S.topic || '') + '」：按拍摄顺序浏览这一组作品。';
      } else if (S.section === 'topic') {
        t = '专题 · ' + base;
        var gi = sectionInfo('topic');
        desc = base + ' · 专题：' + (gi && gi.groups ? gi.groups.length : 42) + ' 组主题作品。';
      } else if (S.section === 'all') {
        t = '全量图库 · ' + base;
        desc = base + ' · 全量图库：' + M.photos.length + ' 张作品，' +
               (S.sort === 'time' ? '按拍摄时间倒序' : '按色相渐变') + '排列' +
               (S.family ? '（仅' + fam(S.family).name + '色系）' : '') + '。';
      } else {
        var fn = S.family ? fam(S.family).name + ' · ' : '';
        t = fn + '色相精选 · ' + base;
        desc = S.family ? base + ' · ' + fam(S.family).name + '色系精选作品。'
                        : base + ' · 色相精选：八个色相各 12 张代表作品。';
      }
      if (S.q) t = '搜索「' + S.q + '」 · ' + base;
    }
    document.title = t;
    setMeta('name', 'description', desc);
    setMeta('property', 'og:site_name', base);
    setMeta('property', 'og:title', t);
    setMeta('property', 'og:description', desc);
    setMeta('property', 'og:url', location.href);
    /* 分享图：封面用品牌分享卡（定制字标 + 署名 + 八色底带）；
       内容页沿用该色相的封面照片 —— 分享某一组作品时更有信息量。 */
    var http = /^https?:/.test(location.protocol);
    var absUrl = function (u) {
      u = String(u || '');
      if (/^https?:\/\//i.test(u)) return u;
      return (http ? location.origin + '/' : '') + u.replace(/^\.?\//, '');
    };
    var og = absUrl('assets/c-hue-og.png');
    var hk = S.family || (M.families[0] && M.families[0].key);
    var hero = hk && M.heroes ? M.heroes[hk] : null;
    if (onWorks && hero) {
      var rel = hero.preview || hero.thumb || '';
      if (rel) og = absUrl(MEDIA + rel);
    }
    setMeta('property', 'og:image', og);
  }

  /* 筛选 / 搜索 / 换排序后回到页首（P2-8）：以前停在原滚动位置看的是新列表的中间 */
  function scrollTopIfMoved() {
    if ((window.pageYOffset || 0) > 0) window.scrollTo(0, 0);
  }

  var toastTimer = null;
  function toast(msg, ms) {
    var t = $('#toast');
    t.innerHTML = msg;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('on'); }, ms || 2600);
  }

  function dateOf(s) { return (s || '').slice(0, 10); }

  function paramsOf(p) {
    var a = [];
    if (p.f) a.push('f/' + p.f);
    if (p.shutter) a.push(p.shutter);
    if (p.iso) a.push('ISO ' + p.iso);
    if (p.focal) a.push(Math.round(p.focal) + 'mm');
    return a.join(' · ');
  }

  /* 衍生图缩小后，按原始比例算出它的实际像素宽度 —— srcset 的 w 描述符要用真值，
     否则 portrait 图会被浏览器误判（1080 只是最长边，宽度可能只有 720）。 */
  function derivedW(w, h, side) {
    if (!w || !h || !side) return side || 0;
    return w >= h ? side : Math.round(side * w / h);
  }

  /* ============================================================ 数据接入 */

  function adopt(data) {
    M.title = data.title || '摄影作品小站';
    M.stats = data.stats || null;
    if (data.img) {
      M.img = { thumb: data.img.thumb_side || 1080, preview: data.img.preview_side || 2560 };
    }
    M.families = (data.families || []).map(function (f) {
      var o = {};
      for (var k in f) if (Object.prototype.hasOwnProperty.call(f, k)) o[k] = f[k];
      if (!o.mor) o.mor = morandi(o.hex || '#999999');
      o.count = o.count || 0;
      return o;
    });
    M.heroes = data.heroes || {};
    M.sections = data.sections || [];
    M.photos = (data.photos || []).map(function (p) {
      return {
        id: p.id, family: p.family, hex: p.hex, album: p.album || '',
        section: p.section || 'other', group: p.group || '',
        path: p.path || '',
        dir: p.dir || '', shot_at: p.shot_at || '', w: p.w, h: p.h,
        thumb: p.thumb, preview: p.preview, starred: !!p.starred,
        hue: p.hue, chroma: p.chroma, tone: p.tone,
        camera: p.camera, lens: p.lens, iso: p.iso, f: p.f,
        shutter: p.shutter, focal: p.focal, ext: p.ext, mb: p.mb,
        orig: p.orig || '', orig_bytes: p.orig_bytes || null,
        palette: p.palette || null
      };
    });
  }

  function bootOnline() {
    return Promise.all([
      // 每次都向服务端校验（命中 ETag 只回 304），管理台改完色相后刷新就能看到新结果
      fetch('/api/bootstrap', { cache: 'no-cache' }).then(function (r) { return r.json(); }),
      fetch('/api/photos?status=active&sort=gradient&limit=3000&offset=0&full=1&lite=1',
            { cache: 'no-cache' })
        .then(function (r) { return r.json(); })
    ]).then(function (res) {
      var b = res[0], p = res[1];
      adopt({
        title: b.title, subtitle: b.subtitle,
        families: b.families, heroes: b.heroes || {},
        sections: b.sections || [],
        photos: p.items || [], stats: b.stats, img: b.img
      });
    });
  }

  /* ============================================================ 色带 */

  function buildBands() {
    var cb = $('#cvBand'), wb = $('#wkBand');
    cb.innerHTML = ''; wb.innerHTML = '';
    M.families.forEach(function (f) {
      /* P1-4：色段用 role=button + tabindex，键盘 Tab 能到、Enter / 空格等于点击 */
      var seg = document.createElement('i');
      seg.style.background = f.hex;
      seg.dataset.f = f.key;
      seg.title = f.name + ' · ' + f.count + ' 张';
      seg.setAttribute('role', 'button');
      seg.setAttribute('tabindex', '0');
      seg.setAttribute('aria-label', f.name + '，' + f.count + ' 张作品，点击查看这一色');
      if (!f.count) seg.style.opacity = '.3';
      cb.appendChild(seg);

      var w = document.createElement('i');
      w.style.background = f.hex;
      w.dataset.f = f.key;
      w.title = f.name + ' · ' + f.count + ' 张';
      w.setAttribute('role', 'button');
      w.setAttribute('tabindex', '0');
      w.setAttribute('aria-label', f.name + '，' + f.count + ' 张，点击筛选');
      w.setAttribute('aria-pressed', 'false');
      wb.appendChild(w);
    });
    S.bandRest = null;
  }

  /* 色带键盘操作（P1-4）：Enter / 空格 等同点击当前色段（走与鼠标完全相同的 click 逻辑） */
  function bindBandKeys(band) {
    if (!band) return;
    band.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'Spacebar') return;
      var seg = e.target.closest ? e.target.closest('i[data-f]') : null;
      if (!seg) return;
      e.preventDefault();
      seg.click();
    });
  }

  /* ============================================================ 可发现性 */

  /* D4 悬停小标签：鼠标停在哪个色段上，就在它正下方浮出一个小卡片。
     判据用 mousemove + 「段没变就跳过」，而不是 mouseover ——
     mouseover 在同一个元素上只触发一次，从别处移回同一段不会再触发，
     这正是上一轮封面交互出问题的那个老坑。 */
  var tipSeg = null;

  function showBandTip(seg, verb) {
    var tip = $('#bandTip');
    if (!tip || !seg) return;
    if (cueHolds) return;                        // 色带气泡（A / B）在时，悬停小标签让位
    var f = fam(seg.dataset.f);
    if (!f) return;
    tip.innerHTML = '<i style="background:' + (f.hex || '#888') + '"></i>' +
                    '<b>' + esc(f.name) + '</b>' +
                    '<span>' + f.count + ' 张 · ' + verb + '</span>';
    var r = seg.getBoundingClientRect();
    tip.style.left = Math.round(r.left + r.width / 2) + 'px';
    tip.style.top = Math.round(r.bottom + 12) + 'px';
    tip.classList.add('on');
  }

  function hideBandTip() {
    var tip = $('#bandTip');
    if (tip) tip.classList.remove('on');
    tipSeg = null;
  }

  function bindBandTip(band, verb) {
    if (!band) return;
    band.addEventListener('mousemove', function (e) {
      if (cueHolds) { hideBandTip(); return; }    // 色带气泡在时整个让位（tipSeg 清零，气泡消失后再动就会恢复）
      var seg = e.target.closest ? e.target.closest('i[data-f]') : null;
      if (seg === tipSeg) return;                 // 还在同一段上，不必重算
      tipSeg = seg;
      if (seg) showBandTip(seg, verb); else hideBandTip();
    }, { passive: true });
    band.addEventListener('mouseleave', hideBandTip);
    band.addEventListener('click', hideBandTip);  // 点下去就收起，别挡着画面
  }

  /* D5-b 首屏演示一次：八段依次浮起，形成一道从左扫到右的波纹。
     只演一次、绝不循环 —— 循环会变成噪音，「显得吵」恰恰是不高级的典型症状。 */
  function playBandWave() {
    var band = $('#cvBand');
    if (!band || !band.children.length) return;
    if (S.reduce) return;                          // 系统要求减少动态效果时不动
    band.classList.remove('wave');
    void band.offsetWidth;                         // 强制重排，动画才能重播
    /* 每段错开 90ms。原来写的是 50ms，但缓动 cubic-bezier(.22,.8,.24,1)
       起步极陡（7% 的时间就走完 68% 的位移），50ms 的错开相对 240ms 的浮起区间
       太小 —— 八段几乎同时浮起，看不出「波纹」，只是一条一起抖了一下的色带。
       实测：50ms 时第 1 段 -7px、第 8 段 -4.74px（差 2.3px）；改成 90ms 后
       同一时刻能拉到 7px 的差，波纹才立得住。 */
    [].slice.call(band.children).forEach(function (seg, i) {
      seg.style.animationDelay = (i * 90) + 'ms';
    });
    band.classList.add('wave');
    setTimeout(function () {
      band.classList.remove('wave');
      [].slice.call(band.children).forEach(function (seg) {
        seg.style.animationDelay = '';
      });
    }, 1900);
  }

  /* D11 + D5-b 的组合开场：先浮出提示（文字），紧接着让色带演一次波纹（动作），
     两者互相印证 —— 比只做其中一个有效得多。
     提示用 localStorage（跨会话只一次）；波纹用 sessionStorage（每个会话一次，
     这样重新打开页面还能看到）。?hint=1 强制重演一遍，方便回看。 */
  var K_HINT = 'bandHint', K_WAVE = 'bandWave';

  function storeGet(st, k) { try { return st.getItem(k) === '1'; } catch (e) { return true; } }
  function storeSet(st, k) { try { st.setItem(k, '1'); } catch (e) { } }

  function openingCue(force) {
    var tip = $('#cvFirstTip');
    var needTip = force || !storeGet(localStorage, K_HINT);
    var needWave = force || !storeGet(sessionStorage, K_WAVE);

    if (needTip) {
      storeSet(localStorage, K_HINT);              // 先写：否则此时刷新会再看一遍
      setTimeout(function () {
        if (tip) tip.classList.add('on');
        setTimeout(function () { if (tip) tip.classList.remove('on'); }, 3200);
      }, 1200);
    }
    if (needWave) {
      storeSet(sessionStorage, K_WAVE);
      setTimeout(playBandWave, 1700);
    }
  }

  /* ============================================================ 封面页 */

  /* 色带在「静止态」下的九段矩形。
     只在色带没有 transform 的时候量，量一次缓存起来；resize 时失效重测。 */
  function bandRest() {
    if (S.bandRest) return S.bandRest;
    var band = $('#cvBand');
    if (!band || !band.children.length) return null;
    if ($('#cover').hasAttribute('hidden')) return null;
    var br = band.getBoundingClientRect();
    if (!br.width) return null;
    var n = band.children.length, w = br.width / n, map = {}, list = [];
    for (var i = 0; i < n; i++) {
      var el = band.children[i];
      var o = {
        key: el.dataset.f,
        left: br.left + i * w, right: br.left + (i + 1) * w,
        top: br.top, bottom: br.bottom,
        rect: { left: br.left + i * w, top: br.top, width: w, height: br.height }
      };
      map[o.key] = o;
      list.push(o);
    }
    S.bandRest = { map: map, list: list };
    return S.bandRest;
  }

  /* 把色块瞬间摆到 rect（相对 cover 左上角），作为 FLIP 的首帧 */
  function panelTransformFor(rect) {
    var cr = $('#cover').getBoundingClientRect();
    var panel = $('#cvPanel');
    var tw = panel.offsetWidth || 1, th = panel.offsetHeight || 1;
    return 'translate(' + (rect.left - cr.left) + 'px,' + (rect.top - cr.top) + 'px)' +
           ' scale(' + (rect.width / tw) + ',' + (rect.height / th) + ')';
  }

  /* 色块：从色带里的位置 → 飞到画面最左端 */
  function panelFlyIn() {
    if (!S.panelFrom) return;
    var panel = $('#cvPanel');
    panel.style.transition = 'none';
    panel.style.transform = panelTransformFor(S.panelFrom);
    void panel.offsetWidth;                       // 强制重排，让起点先落地
    panel.style.transition = '';                  // 回落到 CSS 里声明好的过渡
    panel.style.transform = 'translate(0,0) scale(1,1)';
  }

  /* 色块：从画面最左端 → 飞回色带里的原位置。
     （以前把 panelFlyTo 复用成两个方向了，结果还原时方向是反的。） */
  function panelFlyOut() {
    if (!S.panelFrom) return;
    var panel = $('#cvPanel');
    panel.style.transition = 'none';
    panel.style.transform = 'translate(0,0) scale(1,1)';
    void panel.offsetWidth;
    panel.style.transition = '';
    panel.style.transform = panelTransformFor(S.panelFrom);
  }

  /* 莫兰迪底色：两层交叉淡入。都是 opacity，不触发重绘。 */
  var tintTop = false;
  function setTint(color) {
    var a = $('#cvTintA'), b = $('#cvTintB');
    var cur = tintTop ? a : b, nxt = tintTop ? b : a;
    nxt.style.background = color;
    nxt.classList.add('on');
    cur.classList.remove('on');
    tintTop = !tintTop;
    $('#cover').style.setProperty('--veil', color);
  }
  function clearTint() {
    $('#cvTintA').classList.remove('on');
    $('#cvTintB').classList.remove('on');
    $('#cover').style.setProperty('--veil', '#FAF8F4');
  }

  /* 展示态下「点哪里算点空白」—— 用 closest 直接查 DOM，不做坐标计算。
     这里原先是一套 measureZone()/inZone()（mousemove + 缓存矩形做位置命中判定），
     它正是「鼠标放到色块上却没反应」的根源：命中区是一条从画面左上角铺开的矩形，
     实测宽 556px（色块 260 + 32 + 站名 513×0.46 + 28），盖住了红整段与橙段的 92%，
     且宽度随视口变化 —— 所以表现为「时好时坏」。改为点击驱动后整体删除。 */

  /* 换色相时的照片：先让帘幕落回遮住画面，等图片真正解码好再拉开 */
  function setHeroImage(key) {
    var hero = M.heroes[key];
    var img = $('#cvPhotoImg'), note = $('#cvNowNote'), fig = $('#cvPhoto');

    fig.classList.remove('re');
    void fig.offsetWidth;

    if (!hero || !(hero.thumb || hero.preview)) {
      S.coverToken++;                             // 也要递增，否则上一张的回调会串过来
      img.removeAttribute('src');
      img.alt = '';
      note.textContent = '这个色相还没有作品';
      return;
    }

    var low = MEDIA + hero.thumb;
    var high = hero.preview ? MEDIA + hero.preview : '';
    var token = ++S.coverToken;
    img.alt = (hero.album || '') + ' ' + dateOf(hero.shot_at);
    img.src = low;
    note.innerHTML = esc(hero.album || '') +
      (hero.shot_at ? ' · ' + esc(dateOf(hero.shot_at)) : '') +
      (hero.manual ? ' · <b>你指定的封面</b>' : '');

    var played = false;
    var play = function () {
      if (played || token !== S.coverToken) return;
      played = true;
      fig.classList.remove('re');
      void fig.offsetWidth;
      fig.classList.add('re');
    };
    if (img.complete && img.naturalWidth) play();
    else {
      img.addEventListener('load', play, { once: true });
      img.addEventListener('error', play, { once: true });
      setTimeout(play, 420);                      // 最多等 420ms，不拖慢手感
    }

    if (high) {
      var pre = new Image();
      pre.onload = function () { if (token === S.coverToken) img.src = high; };
      pre.src = high;
    }
  }

  function coverEnter(key) {
    var f = fam(key);
    if (!f.count || S.coverFam === key) return;
    var rest = bandRest();
    if (!rest || !rest.map[key]) return;

    var cover = $('#cover');
    var first = !S.coverFam;
    S.panelFrom = rest.map[key].rect;
    S.coverFam = key;

    cover.classList.add('on');
    cover.classList.remove('hold');
    clearTimeout(S.holdTimer);

    setTint(f.mor);
    $('#cvPanel').style.background = f.hex;
    $('#cvNowName').textContent = f.name;
    $('#cvNowCount').textContent = f.count + ' 张作品';
    setHeroImage(key);

    if (first) {
      $('#cvPanel').classList.add('show');
      panelFlyIn();
    }
  }

  function coverLeave() {
    if (!S.coverFam) return;
    S.coverFam = '';
    var cover = $('#cover');
    cover.classList.remove('on');
    clearTint();
    panelFlyOut();
    $('#cvPanel').classList.remove('show');

    // 色带要淡回来，这期间不接受点击 —— 否则会点到「还看不见的色带」上
    cover.classList.add('hold');
    clearTimeout(S.holdTimer);
    S.holdTimer = setTimeout(function () {
      cover.classList.remove('hold');
    }, BAND_HOLD);
  }

  /* ── 交互：点击进入、点击空白退出 ──────────────────────────────
     进入展示态后一直保持，鼠标怎么移动都不会还原 —— 这才是「鼠标停在
     色块上却什么都不显示」那类问题的根治法。退出只由「点空白 / Esc」触发。 */
  /* 展示态下「点哪里算点空白」。注意色带也要算「内容」：
     点色段的 click 会冒泡到 #cover，若不排除会被当成点空白而立刻退出 ——
     这个 bug 是在实测里抓到的（进入展示态后 class 一直没能加上 on）。 */
  function isCoverContent(t) {
    return !!(t && t.closest && (
      t.closest('#cvBand') ||    // 色带（点色段 = 选色相）
      t.closest('#cvPanel') ||   // 飞出的色块
      t.closest('#cvName') ||    // 站名
      t.closest('#cvFoot') ||    // 色相信息 + 进入按钮
      t.closest('#cvPhoto')      // 最佳照片
    ));
  }

  $('#cvBand').addEventListener('click', function (e) {
    var seg = e.target.closest ? e.target.closest('i[data-f]') : null;
    if (seg) coverEnter(seg.dataset.f);
  });

  $('#cover').addEventListener('click', function (e) {
    if (!S.coverFam) return;
    if (isCoverContent(e.target)) return;
    coverLeave();                                  // 点空白 → 回到完整色带
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if ($('#lb').classList.contains('on')) return; // 灯箱优先处理 Esc
    if (S.coverFam) coverLeave();
  });

  /* 预热封面（P2-4）：只预载 9 张 hero 缩略图（小文件）；
     preview 每张约 400KB，不再 500ms 一张空跑（实测首屏 2.2 秒内 1.7MB 就是这么来的）——
     改为指针第一次划到某个色段时按需预载它，真正点选时 setHeroImage 也会接上。 */
  function warmCover() {
    M.families.forEach(function (f) {
      var h = M.heroes[f.key];
      if (h && h.thumb) { var a = new Image(); a.src = MEDIA + h.thumb; }
    });
    var warmed = {};
    var cb = $('#cvBand');
    if (cb) cb.addEventListener('pointerover', function (e) {
      var seg = e.target.closest ? e.target.closest('i[data-f]') : null;
      if (!seg) return;
      var key = seg.dataset.f, h = M.heroes[key];
      if (!h || !h.preview || warmed[key]) return;
      warmed[key] = 1;
      var b = new Image(); b.src = MEDIA + h.preview;
    }, { passive: true });
  }

  /* ============================================================ 内容页 */

  function filtered() {
    var sec = S.section || 'pick';
    var q = S.q ? S.q.toLowerCase() : '';
    var list = M.photos.filter(function (p) {
      if ((p.section || 'other') !== sec) return false;
      if (sec === 'topic' && S.topic && p.group !== S.topic) return false;
      if (S.family && p.family !== S.family) return false;
      if (q) {
        var hay = (p.album + ' ' + p.dir + ' ' + p.hex + ' ' + p.shot_at + ' ' +
                   (p.camera || '') + ' ' + (p.lens || '') + ' ' + fam(p.family).name).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    /* 专题不按色相排（用户明确要求）—— 按拍摄时间走，缺时间的用文件路径兜底，
       这样同一个专题里的照片是连贯的叙事顺序，而不是被色相打散重组。
       色相精选与全量图库则保持按色相排列。 */
    if (sec === 'topic') {
      list = list.slice().sort(function (a, b) {
        var ta = a.shot_at || '', tb = b.shot_at || '';
        if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
        if (ta && !tb) return -1;
        if (!ta && tb) return 1;
        return a.path < b.path ? -1 : (a.path > b.path ? 1 : 0);
      });
    }
    /* P2-8：全量图库支持「时间」排序 —— 与后端 ORDER['time'] 同口径：
       COALESCE(shot_at,'') DESC, id DESC（没有拍摄时间的沉到最后） */
    if (sec === 'all' && S.sort === 'time') {
      list = list.slice().sort(function (a, b) {
        var ta = a.shot_at || '', tb = b.shot_at || '';
        if (ta !== tb) return ta < tb ? 1 : -1;
        return (b.id || 0) - (a.id || 0);
      });
    }
    return list;
  }

  function sectionInfo(key) {
    for (var i = 0; i < M.sections.length; i++) {
      if (M.sections[i].key === key) return M.sections[i];
    }
    return null;
  }

  function metrics() {
    var vw = document.documentElement.clientWidth;
    return {
      padX: vw < 820 ? 16 : Math.round(Math.min(72, Math.max(24, vw * 0.028))),
      gx: vw < 820 ? 8 : (vw < 1280 ? 12 : 16)
    };
  }

  /* 窄屏（手机竖屏）：每行只放一张大图。 */
  function isNarrow() {
    return document.documentElement.clientWidth < 820;
  }

  /* 矮屏（手机横屏）：宽度够（844），仍然每行 2–3 张、行高上限不变，
     只把行距压紧 —— 104px 在 390 高的屏上要占掉四分之一，太浪费。 */
  function isShort() {
    var h = window.innerHeight || 800;
    return h < 520 && document.documentElement.clientWidth < 1180;
  }

  function rowGap() {
    var vh = window.innerHeight || 800;
    if (isNarrow()) return 56;                 // Tom Hull 手机端实测约 56–60px
    if (isShort()) return Math.round(Math.max(48, Math.min(104, vh * 0.16)));   // 390 → 62px
    return Math.round(Math.max(104, Math.min(232, vh * 0.137)));   // 1312 高的视口 → 180px
  }

  /* 手机竖屏排版：每行一张。规则就是 Tom Hull 手机端那三条 ——
       横构图占满容器宽 · 竖构图占 80% 并居中 · 竖向高度不超过 90vh。
     返回的形状与桌面一致（items/sum/h/align），所以 layout() 不用改：
     行宽由「行高 × Σ比例」反推，单列时 Σ比例就是这张图的 ar，结果正好等于这里算的宽。 */
  function packMobile(list, avail) {
    var maxH = (window.innerHeight || 800) * 0.90;
    return list.map(function (p) {
      var ar = (p.w && p.h && p.h > 0) ? (p.w / p.h) : 1.5;
      var want = avail * (ar >= 1 ? 1.0 : 0.80);
      return {
        items: [{ p: p, ar: ar }],
        sum: ar,
        h: Math.min(want / ar, maxH),
        align: 'center'
      };
    });
  }

  /* 方案 G + R2 + R4：每行 2–3 张，行宽只占容器的一部分，行整体左右交替错落。
     行高 = min(自然高度, 上限)，再由比例反推行宽，所以图片一律保持原始比例。
     行高只由「该行图片的比例之和」决定 —— 这就是每行高度自然不同的来源。

     R2 / R4 是针对竖构图的补救（实测数据见下）：
       · 整行都是竖图 → 行宽比例提到 0.80、上限放到 900px   → 竖图 346 → 510px
       · 行里只要含竖图 → 最多只放 2 张、行宽 +12%、上限 820 → 混排竖图 254 → 357px
     横图行完全不动。代价是页面总高 +42%（63,119 → 89,505px）。 */
  function pack(list, avail, gx) {
    if (isNarrow()) return packMobile(list, avail);
    var rows = [], ti = 0, i = 0;
    while (i < list.length) {
      var want = MODE[ti % MODE.length];          // 这一行最多放几张

      /* R4：含竖图的行最多放 2 张。竖图必须和同行的横图等高，
         行里的横图越多、行高被摊得越低，竖图也就跟着越小 ——
         这正是「混排行里的竖图只有 254px 宽」的来由。
         先探测这一行会不会含竖图，会就把上限收到 2 张。 */
      if (want > 2) {
        var probe = list.slice(i, i + want), q, par;
        for (q = 0; q < probe.length; q++) {
          par = (probe[q].w && probe[q].h && probe[q].h > 0) ? (probe[q].w / probe[q].h) : 1.5;
          if (par < PORTRAIT_AR) { want = 2; break; }
        }
      }

      var cur = [], sum = 0, allV = true, hasV = false;
      while (i < list.length && cur.length < want) {
        var p = list[i++];
        var ar = (p.w && p.h && p.h > 0) ? (p.w / p.h) : 1.5;
        if (ar < PORTRAIT_AR) hasV = true; else allV = false;
        cur.push({ p: p, ar: ar });
        sum += ar;
      }
      if (!cur.length) break;

      var fill = (cur.length === 1 ? FILL_SINGLE : FILL_PAIR)[ti % 4];
      var maxH = ROW_MAX_H;
      if (allV) {                                  // R2：整行都是竖图
        fill = Math.max(fill, ROW_FILL_V);
        maxH = ROW_MAX_H_V;
      } else if (hasV) {                           // R4：横竖混排（含竖图）
        fill = Math.min(0.95, fill + ROW_FILL_MIX_BOOST);
        maxH = ROW_MAX_H_MIX;
      }
      var nat = (avail * fill - gx * (cur.length - 1)) / sum;
      rows.push({
        items: cur, sum: sum, h: Math.min(nat, maxH),
        align: ALIGN[ti % ALIGN.length]
      });
      ti++;
    }
    return rows;
  }

  function layout() {
    var flow = $('#wkFlow');
    if (!flow) return;
    var list = filtered();
    S.lastList = list;
    updateCount(list);

    if (!list.length) {
      flow.innerHTML = '<div class="wk-empty">' +
        (S.q ? '没有匹配的作品' : (S.family ? '这个色相还没有作品' : '还没有上架的作品')) +
        (S.q ? '<br>换个关键词，或点右上角「显示全部」再试'
          : (S.family ? '<br>换个色段，或点右上角「显示全部」再试' : '')) + '</div>';
      $('#wkFoot').textContent = '';
      return;
    }

    var mt = metrics();
    flow.style.paddingLeft = mt.padX + 'px';
    flow.style.paddingRight = mt.padX + 'px';
    flow.style.setProperty('--gx', mt.gx + 'px');
    flow.style.setProperty('--gy', rowGap() + 'px');
    var avail = flow.clientWidth - mt.padX * 2;
    if (avail < 120) return;

    var rows = pack(list, avail, mt.gx);
    /* 竖图原比例（2026-12-19）：竖图的 flex-grow = 宽高比（2:3 → 0.667）。CSS Flexbox 规定
       一行里所有 flex-grow 之和 < 1 时只按「总和」分配行宽，其余留空 —— 手机端一行只有一张，
       图框只拿到行宽的 66.7%（191px），再被 object-fit:cover 左右各裁 16.7%。
       现在只在手机端把 flex-grow 归一化（×100，总和恒 ≥ 1）：图框填满行宽 286px、按原比例完整
       显示，行高不变。桌面保持现状：2–3 张的混排行本来就 ≥ 1、不受影响；末行只剩一张竖图时若
       归一化会变成 600×900 的「一整行一张大竖图」，按用户要求这种效果只在手机端生效。 */
    var growK = isNarrow() ? 100 : 1;
    var html = '';
    rows.forEach(function (row) {
      var w = row.h * row.sum + mt.gx * (row.items.length - 1);
      var style = 'height:' + row.h.toFixed(2) + 'px;width:' + w.toFixed(2) + 'px;';
      style += row.align === 'left' ? 'margin-left:0;margin-right:auto'
             : row.align === 'right' ? 'margin-left:auto;margin-right:0'
             : 'margin-left:auto;margin-right:auto';
      html += '<div class="wk-row" style="' + style + '">';
      row.items.forEach(function (it) {
        var p = it.p;
        var t = p.thumb ? MEDIA + p.thumb : '';
        var v = p.preview ? MEDIA + p.preview : t;
        var showW = Math.round(row.h * it.ar);
        var srcset = '';
        if (t && v && v !== t) {
          srcset = ' srcset="' + t + ' ' + derivedW(p.w, p.h, M.img.thumb) + 'w, ' +
                   v + ' ' + derivedW(p.w, p.h, M.img.preview) + 'w"' +
                   ' sizes="' + showW + 'px"';
        }
        html += '<figure data-id="' + p.id + '" tabindex="0" role="button" aria-haspopup="dialog"' +
          ' aria-label="' + esc(photoLabel(p)) + '" data-tip="' + esc(photoTip(p)) + '"' +
          ' style="flex-grow:' + (it.ar * growK).toFixed(growK === 1 ? 4 : 2) + ';--dot:' + esc(p.hex || '#888') + '">' +
          '<img loading="lazy" src="' + (t || v) + '"' + srcset +
          ' alt="' + esc(p.album) + '">' +
          '</figure>';
      });
      html += '</div>';
    });
    flow.innerHTML = html;

    $$('#wkFlow img').forEach(function (im) {
      if (im.complete && im.naturalWidth) { im.classList.add('on'); return; }
      im.addEventListener('load', function () { im.classList.add('on'); });
      im.addEventListener('error', function () { im.classList.add('on'); });
    });

    var sec = S.section || 'pick';
    var sInfo = sectionInfo(sec);
    var scope = sInfo ? sInfo.count : 0;
    $('#wkFoot').textContent = '共 ' + list.length + ' 张' +
      (scope && list.length !== scope ? '（' + sInfo.name + '全部 ' + scope + ' 张）' : '') +
      (sec === 'topic'
        ? ' · 按拍摄顺序'
        : ' · 色相顺序：' + M.families.map(function (f) { return f.name; }).join(' '));
  }

  function updateCount(list) {
    /* 文案分清「全部 / 色相 / 搜索」：搜索时再写「全部」会与画面自相矛盾。 */
    var head = S.q ? (S.family ? fam(S.family).name + ' · 搜索' : '搜索')
                   : (S.family ? fam(S.family).name : '全部');
    $('#wkCount').textContent = head + ' · ' + list.length + ' 张';
    $('#wkClear').hidden = !(S.family || S.q);
  }

  function paintFamily() {
    var band = $('#wkBand');
    band.classList.toggle('dim', !!S.family);
    $$('#wkBand i').forEach(function (el) {
      var on = el.dataset.f === S.family;
      el.classList.toggle('on', on);
      el.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    document.body.style.backgroundColor = S.family ? fam(S.family).mor : '';
  }

  function applyFamily(key) {
    S.family = key || '';
    syncFamilyParam();                             // 地址栏 ?family= 跟界面筛选保持一致（P1-1 / P1-2）
    paintFamily();
    rerender();
    scrollTopIfMoved();                            // P2-8：筛选后回到页首
    applyViewMeta();
  }

  /* 当前板块该用哪个渲染函数。
     切换色相、搜索、窗口尺寸变化都必须走这里 —— 之前 applyFamily 直接调
     layout()，而 layout() 写的是 #wkFlow；在全量图库里 #wkFlow 是隐藏的，
     于是「点了色带但画面没反应」。 */
  function rerender() {
    if (isTopicGrid()) renderTopics();
    else if (S.section === 'all') renderAll();
    else layout();
  }

  /* ============================================================ 三个板块
     切换板块不重新加载、不换页，只把同一个容器里的内容换掉 ——
     页头、色带、搜索的状态全部保留。
     专题板块不按色相排列（用户要求），所以色带与提示行在这两个视图里收起。 */

  function findTopic(name) {
    var s = sectionInfo('topic');
    if (!s) return null;
    for (var i = 0; i < s.groups.length; i++) {
      if (s.groups[i].name === name) return s.groups[i];
    }
    return null;
  }

  /* 专题名要容忍三种写法：未编码的中文、一次编码、以及被二次编码的
     （`%E4…` → `%25E4…`）。浏览器和扩展对 location.hash 里的 `%` 处理不一致，
     只解一次会得到 `%E4%B8%80…` 这种字面量，谁都匹配不上，页面就会变成空态。 */
  function resolveTopic(raw) {
    if (!raw) return '';
    if (findTopic(raw)) return raw;
    var once;
    try { once = decodeURIComponent(raw); } catch (e) { return raw; }
    if (findTopic(once)) return once;
    try {
      var twice = decodeURIComponent(once);
      if (findTopic(twice)) return twice;
    } catch (e2) { /* 含裸 % 就保持原样 */ }
    return once;
  }

  function isTopicGrid() { return S.section === 'topic' && !S.topic; }
  function isTopicDetail() { return S.section === 'topic' && !!S.topic; }

  /* 跳到一个 hash 路由。
     不能只依赖 hashchange 事件 —— 实测在部分浏览器 / 扩展环境下它会被吞掉：
     地址栏里的 hash 确实变了，但页面纹丝不动。所以设完 hash 之后**主动再跑一次
     route()**。route() 是幂等的（只读 location.hash 决定渲染什么），重复执行无害。 */
  function navigate(h) {
    if (location.hash !== h) location.hash = h;
    route();
  }

  /* URL 查询参数的最小读写（P1-2）：只动自己那一个键，其余原样保留
     —— 包括 ?family= / ?photo= / 手机预览的 ?sharecode= / 外部带进来的 utm 等。
     v == null 表示删除该键；返回值表示地址栏是否真的变了（没变就不写历史）。 */
  function setQueryParam(k, v) {
    try {
      var sp = new URLSearchParams(location.search);
      var old = sp.get(k);
      if (v == null) { if (old === null) return false; sp.delete(k); }
      else { var sv = String(v); if (old === sv) return false; sp.set(k, sv); }
      var q = sp.toString();
      history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
      return true;
    } catch (er) { return false; }
  }

  /* 让地址栏里的 ?family= 跟当前色相筛选保持一致（P1-1 / P1-2）：
     选了色段就把当前色写进 URL，取消筛选 / 换板块就删掉 —— 刷新、复制链接都能还原。
     replaceState 不写历史堆栈：后退仍然回上一个页面，而不是上一个筛选。 */
  function syncFamilyParam() { setQueryParam('family', S.family || null); }

  function renderNav() {
    var nav = $('#wkNav');
    var list = M.sections.filter(function (s) { return s.key !== 'other'; });
    nav.innerHTML = list.map(function (s) {
      return '<button data-sec="' + s.key + '"' +
             (s.key === S.section ? ' class="on" aria-current="page"' : '') + '>' + esc(s.name) + '</button>';
    }).join('');
    $$('#wkNav button').forEach(function (b) {
      b.addEventListener('click', function () {
        if (S.section === b.dataset.sec && !S.topic) return;
        navigate('#works/' + b.dataset.sec);
      });
    });
  }

  /* 色带引导（2026-12-19 · P1-9 A+B 版）：不再占一行文字，也不吸顶。
     A：每个会话首次进内容页，色带下方浮一枚深色气泡 2.6 秒后自动淡出；滚动 / 点击立即收起。
     B：首次点色段筛出某一色后，在刚点的色段正下方浮出「再点 XX 取消」约 2.2 秒。
     都用 sessionStorage 记「本会话已说过」—— 换板块 / 换色相 / 滚回顶部不再重复。
     气泡共用 #bandCue：fixed 定位 + pointer-events:none，不占布局、不挡点击。 */
  var K_CUE_A = 'bandCueA', K_CUE_B = 'bandCueB';
  var cueTimer = null, cueVisible = false, cueHolds = false, cueAPending = false;

  function cueSeen(k) { try { return sessionStorage.getItem(k) === '1'; } catch (er) { return false; } }
  function cueMark(k) { try { sessionStorage.setItem(k, '1'); } catch (er) { } }

  function bandCueGap() { return window.innerWidth > 600 ? 12 : 10; }

  function hideCue() {
    clearTimeout(cueTimer); cueTimer = null;
    cueVisible = false; cueHolds = false;
    var el = $('#bandCue');
    if (el) el.classList.remove('on');
  }

  /* 在 (anchorX, top) 下方浮起气泡：小三角对准 anchorX，并夹在气泡内；气泡本身夹在视口内 */
  function showCue(html, anchorX, top, holdMs, holdHover) {
    var el = $('#bandCue');
    if (!el) return;
    clearTimeout(cueTimer);
    el.innerHTML = html;
    el.classList.remove('on');
    el.style.left = '0px'; el.style.top = top + 'px';
    var w = el.offsetWidth;
    var vw = document.documentElement.clientWidth || window.innerWidth;
    var left = Math.max(10, Math.min(vw - 10 - w, anchorX - w / 2));
    el.style.left = Math.round(left + w / 2) + 'px';         // CSS 用 translateX(-50%) 居中 → 这里给中心
    el.style.setProperty('--caret', Math.max(16, Math.min(w - 16, anchorX - left)) + 'px');
    void el.offsetWidth;                           // 先落位再加 .on：过渡从新位置开始
    el.classList.add('on');
    cueVisible = true; cueHolds = !!holdHover;
    cueTimer = setTimeout(hideCue, holdMs);
  }

  /* A：本会话第一次进内容页（色带可见的板块）时浮一次；晚 0.5 秒再出，避开进入转场 */
  function maybeShowCueA() {
    if (cueSeen(K_CUE_A)) return;
    if (!(S.section === 'pick' || S.section === 'all')) return;
    if (cueAPending) return;
    cueAPending = true;
    setTimeout(function () {
      cueAPending = false;
      if (cueSeen(K_CUE_A)) return;
      if ((location.hash || '').indexOf('#works') !== 0) return;
      if (!(S.section === 'pick' || S.section === 'all')) return;    // 已切到专题（色带收起）就不出
      if (S.family) return;                                          // 从封面带色进来 / 已筛色：不必再教「点颜色」
      if ($('#lb').classList.contains('on')) return;                 // 深链已开灯箱时不凑热闹
      if ((window.pageYOffset || 0) > 10) return;                    // 已滚走就别在页首弹
      var b = $('#wkBand').getBoundingClientRect();
      if (!b || b.height < 4) return;                                // 色带不可见时不弹
      cueMark(K_CUE_A);
      showCue('点色带上的颜色，筛出这一色<em> · 再点一次取消</em>',
              Math.round((document.documentElement.clientWidth || window.innerWidth) / 2),
              Math.round(b.bottom + bandCueGap()), 2600, true);
    }, 500);
  }

  /* 视图切换：只换内容，不换页 */
  function setView() {
    var sec = S.section;
    var showBand = (sec === 'pick' || sec === 'all');
    $('#wkBand').style.display = showBand ? '' : 'none';
    $('#wkTopics').hidden = !isTopicGrid();
    $('#wkMas').hidden = (sec !== 'all');
    $('#wkSort').hidden = (sec !== 'all');
    if (sec === 'all') syncSortUI();
    $('#wkFlow').hidden = !(sec === 'pick' || isTopicDetail());
    $('#wkCrumb').classList.toggle('on', isTopicDetail());

    if (isTopicDetail()) {
      var t = findTopic(S.topic);
      $('#wkCrumbName').textContent = S.topic;
      $('#wkCrumbN').textContent = t ? (t.count + ' 张 · 按拍摄顺序') : '';
    }
    if (!showBand) {
      hideCue();                                   // 切到专题（色带收起）时别让气泡悬在半空
      document.body.style.backgroundColor = '';
      S.family = '';
      paintFamily();
    }
  }

  function renderTopics() {
    var s = sectionInfo('topic');
    if (!s) return;
    /* 搜索对专题封面也生效：按「专题名 / 封面所在相册」匹配；命中 0 个给空态。 */
    var q = S.q ? S.q.toLowerCase() : '';
    var groups = !q ? s.groups : s.groups.filter(function (t) {
      var hay = (t.name + ' ' + ((t.cover && t.cover.album) || '')).toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    var total = s.count;
    if (q) {
      total = 0;
      groups.forEach(function (t) { total += t.count || 0; });
    }
    if (!groups.length) {
      $('#wkTopics').innerHTML = '<div class="wk-empty">没有匹配的专题<br>换个关键词，或清空搜索再试</div>';
    } else {
      $('#wkTopics').innerHTML = groups.map(function (t) {
        var c = t.cover || {}, src = c.thumb ? MEDIA + c.thumb : '';
        var pre = c.preview ? MEDIA + c.preview : src;
        var srcset = '';
        if (src && pre && pre !== src && c.w && c.h) {
          srcset = ' srcset="' + src + ' ' + derivedW(c.w, c.h, M.img.thumb) + 'w, ' +
                   pre + ' ' + derivedW(c.w, c.h, M.img.preview) + 'w"' +
                   ' sizes="(max-width:900px) 46vw, 30vw"';
        }
        return '<a class="tp-card" data-g="' + esc(t.name) + '" href="#works/topic/' +
          encodeURIComponent(t.name) + '">' +
          '<div class="ph">' + (src ? '<img loading="lazy" src="' + src + '"' + srcset + ' alt="">' : '') +
          '</div><div class="meta"><span class="nm">' + esc(t.name) + '</span>' +
          '<span class="n">' + t.count + ' 张</span></div></a>';
      }).join('');
      $$('#wkTopics .tp-card').forEach(function (b) {
        b.addEventListener('click', function () {
          /* 用 <a href="#…"> 而不是 <button>：hash 导航交给浏览器原生处理，
             这是最可靠的一条通道（扩展/翻译插件吞掉 hashchange 时它仍有效）。
             这里不 preventDefault，只是补一次主动 route() 兜底；navigate 幂等。 */
          navigate(b.getAttribute('href'));
        });
      });
    }
    $('#wkCount').textContent = (S.q ? '搜索 · ' : '') + groups.length + ' 个专题 · ' + total + ' 张';
    $('#wkClear').hidden = !S.q;
    $('#wkFoot').textContent = '';
  }

  /* 全量图库：连续多列瀑布流。
     列高由每张图的原始比例决定，所以先用 aspect-ratio 把位置占住，
     否则图片陆续加载时整列会不停往下跳。 */
  function renderAll() {
    var list = filtered();
    S.lastList = list;
    updateCount(list);
    if (!list.length) {
      $('#wkMas').innerHTML = '<div class="wk-empty">' +
        (S.q ? '没有匹配的作品' : (S.family ? '这个色相还没有作品' : '还没有上架的作品')) +
        (S.q ? '<br>换个关键词，或点右上角「显示全部」再试' : '') + '</div>';
      $('#wkFoot').textContent = '';
      return;
    }
    $('#wkMas').innerHTML = list.map(function (p) {
      var t = p.thumb ? MEDIA + p.thumb : '';
      var v = p.preview ? MEDIA + p.preview : t;
      var srcset = '';
      if (t && v && v !== t) {
        srcset = ' srcset="' + t + ' ' + derivedW(p.w, p.h, M.img.thumb) + 'w, ' +
                 v + ' ' + derivedW(p.w, p.h, M.img.preview) + 'w"';
      }
      var ar = (p.w && p.h) ? (p.w + '/' + p.h) : '4/3';
      return '<a data-id="' + p.id + '" tabindex="0" role="button" aria-haspopup="dialog"' +
        ' aria-label="' + esc(photoLabel(p)) + '" data-tip="' + esc(photoTip(p)) + '"' +
        ' style="aspect-ratio:' + ar + ';--dot:' + esc(p.hex || '#888') + '">' +
        '<img loading="lazy" src="' + (t || v) + '"' + srcset +
        ' sizes="(max-width:820px) 46vw, (max-width:1180px) 31vw, 23vw"' +
        ' alt="' + esc(p.album) + '"></a>';
    }).join('');
    $('#wkFoot').textContent = '共 ' + list.length + ' 张 · ' +
      (S.sort === 'time' ? '按拍摄时间倒序排列' : '按色相顺序排列');
  }

  /* 色带筛选：只在「点击」时发生，悬停只出小标签（色名 · 张数 · 点击筛选），不换画面。
     以前这里还绑了 mouseover 即筛选：桌面端鼠标移到某段时 mouseover 已把 S.family 设成该色，
     紧接着的 click 正好落进「再点一次取消」分支 —— 表现为「点色带反而变成显示全部」；
     触屏没有 hover 反而正常（同一个动作两端结果相反）。现在两端统一：点一次筛，再点一次取消。 */
  $('#wkBand').addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('i[data-f]') : null;
    if (!t) return;
    hideCue();                                                  // A 还没消失就点 → 直接换 B
    applyFamily(S.family === t.dataset.f ? '' : t.dataset.f);   // 再点一次取消
    /* B：本会话第一次真正筛出某一色时，在被点的色段正下方告诉他「怎么取消」 */
    if (S.family && !cueSeen(K_CUE_B)) {
      cueMark(K_CUE_B);
      var f = fam(S.family), r = t.getBoundingClientRect();
      showCue('再点' + esc(f ? f.name + '色' : '') + '取消',
              r.left + r.width / 2, Math.round(r.bottom + bandCueGap()), 2200, true);
    }
  });

  /* 滚动任意距离就收起：气泡是贴在色带上的，不能跟着内容跑 */
  window.addEventListener('scroll', function () {
    if (cueVisible && (window.pageYOffset || 0) > 10) hideCue();
  }, { passive: true });
  window.addEventListener('resize', hideCue);

  function syncSortUI() {
    $$('#wkSort button').forEach(function (b) {
      var on = b.dataset.sort === S.sort;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  $('#wkSort').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-sort]') : null;
    if (!b || b.dataset.sort === S.sort) return;
    S.sort = b.dataset.sort === 'time' ? 'time' : 'gradient';
    setQueryParam('sort', S.sort === 'time' ? 'time' : null);   // 写进 URL：刷新 / 分享保留排序
    syncSortUI();
    rerender();
    scrollTopIfMoved();
    applyViewMeta();
  });

  /* 搜索框右侧的 ×（P2-7）：只在输入框有字时出现，只清搜索词，不取消色相筛选。 */
  function syncSearchX() {
    var i = $('#wkSearch'), x = $('#wkSearchX');
    if (i && x) x.hidden = !i.value;
  }

  $('#wkClear').addEventListener('click', function () {
    hideCue();
    S.q = '';
    $('#wkSearch').value = '';
    syncSearchX();
    applyFamily('');
  });

  var searchTimer = null;
  $('#wkSearchX').addEventListener('click', function () {
    var i = $('#wkSearch');
    i.value = '';
    syncSearchX();
    clearTimeout(searchTimer);
    if (S.q) { S.q = ''; rerender(); scrollTopIfMoved(); applyViewMeta(); }
    i.focus();
  });

  $('#wkSearch').addEventListener('input', function (e) {
    clearTimeout(searchTimer);
    syncSearchX();                                 // × 立刻出现 / 消失，不等 240ms 防抖
    var v = e.target.value;
    /* 搜索要对四个视图都生效：色相精选 / 专题详情走 layout()，全量图库走 renderAll()，
       专题封面走 renderTopics() —— 必须交给 rerender() 分发。以前固定调 layout()，后两个
       视图的画面根本不变，计数还会被 layout() 写乱（画面 1020 张、计数却「全部 · 0 张」）。 */
    searchTimer = setTimeout(function () { S.q = v.trim(); rerender(); scrollTopIfMoved(); applyViewMeta(); }, 240);
  });

  /* ============================================================ 点击放大 */

  function paintLb(p) {
    $('#lbCount').textContent = (S.lbIndex + 1) + ' / ' + S.lbList.length;
    /* P2-3：caption 拆两段 —— A = 色相 · 相册(去板块前缀) · 日期 · 尺寸；B = 相机 · 镜头 · 参数。
       相机与镜头数据本来就在接口里，只是以前没显示；手机端 A / B 各占一行。 */
    var al = albumLabel(p);
    var mainBits = [fam(p.family).name];
    if (al) mainBits.push(al);
    if (p.shot_at) mainBits.push(dateOf(p.shot_at));
    if (p.w && p.h) mainBits.push(p.w + '×' + p.h);
    var exif = [];
    if (p.camera) exif.push(p.camera);
    if (p.lens) exif.push(p.lens);
    if (p.focal) exif.push(Math.round(p.focal) + 'mm');
    if (p.f) exif.push('f/' + p.f);
    if (p.shutter) exif.push(p.shutter);
    if (p.iso) exif.push('ISO ' + p.iso);
    $('#lbCap').innerHTML =
      '<span class="lb-capA">' + esc(mainBits.join(' · ')) + '</span>' +
      (exif.length ? '<span class="lb-capB">' + esc(exif.join(' · ')) + '</span>' : '') +
      '<span class="lb-capC">© 何思贤 · 仅限个人非商业浏览，禁止商用、二改、去水印</span>';
    var ob = $('#lbOrig');
    ob.hidden = !(p.orig || (!STATIC && p.mb));
    ob.disabled = false;
    ob.textContent = p.mb ? '看原图 ' + p.mb.toFixed(1) + ' MB' : '看原图';
    if (M.title) document.title = (al || fam(p.family).name) + ' — ' + M.title;   // P2-9：灯箱标题跟当前照片
  }

  function clearOrigBlob() {
    if (S.origBlob) { try { URL.revokeObjectURL(S.origBlob); } catch (er) { } S.origBlob = ''; }
  }

  /* 看原图（P2-3）：原图 13–20MB，直接换 src 会长时间没反馈（以前一点就 toast「已切换」）。
     fetch 流式读取 → 百分比写进底部提示 → 完成后换成 blob URL；切图 / 关灯箱会作废旧请求。
     不支持流式或失败时退回原来的直接 img.src。 */
  function loadOriginal(p) {
    if (!p || S.orig) return;
    if (STATIC && !p.orig) { toast('这张作品未公开原图'); return; }
    var img = $('#lbImg'), load = $('#lbLoad'), ob = $('#lbOrig');
    resetZoom(true);                               // 换原图前先回到 1×
    var token = ++S.origToken;
    var fail = function () {
      if (token !== S.origToken) return;
      load.classList.remove('on');
      load.textContent = '正在载入高清…';
      ob.disabled = false;
      ob.textContent = p.mb ? '看原图 ' + p.mb.toFixed(1) + ' MB' : '看原图';
      S.orig = false;
      $('#lb').classList.remove('orig');
      toast('原图加载失败');
    };
    var done = function (url, isBlob) {
      if (token !== S.origToken) { if (isBlob) { try { URL.revokeObjectURL(url); } catch (er) { } } return; }
      if (isBlob) {
        if (S.origBlob) { try { URL.revokeObjectURL(S.origBlob); } catch (er) { } }
        S.origBlob = url;
      } else {
        clearOrigBlob();
      }
      img.onload = null; img.onerror = null;
      img.src = url;
      load.classList.remove('on');
      load.textContent = '正在载入高清…';
      ob.disabled = false;
      ob.textContent = '已看原图';
      S.orig = true;                               // 进入「原图」状态：滚轮 / 双击缩放自此可用
      $('#lb').classList.add('orig');
      resetZoom(true);
      toast('已切换为原图 · 滚轮缩放 · 双击还原');
      showBar();
    };
    ob.disabled = true;
    load.textContent = '正在载入原图…';
    load.classList.add('on');
    showBar();
    var url = (STATIC && p.orig) ? p.orig : ('/api/original/' + p.id);
    var direct = function () {
      img.onload = function () { img.onload = null; done(url, false); };
      img.onerror = function () { img.onerror = null; fail(); };
      img.src = url;
    };
    if (!window.fetch || !window.ReadableStream || !window.URL || !URL.createObjectURL) { direct(); return; }
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var total = +(r.headers.get('Content-Length') || 0);
      if (!r.body || !r.body.getReader) return r.blob();
      var reader = r.body.getReader(), chunks = [], got = 0;
      var pump = function () {
        return reader.read().then(function (res) {
          if (res.done) return new Blob(chunks);
          chunks.push(res.value); got += res.value.length;
          if (token === S.origToken) {
            load.textContent = total
              ? ('正在载入原图 ' + Math.round(got / total * 100) + '%')
              : ('正在载入原图 ' + (got / 1048576).toFixed(1) + ' MB');
          }
          return pump();
        });
      };
      return pump();
    }).then(function (blob) {
      if (token !== S.origToken) return;
      done(URL.createObjectURL(blob), true);
    }).catch(function () {
      if (token !== S.origToken) return;
      direct();                                    // 流式失败 → 退回直接加载
    });
  }

  function focusLb() {
    var b = $('#lbClose');
    if (!b) return;
    try { b.focus({ preventScroll: true }); } catch (er) { try { b.focus(); } catch (e2) { } }
  }

  function showBar() {
    var bar = $('#lbBar');
    bar.classList.remove('hide');
    clearTimeout(S.barTimer);
    S.barTimer = setTimeout(function () { bar.classList.add('hide'); }, 3200);
  }

  /* ============================================================ 原图缩放（2026-12-21）
     只有「已看原图」状态（S.orig，桌面在线）才接管滚轮 / 双击：
       · 滚轮（含触控板双指 / Ctrl+滚轮）以光标所在点为锚点缩放，1× ~ 6×；
       · 放大后按住拖动平移（限制在视口内，不把图拖丢）；
       · 双击：1× 与 2× 之间切换（以双击点为锚点）；
       · 换图 / 关灯箱 / 重新载入原图 / 改窗口大小 → 复位到 1×。
     实现：对 #lbImg 做 translate(tx,ty) scale(s)（transform-origin:0 0），
     基准矩形 S.zr 在 1× 时量一次（未变换的布局矩形），之后所有换算都基于它。 */
  var LZ_MAX = 6;
  function isOrig() { return !!S.orig; }

  function zoomBadge() {
    var el = $('#lbZoom');
    if (!el) return;
    el.textContent = Math.round(S.zoom * 100) + '%' + (S.zoom > 1.001 ? ' · 双击还原' : '');
    el.classList.add('on');
    clearTimeout(S.zoomTimer);
    S.zoomTimer = setTimeout(function () { el.classList.remove('on'); }, 1300);
  }

  function zoomRect() {
    if (!S.zr) {
      var r = $('#lbImg').getBoundingClientRect();
      S.zr = { l: r.left, t: r.top, w: r.width, h: r.height };
    }
    return S.zr;
  }

  /* 平移边界：比视口大时至少盖满视口（画面里不出现黑边）；比视口小时整张图留在视口内 */
  function zoomLimits(s) {
    var r = zoomRect(), vw = window.innerWidth, vh = window.innerHeight;
    var sw = r.w * s, sh = r.h * s;
    var minX, maxX, minY, maxY;
    if (sw >= vw) { minX = vw - (r.l + sw); maxX = -r.l; }
    else { minX = -r.l; maxX = vw - r.l - sw; }
    if (sh >= vh) { minY = vh - (r.t + sh); maxY = -r.t; }
    else { minY = -r.t; maxY = vh - r.t - sh; }
    return { minX: Math.min(minX, maxX), maxX: Math.max(minX, maxX),
             minY: Math.min(minY, maxY), maxY: Math.max(minY, maxY) };
  }

  function applyZoom() {
    var img = $('#lbImg'), lb = $('#lb');
    if (S.zoom <= 1.001) {
      img.style.transform = '';
      img.style.transformOrigin = '';
      lb.classList.remove('zoomed');
      return;
    }
    img.style.transformOrigin = '0 0';
    img.style.transform = 'translate(' + S.zx.toFixed(2) + 'px,' + S.zy.toFixed(2) + 'px) scale(' + S.zoom.toFixed(4) + ')';
    lb.classList.add('zoomed');
  }

  function resetZoom(hideBadge) {
    clearTimeout(S.zoomTimer); S.zoomTimer = null;
    lbDrag = null;                                // 复位时丢掉未结束的拖动（lbDrag 在下方事件段声明）
    S.zoom = 1; S.zx = 0; S.zy = 0; S.zr = null;
    var img = $('#lbImg'), lb = $('#lb');
    if (img) { img.style.transform = ''; img.style.transformOrigin = ''; }
    if (lb) lb.classList.remove('zoomed', 'dragging');
    if (hideBadge) { var z = $('#lbZoom'); if (z) z.classList.remove('on'); }
  }

  /* 以 (cx,cy) 为锚点缩放到 ns 倍：光标下的那一像素停在原处 */
  function setZoom(ns, cx, cy) {
    if (!isOrig()) return;
    ns = Math.max(1, Math.min(LZ_MAX, ns));
    var r = zoomRect();
    var s0 = S.zoom;
    if (Math.abs(ns - s0) < 0.0005) return;
    if (ns <= 1.001) { resetZoom(false); zoomBadge(); return; }
    var ux = (cx - r.l - S.zx) / s0, uy = (cy - r.t - S.zy) / s0;
    var tx = cx - r.l - ux * ns, ty = cy - r.t - uy * ns;
    var lim = zoomLimits(ns);
    S.zoom = ns;
    S.zx = Math.max(lim.minX, Math.min(lim.maxX, tx));
    S.zy = Math.max(lim.minY, Math.min(lim.maxY, ty));
    applyZoom();
    zoomBadge();
  }

  function exitOrig() {
    S.orig = false;
    var lb = $('#lb'); if (lb) lb.classList.remove('orig');
    resetZoom(true);
  }

  function withVT(update) {
    /* 三处兜底，缺一处就可能「点了照片却没打开」：
       ① 不支持 / 减少动效 / 页面在后台（document.hidden）→ 直接更新；
       ② 后台切换的竞态：Chrome 会跳过 View Transition，而且**不调用 update 回调**
          （实测报 InvalidStateError: … Document hidden）。用 `ran` 保证 update 一定执行一次；
       ③ startViewTransition 同步抛错也要回到直接更新；并吞掉 ready / finished 的 rejection，
          免得在控制台留下未处理的 Promise 异常。 */
    if (!document.startViewTransition || S.reduce || document.hidden) {
      $('#lb').classList.add('fallback');
      update();
      return null;
    }
    $('#lb').classList.remove('fallback');
    var ran = false;
    var once = function () { if (ran) return; ran = true; update(); };
    var t;
    try { t = document.startViewTransition(once); }
    catch (er) { once(); return null; }
    if (t) {
      if (t.ready && t.ready.catch) t.ready.catch(function () { once(); });
      if (t.finished && t.finished.catch) t.finished.catch(function () { });
    }
    return t;
  }

  function loadProgressively(img, p) {
    var low = p.thumb ? MEDIA + p.thumb : '';
    var high = p.preview ? MEDIA + p.preview : low;
    var id = p.id;
    if (high && high !== low) {
      var pre = new Image();
      pre.addEventListener('load', function () {
        if (S.lbList[S.lbIndex] && S.lbList[S.lbIndex].id === id && !S.orig) {
          img.src = high;
          $('#lbLoad').classList.remove('on');
        }
      });
      pre.src = high;
      setTimeout(function () {
        if (S.lbList[S.lbIndex] && S.lbList[S.lbIndex].id === id && !S.orig &&
            !(pre.complete && pre.naturalWidth)) $('#lbLoad').classList.add('on');
      }, 650);
    }
  }

  /* 缩略图元素：错落图墙（.wk-row）与全量图库瀑布流（.wk-mas a）两处都认。
     灯箱的「缩略图长出来 / 长回去」靠它，以前只查 .wk-row，全量图库里就没有转场起点了。 */
  function photoImgEl(id) {
    return $('.wk-row figure[data-id="' + id + '"] img') ||
           $('.wk-mas a[data-id="' + id + '"] img') || null;
  }

  function openLb(id, srcEl) {
    hideCue();                                   // 打开灯箱时几秒内就关掉引导气泡
    S.origToken = (S.origToken || 0) + 1;        // 作废上一次未完成的原图载入
    clearOrigBlob();
    exitOrig();                                  // 新开一张：清掉上一张的原图缩放状态
    var list = S.lastList.length ? S.lastList : M.photos;
    var idx = -1;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) { idx = i; break; }
    if (idx < 0) return;
    S.lbList = list.slice();
    S.lbIndex = idx;
    S.srcEl = srcEl || photoImgEl(id);

    var p = list[idx];
    var img = $('#lbImg');
    var low = p.thumb ? MEDIA + p.thumb : '';
    var high = p.preview ? MEDIA + p.preview : low;

    S.scrollY = window.scrollY;
    var sbw = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.paddingRight = sbw > 0 ? sbw + 'px' : '';
    document.body.classList.add('lock');

    /* P1-4：记下打开前的焦点（图墙卡片 / 色段），关闭时还回去 */
    var ae = document.activeElement;
    S.lbPrevFocus = (ae && ae !== document.body && ae !== $('#lb') &&
      !($('#lb').contains && $('#lb').contains(ae))) ? ae : null;

    if (S.srcEl) S.srcEl.style.viewTransitionName = 'pw-hero';
    withVT(function () {
      img.src = low || high;
      img.alt = (albumLabel(p) || p.album || '') + ' ' + dateOf(p.shot_at);
      $('#lbLoad').textContent = '正在载入高清…';
      paintLb(p);
      $('#lb').classList.add('on');
      $('#lb').setAttribute('aria-hidden', 'false');
      $('#lbLoad').classList.remove('on');
      if (S.srcEl) S.srcEl.style.viewTransitionName = '';
      img.style.viewTransitionName = 'pw-hero';
      focusLb();                                  // 对话框焦点进灯箱（关闭按钮）
    });
    showBar();
    loadProgressively(img, p);
    setQueryParam('photo', p.id);                  // 只写 photo，?family= / sharecode 等原样保留（P1-2）
  }

  function closeLb() {
    if (!$('#lb').classList.contains('on')) return;
    S.origToken = (S.origToken || 0) + 1;
    exitOrig();
    var img = $('#lbImg');
    var back = S.srcEl;
    if (!back || !document.body.contains(back)) {
      back = S.lbList[S.lbIndex] ? photoImgEl(S.lbList[S.lbIndex].id) : null;
    }
    var t = withVT(function () {
      img.style.viewTransitionName = '';
      $('#lb').classList.remove('on');
      $('#lb').setAttribute('aria-hidden', 'true');
      if (back && document.body.contains(back)) back.style.viewTransitionName = 'pw-hero';
    });
    var done = function () {
      if (back) back.style.viewTransitionName = '';
      img.removeAttribute('src');
      $('#lbLoad').classList.remove('on');
      $('#lbLoad').textContent = '正在载入高清…';
      clearOrigBlob();
      document.body.classList.remove('lock');
      document.body.style.paddingRight = '';
      window.scrollTo(0, S.scrollY);
      clearTimeout(S.barTimer);
      setQueryParam('photo', null);                // 只删 photo，其它参数不动（P1-2）
      applyViewMeta();                             // 标题 / og 回到内容页视图
      /* P1-4：焦点还给打开它的那张卡片（或它所在的图墙卡片） */
      var pf = S.lbPrevFocus; S.lbPrevFocus = null;
      var ft = (pf && document.body.contains(pf) && pf.focus) ? pf
             : (back && back.closest ? back.closest('figure[data-id], a[data-id]') : null);
      if (ft && ft.focus) { try { ft.focus({ preventScroll: true }); } catch (er) { try { ft.focus(); } catch (e2) { } } }
    };
    if (t && t.finished && t.finished.then) t.finished.then(done, done);
    else setTimeout(done, 30);
  }

  function stepLb(d) {
    if (!S.lbList.length) return;
    S.origToken = (S.origToken || 0) + 1;
    clearOrigBlob();
    exitOrig();                                  // 换图：缩放与「原图」状态一起复位
    S.lbIndex = (S.lbIndex + d + S.lbList.length) % S.lbList.length;
    var p = S.lbList[S.lbIndex];
    var img = $('#lbImg');
    var low = p.thumb ? MEDIA + p.thumb : '';
    var high = p.preview ? MEDIA + p.preview : low;
    var fig = $('#lbFig');
    fig.classList.add('swapping');
    setTimeout(function () {
      img.style.viewTransitionName = '';
      img.src = low || high;
      $('#lbLoad').textContent = '正在载入高清…';
      paintLb(p);
      S.srcEl = photoImgEl(p.id);
      fig.classList.remove('swapping');
      loadProgressively(img, p);
    }, 175);
    showBar();
  }

  /* ============================================================ 事件 */

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('.wk-row figure[data-id], .wk-mas a[data-id]') : null;
    if (t) { openLb(parseInt(t.dataset.id, 10), t.querySelector('img')); return; }

    if (e.target.closest('#lbPrev')) { stepLb(-1); return; }
    if (e.target.closest('#lbNext')) { stepLb(1); return; }
    if (e.target.closest('#lbClose')) { closeLb(); return; }
    if (e.target.closest('#lbOrig')) {
      var p = S.lbList[S.lbIndex];
      if (p && !S.orig) loadOriginal(p);
      return;
    }
    if (e.target.closest('#lbFig') || e.target.closest('#lbBar')) return;   // 点照片或信息条不关闭
    if ($('#lb').classList.contains('on')) { closeLb(); return; }           // 点空白处 → 收起
  });

  document.addEventListener('mousemove', function () {
    if ($('#lb').classList.contains('on')) showBar();
  }, { passive: true });

  /* 滚轮缩放（2026-12-21）：只在灯箱打开且「已看原图」时接管；底栏上滚轮不处理。
     deltaMode：0 像素 / 1 行 / 2 页；一档滚轮（约 100px）≈ 1.17×，Ctrl+滚轮 / 触控板捏合同样生效。 */
  var lbRootZoom = $('#lb');
  if (lbRootZoom) {
    lbRootZoom.addEventListener('wheel', function (e) {
      if (!lbRootZoom.classList.contains('on') || !isOrig()) return;
      if (e.target && e.target.closest && e.target.closest('.lb-bar')) return;
      e.preventDefault();
      var unit = e.deltaMode === 1 ? 0.05 : (e.deltaMode === 2 ? 1 : 0.0016);
      var k = Math.exp(-e.deltaY * unit);
      k = Math.max(0.5, Math.min(2, k));
      setZoom(S.zoom * k, e.clientX, e.clientY);
    }, { passive: false });
  }

  /* 双击：1× ↔ 2×（以双击处为锚点） */
  document.addEventListener('dblclick', function (e) {
    if (!$('#lb').classList.contains('on') || !isOrig()) return;
    /* 只服务桌面指针：触屏双点不接管（手机端仍走原有左滑/右滑/下滑手势） */
    if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return;
    if (!(e.target.closest && e.target.closest('#lbImg'))) return;
    e.preventDefault();
    if (S.zoom > 1.001) { resetZoom(false); zoomBadge(); }
    else setZoom(2, e.clientX, e.clientY);
  });

  /* 放大后按住拖动平移（鼠标 / 触控板按下均可），拖出视口会被 zoomLimits 夹住 */
  var lbDrag = null;
  if (lbRootZoom) {
    lbRootZoom.addEventListener('pointerdown', function (e) {
      if (e.pointerType && e.pointerType !== 'mouse') return;      // 触屏不做拖动平移
      if (e.button !== 0 || !lbRootZoom.classList.contains('on') || !isOrig() || S.zoom <= 1.001) return;
      if (!(e.target.closest && e.target.closest('#lbImg'))) return;
      e.preventDefault();
      lbDrag = { id: e.pointerId, x: e.clientX, y: e.clientY, tx: S.zx, ty: S.zy };
      lbRootZoom.classList.add('dragging');
      showBar();
      try { e.target.setPointerCapture(e.pointerId); } catch (er) { }
    });
    lbRootZoom.addEventListener('pointermove', function (e) {
      if (!lbDrag || e.pointerId !== lbDrag.id) return;
      var lim = zoomLimits(S.zoom);
      S.zx = Math.max(lim.minX, Math.min(lim.maxX, lbDrag.tx + (e.clientX - lbDrag.x)));
      S.zy = Math.max(lim.minY, Math.min(lim.maxY, lbDrag.ty + (e.clientY - lbDrag.y)));
      applyZoom();
    });
    var lbDragEnd = function (e) {
      if (!lbDrag || (e && e.pointerId !== undefined && e.pointerId !== lbDrag.id)) return;
      try { if (e && e.pointerId !== undefined) lbRootZoom.releasePointerCapture(e.pointerId); } catch (er) { }
      lbDrag = null;
      lbRootZoom.classList.remove('dragging');
    };
    lbRootZoom.addEventListener('pointerup', lbDragEnd);
    lbRootZoom.addEventListener('pointercancel', lbDragEnd);
    lbRootZoom.addEventListener('dragstart', function (e) { if (e.target && e.target.id === 'lbImg') e.preventDefault(); });
  }

  /* 手机灯箱手势（P1-3）：左滑 → 下一张；右滑 → 上一张；下滑 → 关闭。
     阈值：水平位移 > 56px 且大于垂直位移 1.2 倍才算翻页；垂直向下 > 80px 且
     大于水平位移 1.2 倍才算关闭。起手落在按钮 / 底栏上不接管（交给原生点击）；
     拖动时画面最多跟手 ±10px 作为反馈，松手回位。 */
  var lbTouch = null;
  var lbRoot = $('#lb');
  if (lbRoot) {
    lbRoot.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) { lbTouch = null; return; }
      var t = e.target;
      if (t && t.closest && (t.closest('button') || t.closest('.lb-bar'))) { lbTouch = null; return; }
      lbTouch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }, { passive: true });
    lbRoot.addEventListener('touchmove', function (e) {
      if (!lbTouch || e.touches.length !== 1) return;
      var dx = e.touches[0].clientX - lbTouch.x;
      var fig = $('#lbFig');
      if (fig) fig.style.transform = Math.abs(dx) > 8 ? 'translateX(' + Math.max(-10, Math.min(10, dx * 0.12)) + 'px)' : '';
    }, { passive: true });
    lbRoot.addEventListener('touchend', function (e) {
      if (!lbTouch) return;
      var t = lbTouch; lbTouch = null;
      var fig = $('#lbFig');
      if (fig) fig.style.transform = '';
      var p = e.changedTouches && e.changedTouches[0];
      if (!p) return;
      var dx = p.clientX - t.x, dy = p.clientY - t.y;
      var ax = Math.abs(dx), ay = Math.abs(dy);
      if (ax > 56 && ax > ay * 1.2) stepLb(dx < 0 ? 1 : -1);
      else if (dy > 80 && ay > ax * 1.2) closeLb();
    }, { passive: true });
    lbRoot.addEventListener('touchcancel', function () {
      lbTouch = null;
      var fig = $('#lbFig');
      if (fig) fig.style.transform = '';
    }, { passive: true });
  }

  document.addEventListener('keydown', function (e) {
    if (e.target.tagName === 'INPUT') {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    if ($('#lb').classList.contains('on')) {
      /* P1-4：对话框内 Tab 循环（上一张 → 下一张 → 看原图 → 关闭 …），不跑出灯箱 */
      if (e.key === 'Tab') {
        var fs = [$('#lbPrev'), $('#lbNext'), $('#lbOrig'), $('#lbClose')].filter(function (b) {
          return b && !b.hidden && b.offsetParent !== null;
        });
        if (fs.length) {
          var first = fs[0], last = fs[fs.length - 1], ae = document.activeElement;
          var ix = fs.indexOf(ae);
          if (e.shiftKey && ix <= 0) { e.preventDefault(); last.focus(); return; }
          if (!e.shiftKey && (ix === -1 || ix === fs.length - 1)) { e.preventDefault(); first.focus(); return; }
        }
        return;
      }
      if (e.key === 'Escape') { closeLb(); return; }
      if (e.key === 'ArrowLeft') { stepLb(-1); return; }
      if (e.key === 'ArrowRight') { stepLb(1); return; }
      if (e.key === 'z') {
        var p0 = S.lbList[S.lbIndex];
        if (p0 && !S.orig) loadOriginal(p0);
      }
      return;
    }
    /* P1-4：键盘打开照片 —— 图墙 / 瀑布流卡片聚焦后 Enter / 空格开灯箱 */
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      var card = e.target.closest ? e.target.closest('.wk-row figure[data-id], .wk-mas a[data-id]') : null;
      if (card) {
        e.preventDefault();
        openLb(parseInt(card.dataset.id, 10), card.querySelector('img'));
        return;
      }
    }
    if (e.key === '/') { e.preventDefault(); $('#wkSearch').focus(); }
    if (e.key === 'Escape' && (S.family || S.q)) { S.q = ''; $('#wkSearch').value = ''; syncSearchX(); applyFamily(''); }
  });

  /* 封面选中的色相带入作品墙（P1-1）：之前固定 navigate('#works')，coverLeave() 一清
     S.coverFam，选色就丢了，进去永远是「全部 · 96 张」。现在把所选色写进 ?family= 再筛。 */
  $('#cvBtn').addEventListener('click', function () {
    var fk = S.coverFam;                           // coverLeave() 会清掉它，先拿住
    if (fk && isFamily(fk)) {
      setQueryParam('family', fk);                 // 地址栏带上 ?family=…，刷新 / 分享仍筛着这一色
      navigate('#works');                          // route() 会先按默认状态渲染
      applyFamily(fk);                             // 再按封面所选色筛上（并同步 URL）
    } else {
      navigate('#works');
      if (S.family) applyFamily('');               // 封面上没选色：不沿用上次残留的筛选
    }
  });
  $('#wkBrand').addEventListener('click', function (e) { e.preventDefault(); navigate(''); });

  function showCover() {
    hideCue();
    coverLeave();
    document.body.style.backgroundColor = '';
    $('#works').setAttribute('hidden', '');
    $('#cover').removeAttribute('hidden');
    document.body.classList.add('lock');
    window.scrollTo(0, 0);
    S.bandRest = null;
    $('#cover').classList.remove('hold');
    bandRest();                                   // 立刻在静止态下量一次
    applyViewMeta();
  }

  function showWorks() {
    coverLeave();
    $('#cover').setAttribute('hidden', '');
    $('#works').removeAttribute('hidden');
    document.body.classList.remove('lock');
    setView();
    paintFamily();
    renderNav();
    rerender();
    /* 切换板块 / 进出专题详情后回到页首。不做这一步会沿用上一个视图的滚动位置，
       表现为「点进去看到的是中间几张」，很容易被当成「没展示全部照片」。 */
    window.scrollTo(0, 0);
    maybeShowCueA();                             // A：本会话首次进内容页的气泡引导
    applyViewMeta();
  }

  /* 路由：#works            色相精选（默认）
           #works/pick       色相精选
           #works/topic      专题封面网格
           #works/topic/<组> 某个专题的详情
           #works/all        全量图库
     都是 hash 路由 —— 导出成静态版、直接用 file:// 打开时一样能用。 */
  /* 深链 ?photo=<id>：在整份索引里定位这张照片所在的板块 / 专题，切过去再开灯箱。
     以前只在 S.lastList（默认「色相精选」96 张）里找 id —— 全量图库与专题的 1,580 张
     全部打不开，而且 S.lastList 为空时也不会兜底到全量索引。 */
  function locatePhoto(id) {
    for (var i = 0; i < M.photos.length; i++) {
      if (M.photos[i].id === id) {
        var p = M.photos[i];
        var sec = p.section === 'topic' ? 'topic' : (p.section === 'pick' ? 'pick' : 'all');
        return { p: p, sec: sec, topic: sec === 'topic' ? (p.group || '') : '' };
      }
    }
    return null;
  }

  function openPhotoById(id) {
    var loc = locatePhoto(id);
    if (!loc) {
      if ((location.hash || '').indexOf('#works') !== 0) navigate('#works');
      setTimeout(function () { toast('找不到这张照片（可能已下架）'); }, 420);
      return;
    }
    var h = loc.sec === 'topic' && loc.topic
      ? '#works/topic/' + encodeURIComponent(loc.topic)
      : '#works/' + loc.sec;
    if ((location.hash || '') !== h) navigate(h);
    /* 先把这张照片的缩略图滚到视口中央：灯箱从这里长出来，关掉以后人也落在这张照片的位置 */
    var img = photoImgEl(id);
    if (img) {
      var r = img.getBoundingClientRect();
      var top = (window.pageYOffset || 0) + r.top - Math.max(0, (window.innerHeight - r.height) / 2);
      window.scrollTo(0, Math.max(0, top));
    }
    /* 不用 requestAnimationFrame 等首帧：页面在后台 / 无头环境里 rAF 会停，灯箱就永远不开。
       setTimeout 只管「让滚动先落地」，再开灯箱（这里不依赖 View Transition 是否可用）。 */
    setTimeout(function () {
      var now = photoImgEl(id);
      if (now) openLb(id, now);
    }, 80);
  }

  function route() {
    var h = location.hash || '';
    /* 同一条 hash 只渲染一遍：navigate() 设完 hash 后会主动调一次 route()，紧接着
       hashchange / popstate 还会再调 —— 以前整页（innerHTML 与滚动位置）会被重做 2–3 次。 */
    if (h === S.routedHash) return;
    S.routedHash = h;
    var m = /^#works(?:\/([a-z]*))?(?:\/(.+))?$/.exec(h);
    if (m) {
      var sec = m[1] || 'pick';
      var rawTop = m[2] || '';
      var fixed = '';
      /* P1-5：未知板块（如 #works/foo）以前什么都不显示，只剩页头 +「全部 · 0 张」。 */
      if (sec !== 'pick' && sec !== 'topic' && sec !== 'all') {
        sec = 'pick'; rawTop = ''; fixed = '#works/pick';
      }
      var top = resolveTopic(rawTop);
      /* 找不到的专题名：回专题封面网格并说明，而不是空白详情页 */
      if (sec === 'topic' && rawTop && !findTopic(top)) {
        top = ''; fixed = '#works/topic';
        setTimeout(function () { toast('没有找到这个专题，已回到全部专题'); }, 0);
      }
      if (fixed) {
        try { history.replaceState(null, '', location.pathname + location.search + fixed); } catch (er) { }
        S.routedHash = fixed;                       // 不再为修正后的 hash 重跑一遍
      }
      if (sec !== S.section || top !== S.topic) {
        S.family = '';
        S.q = '';
        syncFamilyParam();                          // 换板块 / 进专题详情后不保留 ?family=
        var si = $('#wkSearch');
        if (si) si.value = '';
        syncSearchX();
      }
      S.section = sec;
      S.topic = top;
      showWorks();
    } else {
      showCover();
    }
  }
  window.addEventListener('hashchange', route);
  /* popstate 是 hash 变化的另一条通路。某些浏览器扩展 / 翻译插件会把
     hashchange 吞掉、只留下 popstate，两条都听；route() 幂等，重复执行无害。 */
  window.addEventListener('popstate', route);

  var rTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(rTimer);
    rTimer = setTimeout(function () {
      if ($('#lb').classList.contains('on')) { S.zr = null; if (S.zoom > 1.001) resetZoom(false); }
      if (S.coverFam) coverLeave();
      S.bandRest = null;
      if ((location.hash || '').indexOf('#works') === 0) {
        rerender();
      } else bandRest();
    }, 170);
  });

  /* ============================================================ 启动 */

  function main() {
    try { S.reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (er) { }

    /* 封面字标与页头品牌锁定是 index.html 里的静态标记（C–Hue 定制字标 + 图形标），不再用 M.title 覆盖；
       页签标题先写站名，随后由 applyViewMeta 按当前视图细化。 */
    document.title = M.title;

    buildBands();
    bindBandKeys($('#cvBand'));
    bindBandKeys($('#wkBand'));
    bindBandTip($('#cvBand'), '点击查看');
    bindBandTip($('#wkBand'), '点击筛选');
    var ms = /[?&]sort=([a-z]+)/.exec(location.search);
    if (ms) {
      S.sort = ms[1] === 'time' ? 'time' : 'gradient';
      if (ms[1] !== 'time') setQueryParam('sort', null);
    }
    route();

    // ?family=xxx 不带 #works → 直接停在封面的该色相态（可当分享链接）
    // ?family=xxx#works        → 进内容页并筛到该色相
    var mv = /[?&]family=([^&#]*)/.exec(location.search);
    var famKey = '';
    if (mv) {
      var famRaw = '';
      try { famRaw = decodeURIComponent(mv[1]).trim(); } catch (er) { famRaw = mv[1]; }
      famKey = famRaw.toLowerCase();
      if (!famKey || !isFamily(famKey)) {
        /* P1-5：无效色相以前会筛成空态还看不出原因；现在忽略它、从地址栏拿掉并提示 */
        setQueryParam('family', null);
        if (famRaw) toast('没有这个色相「' + esc(famRaw) + '」');
        famKey = '';
      }
    }
    var onWorks = (location.hash || '').indexOf('#works') === 0;
    if (famKey && onWorks) applyFamily(famKey);
    else if (famKey) setTimeout(function () { coverEnter(famKey); }, 90);

    var bk = $('#wkBack');
    if (bk) bk.addEventListener('click', function () { navigate('#works/topic'); });

    warmCover();

    /* 开场引导：首次访问 → 提示 + 波纹（?hint=1 可强制重演） */
    openingCue(/[?&]hint=1/.test(location.search));

    var mp = /[?&]photo=(\d+)/.exec(location.search);
    if (mp) {
      var pid = parseInt(mp[1], 10);
      if ((location.hash || '').indexOf('#works') !== 0) navigate('#works');
      /* 稍等首屏落地：再切到照片所在的板块、滚到它、开灯箱（见 openPhotoById） */
      setTimeout(function () { openPhotoById(pid); }, 240);
    }
  }

  function fail(err) {
    var msg = err && err.message ? err.message : String(err);
    /* 连不上服务时保留封面上的 C–Hue 字标，只在它下方给出错误提示 */
    $('#cvHint').innerHTML = '请确认站点服务已启动。<br>' + esc(msg);
    toast('无法连接服务：' + esc(msg), 6000);
  }

  if (STATIC) {
    adopt(window.__PW__);
    main();
  } else {
    bootOnline().then(main).catch(fail);
  }
})();
