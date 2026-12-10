// client.js
// 浏览器半边 —— 注册两个平级、独立的右侧 Sidebar 入口：
//
//   侧边栏
//   ├── 【鲢汐 · 状态】   实时可视化（只读）
//   └── 【鲢汐 · 设置】   配置管理（写配置）
//
// 两个入口平级，不是「设置页里嵌套可视化」——这是面板规格 §0 的明确要求。
// 脑图不做。
//
// 数据通路：同源 fetch → Host 的 /api/lianxi/* 路由 → 引擎的 brain.status()
//           与 saveConfig(patch)。面板不碰 sqlite，不碰配置文件。
//
// 这个包不构建、不打包，所以：
//   - 组件用 React.createElement，不写 JSX（没人编译）
//   - 样式是字符串，运行时挂 <style>，不用 CSS module 工具链
//   - 依赖只有 react（宿主提供，不要自己装）

window.__ModuleLoader__.load({
  id: '@local/lianxi-panel',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    // React hooks 从 React 里取；宿主不把 react 当独立模块发。
    const { useCallback, useEffect, useState, useRef } = React

    // ---- 文案 ----
    // 命名空间 key 集以 zh 为准，en 是必备的第二语言。
    const NS = 'lianxiPanel'

    // ---- 脸：虚穹枢的像素灯屏（照抄 xuqiongshu-src/public/face.js，MIT） ----
    // 输入是真实状态（情绪 13 维 + 心境 + 精力/困意 + 递质 + 睡着/说话/想事/打字），
    // 输出是 80×54 个灯的脸，rAF 循环。自包含，只依赖浏览器 API。
    // 注意：它读 CSS 变量 --face-*（背景/四档灯色/三种点缀色），面板的样式里要定义。
const R = 2; // 每个“格”拆成 R×R 个灯：五官的位置还按 40×27 的格来定，线条、弧度按细灯画
const FACE_W = 40 * R, FACE_H = 27 * R, CELL = 8; // 脸本身占的灯数
const FACE_OX = 4, FACE_OY = 1; // 五官按 48×28 的格定位，裁掉四周空着的

const OFF = 0, DIM = 1, MID = 2, ON = 3;

function createFace(canvas, wordEl, whyEl) {
  // 灯屏的大小可以变（通话时铺满整个屏幕）：多出来的灯匀在脸的四周，脸始终在正中
  let W = FACE_W, H = FACE_H, OX = FACE_OX, OY = FACE_OY;
  canvas.width = W * CELL;
  canvas.height = H * CELL;
  const g = canvas.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');

  // 现在的数据（真实的）
  const data = { emo: {}, mood: 0, energy: 1, sleepy: 0, chem: { da: 0.5, ne: 0.5, ach: 0.5, ht: 0.5 }, asleep: false, talking: false, busy: '', listening: false };
  // 画面参数：往目标慢慢靠
  const cur = { open: 1, wide: 0, brow: 0, browY: 0, browTilt: 0, smile: 0, mouthO: 0, side: 0, blush: 0, tear: 0, sweat: 0, lookX: 0, lookY: 0, joy: 0, shade: 0, anger: 0 };
  let blinkUntil = 0, nextBlink = performance.now() + 2500;
  let wanderX = 0, wanderY = 0, nextWander = 0;
  let flash = null; // { color, until }
  let plain = false; // 通话时铺满全屏：不闪边框、不故障、四角不压暗（只留扫描线）
  // 待机小动作
  let idle = null; // { kind, start, until }
  let nextIdle = performance.now() + 4000;
  let tilt = 0, bob = 0; // 歪头（剪切）、呼吸起伏（格）
  let colors = null; let colorsAt = 0;

  const e = (k) => data.emo[k] || 0;
  const clamp = (x, a = -1, b = 1) => Math.max(a, Math.min(b, x));

  function target(now) {
    const joy = clamp(e('喜') + e('自豪') * 0.8 + e('感激') * 0.7, 0, 1);
    const sad = clamp(e('悲') + e('忧') * 0.8 + e('孤单') * 0.7 + e('内疚') * 0.6, 0, 1);
    const anger = e('怒'), fear = e('恐'), surprise = e('惊'), think = e('思'), bored = e('无聊'), shame = e('羞愧');
    const ne = data.chem.ne ?? 0.5;
    const t = {};
    t.wide = clamp(surprise * 1.2 + fear * 0.9 + Math.max(0, ne - 0.5) * 1.4, 0, 1);
    // 眼皮：困、没精神、无聊 → 耷下来；吃惊、害怕 → 睁大；生气 → 眯一点
    t.open = data.asleep ? 0 : clamp(1 - data.sleepy * 0.55 - Math.max(0, 0.4 - data.energy) * 0.8 - bored * 0.45 - anger * 0.25 + t.wide * 0.3, 0.2, 1);
    // 高兴到一定程度，眼睛弯成 ^^
    t.joy = data.asleep ? 0 : clamp((joy - 0.45) * 2.2, 0, 1);
    // 眉：难过、害怕、羞愧 → 里头挑起（正）；生气 → 里头压下（负）；想事 → 一边挑起
    t.brow = clamp(sad + fear * 0.8 + shame * 0.7 - anger * 1.5);
    t.browY = clamp(surprise + fear * 0.4, 0, 1);
    t.browTilt = clamp(think * 1.4, 0, 1);
    t.anger = clamp(anger * 1.3, 0, 1);
    // 嘴：心境打底，情绪往两边拉；想事、自豪时嘴歪向一边
    t.smile = clamp(data.mood * 0.8 + joy * 0.9 - sad * 0.9 - anger * 0.5 - bored * 0.25);
    t.mouthO = data.talking ? 0 : clamp(surprise * 1.1 + fear * 0.45, 0, 1);
    t.side = clamp(think * 1.2 + e('自豪') * 0.8 + bored * 0.6, 0, 1);
    t.blush = clamp(shame * 1.2 + e('感激') * 0.6 + e('自豪') * 0.3, 0, 1);
    t.tear = data.asleep ? 0 : Math.max(0, e('悲') - 0.35) * 1.6;
    // 冷汗：害怕、发愁得厉害时额角一滴
    t.sweat = data.asleep ? 0 : clamp((fear + e('忧') * 0.7 - 0.45) * 2, 0, 1);
    // 阴影：难过、孤单、困的时候眼下发暗
    t.shade = clamp(sad * 0.9 + data.sleepy * 0.6 + e('孤单') * 0.5, 0, 1);
    // 看哪：你在打字 → 往下看你写；它在想事 → 往上看；孤单、内疚 → 往下；不然偶尔瞟一下
    if (now > nextWander) {
      nextWander = now + 1800 + Math.random() * 3200;
      const big = Math.random() < 0.35;
      wanderX = big ? (Math.random() < 0.5 ? -1 : 1) : 0;
      wanderY = big && Math.random() < 0.3 ? -1 : 0;
    }
    // 待机小动作：能做的时候隔几秒挑一个；一有事（说话、想事、听你说、睡着）马上停
    const free = !data.asleep && !data.talking && !data.busy && !data.listening && !reduce.matches;
    if (!free) idle = null;
    else if (idle && now > idle.until) { idle = null; nextIdle = now + 4500 + Math.random() * 6500; }
    else if (!idle && now > nextIdle) idle = pickIdle(now, { bored, joy, sad, anger, fear });
    if (data.asleep) { t.lookX = 0; t.lookY = 0; }
    else if (data.listening) { t.lookX = -0.6; t.lookY = 1; }
    else if (data.busy) { t.lookX = 1; t.lookY = -1; }
    else if (data.talking) { t.lookX = 0; t.lookY = 0; }
    else if (e('孤单') > 0.4 || e('内疚') > 0.4 || shame > 0.5) { t.lookX = -0.7; t.lookY = 1; }
    else if (bored > 0.4) { t.lookX = 1; t.lookY = 0; }
    else { t.lookX = wanderX; t.lookY = wanderY + (think > 0.4 ? -1 : 0); }
    tilt = 0;
    if (idle) {
      const ph = (now - idle.start) / (idle.until - idle.start); // 0 → 1
      const env = Math.sin(Math.PI * Math.min(1, Math.max(0, ph))); // 进、停、出
      switch (idle.kind) {
        case 'scan': // 东张西望：先看一边，再慢慢扫到另一边
          t.lookX = Math.cos(ph * Math.PI * 2) * -idle.dir; t.lookY = ph > 0.4 && ph < 0.6 ? -0.4 : 0; break;
        case 'tilt': // 歪头，眼睛跟着往那边瞟一下，眉毛挑一点
          tilt = idle.dir * 0.09 * env; t.lookX = idle.dir * 0.6; t.browY = Math.max(t.browY, 0.35 * env); break;
        case 'curious': // 好奇：往上看、一边眉挑起，旁边冒个问号
          t.lookX = idle.dir * 0.5; t.lookY = -1; t.browTilt = Math.max(t.browTilt, env); tilt = -idle.dir * 0.05 * env; break;
        case 'glance': // 看你一眼，嘴角松一点
          t.lookX = 0; t.lookY = 0.2; t.smile = Math.max(t.smile, t.smile + 0.35 * env); break;
        case 'happy': // 心情好：眯眼笑一下
          t.joy = Math.max(t.joy, env > 0.35 ? 1 : 0); t.smile = Math.max(t.smile, 0.6 * env); break;
        case 'hum': // 哼歌：嘴撅成小 o，头一点一点，冒音符
          t.mouthO = 0.45; t.lookY = -0.4; t.side = 0.2; tilt = Math.sin(ph * Math.PI * 6) * 0.04; break;
        case 'sigh': // 叹气：眼皮耷一点、瞟向一边，呼出一小团气
          t.open = Math.min(t.open, 0.55); t.lookX = idle.dir; t.lookY = 0.5; t.smile = Math.min(t.smile, -0.15); break;
        case 'yawn': // 打哈欠：眯眼、嘴张大，眼角挤出一点泪
          t.open = Math.min(t.open, env > 0.3 ? 0.08 : 1 - env); t.mouthO = env > 0.25 ? 1 : 0; t.lookY = -0.5; break;
      }
    }
    bob = reduce.matches || data.asleep ? 0 : Math.sin(now / 1700) * 0.5; // 呼吸：上下一格细灯
    return t;
  }

  // 挑一个待机小动作。能挑哪些看真实状态
  function pickIdle(now, { bored, joy, sad, anger, fear }) {
    const calm = anger < 0.3 && fear < 0.3;
    const good = data.mood > 0.15 && sad < 0.3 && calm;
    const opts = [
      ['scan', 3, 2600], ['tilt', 3, 2200], ['blink2', 2, 600], ['curious', 2, 2600], ['glance', 2, 1800],
      ['happy', good ? 2 : 0, 1600], ['hum', good ? 2 : 0, 3600],
      ['sigh', bored > 0.3 || sad > 0.4 ? 3 : 0, 2400],
      ['yawn', data.sleepy > 0.45 ? 3 : 0, 2600],
    ].filter((o) => o[1] > 0 && (!idle || o[0] !== idle.kind));
    let r = Math.random() * opts.reduce((n, o) => n + o[1], 0);
    const [kind, , dur] = opts.find((o) => (r -= o[1]) < 0) || opts[0];
    if (kind === 'blink2') { blinkUntil = now + 110; nextBlink = now + 260; } // 眨两下：现在一下，紧跟着再一下
    return { kind, start: now, until: now + dur, dir: Math.random() < 0.5 ? -1 : 1 };
  }

  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n, d) => cs.getPropertyValue(n).trim() || d;
    colors = {
      bg: v('--face-bg', '#050505'),
      levels: [v('--face-off', '#141414'), v('--face-dim', '#3c3c3c'), v('--face-mid', '#8e8e8e'), v('--face-on', '#f2f2f2')],
      red: v('--face-hot', '#ff5c8a'), amber: v('--face-warn', '#ffc857'), pass: v('--face-ok', '#5cffa3'),
      glint: '#ffffff',
    };
  }

  // "#rrggbb" / "#rgb" / "rgb(…)" → [r, g, b]；认不出就当灰
  const rgbCache = new Map();
  function rgb(color) {
    if (rgbCache.has(color)) return rgbCache.get(color);
    let out = [128, 128, 128];
    const s = String(color).trim();
    let m = /^#([0-9a-f]{6})$/i.exec(s);
    if (m) out = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
    else if ((m = /^#([0-9a-f]{3})$/i.exec(s))) out = [...m[1]].map((h) => parseInt(h + h, 16));
    else if ((m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(s))) out = [+m[1], +m[2], +m[3]];
    rgbCache.set(color, out);
    return out;
  }

  // 屏幕质感：扫描线（每三行一道暗线）和四角暗下去，画一次反复用；通话时只要扫描线
  let overlay = null, plainOverlay = null;
  function screenOverlay() {
    if (plain) {
      if (plainOverlay) return plainOverlay;
      plainOverlay = document.createElement('canvas');
      plainOverlay.width = canvas.width; plainOverlay.height = canvas.height;
      const p = plainOverlay.getContext('2d');
      p.fillStyle = 'rgba(0,0,0,.28)';
      for (let y = 0; y < plainOverlay.height; y += 3) p.fillRect(0, y, plainOverlay.width, 1);
      return plainOverlay;
    }
    if (overlay) return overlay;
    overlay = document.createElement('canvas');
    overlay.width = canvas.width; overlay.height = canvas.height;
    const o = overlay.getContext('2d');
    o.fillStyle = 'rgba(0,0,0,.28)';
    for (let y = 0; y < overlay.height; y += 3) o.fillRect(0, y, overlay.width, 1);
    const r = Math.hypot(overlay.width, overlay.height) / 2;
    const vg = o.createRadialGradient(overlay.width / 2, overlay.height / 2, r * 0.45, overlay.width / 2, overlay.height / 2, r);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,.55)');
    o.fillStyle = vg;
    o.fillRect(0, 0, overlay.width, overlay.height);
    return overlay;
  }

  // 画好就不变的东西各画一次：灭着的灯整屏（底），亮灯的整色层（拿来晕光）
  let base = null, baseKey = '';
  let glowLayer = null;
  const GAP = 2, S = CELL - GAP, O = GAP / 2;
  const STRIPE = S / 3;
  const GLOW = [0, 0.12, 0.3, 1]; // 各档晕光的浓淡
  // 一个灯 = 红绿蓝三根竖条，每根的亮度取这个颜色的那一分量；lit 时底下先垫一层淡淡的整色，条子提亮一点
  function subpixels(c, x, y, color, alpha, under = 0) {
    const [r, gg, b] = rgb(color).map((v) => Math.min(255, Math.round(v * (under ? 1.6 : 1))));
    const x0 = x * CELL + O, y0 = y * CELL + O;
    if (under) { c.globalAlpha = under; c.fillStyle = color; c.fillRect(x0, y0, S, S); }
    c.globalAlpha = alpha;
    c.fillStyle = 'rgb(' + r + ',0,0)'; c.fillRect(x0, y0, STRIPE - 0.5, S);
    c.fillStyle = 'rgb(0,' + gg + ',0)'; c.fillRect(x0 + STRIPE, y0, STRIPE - 0.5, S);
    c.fillStyle = 'rgb(0,0,' + b + ')'; c.fillRect(x0 + STRIPE * 2, y0, STRIPE - 0.5, S);
    c.globalAlpha = 1;
  }
  function offscreen() { const c = document.createElement('canvas'); c.width = canvas.width; c.height = canvas.height; return c; }
  function baseScreen() {
    const key = colors.bg + colors.levels[OFF];
    if (base && baseKey === key) return base;
    base = base || offscreen(); baseKey = key;
    const b = base.getContext('2d');
    b.globalCompositeOperation = 'source-over';
    b.fillStyle = colors.bg; b.fillRect(0, 0, base.width, base.height);
    b.globalCompositeOperation = 'lighter';
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) subpixels(b, x, y, colors.levels[OFF], 1);
    b.globalCompositeOperation = 'source-over';
    return base;
  }

  function draw(now) {
    if (!colors || now - colorsAt > 1500) { readColors(); colorsAt = now; }
    const px = new Map(); // "x,y"（细灯）→ 档位（数字）或颜色（字符串）
    // 坐标都按“格”给（可以带小数），落到最近的细灯上
    const put = (x, y, c = ON) => {
      y += (x - 24) * tilt + bob; // 歪头（以脸中间为轴剪切）、呼吸起伏
      x = Math.round((x - OX) * R); y = Math.round((y - OY) * R);
      if (x < 0 || x >= W || y < 0 || y >= H) return;
      const k = x + ',' + y;
      const old = px.get(k);
      if (typeof c === 'number' && typeof old === 'number' && old > c) return; // 亮的盖住暗的
      if (typeof c === 'number' && typeof old === 'string') return; // 点缀色（高光、红、黄）不被灰盖掉
      px.set(k, c);
    };
    const STEP = 1 / R;
    // 一条横着走的线：y = fy(x)，相邻两点断开时竖着补上，线就是连着的；th 是粗细（细灯数）
    const curve = (x0, x1, fy, c = ON, th = () => 1) => {
      let prev = null;
      for (let x = x0; x <= x1 + 1e-6; x += STEP) {
        const y = fy(x), t = th(x);
        for (let k = 0; k < t; k++) put(x, y + k * STEP, c);
        if (prev !== null) {
          const a = Math.round(prev * R), b = Math.round(y * R);
          for (let yy = Math.min(a, b) + 1; yy < Math.max(a, b); yy++) put(x, yy / R, c);
        }
        prev = y;
      }
    };
    const line = (x0, x1, y, c) => { for (let x = x0; x <= x1 + 1e-6; x += STEP) put(x, y, c); };

    // 眨眼：困了眨得慢、眨得久；去甲肾上腺素高时眨得少
    if (!data.asleep && !reduce.matches && now > nextBlink) {
      blinkUntil = now + 110 + data.sleepy * 200;
      nextBlink = now + (2200 + Math.random() * 3800) * (1 + Math.max(0, (data.chem.ne ?? 0.5) - 0.5) * 2);
      if (idle && idle.kind === 'yawn') blinkUntil = now; // 打哈欠时不眨
    }
    const blinking = now < blinkUntil;
    const open = blinking ? 0 : cur.open;

    const yMid = 13; // 眼睛的中线
    const A = 3.4; // 眼睛半宽（格）
    const bowl = (x, cx, half) => Math.max(0, 1 - ((x - cx) / half) ** 2); // 中间 1、两头 0
    for (const [cx, side] of [[16, -1], [31, 1]]) {
      const outer = side; // 左眼外侧在左边
      // 眼下的阴影：两道弧
      if (cur.shade > 0.25) {
        curve(cx - 2.5, cx + 2.5, (x) => yMid + 4 + bowl(x, cx, 2.5) * 0.4, cur.shade > 0.6 ? MID : DIM);
        if (cur.shade > 0.6) curve(cx - 1.5, cx + 1.5, (x) => yMid + 5 + bowl(x, cx, 1.5) * 0.3, DIM);
      }
      if (cur.joy > 0.5 && !blinking) {
        // ^^：弯弯的眼（中间粗两头细），下面一道暗灰是鼓起来的笑肌
        curve(cx - A, cx + A, (x) => yMid + 1.5 - bowl(x, cx, A) * 2.2, ON, (x) => (Math.abs(x - cx) < A * 0.6 ? 3 : 2));
        curve(cx - 1.8, cx + 1.8, (x) => yMid + 3.2 - bowl(x, cx, 1.8) * 0.3, DIM);
      } else if (open < 0.12) {
        // 闭着：一道粗弧，睡着时往下弯（︶）、眨眼时往上（︵）；外眼角带一根睫毛
        const dir = data.asleep ? 1 : -0.6;
        curve(cx - A, cx + A, (x) => yMid + 1.8 + bowl(x, cx, A) * dir, ON, (x) => (Math.abs(x - cx) < A * 0.6 ? 3 : 2));
        put(cx + outer * (A + 0.5), yMid + (data.asleep ? 1.8 : 2.3), ON);
        put(cx + outer * (A + 1), yMid + (data.asleep ? 2.3 : 2.8), MID);
      } else {
        // 日漫的眼：上沿平一些、下沿圆；眼白暗灰；大眼珠占大半个眼：
        //   上半被睫毛压着发暗，中间中灰，下沿一道亮的反光，正中一个深的瞳孔，左上一块白高光、右下一点小高光
        const b = 1.3 + open * 1.9 + cur.wide * 0.8; // 半高（格）
        const ey = yMid + 2.4 - b; // 底边大致不动，睁大往上长
        const topAt = (x) => ey - b * Math.max(0, 1 - Math.abs((x - cx) / A) ** 2.4) ** 0.45;
        const botAt = (x) => ey + b * Math.sqrt(Math.max(0, 1 - ((x - cx) / A) ** 2));
        const lidY = ey - b + (1 - open) * 2 * b * 0.55;
        const small = cur.wide > 0.6; // 吓到了：眼珠、瞳孔缩小
        const rx = small ? 1.2 : 2.1, ry = small ? 1.5 : 2.6;
        const ix = cx + clamp(cur.lookX, -1, 1) * (small ? 1.5 : 1.0);
        const iy = ey + 0.4 + cur.lookY * 0.6;
        for (let y = ey - b; y <= ey + b + 1e-6; y += STEP) for (let x = cx - A; x <= cx + A + 1e-6; x += STEP) {
          if (y < topAt(x) || y > botAt(x) || y < lidY) continue;
          const nx = (x - ix) / rx, ny = (y - iy) / ry, d = nx * nx + ny * ny;
          if (d > 1) { put(x, y, MID); continue; } // 眼白
          const pd = ((x - ix) / (rx * 0.42)) ** 2 + ((y - iy - 0.2) / (ry * 0.45)) ** 2;
          if (pd <= 1) put(x, y, OFF); // 瞳孔：全黑
          else if (d > 0.62 && ny > 0.3) put(x, y, ON); // 下沿一弯亮的反光
          else if (ny > 0.05) put(x, y, d > 0.35 ? MID : DIM); // 下半透亮一些
          else put(x, y, DIM); // 上半被睫毛压暗
        }
        // 高光：白的，被眼皮挡住就不画；多巴胺高时多一点
        const glint = (x, y) => { if (y >= lidY && y >= topAt(x)) put(x, y, colors.glint); };
        const gx = ix - rx * 0.45, gy = iy - ry * 0.4;
        glint(gx, gy);
        if (!small) { glint(gx + 0.5, gy); glint(gx, gy + 0.5); glint(gx + 0.5, gy + 0.5); }
        glint(ix + rx * 0.45, iy + ry * 0.35);
        if ((data.chem.da ?? 0.5) > 0.6 && !small) glint(ix + rx * 0.5, iy - ry * 0.1);
        // 上睫毛：粗，沿眼眶上沿（眼皮下来了就沿眼皮），外眼角拖出一截尾巴往下翘，再挑起一根
        const lash = (x) => Math.max(topAt(x), lidY) - STEP;
        curve(cx - A + 0.2, cx + A - 0.2, lash, ON, (x) => (Math.abs(x - cx) < A * 0.75 ? 3 : 2));
        const c0 = lash(cx + outer * (A - 0.4));
        for (let i = 0; i <= 3; i++) { const t = i / 3; put(cx + outer * (A - 0.2 + t * 1.3), c0 + t * t * 0.8, ON); put(cx + outer * (A - 0.2 + t * 1.3), c0 + STEP + t * t * 0.8, i < 3 ? ON : MID); }
        put(cx + outer * (A + 0.2), c0 - STEP, ON); put(cx + outer * (A + 0.6), c0 - 1, ON);
        put(cx - outer * (A - 0.1), lash(cx - outer * (A - 0.4)) + 0.5, MID); // 内眼角
        // 下睫毛：只在外侧一半，细，暗；外眼角一小撇亮的
        curve(Math.min(cx, cx + outer * A * 0.85), Math.max(cx, cx + outer * A * 0.85), (x) => botAt(x) + STEP, MID);
        put(cx + outer * (A * 0.9), botAt(cx + outer * A * 0.85) + STEP, ON);
      }
      // 眉：细、高、短一点；内侧按 brow 上下挪；想事时右眉单独挑起；生气时里头加粗、往里压
      const inner = -side;
      const raise = cur.browY * 2 + (side > 0 ? cur.browTilt * 2 : 0);
      const fIn = (x) => ((x - cx) * inner + 3) / 6; // 0 外头 → 1 里头
      const browY = (x) => {
        const droop = cur.brow > -0.3 ? Math.max(0, Math.abs(x - cx) - 2) * 0.5 : 0; // 眉梢往下收
        return 6.2 - raise - cur.brow * (fIn(x) - 0.5) * 3.2 - bowl(x, cx, 3) * 0.5 + droop;
      };
      curve(cx - 3, cx + 3, browY, ON, (x) => (cur.anger > 0.4 && fIn(x) > 0.4 ? 2 : 1));
    }
    // 生气：眉心两道皱纹（往里收的 ︶ 形）
    if (cur.anger > 0.55) {
      put(23, 7, DIM); put(23, 7.5, DIM); put(23.5, 8, DIM);
      put(24.5, 7, DIM); put(24.5, 7.5, DIM); put(24, 8, DIM);
    }
    // 鼻子：日漫只点一下：一小撇暗灰
    put(24, 18, DIM); put(23.5, 18.5, DIM);
    // 生气：额角一个“井”字形的青筋记号（红）
    if (cur.anger > 0.6) {
      const ax = 9.5, ay = 4.5;
      for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
        const kx = ax + sx * 0.5, ky = ay + sy * 0.5;
        put(kx, ky, colors.red); put(kx + sx * 0.5, ky, colors.red); put(kx + sx, ky, colors.red);
        put(kx, ky + sy * 0.5, colors.red); put(kx, ky + sy, colors.red);
      }
    }
    // 脸红：几道斜线，红；外面一道暗灰
    if (cur.blush > 0.15) for (const bx of [10, 35]) {
      const n = cur.blush > 0.7 ? 4 : cur.blush > 0.4 ? 3 : 2;
      for (let i = 0; i < n; i++) { const x = bx + i * 1.5; put(x, 19, colors.red); put(x + 0.5, 18.5, colors.red); put(x + 1, 18, colors.red); }
      curve(bx - 0.5, bx + n * 1.5 + 0.5, (x) => 20 - bowl(x, bx + n * 0.75, n * 0.75 + 1) * 0.3, DIM);
    }
    // 眼泪：从左眼外角往下流，一道中灰，末端亮的一滴（上尖下圆）
    if (cur.tear > 0.1) {
      const n = 2 + cur.tear * 5;
      for (let i = 0; i <= n * R; i++) { const y = 15.5 + i / R; put(13 - Math.max(0, y - 18) * 0.15, y, MID); }
      const dy = 15.5 + n + 0.5, dx = 13 - Math.max(0, dy - 18) * 0.15;
      put(dx, dy, ON); put(dx - 0.5, dy + 0.5, ON); put(dx, dy + 0.5, ON); put(dx + 0.5, dy + 0.5, ON);
      put(dx - 0.5, dy + 1, ON); put(dx, dy + 1, colors.glint); put(dx + 0.5, dy + 1, ON); put(dx, dy + 1.5, ON);
    }
    // 冷汗：右额角一滴（上尖下圆，带一点高光）
    if (cur.sweat > 0.2) {
      put(40, 3.5, MID); put(40, 4, MID); put(40, 4.5, MID);
      put(39.5, 5, ON); put(40, 5, ON); put(40.5, 5, ON);
      put(39, 5.5, ON); put(39.5, 5.5, colors.glint); put(40, 5.5, ON); put(40.5, 5.5, ON); put(41, 5.5, ON);
      put(39, 6, ON); put(39.5, 6, ON); put(40, 6, ON); put(40.5, 6, ON); put(41, 6, ON);
      put(39.5, 6.5, ON); put(40, 6.5, ON); put(40.5, 6.5, ON);
    }
    // 嘴：日漫的小嘴
    const my = 23.5, mx = 23.75;
    const shift = cur.side * 2; // 嘴歪向一边
    // 张开的小嘴：上沿 yTop，下沿往下鼓 depth；轮廓亮，嘴里暗灰
    const openMouth = (half, yTop, depth, flatTop = true) => {
      const lo = (x) => yTop + depth * Math.sqrt(bowl(x, mx + shift, half));
      const up = (x) => (flatTop ? yTop : yTop - depth * 0.35 * Math.sqrt(bowl(x, mx + shift, half)));
      for (let x = mx + shift - half; x <= mx + shift + half + 1e-6; x += STEP) for (let y = up(x) + STEP; y < lo(x); y += STEP) put(x, y, DIM);
      curve(mx + shift - half, mx + shift + half, up, ON);
      curve(mx + shift - half, mx + shift + half, lo, ON);
    };
    if (data.talking && !reduce.matches) {
      // 说话：小嘴一张一合
      const k = (Math.sin(now / 90) + Math.sin(now / 53)) * 0.75 + 1.5; // 0..3，连续
      const depth = Math.max(0, k - 0.6) * 0.45;
      if (depth < 0.4) curve(mx - 1.3, mx + 1.3, () => my, ON);
      else openMouth(1.3 + Math.max(0, cur.smile) * 0.3, my - 0.2, depth, cur.smile > 0.2);
    } else if (cur.mouthO > 0.35) {
      // 吃惊、害怕：一个小小的 o，越吃惊越圆
      const yawning = idle && idle.kind === 'yawn';
      const d = yawning ? 2.2 : cur.mouthO > 0.7 ? 1.3 : 0.9;
      openMouth(yawning ? 1.4 : cur.mouthO > 0.7 ? 0.9 : 1.1, my - d * 0.3, d, false);
    } else if (cur.smile > 0.45 && cur.joy > 0.3) {
      // 很开心：张开笑（上沿平、下沿圆），嘴里靠下一点舌头
      openMouth(1.8, my - 0.5, 1.2 + cur.smile * 0.4);
      put(mx + shift - 0.25, my + 0.6, MID); put(mx + shift + 0.25, my + 0.6, MID);
    } else {
      // 一小条线，两头按 smile 往上（笑）或往下（难过，成“へ”）弯；歪嘴时一边高一边低
      const half = cur.anger > 0.5 ? 1.4 : 1.9;
      const bend = cur.smile * 1.4;
      const tilt = cur.side > 0.3 ? -cur.side * 1.2 : 0;
      const mouthY = (x) => { const d = (x - mx - shift) / half; return my - bend * d * d + d * tilt; };
      curve(mx - half + shift, mx + half + shift, mouthY, ON);
      const xl = mx - half + shift, xr = mx + half + shift;
      if (cur.smile > 0.3) { put(xl - 0.5, mouthY(xl) - 0.5, MID); put(xr + 0.5, mouthY(xr) - 0.5, MID); } // 嘴角翘
      else if (cur.smile < -0.4) { put(xl - 0.5, mouthY(xl) + 0.5, MID); put(xr + 0.5, mouthY(xr) + 0.5, MID); }
    }
    // 待机小动作的点缀（琥珀色）：问号、音符；叹气呼出的一小团气是灰的
    if (idle) {
      const ph = (now - idle.start) / (idle.until - idle.start);
      const glyph = (rows, gx, gy, color) => rows.forEach((row, j) => [...row].forEach((ch, i) => { if (ch === '#') put(gx + i * STEP, gy + j * STEP, color); }));
      const side = idle.dir > 0 ? 38 : 6;
      if (idle.kind === 'curious' && ph > 0.2 && ph < 0.92) {
        glyph(['.###.', '#...#', '....#', '...#.', '..#..', '.....', '..#..'], side, 4 - Math.min(1, ph * 3) * 0.5, colors.amber);
      } else if (idle.kind === 'hum') {
        for (let i = 0; i < 2; i++) {
          const q = (ph * 1.6 + i * 0.5) % 1; // 每个音符往上斜着飘
          if (q > 0.9) continue;
          const nx = 37 + i * 2.5 + q * 2, ny = 10 - q * 6;
          glyph(['..##', '..#.#', '..#..', '..#..', '###..', '###..'], nx, ny, colors.amber);
        }
      } else if (idle.kind === 'yawn' && ph > 0.45 && ph < 0.85) { // 眼角挤出一点泪光
        put(12, 15, colors.glint); put(12.5, 15.5, MID); put(35.5, 15, colors.glint); put(35, 15.5, MID);
      } else if (idle.kind === 'sigh' && ph > 0.3 && ph < 0.95) { // 叹气：嘴边呼出一小团气，往外飘、慢慢散
        const q = (ph - 0.3) / 0.65, d = idle.dir;
        const px0 = 23.75 + d * (3 + q * 4), py0 = 23 - q * 1.5;
        const col = q < 0.6 ? MID : DIM;
        glyph(['.##.', '#..#', '.##.'], px0 - 1, py0 - 0.75, col);
        if (q > 0.3) glyph(['.#.', '#.#', '.#.'], px0 + d * 2.2 - 0.5, py0 - 1.2, DIM);
      }
    }
    // 睡着：Zz 慢慢往上飘（细线写的 Z）
    if (data.asleep) {
      const t = reduce.matches ? 0 : (now / 1400) % 1;
      [[36, 11, 3], [39, 6, 4]].forEach(([zx, zy, s], i) => {
        const yy = zy - ((t + i * 0.5) % 1) * 3;
        const e = s - 0.5;
        line(zx, zx + e, yy, colors.amber);
        line(zx, zx + e, yy + e, colors.amber);
        for (let k = STEP; k < e; k += STEP) put(zx + e - k, yy + k, colors.amber);
      });
    }
    // 在想事：不另外画点（右上角三个点看着像“无语”），眼睛往右上看就够了

    // 画：灭的灯是缓存好的底；亮的灯先整体晕开一层光，再一个个画成红绿蓝三根竖条
    g.globalCompositeOperation = 'source-over';
    g.drawImage(baseScreen(), 0, 0);
    const lit = [];
    for (const [k, c] of px) { if (c === OFF) continue; const [x, y] = k.split(',').map(Number); lit.push([x, y, typeof c === 'number' ? colors.levels[c] : c, typeof c === 'number' ? GLOW[c] : 1]); }
    if ('filter' in g) {
      glowLayer = glowLayer || offscreen();
      const l = glowLayer.getContext('2d');
      l.clearRect(0, 0, glowLayer.width, glowLayer.height);
      // 只有亮线和点缀色晕得开；眼白、阴影这些中暗的灯只晕一点，不然五官糊成一团
      for (const [x, y, color, glow] of lit) { l.globalAlpha = glow; l.fillStyle = color; l.fillRect(x * CELL, y * CELL, CELL, CELL); }
      l.globalAlpha = 1;
      g.globalCompositeOperation = 'lighter';
      g.filter = 'blur(' + CELL * 1.4 + 'px)'; g.globalAlpha = 0.75; g.drawImage(glowLayer, 0, 0);
      g.filter = 'blur(' + CELL * 0.4 + 'px)'; g.globalAlpha = 0.45; g.drawImage(glowLayer, 0, 0);
      g.filter = 'none'; g.globalAlpha = 1;
    }
    g.globalCompositeOperation = 'lighter';
    for (const [x, y, color] of lit) subpixels(g, x, y, color, 1, 0.25);
    g.globalCompositeOperation = 'source-over';
    // 真发生了什么：边框闪一下，同时几条横带错开几格（画面“故障”一下）
    if (flash && now < flash.until && !plain) {
      const left = (flash.until - now) / 600;
      if (!reduce.matches && left > 0.4) {
        for (let i = 0; i < 3; i++) {
          const y0 = Math.floor(Math.random() * H) * CELL, h = CELL * (2 + Math.floor(Math.random() * 5));
          const dx = (Math.random() < 0.5 ? -1 : 1) * CELL * (1 + Math.floor(Math.random() * 4));
          g.drawImage(canvas, 0, y0, canvas.width, h, dx, y0, canvas.width, h);
        }
      }
      g.globalAlpha = left;
      g.strokeStyle = flash.color;
      g.shadowColor = flash.color;
      g.shadowBlur = CELL * 1.5;
      g.lineWidth = 4;
      g.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
      g.shadowBlur = 0;
      g.globalAlpha = 1;
    }
    g.drawImage(screenOverlay(), 0, 0);
  }

  let last = 0;
  let onScreen = false;
  let stopped = false;
  const obs = new IntersectionObserver(([entry]) => { onScreen = entry.isIntersecting; });
  obs.observe(canvas);
  function tick(now) {
    if (stopped) return;
    requestAnimationFrame(tick);
    if (now - last < 50 || document.hidden || !onScreen) return; // 20 帧就够
    const dt = Math.min(0.2, (now - last) / 1000);
    last = now;
    const t = target(now);
    const k = reduce.matches ? 1 : 1 - Math.exp(-dt * 5);
    for (const key of Object.keys(t)) cur[key] += (t[key] - cur[key]) * (key === 'lookX' || key === 'lookY' ? Math.min(1, k * 2.5) : k);
    draw(now);
  }
  requestAnimationFrame(tick);

  function describe() {
    const list = Object.entries(data.emo).sort((a, b) => b[1] - a[1]);
    const top = list[0] && list[0][1] >= 0.3 ? list[0] : null;
    let word;
    if (data.asleep) word = '睡着了';
    else if (data.talking) word = '在说话';
    else if (top) word = top[0];
    else if (data.sleepy > 0.7) word = '困了';
    else word = data.mood > 0.25 ? '心情不错' : data.mood < -0.25 ? '有点低落' : '平静';
    const bits = [];
    if (top) bits.push(`${top[0]} ${top[1].toFixed(2)}`);
    bits.push(`心境 ${data.mood >= 0 ? '+' : ''}${data.mood.toFixed(2)}`);
    bits.push(`困意 ${data.sleepy.toFixed(2)}`);
    if (wordEl) wordEl.textContent = word;
    if (whyEl) whyEl.textContent = bits.join(' · ');
    canvas.title = `它的脸：${word}（${bits.join(' · ')}）`;
    canvas.setAttribute('aria-label', `它的表情：${word}`);
  }
  describe();

  return {
    setPsyche(p) {
      if (!p) return;
      data.emo = Object.fromEntries((p.emotions || []).map(({ name, value }) => [name, Number(value) || 0]));
      data.mood = Number(p.mood) || 0;
      if (p.body) { data.energy = p.body.energy ?? data.energy; data.sleepy = p.body.sleepiness ?? data.sleepy; }
      if (p.chem) data.chem = { ...data.chem, ...p.chem };
      describe();
    },
    setAsleep(v) { data.asleep = !!v; describe(); },
    setTalking(v) { data.talking = !!v; describe(); },
    setBusy(text) { data.busy = text || ''; },
    setListening(v) { data.listening = !!v; },
    /** 通话时铺满全屏：不要边上的特效（闪边框、故障、四角暗角） */
    setPlain(v) { plain = !!v; if (plain) flash = null; },
    /**
     * 把灯屏铺满 boxW×boxH（CSS 像素）的地方：灯的大小按“整张脸放得下、占高度约六成”来定，
     * 剩下的地方补上更多的灯（宽高都加），脸在正中。返回画布该显示的大小；不传就回到原来的 80×54。
     */
    fit(boxW, boxH) {
      let cols = FACE_W, rows = FACE_H, lamp = 0;
      if (boxW > 0 && boxH > 0) {
        lamp = Math.min(boxW * 0.88 / FACE_W, boxH * 0.58 / FACE_H);
        cols = Math.ceil(boxW / lamp); rows = Math.ceil(boxH / lamp);
        cols += (cols - FACE_W) % 2; rows += (rows - FACE_H) % 2; // 两边多出来的一样多
      }
      if (cols !== W || rows !== H) {
        W = cols; H = rows;
        OX = FACE_OX - (W - FACE_W) / 2 / R; OY = FACE_OY - (H - FACE_H) / 2 / R;
        canvas.width = W * CELL; canvas.height = H * CELL;
        base = null; overlay = null; plainOverlay = null; glowLayer = null;
        draw(performance.now());
      }
      return lamp ? { width: W * lamp, height: H * lamp } : null;
    },
    /** 马上做一个待机小动作（scan、tilt、blink2、curious、glance、happy、hum、sigh、yawn），调试和演示用 */
    play(kind, ms = 2600) { const now = performance.now(); idle = { kind, start: now, until: now + ms, dir: 1 }; },
    /** 真发生了什么时灯屏的边闪一下：recall 橘黄、error 红、wake 绿 */
    flash(kind) {
      if (!colors) readColors();
      flash = { color: kind === 'error' ? colors.red : kind === 'wake' ? colors.pass : colors.amber, until: performance.now() + 600 };
    },
    /** 停掉 rAF 循环和观察器（React 组件卸载时调，别让循环在组件没了之后还空转）。 */
    destroy() { stopped = true; if (obs) obs.disconnect(); },
  };
}

    const zh = {
      'type.status.label': '鲢汐 · 状态',
      'type.settings.label': '鲢汐 · 设置',
      'guide.status.title': '鲢汐状态',
      'guide.status.description': '实时看她的情绪与心境、身体、想要的、脑区、性格、自我，以及本子和画册',
      'guide.settings.title': '鲢汐设置',
      'guide.settings.description': '开关功能、改时段和预算、配画图和搜索、管密钥',

      'head.sub.status': 'STATE / 状态',
      'head.sub.settings': 'SETTINGS / 设置',
      'head.sub.assistant': 'ASSISTANT / 小助手',
      'head.sub.work': 'WORKSPACE / 工作',
      'head.online': '实时',
      'head.loading': '连接中',
      'head.offline': '没连上',
      'status.loading': '正在读取引擎状态…',
      'status.unavailable': '引擎未加载，面板暂时读不到状态。',
      'status.face.calm': '平静',
      'status.face.dominant': '现在是 {dim}（{value}）',
      'status.emotion.title': '情绪',
      'status.emotion.none': '此刻没有明显的情绪波动。',
      'status.clock.title': '身体时钟',
      'status.clock.phase.dawn': '清晨',
      'status.clock.phase.morning': '上午',
      'status.clock.phase.noon': '中午',
      'status.clock.phase.afternoon': '下午',
      'status.clock.phase.evening': '傍晚',
      'status.clock.phase.night': '深夜',
      'status.clock.tired': '困意',
      'status.clock.fatigue': '疲劳',
      'status.clock.gap': '距上次见面',
      'status.loop.title': '内循环',
      'status.loop.resting': '休息中',
      'status.loop.awake': '清醒',
      'status.loop.urge': '冲动',
      'status.loop.stage': '舞台排队',
      'status.loop.nextWake': '下次醒来',
      'status.memory.title': '记忆 & 治理',
      'status.memory.nodes': '记忆节点',
      'status.memory.review': '待裁决',
      'status.memory.audit': '审计记录',

      'status.emotion.mood': '心境',
      'status.emotion.blends': '混在一起的感受',
      'status.emotion.pent': '压着、没流露的',
      'status.emotion.rumination': '总忍不住想起「{text}」',
      'status.emotion.ruminationUnknown': '总忍不住想起一件难受的事',
      'status.clock.asleep': '睡着了',
      'status.clock.awakeNow': '醒着',
      'status.clock.sleepy': '该睡了',
      'status.clock.pressure': '困意',
      'status.clock.strain': '脑力疲劳',
      'status.clock.focus': '注意力',
      'status.clock.awakeFor': '醒了',
      'status.clock.debt': '欠觉（急债）',
      'status.clock.slow': '欠觉（慢债）',
      'status.clock.feel': '身体的感觉',
      'status.neuro.title': '神经化学',
      'status.neuro.da': '多巴胺',
      'status.neuro.ne': '去甲肾上腺素',
      'status.neuro.ach': '乙酰胆碱',
      'status.neuro.ht': '血清素',
      'status.neuro.cortisol': '皮质醇',
      'status.neuro.oxytocin': '催产素',
      'status.neuro.transmitters': '递质（快）',
      'status.neuro.hormones': '激素（慢）',
      'status.loop.desires': '想要的',
      'status.loop.desiresNone': '心里没有特别想要的事。',
      'status.loop.boredom': '无聊',
      'status.regions.title': '脑区',
      'status.regions.summary': '{nodes} 个神经元 · {tunnels} 条隧道',
      'status.regions.undeveloped': '还没长出来',
      'status.regions.innate': '天生',
      'status.regions.from': '从{from}旁边长出来',
      'status.regions.silent': '沉默的旧份 {n}',
      'status.regions.noStore': '不存内容，只打标记',
      'status.regions.hot': '最活跃的',
      'status.recall.title': '浮现',
      'status.recall.context': '当下情境 {n}',
      'status.recall.context.hint': '最近兴奋过的事；记下新事时会带着它',
      'status.recall.compete': '竞争压住 {n}',
      'status.recall.compete.hint': '同时被勾起的相似记忆里，最亮的压住其余的',
      'status.recall.correct': '纠正压住 {n}',
      'status.recall.correct.hint': '被指出弄错之后，补上的那件压住当时弄错的那件',
      'status.recall.tips': '话到嘴边 {n}',
      'status.recall.tips.hint': '有点印象却想不起来，过一阵会自己冒出来',
      'status.psyche.reframe': '换个角度想的本事',
      'status.regions.name.hippocampus': '海马',
      'status.regions.name.temporal': '颞叶',
      'status.regions.name.occipital': '腹侧视觉区',
      'status.regions.name.amygdala': '杏仁核',
      'status.regions.name.striatum': '纹状体',
      'status.regions.name.prefrontal': '前额叶',
      'status.regions.name.cingulate': '扣带回',
      'status.regions.name.medial': '内侧前额叶',
      'status.voice.title': '说话方式',
      'status.voice.closeness': '亲近度',
      'status.voice.turns': '听过几句',
      'status.voice.style': '用户说话的样子（量出来的是事实；往哪边靠由熟悉程度决定）：',
      'status.voice.avg': '量到的特征（0~1）',
      'status.voice.length': '平均句长',
      'status.voice.lengthValue': '{n} 字',
      'status.voice.mark.laugh': '笑',
      'status.voice.mark.emoji': '表情',
      'status.voice.mark.exclaim': '感叹号',
      'status.voice.mark.tilde': '波浪号',
      'status.voice.mark.ellipsis': '省略号',
      'status.voice.mark.particle': '语气词',
      'status.voice.mark.question': '提问',
      'status.voice.mark.polite': '客气',
      'status.voice.mark.swear': '粗口',
      'status.voice.mark.english': '中英混',
      'status.embed.title': '本地嵌入',
      'status.embed.ready': '已装 · {n} 条向量',
      'status.embed.cold': '装好了，还没用上',
      'status.embed.off': '关着',
      'status.embed.readyHint': '她按意思找记忆，不只看字面。向量是这次装上以后自己建的，第一次召回会慢一点。',
      'status.embed.coldHint': '模型还没加载：她第一次需要按意思找记忆时才会加载（大约 0.4 秒）。',
      'status.embed.offHint': '只用字面 + 关键词检索。想让她按意思找，在设置里把嵌入方式改回 local。',
      'status.embed.mode': '模式',
      'status.embed.mode.local': '本地 bge-small-zh',
      'status.embed.mode.cloud': '本地 bge-small-zh（cloud 也是这个）',
      'status.embed.mode.off': '不加载模型',
      'status.embed.floor': '门槛',
      'status.embed.broken': '加载失败：{why}',
      'status.model.title': '规则还是模型',
      'status.model.connected': '接上模型了',
      'status.model.rulesOnly': '只有规则',
      'status.model.connectedHint': '这些通路已经由模型来做；数字是实际用模型做了多少次。',
      'status.model.rulesOnlyHint': '现在全部走规则：没接模型时，联想 / 意思相近 / 复述 / 重评只有入口，重评不会写出新看法。',
      'status.model.judge': '感受判断',
      'status.model.related': '联想',
      'status.model.meaning': '意思相近',
      'status.model.retell': '复述',
      'status.model.reframe': '重评',
      'status.model.byRules': '规则（{n} 次）',
      'status.model.byModel': '模型（{n} 次）',
      'status.psyche.title': '性格',
      'status.psyche.note': '没有预设的性格轴：她是什么样的人，看她在乎什么、常怎么做。',
      'status.psyche.closeness': '和你',
      'status.psyche.cares': '在乎的事',
      'status.psyche.caresNone': '还没有特别在乎的事。',
      'status.psyche.good': '多半让她好受',
      'status.psyche.bad': '多半让她难受',
      'status.psyche.mixed': '好受难受都有过',
      'status.psyche.habits': '常用的做法',
      'status.psyche.habitsNone': '还没形成习惯。',
      'status.self.title': '我',
      'status.self.prompt': '她眼里的自己',
      'status.self.agency': '做得到什么',
      'status.self.agencyNone': '还没试过，不知道自己能影响什么。',
      'status.self.needs': '缺什么、满什么',
      'status.self.needsNone': '没有察觉到缺或满。',
      'status.self.need.contact': '和人说话',
      'status.self.need.novelty': '新东西',
      'status.self.need.understood': '被接住',
      'status.self.know': '知不知道',
      'status.self.knowLine': '觉得自己知道的时候，{right}/{n} 回是对的',
      'status.self.knowNone': '还没核对过。',
      'status.self.conflicts': '不对劲',
      'status.self.conflictsNone': '没有不对劲。',
      'status.self.novelty': '新奇感',

      'settings.loading': '正在读取配置…',
      'settings.unavailable': '引擎未加载，面板暂时读不到配置。',
      'settings.saved': '已保存。',
      'settings.features.title': '功能开关',
      'settings.features.engine': '引擎总开关',
      'settings.features.muse': '内循环（自主醒来）',
      'settings.features.speak': '主动说话',
      'settings.features.sleep': '睡眠整理',
      'settings.features.feel': '情绪感受',
      'settings.features.inject': '状态注入会话',
      'settings.features.evolution': '持续进化',
      'settings.features.evolution.hint': '高危：开启后她可以修改自己的代码',
      'settings.windows.title': '时段',
      'settings.windows.quiet': '免打扰',
      'settings.windows.speak': '可说话',
      'settings.windows.deepTidy': '深度整理时刻',
      'settings.budget.title': '预算',
      'settings.budget.dailyLimit': '每日调用上限',
      'settings.budget.writeGate': '写闸',
      'settings.governance.title': '治理',
      'settings.governance.review': '审批裁决',
      'settings.governance.audit': '审计链',
      'settings.governance.encryption': '加密',
      'type.assistant.label': '鲢汐 · 小助手',
      'guide.assistant.title': '鲢汐小助手',
      'guide.assistant.description': '替她盯自动化任务（定时 / 心跳 / 轮询）的执行者：独立账本、额度上限、交回门槛；它不能改她的记忆和情绪',
      'type.work.label': '鲢汐 · 工作',
      'guide.work.title': '鲢汐工作模式',
      'guide.work.description': '不参与情绪系统的编码工作区：写代码、让模型干活，不惊动她的情绪、记忆和性格',
      'topbar.awake': '醒着',
      'topbar.asleep': '睡着',
      'work.title': '工作模式',
      'work.hint': '这里是编码工作区，和她的情绪系统隔开：',
      'work.li1': '这里的对话和代码，不写进她的记忆，不改她的情绪，也不影响她的性格。',
      'work.li2': '适合写代码、整理资料、让模型干重活——她不跟着动情。',
      'work.li3': '等她「看一眼」的事、和她惦记的事，仍走她自己的通道。',
      'work.status.title': '工作状态',
      'work.status.placeholder': '工作通道待接入：这一块是界面和入口，实际「不参与情绪的模型通道」下一步接。',
      'work.switch.title': '总开关',
      'work.switch.label': '工作模式',
      'work.switch.hint': '开着：她在放假，DSH 的对话不进她的情绪、记忆、性格，她也不主动说话；关着：恢复普通，会动情。',
      'work.switch.on': '工作模式开着：她在放假，这些对话不惊动她。',
      'work.switch.off': '工作模式关着：恢复普通，她会听到、会动情。',
      'assistant.loading': '正在读取小助手…',
      'assistant.unavailable': '引擎未加载，面板暂时读不到小助手。',
      'assistant.missing': '这个引擎还没有小助手（旧版本）。',
      'assistant.title': '小助手',
      'assistant.note': '它不是另一个她，是替她跑腿的伴儿：跑自动化任务、自己记账，只把需要她本人的事交回；它的账和她的记忆、情绪、对话额度分开。',
      'assistant.state': '状态',
      'assistant.paused': '已暂停',
      'assistant.off': '总开关关着',
      'assistant.running': '在工作',
      'assistant.enabled': '启用小助手',
      'assistant.pausedSwitch': '暂停（东西留着，不丢）',
      'assistant.usage.title': '用量与账本',
      'assistant.usage.today': '今天跑了',
      'assistant.usage.month': '本月跑了',
      'assistant.usage.left': '今天还剩',
      'assistant.usage.spendToday': '今天花的',
      'assistant.usage.spendLeft': '今天还剩（花费）',
      'assistant.usage.unlimited': '不限',
      'assistant.usage.queue': '排队等额度',
      'assistant.usage.inStage': '通道里等着',
      'assistant.ledger.title': '最近的账',
      'assistant.ledger.none': '还没有记录。',
      'assistant.ledger.kind.task': '跑了',
      'assistant.ledger.kind.call': '问了模型',
      'assistant.ledger.kind.limit': '到上限',
      'assistant.ledger.kind.escalate': '交回',
      'assistant.ledger.kind.unknown': '不认识',
      'assistant.ledger.kind.control': '控制',
      'assistant.ledger.ok': '成',
      'assistant.ledger.fail': '没成',
      'assistant.lastError': '最近一次出错',
      'assistant.lastLimit': '最近一次到上限',
      'assistant.lastUnknown': '最近一次不认识的任务',
      'assistant.lastNotice': '她最近注意到的事',
      'assistant.limits.title': '额度上限',
      'assistant.limits.hint': '0 = 不限（显式选择，不是默认值）',
      'assistant.limits.taskPerDay': '每天任务数',
      'assistant.limits.taskPerMonth': '每月任务数',
      'assistant.limits.callPerTask': '单个任务里调模型次数',
      'assistant.limits.spendPerDay': '每天花费',
      'assistant.limits.spendPerMonth': '每月花费',
      'assistant.onLimit': '到上限后',
      'assistant.onLimit.reject': 'reject（拒绝并记账）',
      'assistant.onLimit.queue': 'queue（排队等额度）',
      'assistant.escalate.title': '交回门槛',
      'assistant.escalate.hint': '只有这些情况会打扰她；其余只记账',
      'assistant.escalate.decision': '要她拿主意',
      'assistant.escalate.failure': '没成（失败 / 抛错 / 超时）',
      'assistant.escalate.promise': '和她惦记的事有关',
      'assistant.escalate.unknown': '不认识的任务',
      'assistant.perms.title': '允许它做哪类事',
      'assistant.perms.hint': '只读默认开；跑脚本 / 发通知 / 调接口默认关——没开的那类不执行，会交回给她定',
      'assistant.perms.query': '查状态（只读）',
      'assistant.perms.notify': '发通知',
      'assistant.perms.script': '跑脚本',
      'assistant.perms.api': '调接口',
      'assistant.handlers.title': '认识的任务',
      'assistant.handlers.none': '（还没有登记任务）',
      'assistant.handlers.allowed': '允许',
      'assistant.handlers.notAllowed': '没开权限',
      'assistant.saved': '已保存。',
      'settings.secret.title': '密钥',
      'settings.secret.label': 'API 密钥',
      'settings.secret.configured': '已配置',
      'settings.secret.missing': '未配置',
      'settings.secret.masked': '当前值',
      'settings.secret.placeholder': '粘贴密钥',
      'settings.secret.submit': '保存',
      'settings.secret.saved': '密钥已保存。',
      'status.notebook.title': '本子',
      'status.notebook.none': '（还没写过）',
      'status.notebook.chars': '{n} 字',
      'status.paintings.title': '画册',
      'status.paintings.none': '（还没画过）',
      'status.paintings.noPreview': '图片数据在引擎里，面板暂不预览',
      'status.tools.title': '工具',
      'status.tools.image': '画图',
      'status.tools.search': '搜索',
      'status.tools.imageReady': '已就绪',
      'status.tools.imageOff': '开关关着',
      'status.tools.imageMissing': '没配好，默认不画',
      'status.tools.searchTavily': 'Tavily',
      'status.tools.searchFree': '免费（空结果）',

      'status.retention.title': '日志清理',
      'status.retention.on': '已开启',
      'status.retention.off': '已关闭',
      'status.retention.last': '上次清理',
      'status.retention.never': '还没跑过',
      'status.retention.ago': '{t}前',
      'status.retention.purged': '清掉 {n} 条',
      'status.retention.nothing': '没有可清的',
      'status.retention.size': '数据库',
      'status.retention.snapshots': '快照',
      'status.retention.keep': '保留 {d} 天',
      'status.retention.forever': '永不清理',
      'status.retention.kind.events': '事件流水',
      'status.retention.kind.evidence': '因果证据（已消化）',
      'status.retention.kind.review': '审核单（已裁决）',
      'status.retention.kind.audit': '审计链（压缩，不删）',
      'status.retention.kind.contextual': '情景记录（已沉淀）',

      'settings.retention.title': '日志清理',
      'settings.retention.enabled': '定期清理',
      'settings.retention.hint': '每天最多一次；只清已消化 / 已沉寂的，知识层、自我层不碰；审计链是压缩不是删除；天数填 0 = 这一类永不清理',
      'settings.retention.days': '{kind}（天）',

      'settings.image.title': '画图',
      'settings.image.enabled': '允许画图',
      'settings.image.hint': 'API 没配好就默认不画，不报错',
      'settings.image.provider': '服务',
      'settings.image.endpoint': 'API 地址',
      'settings.image.endpointPlaceholder': 'https://…/v1',
      'settings.image.model': '模型',
      'settings.image.key': '画图密钥',
      'settings.search.title': '搜索',
      'settings.search.hint': '没配密钥就降级免费（空结果），不报错；密钥独立，不跟主对话共用',
      'settings.search.provider': '服务',
      'settings.search.endpoint': 'API 地址（留空用默认）',
      'settings.search.key': '搜索密钥',
      'settings.model.title': '模型（读情绪的脑子）',
      'settings.model.enabled': '接上模型',
      'settings.model.hint': '接上后，反话、试探、言外之意由模型读；没接 / 连不上就退回规则版，不报错。密钥是下面的「主密钥」。',
      'settings.model.endpoint': 'API 地址（留空用默认）',
      'settings.model.endpointPlaceholder': 'https://…/v1',
      'settings.model.name': '模型名',
      'settings.model.namePlaceholder': '例如 claude-sonnet-5.5',
      'settings.model.pick': '从已配置的模型里选…',
      'settings.model.current': '当前：{model}',
      'settings.model.none': '（拉不到模型列表，可以手动填下面）',
      'settings.model.timeout': '超时（毫秒）',
      'settings.model.maxTokens': '单次最大输出（字）',
      'settings.model.temperature': '温度（0~2）',
      'settings.field.save': '保存',
      'settings.confirm.accept': '我确认',
      'settings.confirm.cancel': '取消',
      'settings.confirm.selfEvolutionEnabled.title': '开启持续进化？',
      'settings.confirm.selfEvolutionEnabled.body': '开启后她将获得自我修改代码的能力，改动受审批与审计约束，但风险实实在在。你确认要开吗？',
      'settings.confirm.reviewEnabled.title': '关闭审批裁决？',
      'settings.confirm.reviewEnabled.body': '关掉后，记忆写入不再经过复核，治理链会变弱。确认关闭？',
      'settings.confirm.auditEnabled.title': '关闭审计链？',
      'settings.confirm.auditEnabled.body': '关掉后，变更不再留下可验签的记录，出问题无法回溯。确认关闭？',
    }

    const en = {
      'type.status.label': 'Lianxi · Status',
      'type.settings.label': 'Lianxi · Settings',
      'guide.status.title': 'Lianxi status',
      'guide.status.description': 'Live view of her emotions and mood, body, wants, brain regions, character, self, notebook and paintings',
      'guide.settings.title': 'Lianxi settings',
      'guide.settings.description': 'Toggle features, set windows and budget, set up drawing and search, manage keys',

      'type.assistant.label': 'Lianxi · Assistant',
      'guide.assistant.title': 'Lianxi assistant',
      'guide.assistant.description': 'The runner that watches automation tasks (timers, heartbeats, polling) for her: its own ledger, quotas and escalation rules; it cannot touch her memory or emotions',
      'type.work.label': 'Lianxi · Work',
      'guide.work.title': 'Lianxi work mode',
      'guide.work.description': 'A coding workspace outside the emotion system: write code and run the model without touching her emotions, memory or personality',
      'topbar.awake': 'Awake',
      'topbar.asleep': 'Asleep',
      'work.title': 'Work mode',
      'work.hint': 'A coding workspace, walled off from her emotion system:',
      'work.li1': 'What happens here is not written into her memory, does not change her emotions, and does not shape her personality.',
      'work.li2': 'Good for writing code, digesting material, and heavy model work — she does not get pulled in.',
      'work.li3': 'Things that need her to "take a look" still go through her own channel.',
      'work.status.title': 'Work status',
      'work.status.placeholder': 'Work channel pending: this is the UI and entry; the actual model channel outside the emotion system is wired next.',
      'work.switch.title': 'Master switch',
      'work.switch.label': 'Work mode',
      'work.switch.hint': 'On: she is off duty, DSH chat does not enter her emotions, memory or personality, and she does not speak up. Off: back to normal, she reacts.',
      'work.switch.on': 'Work mode on: she is off duty, these chats do not reach her.',
      'work.switch.off': 'Work mode off: back to normal, she listens and reacts.',
      'assistant.loading': 'Reading assistant…',
      'assistant.unavailable': 'The engine is not loaded, so there is no assistant to show.',
      'assistant.missing': 'This engine has no assistant (older version).',
      'assistant.title': 'Assistant',
      'assistant.note': 'Not another her — a helper that runs errands for her: it executes automation tasks and keeps its own books, and only hands back what needs her. Its ledger is kept apart from her memory, emotions and chat budget.',
      'assistant.state': 'State',
      'assistant.paused': 'Paused',
      'assistant.off': 'Master switch off',
      'assistant.running': 'Working',
      'assistant.enabled': 'Enable assistant',
      'assistant.pausedSwitch': 'Pause (work is kept, not dropped)',
      'assistant.usage.title': 'Usage and ledger',
      'assistant.usage.today': 'Ran today',
      'assistant.usage.month': 'Ran this month',
      'assistant.usage.left': 'Left today',
      'assistant.usage.spendToday': 'Spent today',
      'assistant.usage.spendLeft': 'Left today (spend)',
      'assistant.usage.unlimited': 'unlimited',
      'assistant.usage.queue': 'Queued for quota',
      'assistant.usage.inStage': 'Waiting in lane',
      'assistant.ledger.title': 'Recent ledger',
      'assistant.ledger.none': 'No entries yet.',
      'assistant.ledger.kind.task': 'Ran',
      'assistant.ledger.kind.call': 'Asked model',
      'assistant.ledger.kind.limit': 'Hit limit',
      'assistant.ledger.kind.escalate': 'Handed back',
      'assistant.ledger.kind.unknown': 'Unknown',
      'assistant.ledger.kind.control': 'Control',
      'assistant.ledger.ok': 'ok',
      'assistant.ledger.fail': 'failed',
      'assistant.lastError': 'Last error',
      'assistant.lastLimit': 'Last limit hit',
      'assistant.lastUnknown': 'Last unknown task',
      'assistant.lastNotice': 'What she last noticed',
      'assistant.limits.title': 'Quotas',
      'assistant.limits.hint': '0 = unlimited (an explicit choice, not a default)',
      'assistant.limits.taskPerDay': 'Tasks per day',
      'assistant.limits.taskPerMonth': 'Tasks per month',
      'assistant.limits.callPerTask': 'Model calls per task',
      'assistant.limits.spendPerDay': 'Spend per day',
      'assistant.limits.spendPerMonth': 'Spend per month',
      'assistant.onLimit': 'When the quota is hit',
      'assistant.onLimit.reject': 'reject (and log it)',
      'assistant.onLimit.queue': 'queue (wait for quota)',
      'assistant.escalate.title': 'Escalation rules',
      'assistant.escalate.hint': 'Only these interrupt her; everything else is just logged',
      'assistant.escalate.decision': 'Needs her decision',
      'assistant.escalate.failure': 'Failed (error or timeout)',
      'assistant.escalate.promise': 'Relates to what she cares about',
      'assistant.escalate.unknown': 'Unknown tasks',
      'assistant.perms.title': 'What it may do',
      'assistant.perms.hint': 'Read-only is on by default; scripts / notifications / APIs are off — a denied task is not run and is handed back to her',
      'assistant.perms.query': 'Query status (read-only)',
      'assistant.perms.notify': 'Send notifications',
      'assistant.perms.script': 'Run scripts',
      'assistant.perms.api': 'Call APIs',
      'assistant.handlers.title': 'Known tasks',
      'assistant.handlers.none': '(no task registered)',
      'assistant.handlers.allowed': 'allowed',
      'assistant.handlers.notAllowed': 'no permission',
      'assistant.saved': 'Saved.',

      'head.sub.status': 'STATE / status',
      'head.sub.settings': 'SETTINGS / settings',
      'head.sub.assistant': 'ASSISTANT / assistant',
      'head.sub.work': 'WORKSPACE / work',
      'head.online': 'live',
      'head.loading': 'connecting',
      'head.offline': 'offline',
      'status.loading': 'Reading engine status…',
      'status.unavailable': 'The engine is not loaded, so there is no status to show.',
      'status.face.calm': 'Calm',
      'status.face.dominant': 'Now {dim} ({value})',
      'status.emotion.title': 'Emotion',
      'status.emotion.none': 'No notable emotional movement right now.',
      'status.clock.title': 'Body clock',
      'status.clock.phase.dawn': 'Dawn',
      'status.clock.phase.morning': 'Morning',
      'status.clock.phase.noon': 'Noon',
      'status.clock.phase.afternoon': 'Afternoon',
      'status.clock.phase.evening': 'Evening',
      'status.clock.phase.night': 'Night',
      'status.clock.tired': 'Sleepy',
      'status.clock.fatigue': 'Fatigue',
      'status.clock.gap': 'Since last meeting',
      'status.loop.title': 'Inner loop',
      'status.loop.resting': 'Resting',
      'status.loop.awake': 'Awake',
      'status.loop.urge': 'Urge',
      'status.loop.stage': 'Stage queue',
      'status.loop.nextWake': 'Next wake',
      'status.memory.title': 'Memory & governance',
      'status.memory.nodes': 'Nodes',
      'status.memory.review': 'Pending review',
      'status.memory.audit': 'Audit records',

      'status.emotion.mood': 'Mood',
      'status.emotion.blends': 'Mixed feelings',
      'status.emotion.pent': 'Held back',
      'status.emotion.rumination': 'Keeps coming back to "{text}"',
      'status.emotion.ruminationUnknown': 'Keeps coming back to something painful',
      'status.clock.asleep': 'Asleep',
      'status.clock.awakeNow': 'Awake',
      'status.clock.sleepy': 'Time to sleep',
      'status.clock.pressure': 'Sleepiness',
      'status.clock.strain': 'Mental strain',
      'status.clock.focus': 'Focus',
      'status.clock.awakeFor': 'Awake for',
      'status.clock.debt': 'Sleep debt (acute)',
      'status.clock.slow': 'Sleep debt (chronic)',
      'status.clock.feel': 'Body feels',
      'status.neuro.title': 'Neurochemistry',
      'status.neuro.da': 'Dopamine',
      'status.neuro.ne': 'Norepinephrine',
      'status.neuro.ach': 'Acetylcholine',
      'status.neuro.ht': 'Serotonin',
      'status.neuro.cortisol': 'Cortisol',
      'status.neuro.oxytocin': 'Oxytocin',
      'status.neuro.transmitters': 'Transmitters (fast)',
      'status.neuro.hormones': 'Hormones (slow)',
      'status.loop.desires': 'Wants',
      'status.loop.desiresNone': 'Nothing in particular on her mind.',
      'status.loop.boredom': 'Boredom',
      'status.regions.title': 'Brain regions',
      'status.regions.summary': '{nodes} neurons · {tunnels} tunnels',
      'status.regions.undeveloped': 'Not grown yet',
      'status.regions.innate': 'Innate',
      'status.regions.from': 'Grew next to {from}',
      'status.regions.silent': 'Silent old copies {n}',
      'status.regions.noStore': 'Holds no content, only marks',
      'status.regions.hot': 'Most active',
      'status.recall.title': 'Recall',
      'status.recall.context': 'Current context {n}',
      'status.recall.context.hint': 'Things lately excited; new memories are stamped with it',
      'status.recall.compete': 'Suppressed by competition {n}',
      'status.recall.compete.hint': 'Among similar memories evoked together, the brightest suppresses the rest',
      'status.recall.correct': 'Suppressed by correction {n}',
      'status.recall.correct.hint': 'After being corrected, the new one suppresses the mistaken one',
      'status.recall.tips': 'On the tip of the tongue {n}',
      'status.recall.tips.hint': 'A faint impression she cannot recall yet; it may pop up later',
      'status.psyche.reframe': 'Skill at seeing things differently',
      'status.regions.name.hippocampus': 'Hippocampus',
      'status.regions.name.temporal': 'Temporal lobe',
      'status.regions.name.occipital': 'Ventral visual area',
      'status.regions.name.amygdala': 'Amygdala',
      'status.regions.name.striatum': 'Striatum',
      'status.regions.name.prefrontal': 'Prefrontal cortex',
      'status.regions.name.cingulate': 'Cingulate cortex',
      'status.regions.name.medial': 'Medial prefrontal',
      'status.voice.title': 'How you talk',
      'status.voice.closeness': 'Closeness',
      'status.voice.turns': 'Messages heard',
      'status.voice.style': 'How the user talks (measured, not prescribed; closeness decides how far to lean):',
      'status.voice.avg': 'Measured traits (0–1)',
      'status.voice.length': 'Average length',
      'status.voice.lengthValue': '{n} chars',
      'status.voice.mark.laugh': 'laugh',
      'status.voice.mark.emoji': 'emoji',
      'status.voice.mark.exclaim': 'exclaim',
      'status.voice.mark.tilde': 'tilde',
      'status.voice.mark.ellipsis': 'ellipsis',
      'status.voice.mark.particle': 'particles',
      'status.voice.mark.question': 'questions',
      'status.voice.mark.polite': 'polite',
      'status.voice.mark.swear': 'swearing',
      'status.voice.mark.english': 'mixed English',
      'status.embed.title': 'Local embedding',
      'status.embed.ready': 'Installed · {n} vectors',
      'status.embed.cold': 'Installed, not used yet',
      'status.embed.off': 'Off',
      'status.embed.readyHint': 'She finds memories by meaning, not just literal words. Vectors were built on the fly; the first recall is a bit slower.',
      'status.embed.coldHint': 'The model is not loaded yet: it loads the first time she needs to recall by meaning (about 0.4s).',
      'status.embed.offHint': 'Literal + keyword search only. Set the embedding mode back to local to recall by meaning.',
      'status.embed.mode': 'Mode',
      'status.embed.mode.local': 'local bge-small-zh',
      'status.embed.mode.cloud': 'local bge-small-zh (cloud means the same)',
      'status.embed.mode.off': 'model not loaded',
      'status.embed.floor': 'Floor',
      'status.embed.broken': 'Failed to load: {why}',
      'status.model.title': 'Rules or model',
      'status.model.connected': 'Model connected',
      'status.model.rulesOnly': 'Rules only',
      'status.model.connectedHint': 'These paths are done by the model; the numbers are how many times it actually ran.',
      'status.model.rulesOnlyHint': 'Everything runs on rules right now: without a model, association / meaning / retell / reappraise only have an entry point, and reappraise will not write a new view.',
      'status.model.judge': 'Feelings',
      'status.model.related': 'Association',
      'status.model.meaning': 'Meaning',
      'status.model.retell': 'Retell',
      'status.model.reframe': 'Reappraise',
      'status.model.byRules': 'rules ({n})',
      'status.model.byModel': 'model ({n})',
      'status.psyche.title': 'Character',
      'status.psyche.note': 'No preset personality axes: who she is shows in what she cares about and how she tends to act.',
      'status.psyche.closeness': 'With you',
      'status.psyche.cares': 'Cares about',
      'status.psyche.caresNone': 'Nothing she cares about yet.',
      'status.psyche.good': 'Mostly feels good to her',
      'status.psyche.bad': 'Mostly feels bad to her',
      'status.psyche.mixed': 'Has felt both',
      'status.psyche.habits': 'Habits',
      'status.psyche.habitsNone': 'No habits formed yet.',
      'status.self.title': 'Self',
      'status.self.prompt': 'How she sees herself',
      'status.self.agency': 'What she can do',
      'status.self.agencyNone': 'Has not tried yet, so she does not know what she can affect.',
      'status.self.needs': 'What is lacking or too much',
      'status.self.needsNone': 'Nothing felt lacking or excessive.',
      'status.self.need.contact': 'Talking with people',
      'status.self.need.novelty': 'New things',
      'status.self.need.understood': 'Being understood',
      'status.self.know': 'Knowing what she knows',
      'status.self.knowLine': 'When she felt she knew, she was right {right}/{n} times',
      'status.self.knowNone': 'Not checked yet.',
      'status.self.conflicts': 'Something is off',
      'status.self.conflictsNone': 'Nothing is off.',
      'status.self.novelty': 'Novelty',

      'settings.loading': 'Reading configuration…',
      'settings.unavailable': 'The engine is not loaded, so there is no configuration to show.',
      'settings.saved': 'Saved.',
      'settings.features.title': 'Feature switches',
      'settings.features.engine': 'Engine master switch',
      'settings.features.muse': 'Inner loop (self-waking)',
      'settings.features.speak': 'Speak proactively',
      'settings.features.sleep': 'Sleep consolidation',
      'settings.features.feel': 'Feel emotions',
      'settings.features.inject': 'Inject state into sessions',
      'settings.features.evolution': 'Self evolution',
      'settings.features.evolution.hint': 'High risk: once on, she can edit her own code',
      'settings.windows.title': 'Time windows',
      'settings.windows.quiet': 'Quiet hours',
      'settings.windows.speak': 'Speaking hours',
      'settings.windows.deepTidy': 'Deep tidy hour',
      'settings.budget.title': 'Budget',
      'settings.budget.dailyLimit': 'Daily call limit',
      'settings.budget.writeGate': 'Write gate',
      'settings.governance.title': 'Governance',
      'settings.governance.review': 'Review & ruling',
      'settings.governance.audit': 'Audit chain',
      'settings.governance.encryption': 'Encryption',
      'settings.secret.title': 'Secret',
      'settings.secret.label': 'API key',
      'settings.secret.configured': 'Configured',
      'settings.secret.missing': 'Not configured',
      'settings.secret.masked': 'Current value',
      'settings.secret.placeholder': 'Paste the key',
      'settings.secret.submit': 'Save',
      'settings.secret.saved': 'Key saved.',
      'status.notebook.title': 'Notebook',
      'status.notebook.none': '(nothing written yet)',
      'status.notebook.chars': '{n} chars',
      'status.paintings.title': 'Paintings',
      'status.paintings.none': '(nothing painted yet)',
      'status.paintings.noPreview': 'The image data lives in the engine; no preview here',
      'status.tools.title': 'Tools',
      'status.tools.image': 'Drawing',
      'status.tools.search': 'Search',
      'status.tools.imageReady': 'Ready',
      'status.tools.imageOff': 'Switched off',
      'status.tools.imageMissing': 'Not set up, so it will not draw',
      'status.tools.searchTavily': 'Tavily',
      'status.tools.searchFree': 'Free (empty results)',

      'status.retention.title': 'Log cleanup',
      'status.retention.on': 'On',
      'status.retention.off': 'Off',
      'status.retention.last': 'Last cleanup',
      'status.retention.never': 'Never run',
      'status.retention.ago': '{t} ago',
      'status.retention.purged': 'Removed {n}',
      'status.retention.nothing': 'Nothing to clean',
      'status.retention.size': 'Database',
      'status.retention.snapshots': 'Snapshots',
      'status.retention.keep': 'Keep {d} days',
      'status.retention.forever': 'Never cleaned',
      'status.retention.kind.events': 'Event stream',
      'status.retention.kind.evidence': 'Cause evidence (digested)',
      'status.retention.kind.review': 'Review tickets (decided)',
      'status.retention.kind.audit': 'Audit chain (compacted, not deleted)',
      'status.retention.kind.contextual': 'Episodic records (consolidated)',

      'settings.retention.title': 'Log cleanup',
      'settings.retention.enabled': 'Periodic cleanup',
      'settings.retention.hint': 'At most once a day; only digested / silenced records; knowledge and self layers are never touched; the audit chain is compacted, not deleted; 0 days = never clean that kind',
      'settings.retention.days': '{kind} (days)',

      'settings.image.title': 'Drawing',
      'settings.image.enabled': 'Allow drawing',
      'settings.image.hint': 'Without a working API she simply does not draw, no errors',
      'settings.image.provider': 'Service',
      'settings.image.endpoint': 'API endpoint',
      'settings.image.endpointPlaceholder': 'https://…/v1',
      'settings.image.model': 'Model',
      'settings.image.key': 'Drawing key',
      'settings.search.title': 'Search',
      'settings.search.hint': 'Without a key it falls back to free (empty results), no errors; the key is separate from the main chat',
      'settings.search.provider': 'Service',
      'settings.search.endpoint': 'API endpoint (blank = default)',
      'settings.search.key': 'Search key',
      'settings.model.title': 'Model (the mind that reads feelings)',
      'settings.model.enabled': 'Connect the model',
      'settings.model.hint': 'When connected, sarcasm, probing and subtext are read by the model; if absent or unreachable it falls back to rules, no errors. Its key is the "main key" below.',
      'settings.model.endpoint': 'API endpoint (blank = default)',
      'settings.model.endpointPlaceholder': 'https://…/v1',
      'settings.model.name': 'Model name',
      'settings.model.namePlaceholder': 'e.g. claude-sonnet-5.5',
      'settings.model.pick': 'Pick from configured models…',
      'settings.model.current': 'Current: {model}',
      'settings.model.none': '(no model list; fill in below manually)',
      'settings.model.timeout': 'Timeout (ms)',
      'settings.model.maxTokens': 'Max output per call (tokens)',
      'settings.model.temperature': 'Temperature (0–2)',
      'settings.field.save': 'Save',
      'settings.confirm.accept': 'I understand',
      'settings.confirm.cancel': 'Cancel',
      'settings.confirm.selfEvolutionEnabled.title': 'Turn on self evolution?',
      'settings.confirm.selfEvolutionEnabled.body': 'Once on, she can modify her own code. Changes stay under review and audit, but the risk is real. Are you sure?',
      'settings.confirm.reviewEnabled.title': 'Turn off review & ruling?',
      'settings.confirm.reviewEnabled.body': 'Memory writes stop being checked by a reviewer, so the governance chain weakens. Turn it off?',
      'settings.confirm.auditEnabled.title': 'Turn off the audit chain?',
      'settings.confirm.auditEnabled.body': 'Changes leave no verifiable record, so mistakes cannot be traced back. Turn it off?',
    }

    // ---- 样式 ----
    // 不用 CSS module：没有构建期换类名这一步。
    // 类名统一 lx- 前缀，避免和宿主、别的插件撞名。
    const STYLE_ID = 'lianxi-panel-styles'
    const CSS = `
/* 鲢汐面板样式：照虚穹枢那套——黑底、细边框、琥珀红主色、白字；像素灯屏脸。
   不用 CSS module：没有构建期换类名这一步。类名统一 lx- 前缀，避免和宿主、别的插件撞名。 */
/* 像素灯屏脸的灯色（照虚穹枢 face.js 的四档 + 三种点缀色）。定义在 :root 上，face.js 从 documentElement 读。 */
:root{
  --face-bg:#050505; --face-off:#141414; --face-dim:#3c3c3c; --face-mid:#8e8e8e; --face-on:#f2f2f2;
  --face-hot:#ff5c8a; --face-warn:#ffc857; --face-ok:#5cffa3;
}
.lx-face-canvas{display:block;width:100%;height:auto;image-rendering:pixelated;border-radius:10px;background:var(--face-bg)}
.lx-face-box{display:flex;flex-direction:column;gap:8px}
.lx-main,.lx-page{
  --lx-bg:#f8f9f7; --lx-surface:#fff; --lx-ink:#252d29; --lx-muted:#7e8780; --lx-line:#e7ebe7;
  --lx-soft:#eff3ef; --lx-accent:#426a55; --lx-accent-soft:#edf3ee; --lx-danger:#a44c4c;
  --lx-warn:#a4762c; --lx-shadow:0 18px 65px #17221b12;
  --lx-scrim:#17221b66; --lx-thumb-shadow:0 1px 2px #0002;
}
.lx-page{
  display:flex;flex-direction:column;gap:18px;padding:20px 22px 40px;
  background:var(--lx-bg);color:var(--lx-ink);
  font-family:Inter,"Segoe UI","Microsoft YaHei",system-ui,sans-serif;
  font-size:13px;line-height:1.6;color-scheme:light;
  min-height:100%;box-sizing:border-box;
}
.lx-main{height:100%;overflow:auto;background:var(--lx-bg)}
.lx-main .lx-page{max-width:920px;margin:0 auto;padding:26px 28px 48px}

/* 顶部 */
.lx-page-head{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-bottom:14px;border-bottom:1px solid var(--lx-line)}
.lx-topbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;border:1px solid var(--lx-line);border-radius:10px;background:var(--lx-surface)}
.lx-topbar .lx-chip b{color:var(--lx-muted);font-weight:600;letter-spacing:.5px;font-family:ui-monospace,Consolas,monospace}
.lx-topbar .lx-chip{font-family:ui-monospace,Consolas,monospace}
.lx-dot{width:7px;height:7px;border-radius:50%;background:var(--lx-accent);box-shadow:0 0 6px var(--lx-accent)}
.lx-chip[data-state=asleep] .lx-dot{background:var(--lx-muted);box-shadow:none}
.lx-clock{margin-left:auto;font-family:ui-monospace,Consolas,monospace;font-size:13px;color:var(--lx-ink)}
/* 鲢汐外壳：虚穹枢那样的自包含排布（顶栏 + 编号左导航 + 主区） */
.lx-shell-root{height:100%;overflow:auto;background:var(--lx-bg)}
.lx-shell{display:flex;flex-direction:column;min-height:100%}
.lx-shell-top{display:flex;align-items:center;gap:16px;padding:12px 16px;border-bottom:1px solid var(--lx-line);background:var(--lx-surface);position:sticky;top:0;z-index:5}
.lx-shell-top .lx-topbar{border:0;background:transparent;padding:0;flex:1}
.lx-shell-brand{display:flex;align-items:baseline;gap:8px;font-size:16px;font-weight:600;white-space:nowrap;color:var(--lx-ink)}
.lx-shell-brand i{font-style:normal;color:var(--lx-muted);font-size:11px;letter-spacing:1px}
.lx-shell-body{display:flex;flex:1;min-height:0}
.lx-shell-nav{width:186px;flex:0 0 auto;display:flex;flex-direction:column;gap:2px;padding:14px 10px;border-right:1px solid var(--lx-line);background:var(--lx-surface)}
.lx-shell-nav-label{font-size:10px;letter-spacing:1px;color:var(--lx-muted);padding:0 8px 8px;text-transform:uppercase}
.lx-shell-nav-label span{color:var(--lx-ink);font-weight:600}
.lx-shell-nav-item{display:flex;align-items:baseline;gap:8px;padding:7px 9px;border:0;border-radius:6px;background:transparent;color:var(--lx-muted);cursor:pointer;text-align:left;font:inherit}
.lx-shell-nav-item:hover{background:var(--lx-soft);color:var(--lx-ink)}
.lx-shell-nav-item.lx-is-active{background:var(--lx-accent-soft);color:var(--lx-accent)}
.lx-shell-nav-item .lx-no{font-family:ui-monospace,Consolas,monospace;font-size:11px;opacity:.65}
.lx-shell-nav-item .lx-en{font-size:11px;letter-spacing:.6px;font-weight:600}
.lx-shell-nav-item small{font-size:11px;opacity:.85}
.lx-shell-main{flex:1;min-width:0;overflow:auto;background:var(--lx-bg)}
.lx-page-title{display:flex;align-items:baseline;gap:10px}
.lx-page-title h1{margin:0;font-size:20px;font-weight:600;letter-spacing:-.3px}
.lx-page-title small{color:var(--lx-muted);font-size:10px;letter-spacing:1.6px;text-transform:uppercase}
.lx-conn{display:flex;align-items:center;gap:7px;font-size:11px;color:var(--lx-muted)}
.lx-conn:before{content:"";width:6px;height:6px;border-radius:50%;background:var(--lx-muted)}
.lx-conn[data-lianxi-conn=online]:before{background:var(--lx-accent)}
.lx-conn[data-lianxi-conn=offline]:before{background:var(--lx-danger)}

/* 分区 = 一张卡片 */
.lx-section{display:flex;flex-direction:column;gap:10px;background:var(--lx-surface);border:1px solid var(--lx-line);border-radius:10px;padding:18px 20px}
.lx-section-title{margin:0;font-size:13px;font-weight:600;letter-spacing:.02em;color:var(--lx-ink)}
.lx-sub{margin:0;color:var(--lx-muted);font-size:11.5px;line-height:1.8}
.lx-prose{margin:0;font-size:12px;line-height:1.9;color:var(--lx-ink);white-space:pre-wrap;overflow-wrap:anywhere}
.lx-hint{color:var(--lx-muted);font-size:11px}
.lx-warn{color:var(--lx-warn);font-size:11.5px}

/* 数字卡 */
.lx-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(92px,1fr));gap:0;border:1px solid var(--lx-line);border-radius:9px;overflow:hidden;background:var(--lx-surface)}
.lx-card{display:flex;flex-direction:column;gap:6px;padding:14px 16px;border-right:1px solid var(--lx-line);min-width:0}
.lx-card:last-child{border-right:0}
.lx-card-value{font-size:24px;font-weight:400;letter-spacing:-.5px;line-height:1.1;color:var(--lx-ink)}
.lx-card-label{font-size:10px;color:var(--lx-muted)}

/* 一行状态 */
.lx-stat-line{display:flex;align-items:center;gap:8px;font-size:12px;padding:7px 0;border-bottom:1px solid var(--lx-line)}
.lx-stat-line:last-child{border-bottom:0}
.lx-stat-label{color:var(--lx-muted)}
.lx-stat-value{color:var(--lx-ink);overflow-wrap:anywhere}
.lx-stat-value:not(:last-child){margin-right:6px}

/* 列表项 */
.lx-list{display:flex;flex-direction:column;margin:0;padding:0;list-style:none}
.lx-item{display:flex;flex-direction:column;gap:6px;padding:11px 0;border-bottom:1px solid var(--lx-line)}
.lx-item:last-child{border-bottom:0}
.lx-item-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
.lx-item-text{font-size:12px;line-height:1.75;overflow-wrap:anywhere}
.lx-item-meta{flex:0 0 auto;color:var(--lx-muted);font-size:10px;font-variant-numeric:tabular-nums}
.lx-item-dim{opacity:.55}

/* 进度条 */
.lx-bars{display:flex;flex-direction:column;gap:7px;margin:0;padding:0;list-style:none}
.lx-bar-row{display:grid;grid-template-columns:76px 1fr 44px;align-items:center;gap:10px}
.lx-bar-label{font-size:11.5px;color:var(--lx-muted);overflow-wrap:anywhere}
.lx-bar-track{position:relative;display:block;height:5px;border-radius:3px;background:var(--lx-soft);overflow:hidden}
.lx-bar-fill{position:absolute;inset:0 auto 0 0;border-radius:3px;background:var(--lx-accent)}
.lx-bar-value{text-align:right;font-size:10.5px;color:var(--lx-muted);font-variant-numeric:tabular-nums}
.lx-meter{display:grid;grid-template-columns:76px 1fr 44px;align-items:center;gap:10px}
.lx-meter-label{font-size:11.5px;color:var(--lx-muted);overflow-wrap:anywhere}
.lx-bipolar{position:relative;display:block;height:5px;border-radius:3px;background:var(--lx-soft);overflow:hidden}
.lx-bipolar-fill{position:absolute;top:0;bottom:0}
.lx-face{display:flex;align-items:center;justify-content:center;width:76px;height:76px;border-radius:50%;margin:0 auto;background:var(--lx-soft);border:1px solid var(--lx-line)}
.lx-face-glyph{font-size:34px;line-height:1}
.lx-face-caption{text-align:center;color:var(--lx-muted);font-size:11.5px;margin-top:8px}

/* 标签 */
.lx-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}
.lx-chip{display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border:1px solid var(--lx-line);border-radius:4px;background:var(--lx-surface);font-size:10.5px;color:var(--lx-muted)}
.lx-chip-count{color:var(--lx-ink)}
.lx-badge{display:inline-flex;align-items:center;gap:5px;padding:3px 7px;border:1px solid var(--lx-line);border-radius:4px;font-size:10px;color:var(--lx-ink);background:var(--lx-surface)}

/* 提示块 */
.lx-notice{margin:0;padding:11px 14px;border-radius:7px;background:var(--lx-accent-soft);color:var(--lx-accent);font-size:11.5px;line-height:1.8;border:1px solid var(--lx-line)}
.lx-notice[data-lianxi-notice=error]{background:transparent;color:var(--lx-danger);border-color:var(--lx-danger)}
.lx-notice-detail{margin:0;color:var(--lx-muted);font-size:10.5px;line-height:1.8;overflow-wrap:anywhere}

/* 开关 / 行 */
.lx-row{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:10px 0;border-bottom:1px solid var(--lx-line)}
.lx-row:last-child{border-bottom:0}
.lx-row-label{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--lx-ink);min-width:0}
.lx-row-hint{color:var(--lx-muted);font-size:10.5px;line-height:1.7}
.lx-switch{position:relative;flex:0 0 auto;width:38px;height:21px;border-radius:11px;border:1px solid var(--lx-line);background:var(--lx-soft);padding:0;cursor:pointer;transition:background .15s ease}
.lx-switch[aria-checked=true]{background:var(--lx-accent);border-color:var(--lx-accent)}
.lx-switch[data-lianxi-switch=danger][aria-checked=true]{background:var(--lx-danger);border-color:var(--lx-danger)}
.lx-switch:disabled{opacity:.45;cursor:wait}
.lx-switch-thumb{position:absolute;top:2px;left:2px;width:15px;height:15px;border-radius:50%;background:var(--lx-surface);transition:transform .15s ease;box-shadow:var(--lx-thumb-shadow)}
.lx-switch[aria-checked=true] .lx-switch-thumb{transform:translateX(17px)}
.lx-time-value{font-size:12px;color:var(--lx-muted);font-variant-numeric:tabular-nums}

/* 输入 */
.lx-input,.lx-text,.lx-select,.lx-secret-input{border:1px solid var(--lx-line);background:var(--lx-surface);color:var(--lx-ink);border-radius:6px;padding:7px 10px;font:inherit;font-size:12px;outline:none}
.lx-input{width:96px;text-align:right}
.lx-text{flex:1 1 auto;min-width:0;max-width:190px}
.lx-secret-input{flex:1 1 auto;min-width:0}
.lx-input:focus,.lx-text:focus,.lx-select:focus,.lx-secret-input:focus{border-color:var(--lx-accent)}
.lx-masked{font-family:Consolas,monospace;font-size:11px;color:var(--lx-muted)}
.lx-button{border:1px solid var(--lx-line);background:var(--lx-surface);color:var(--lx-ink);border-radius:6px;padding:7px 13px;font:inherit;font-size:11.5px;cursor:pointer;white-space:nowrap}
.lx-button:hover{border-color:var(--lx-accent)}
.lx-button:disabled{opacity:.5;cursor:wait}
.lx-button-danger{color:var(--lx-danger);border-color:var(--lx-danger)}

/* 折叠 */
.lx-fold{display:block;background:var(--lx-surface);border:1px solid var(--lx-line);border-radius:10px;padding:0}
.lx-fold>.lx-section-title{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px;margin:0;cursor:pointer;list-style:none}
.lx-fold>.lx-section-title::-webkit-details-marker{display:none}
.lx-fold-body{display:flex;flex-direction:column;gap:10px;padding:0 20px 18px}
.lx-fold[open]>.lx-section-title{border-bottom:1px solid var(--lx-line)}

/* 画册 */
.lx-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(72px,1fr));gap:8px;margin:0;padding:0;list-style:none}
.lx-thumb{display:block;width:100%;aspect-ratio:1;border-radius:7px;object-fit:cover;background:var(--lx-soft);border:1px solid var(--lx-line)}
.lx-thumb-empty{display:flex;align-items:center;justify-content:center;aspect-ratio:1;border-radius:7px;font-size:20px;background:var(--lx-soft);color:var(--lx-muted);border:1px solid var(--lx-line)}
.lx-voice-style{margin:2px 0 6px;font-size:12px;color:var(--lx-ink);opacity:.85}

/* 对话框 */
.lx-dialog-backdrop{position:fixed;inset:0;background:var(--lx-scrim);backdrop-filter:blur(3px);display:flex;align-items:center;justify-content:center;z-index:40;padding:20px}
.lx-dialog{background:var(--lx-surface);border:1px solid var(--lx-line);border-radius:12px;box-shadow:var(--lx-shadow);padding:24px;width:min(460px,92vw);display:flex;flex-direction:column;gap:12px}
.lx-dialog-title{margin:0;font-size:15px;font-weight:600}
.lx-dialog-body{margin:0;color:var(--lx-muted);font-size:12px;line-height:1.9}
.lx-dialog-actions{display:flex;justify-content:flex-end;gap:10px;margin-top:6px}
`

    function injectStyles() {
      if (typeof document === 'undefined') return
      if (document.querySelector('style[data-plugin-css="' + STYLE_ID + '"]') !== null) return
      const tag = document.createElement('style')
      tag.dataset.pluginCss = STYLE_ID
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    // ---- 情绪映射 ----
    // 13 维情绪（中文键）的表情和主色 token。
    const EMOTION_META = {
      喜: { face: '😊', token: 'state-success-primary' },
      怒: { face: '😠', token: 'state-error-primary' },
      忧: { face: '😟', token: 'state-warn-primary' },
      思: { face: '🤔', token: 'label-secondary' },
      悲: { face: '😢', token: 'state-error-primary' },
      恐: { face: '😨', token: 'state-error-primary' },
      惊: { face: '😲', token: 'state-warn-primary' },
      羞愧: { face: '😳', token: 'state-warn-primary' },
      内疚: { face: '😔', token: 'state-warn-primary' },
      自豪: { face: '😌', token: 'state-success-primary' },
      感激: { face: '🥰', token: 'state-success-primary' },
      孤单: { face: '🥺', token: 'label-secondary' },
      无聊: { face: '😶', token: 'label-secondary' },
    }

    function activeEmotions(dims) {
      if (dims === null || dims === undefined || typeof dims !== 'object') return []
      return Object.keys(dims)
        .filter((dim) => typeof dims[dim] === 'number' && dims[dim] > 0 && dim in EMOTION_META)
        .map((dim) => ({ dim, value: dims[dim], meta: EMOTION_META[dim] }))
        .sort((a, b) => b.value - a.value)
    }

    function dominantEmotion(dims) {
      const active = activeEmotions(dims)
      return active.length === 0 ? null : active[0]
    }

    /** 引擎 status → 脸（face.js）要的那份「心理状态」。只读映射，不改引擎。 */
    function facePsyche(status) {
      const emo = (status && status.emotion && status.emotion.dims) || {}
      const chem = (status && status.neurochem && status.neurochem.levels) || {}
      const clock = (status && status.clock) || {}
      return {
        emotions: Object.entries(emo).map(([name, value]) => ({ name, value: Number(value) || 0 })),
        mood: Number(status?.emotion?.mood) || 0,
        body: {
          // 鲢汐没有直接的「精力 0~1」字段：用专注度 focus 近似（1 = 有精神，影响眼皮耷不耷）
          energy: Number(clock.focus ?? 1) || 1,
          sleepiness: Number(clock.sleepiness) || 0,
        },
        chem: { da: chem.da ?? 0.5, ne: chem.ne ?? 0.5, ach: chem.ach ?? 0.5, ht: chem.ht ?? 0.5 },
      }
    }

    /** 脸：虚穹枢的像素灯屏（canvas），情绪/心境/困意/递质从真实状态来。 */
    function FacePanel({ status, top, t }) {
      const canvasRef = useRef(null)
      const faceRef = useRef(null)

      useEffect(() => {
        const canvas = canvasRef.current
        if (!canvas) return
        const face = createFace(canvas, null, null)
        faceRef.current = face
        return () => { if (faceRef.current) { faceRef.current.destroy(); faceRef.current = null } }
      }, [])

      useEffect(() => {
        const face = faceRef.current
        if (!face || !status) return
        face.setPsyche(facePsyche(status))
        face.setAsleep(!!status.clock?.asleep)
        // 鲢汐没有实时「正在说话」字段；嘴的开合随情绪/心境走，不靠 talking
        face.setTalking(false)
        face.setBusy(status.stage?.current ? 'busy' : '')
      }, [status])

      return h('div', { className: 'lx-face-box' },
        h('canvas', { ref: canvasRef, className: 'lx-face-canvas', 'aria-label': '它的脸' }),
        h('div', { className: 'lx-face-caption' },
          top === null
            ? t('status.face.calm')
            : t('status.face.dominant', { dim: top.dim, value: top.value.toFixed(2) })),
      )
    }

    /** 顶栏：醒着/睡着、记忆、隧道、念头、时钟（照虚穹枢顶上的状态 chips）。每个页面顶部都放。 */
    function TopBar({ status, t }) {
      if (status === null || status === undefined) return null
      const clock = status.clock || {}
      const loop = status.loop || {}
      const tunnel = status.tunnel || {}
      const asleep = clock.asleep === true
      const memory = Number(status.memory) || 0
      const nodes = Array.isArray(tunnel.nodes) ? tunnel.nodes.length : 0
      const thoughts = Array.isArray(loop.desires) ? loop.desires.length : 0
      return h('div', { className: 'lx-topbar' },
        h('span', { className: 'lx-chip', 'data-state': asleep ? 'asleep' : 'awake' },
          h('span', { className: 'lx-dot' }), asleep ? t('topbar.asleep') : t('topbar.awake')),
        h('span', { className: 'lx-chip' }, h('b', null, 'MEM'), ' ', memory),
        h('span', { className: 'lx-chip' }, h('b', null, 'TUNNEL'), ' ', nodes),
        h('span', { className: 'lx-chip' }, h('b', null, 'THOUGHT'), ' ', thoughts),
        h('span', { className: 'lx-clock' }, formatHour(clock.hour)),
      )
    }

    /** 鲢汐外壳：虚穹枢那样的自包含排布——顶栏 + 编号左导航 + 主区，模块切换走 React 状态，不靠宿主侧栏。 */
    function LianxiShell({ t }) {
      const [view, setView] = useState('status')
      const [snapshot, setSnapshot] = useState(null)
      useEffect(() => statusHub.subscribe((s) => { setSnapshot(s) }, () => {}), [])

      const VIEWS = [
        { id: 'work', en: 'WORK', zh: t('type.work.label'), body: WorkBody },
        { id: 'status', en: 'STATE', zh: t('type.status.label'), body: StatusBody },
        { id: 'assistant', en: 'ASSISTANT', zh: t('type.assistant.label'), body: AssistantBody },
        { id: 'settings', en: 'SETTINGS', zh: t('type.settings.label'), body: SettingsBody },
      ]
      const current = VIEWS.find((v) => v.id === view) || VIEWS[0]

      return h('div', { className: 'lx-shell' },
        h('header', { className: 'lx-shell-top' },
          h('div', { className: 'lx-shell-brand' }, h('b', null, '鲢汐'), h('i', null, '/ LIANXI')),
          h(TopBar, { status: snapshot, t }),
        ),
        h('div', { className: 'lx-shell-body' },
          h('nav', { className: 'lx-shell-nav' },
            h('div', { className: 'lx-shell-nav-label' }, 'MODULES', h('span', null, '// 模块')),
            VIEWS.map((v, i) => h('button', {
              key: v.id,
              type: 'button',
              className: 'lx-shell-nav-item' + (view === v.id ? ' lx-is-active' : ''),
              'aria-pressed': view === v.id,
              onClick: () => setView(v.id),
            },
            h('span', { className: 'lx-no' }, String(i + 1).padStart(2, '0')),
            h('span', { className: 'lx-en' }, v.en),
            h('small', null, v.zh))),
          ),
          h('main', { className: 'lx-shell-main' }, h(current.body, { t })),
        ),
      )
    }

    /** 工作模式：不参与情绪系统的编码工作区。这里写代码、让模型干活，不惊动她的情绪、记忆、性格。 */
    function WorkBody({ t }) {
      const [snapshot, setSnapshot] = useState(null)
      const [error, setError] = useState(null)
      const [pending, setPending] = useState(false)
      useEffect(() => statusHub.subscribe((s) => { setSnapshot(s); setError(null) }, (m) => setError(m)), [])

      const workOn = snapshot?.config?.workModeEnabled === true
      const toggle = async (next) => {
        setPending(true)
        const r = await postJson('/config', { patch: { workModeEnabled: next } })
        setPending(false)
        // 立刻反映到页面上（不等下一帧推送）
        if (r.ok === true && r.config) setSnapshot((prev) => (prev === null ? prev : { ...prev, config: r.config }))
      }

      if (snapshot === null) {
        return h('div', { className: 'lx-page', 'data-lianxi-status': 'loading' },
          h(PageHead, { t, part: 'work', conn: error === null ? 'loading' : 'offline' }),
          h('p', { className: 'lx-notice' }, error === null ? t('status.loading') : t('status.unavailable')))
      }

      return h('div', { className: 'lx-page', 'data-lianxi-status': 'ready' },
        h(PageHead, { t, part: 'work', conn: 'online' }),
        h(TopBar, { status: snapshot, t }),
        h('section', { className: 'lx-section' },
          h('h3', { className: 'lx-section-title' }, t('work.title')),
          h('p', { className: 'lx-sub' }, t('work.hint')),
          h('ul', { className: 'lx-list' },
            [t('work.li1'), t('work.li2'), t('work.li3')].map((text) => h('li', { className: 'lx-row', key: text }, text)),
          ),
        ),
        h('section', { className: 'lx-section' },
          h('h3', { className: 'lx-section-title' }, t('work.switch.title')),
          h(SwitchRow, {
            label: t('work.switch.label'),
            hint: t('work.switch.hint'),
            checked: workOn,
            disabled: pending,
            onChange: toggle,
          }),
        ),
        h('section', { className: 'lx-section' },
          h('h3', { className: 'lx-section-title' }, t('work.status.title')),
          h('p', { className: 'lx-notice', 'data-lianxi-notice': workOn ? 'ok' : 'info' },
            workOn ? t('work.switch.on') : t('work.switch.off')),
        ),
      )
    }

    function dayPhase(hour) {
      if (hour >= 5 && hour < 8) return 'dawn'
      if (hour >= 8 && hour < 12) return 'morning'
      if (hour >= 12 && hour < 14) return 'noon'
      if (hour >= 14 && hour < 18) return 'afternoon'
      if (hour >= 18 && hour < 23) return 'evening'
      return 'night'
    }

    function formatDuration(seconds) {
      if (!Number.isFinite(seconds)) return '—'
      if (seconds < 60) return Math.round(seconds) + ' 秒'
      if (seconds < 3600) return Math.round(seconds / 60) + ' 分钟'
      return (seconds / 3600).toFixed(1) + ' 小时'
    }

    /** 0~24 带分钟的小数小时 → HH:MM。（引擎的时钟带分钟，不能再当整数小时拼 ':00'。） */
    function formatHour(value) {
      const hour = Number(value)
      if (!Number.isFinite(hour)) return '—'
      const total = Math.floor(((hour % 24) + 24) % 24 * 60)
      return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0')
    }

    function formatBytes(value) {
      const n = Number(value)
      if (!Number.isFinite(n) || n < 0) return '—'
      if (n < 1024) return n + ' B'
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB'
      return (n / 1024 / 1024).toFixed(1) + ' MB'
    }

    const RETENTION_KINDS = ['events', 'evidence', 'review', 'audit', 'contextual']
    const RETENTION_DEFAULT_DAYS = { events: 30, evidence: 30, review: 90, audit: 180, contextual: 90 }

    /** 画册缩略图只认 http(s) 链接，挡掉 javascript: / data: / file: 之类。 */
    function safeImageUrl(value) {
      return typeof value === 'string' && /^https?:\/\/[^\s]+$/i.test(value) ? value : null
    }

    function clamp01(value) {
      return Math.min(1, Math.max(0, Number(value) || 0))
    }

    function formatClockTime(value) {
      return typeof value === 'string' && /^\d{1,2}:\d{2}$/.test(value) ? value : '—'
    }

    // ---- 引擎接口 ----
    const API_BASE = '/api/lianxi'

    async function getJson(path) {
      try {
        const response = await fetch(API_BASE + path, { method: 'GET' })
        return await response.json()
      } catch (cause) {
        return { ok: false, reason: 'network', message: String(cause) }
      }
    }

    async function postJson(path, body) {
      try {
        const response = await fetch(API_BASE + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        })
        return await response.json()
      } catch (cause) {
        return { ok: false, reason: 'network', message: String(cause) }
      }
    }

    // ---- 实时订阅 ----
    // 首选 SSE：数据一变就推，不变就不推。
    // SSE 不可用（EventSource 不存在、连接断了、宿主没开这条路由）时，
    // 自动退回轮询，面板不会变成死图。

    /** 轮询兜底周期（毫秒）。只在 SSE 用不了时生效。 */
    const POLL_INTERVAL_MS = 2000

    /** SSE 端点。 */
    const EVENTS_URL = API_BASE + '/events'

    /**
     * 订阅引擎状态的实时变化。
     *
     * @param {(status: any) => void} onStatus - 状态变化回调。
     * @param {(message: string) => void} onError - 出错回调。
     * @returns {() => void} 取消订阅。
     */
    function subscribeStatus(onStatus, onError) {
      let disposed = false
      /** @type {EventSource | null} */
      let source = null
      /** @type {ReturnType<typeof setInterval> | null} */
      let timer = null

      /** 退回轮询。 */
      const startPolling = () => {
        if (disposed || timer !== null) return
        const tick = async () => {
          if (disposed) return
          const result = await getJson('/status')
          if (disposed) return
          if (result.ok === true && result.status !== undefined) {
            onStatus(result.status)
          } else {
            onError(result.message || result.reason || 'unknown')
          }
        }
        tick()
        timer = setInterval(tick, POLL_INTERVAL_MS)
      }

      /** 停掉轮询。 */
      const stopPolling = () => {
        if (timer !== null) {
          clearInterval(timer)
          timer = null
        }
      }

      // 没有 EventSource（老浏览器 / 非浏览器环境）：直接轮询。
      if (typeof EventSource === 'undefined') {
        startPolling()
        return () => {
          disposed = true
          stopPolling()
        }
      }

      try {
        source = new EventSource(EVENTS_URL)
      } catch (cause) {
        onError(String(cause))
        startPolling()
        return () => {
          disposed = true
          stopPolling()
        }
      }

      source.addEventListener('message', (event) => {
        if (disposed) return
        let frame
        try {
          frame = JSON.parse(event.data)
        } catch {
          return
        }
        if (frame !== null && typeof frame === 'object' && frame.type === 'status' && frame.status !== undefined) {
          // 推到了：把轮询兜底关掉，避免两条路同时刷。
          stopPolling()
          onStatus(frame.status)
        }
      })

      // 连接失败：EventSource 自己会重连，但如果是宿主压根没这条路由，
      // 它会一直重连不上。所以一失败就同时起轮询，保证面板还有数据。
      source.addEventListener('error', () => {
        if (disposed) return
        startPolling()
      })

      return () => {
        disposed = true
        stopPolling()
        if (source !== null) {
          source.close()
          source = null
        }
      }
    }

    /**
     * 共用的状态订阅：状态页和设置页同时开着，也只占一条 SSE 连接。
     * 浏览器对同源 HTTP/1.1 连接数有限（通常 6 条），一人一条会很快挤占别的请求；
     * 后来的订阅者立刻拿到最近一帧，不用等下一次变化。最后一个退订时才关连接。
     */
    const statusHub = (() => {
      const listeners = new Set()
      let stop = null
      let last = null
      let lastError = null
      return {
        subscribe(onStatus, onError) {
          const listener = { onStatus, onError }
          listeners.add(listener)
          if (last !== null) onStatus(last)
          else if (lastError !== null) onError(lastError)
          if (stop === null) {
            stop = subscribeStatus(
              (status) => {
                last = status
                lastError = null
                for (const item of [...listeners]) item.onStatus(status)
              },
              (message) => {
                lastError = message
                for (const item of [...listeners]) item.onError(message)
              },
            )
          }
          return () => {
            listeners.delete(listener)
            if (listeners.size === 0 && stop !== null) {
              stop()
              stop = null
              last = null
              lastError = null
            }
          }
        },
      }
    })()

    function Meter({ label, value, token }) {
      const clamped = Math.min(1, Math.max(0, Number(value) || 0))
      return h('div', { className: 'lx-meter' },
        h('span', { className: 'lx-meter-label' }, label),
        h('span', { className: 'lx-bar-track' }, h('span', {
          className: 'lx-bar-fill',
          style: {
            width: Math.max(2, clamped * 100) + '%',
            background: 'var(--dsw-alias-' + token + ')',
          },
        })),
        h('span', { className: 'lx-bar-value' }, clamped.toFixed(2)),
      )
    }

    // ---- 小部件 ----

    /** 可折叠的区块：新增的区块（神经化学、脑区、性格、自我）用它，状态页不会长成一面墙。 */
    function Fold({ id, title, meta, open, children }) {
      return h('details', { className: 'lx-section lx-fold', open: open === true, 'data-lianxi-fold': id },
        h('summary', { className: 'lx-section-title' }, h('span', null, title), meta !== undefined && h('span', { className: 'lx-item-meta' }, meta)),
        h('div', { className: 'lx-fold-body' }, children),
      )
    }

    function Chip({ children, title, tone }) {
      return h('li', { className: 'lx-chip', title, style: tone === undefined ? undefined : { color: 'var(--dsw-alias-' + tone + ')' } }, children)
    }

    /** 有正有负的量（-1 ~ 1）：从中线往两边长。心境用它。 */
    function Bipolar({ label, value, text }) {
      const v = Math.min(1, Math.max(-1, Number(value) || 0))
      const width = Math.abs(v) * 50
      return h('div', { className: 'lx-meter', 'data-lianxi-bipolar': label },
        h('span', { className: 'lx-meter-label' }, label),
        h('span', { className: 'lx-bipolar' }, h('span', {
          className: 'lx-bipolar-fill',
          style: {
            left: (v >= 0 ? 50 : 50 - width) + '%',
            width: Math.max(1, width) + '%',
            background: 'var(--dsw-alias-' + (v >= 0 ? 'state-success-primary' : 'state-error-primary') + ')',
          },
        })),
        h('span', { className: 'lx-bar-value' }, text === undefined ? v.toFixed(2) : text),
      )
    }

    /** 一条带数值的小条：欲望、在乎、做得到。 */
    function Item({ text, meta, value, token, dim }) {
      return h('li', { className: 'lx-item' + (dim === true ? ' lx-item-dim' : '') },
        h('div', { className: 'lx-item-head' },
          h('span', { className: 'lx-item-text', title: text }, text),
          meta !== undefined && h('span', { className: 'lx-item-meta' }, meta)),
        value !== undefined && h('span', { className: 'lx-bar-track' }, h('span', {
          className: 'lx-bar-fill',
          style: { width: Math.max(2, clamp01(value) * 100) + '%', background: 'var(--dsw-alias-' + (token || 'brand-primary') + ')' },
        })),
      )
    }

    /** 三页共用的抬头：鲢汐 + 分区名 + 连接状态（照灵枢那套）。 */
    function PageHead({ t, part, conn }) {
      const label = conn === 'online' ? t('head.online') : conn === 'loading' ? t('head.loading') : t('head.offline')
      return h('div', { className: 'lx-page-head', 'data-lianxi-head': part },
        h('div', { className: 'lx-page-title' },
          h('h1', null, '鲢汐'),
          h('small', null, t('head.sub.' + part))),
        h('span', { className: 'lx-conn', 'data-lianxi-conn': conn }, label))
    }

    function StatusBody({ t }) {
      const [snapshot, setSnapshot] = useState(null)
      const [error, setError] = useState(null)

      useEffect(() => statusHub.subscribe(
        (status) => {
          setSnapshot(status)
          setError(null)
        },
        (message) => { setError(message) },
      ), [])

      if (snapshot === null) {
        return h('div', { className: 'lx-page', 'data-lianxi-status': 'loading' },
          h(PageHead, { t, part: 'status', conn: error === null ? 'loading' : 'offline' }),
          h('p', { className: 'lx-notice' },
            error === null ? t('status.loading') : t('status.unavailable')),
          error !== null && h('p', { className: 'lx-notice-detail' }, error),
        )
      }

      const emotion = snapshot.emotion || {}
      const clock = snapshot.clock || {}
      const loop = snapshot.loop || {}
      const stage = snapshot.stage || {}
      const neuro = snapshot.neurochem || {}
      const voice = snapshot.voice || {}
      const model = snapshot.model || {}
      const brain = snapshot.tunnel || {}
      const psyche = snapshot.psyche || {}
      const me = snapshot.self || {}
      const dims = emotion.dims || {}
      const active = activeEmotions(dims)
      const top = dominantEmotion(dims)
      const hour = clock.hour === undefined ? 0 : clock.hour
      const phase = dayPhase(hour)
      const resting = loop.resting === true
      const asleep = clock.asleep === true
      const blends = Array.isArray(emotion.blends) ? emotion.blends : []
      const pent = Object.entries(emotion.pent || {})
      const desires = Array.isArray(loop.desires) ? loop.desires : []
      const regions = Array.isArray(brain.regions) ? brain.regions : []
      const hot = Array.isArray(brain.hot) ? brain.hot : []
      const regionName = (r) => t('status.regions.name.' + r.key) || r.name
      const regionNameByKey = (key) => {
        const found = regions.find((r) => r.key === key)
        return found === undefined ? String(key) : regionName(found)
      }
      const ruminationNode = emotion.rumination ? hot.find((n) => n.id === emotion.rumination) : undefined
      const needs = Array.isArray(me.needs) ? me.needs : []
      const agency = Array.isArray(me.agency) ? me.agency : []
      const conflicts = Array.isArray(me.conflicts) ? me.conflicts : []
      const know = me.know || {}
      const cares = Array.isArray(psyche.cares) ? psyche.cares : []
      const habits = Array.isArray(psyche.habits) ? psyche.habits : []
      const pressure = Number(clock.pressure ?? clock.sleepiness) || 0
      const notebook = snapshot.notebook || null
      const paintings = snapshot.paintings || null
      const tools = snapshot.tools || null
      const embed = snapshot.embed || null
      const notes = notebook && Array.isArray(notebook.recent) ? notebook.recent : []
      const pictures = paintings && Array.isArray(paintings.recent) ? paintings.recent : []
      const retention = snapshot.retention || null
      const recallState = snapshot.recall || null

      return h('div', { className: 'lx-page', 'data-lianxi-status': 'ready' },
        h(PageHead, { t, part: 'status', conn: 'online' }),
        h(TopBar, { status: snapshot, t }),
        // 脸（虚穹枢的像素灯屏）
        h('section', { className: 'lx-section', 'data-lianxi-face': true },
          h(FacePanel, { status: snapshot, top, t })),

        // 情绪条 + 心境 / 混合 / 压着 / 反刍
        h('section', { className: 'lx-section', 'data-lianxi-emotions': true },
          h('h3', { className: 'lx-section-title' }, t('status.emotion.title')),
          active.length === 0
            ? h('p', { className: 'lx-notice' }, t('status.emotion.none'))
            : h('ul', { className: 'lx-bars' }, active.map((item) => h('li', {
              className: 'lx-bar-row',
              key: item.dim,
            },
              h('span', { className: 'lx-bar-label' }, item.dim),
              h('span', { className: 'lx-bar-track' }, h('span', {
                className: 'lx-bar-fill',
                style: {
                  width: Math.min(100, Math.max(2, item.value * 100)) + '%',
                  background: 'var(--dsw-alias-' + item.meta.token + ')',
                },
              })),
              h('span', { className: 'lx-bar-value' }, item.value.toFixed(2)),
            ))),
          emotion.mood !== undefined && h(Bipolar, {
            label: t('status.emotion.mood'),
            value: emotion.mood,
            text: emotion.moodText,
          }),
          blends.length > 0 && h('div', { 'data-lianxi-blends': true },
            h('p', { className: 'lx-sub' }, t('status.emotion.blends')),
            h('ul', { className: 'lx-chips' }, blends.map((b) => h(Chip, { key: b.name }, b.name)))),
          pent.length > 0 && h('div', { 'data-lianxi-pent': true },
            h('p', { className: 'lx-sub' }, t('status.emotion.pent')),
            h('ul', { className: 'lx-chips' }, pent.map(([name, value]) => h(Chip, { key: name, tone: 'state-warn-primary' },
              name, h('span', { className: 'lx-chip-count' }, Number(value).toFixed(2)))))),
          emotion.rumination && h('p', { className: 'lx-notice', 'data-lianxi-rumination': true },
            ruminationNode === undefined
              ? t('status.emotion.ruminationUnknown')
              : t('status.emotion.rumination', { text: ruminationNode.text })),
        ),

        // 身体时钟
        h('section', { className: 'lx-section', 'data-lianxi-clock': true },
          h('h3', { className: 'lx-section-title' }, t('status.clock.title')),
          h('div', { className: 'lx-stat-line' },
            h('span', { className: 'lx-stat-value' }, formatHour(hour)),
            h('span', { className: 'lx-stat-label' }, t('status.clock.phase.' + phase)),
            h('span', {
              className: 'lx-badge',
              'data-lianxi-sleep-state': asleep ? 'asleep' : 'awake',
              style: { background: 'var(--dsw-alias-state-' + (asleep ? 'idle' : 'success') + '-primary)' },
            }, asleep ? t('status.clock.asleep') : t('status.clock.awakeNow')),
            clock.tired === true && h('span', {
              className: 'lx-badge',
              'data-lianxi-tired': true,
              style: { background: 'var(--dsw-alias-state-warn-primary)' },
            }, t('status.clock.sleepy')),
          ),
          h(Meter, { label: t('status.clock.pressure'), value: pressure, token: 'state-warn-primary' }),
          h(Meter, { label: t('status.clock.strain'), value: clock.strain ?? clock.fatigue ?? 0, token: 'state-error-primary' }),
          clock.focus !== undefined && h(Meter, { label: t('status.clock.focus'), value: clock.focus, token: 'brand-primary' }),
          h('div', { className: 'lx-stat-line' },
            h('span', { className: 'lx-stat-label' }, t('status.clock.awakeFor')),
            h('span', { className: 'lx-stat-value' }, formatDuration((clock.awakeHours || 0) * 3600)),
          ),
          (clock.debtHours || 0) > 0 && h('div', { className: 'lx-stat-line', 'data-lianxi-debt': true },
            h('span', { className: 'lx-stat-label' }, t('status.clock.debt')),
            h('span', { className: 'lx-stat-value lx-warn' }, formatDuration((clock.debtHours || 0) * 3600))),
          (clock.slowHours || 0) > 0 && h('div', { className: 'lx-stat-line', 'data-lianxi-slow-debt': true },
            h('span', { className: 'lx-stat-label' }, t('status.clock.slow')),
            h('span', { className: 'lx-stat-value lx-warn' }, formatDuration((clock.slowHours || 0) * 3600))),
          h('div', { className: 'lx-stat-line' },
            h('span', { className: 'lx-stat-label' }, t('status.clock.gap')),
            h('span', { className: 'lx-stat-value' }, formatDuration((clock.gapHours || 0) * 3600)),
          ),
          psyche.coreAffect && h('div', { className: 'lx-stat-line', 'data-lianxi-core-affect': true },
            h('span', { className: 'lx-stat-label' }, t('status.clock.feel')),
            h('span', { className: 'lx-stat-value' }, psyche.coreAffect.text)),
        ),

        // 内循环 + 想要的 + 无聊
        h('section', { className: 'lx-section', 'data-lianxi-loop': true },
          h('h3', { className: 'lx-section-title' }, t('status.loop.title')),
          h('div', { className: 'lx-stat-line' },
            h('span', {
              className: 'lx-badge',
              'data-lianxi-loop-state': resting ? 'resting' : 'awake',
              style: {
                background: resting
                  ? 'var(--dsw-alias-state-idle-primary)'
                  : 'var(--dsw-alias-state-success-primary)',
              },
            }, resting ? t('status.loop.resting') : t('status.loop.awake')),
            h('span', { className: 'lx-stat-label' }, t('status.loop.stage')),
            h('span', { className: 'lx-stat-value' }, String(stage.pending || 0)),
          ),
          h(Meter, { label: t('status.loop.urge'), value: loop.urge || 0, token: 'brand-primary' }),
          loop.boredom && h(Meter, { label: t('status.loop.boredom'), value: loop.boredom.bored || 0, token: 'label-secondary' }),
          resting && loop.nextWake > 0 && h('div', { className: 'lx-stat-line' },
            h('span', { className: 'lx-stat-label' }, t('status.loop.nextWake')),
            h('span', { className: 'lx-stat-value' },
              formatDuration((loop.nextWake - Date.now()) / 1000)),
          ),
          h('div', { 'data-lianxi-desires': true },
            h('p', { className: 'lx-sub' }, t('status.loop.desires')),
            desires.length === 0
              ? h('p', { className: 'lx-notice' }, t('status.loop.desiresNone'))
              : h('ul', { className: 'lx-list' }, desires.map((d) => h(Item, {
                key: d.id,
                text: d.word + ' ' + d.text,
                meta: Number(d.strength).toFixed(2),
                value: d.strength,
                token: d.sign < 0 ? 'state-error-primary' : 'brand-primary',
              }))),
          ),
        ),

        // 记忆 & 治理
        h('section', { className: 'lx-section', 'data-lianxi-memory': true },
          h('h3', { className: 'lx-section-title' }, t('status.memory.title')),
          h('div', { className: 'lx-cards' },
            h('div', { className: 'lx-card', 'data-lianxi-card': 'memory' },
              h('span', { className: 'lx-card-value' }, String(snapshot.memory || 0)),
              h('span', { className: 'lx-card-label' }, t('status.memory.nodes'))),
            h('div', { className: 'lx-card', 'data-lianxi-card': 'review' },
              h('span', { className: 'lx-card-value' }, String(snapshot.reviewPending || 0)),
              h('span', { className: 'lx-card-label' }, t('status.memory.review'))),
            h('div', { className: 'lx-card', 'data-lianxi-card': 'audit' },
              h('span', { className: 'lx-card-value' }, String(snapshot.auditCount || 0)),
              h('span', { className: 'lx-card-label' }, t('status.memory.audit'))),
          ),
        ),

        // 脑区
        regions.length > 0 && h(Fold, {
          id: 'regions',
          title: t('status.regions.title'),
          meta: t('status.regions.summary', { nodes: brain.nodes || 0, tunnels: brain.tunnels || 0 }),
          open: true,
        },
          h('ul', { className: 'lx-list', 'data-lianxi-regions': true }, regions.map((r) => h(Item, {
            key: r.key,
            dim: !r.developed,
            text: regionName(r),
            meta: !r.developed
              ? t('status.regions.undeveloped')
              : !r.stores
                ? t('status.regions.noStore')
                : r.count + (r.silent > 0 ? ' · ' + t('status.regions.silent', { n: r.silent }) : ''),
            value: r.developed && r.stores ? r.vigor : undefined,
            token: 'brand-primary',
          }))),
          // 发育：大脑的形状是长出来的，不是画好的
          h('ul', { className: 'lx-chips', 'data-lianxi-development': true }, regions
            .filter((r) => r.developed)
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            .map((r) => h(Chip, {
              key: r.key,
              title: r.innate ? t('status.regions.innate') : t('status.regions.from', { from: regionNameByKey(r.from) }),
            }, (r.order + 1) + ' ' + regionName(r)))),
          // 浮现：当下情境、抑制连接（竞争/纠正）、话到嘴边
          recallState && h('ul', { className: 'lx-chips', 'data-lianxi-recall': true },
            h(Chip, { key: 'context', title: t('status.recall.context.hint') }, t('status.recall.context', { n: recallState.context || 0 })),
            h(Chip, { key: 'compete', title: t('status.recall.compete.hint') }, t('status.recall.compete', { n: recallState.compete || 0 })),
            h(Chip, { key: 'correct', title: t('status.recall.correct.hint') }, t('status.recall.correct', { n: recallState.correct || 0 })),
            h(Chip, { key: 'tips', title: t('status.recall.tips.hint') }, t('status.recall.tips', { n: recallState.tips || 0 }))),
          hot.length > 0 && h('div', { 'data-lianxi-hot': true },
            h('p', { className: 'lx-sub' }, t('status.regions.hot')),
            h('ul', { className: 'lx-list' }, hot.slice(0, 5).map((n) => h(Item, {
              key: n.id,
              text: n.text,
              meta: regionNameByKey(n.region),
              value: n.vigor,
              token: 'state-success-primary',
            })))),
        ),

        // 神经化学
        neuro.transmitters && h(Fold, { id: 'neuro', title: t('status.neuro.title') },
          h('p', { className: 'lx-sub' }, t('status.neuro.transmitters')),
          Object.entries(neuro.transmitters).map(([key, value]) => h(Meter, {
            key, label: t('status.neuro.' + key), value, token: 'brand-primary',
          })),
          neuro.hormones && h('p', { className: 'lx-sub' }, t('status.neuro.hormones')),
          neuro.hormones && Object.entries(neuro.hormones).map(([key, value]) => h(Meter, {
            key, label: t('status.neuro.' + key), value, token: 'state-warn-primary',
          })),
        ),

        // 性格：没有预设的轴，从在乎和习惯里长出来
        snapshot.psyche && h(Fold, {
          id: 'psyche',
          title: t('status.psyche.title'),
          meta: t('status.psyche.closeness') + ' ' + (psyche.closenessText || ''),
        },
          h('p', { className: 'lx-sub' }, t('status.psyche.note')),
          h('div', { 'data-lianxi-cares': true },
            h('p', { className: 'lx-sub' }, t('status.psyche.cares')),
            cares.length === 0
              ? h('p', { className: 'lx-notice' }, t('status.psyche.caresNone'))
              : h('ul', { className: 'lx-list' }, cares.map((c) => h(Item, {
                key: c.text,
                text: c.text,
                meta: c.valence > 0.3 ? t('status.psyche.good') : c.valence < -0.3 ? t('status.psyche.bad') : t('status.psyche.mixed'),
                value: c.weight,
                token: c.valence < -0.3 ? 'state-error-primary' : 'state-success-primary',
              })))),
          psyche.reframeSkill !== undefined && h(Meter, { label: t('status.psyche.reframe'), value: psyche.reframeSkill, token: 'state-success-primary' }),
          h('div', { 'data-lianxi-habits': true },
            h('p', { className: 'lx-sub' }, t('status.psyche.habits')),
            habits.length === 0
              ? h('p', { className: 'lx-notice' }, t('status.psyche.habitsNone'))
              : h('ul', { className: 'lx-chips' }, habits.map((x) => h(Chip, { key: x.tag },
                x.name, h('span', { className: 'lx-chip-count' }, '×' + x.times))))),
        ),

        // 自我：能动感 / 利害 / 知不知道 / 不对劲
        snapshot.self && h(Fold, { id: 'self', title: t('status.self.title'), meta: t('status.self.novelty') + ' ' + Number(me.novelty || 0).toFixed(2) },
          h('p', { className: 'lx-sub' }, t('status.self.prompt')),
          h('pre', { className: 'lx-prose', 'data-lianxi-self-prompt': true }, me.prompt || ''),
          h('div', { 'data-lianxi-agency': true },
            h('p', { className: 'lx-sub' }, t('status.self.agency')),
            agency.length === 0
              ? h('p', { className: 'lx-notice' }, t('status.self.agencyNone'))
              : h('ul', { className: 'lx-list' }, agency.slice(0, 4).map((a) => h(Item, {
                key: a.name, text: a.label, meta: a.hit + '/' + a.n, value: a.exp,
                token: a.exp >= 0.5 ? 'state-success-primary' : 'state-error-primary',
              })))),
          h('div', { 'data-lianxi-needs': true },
            h('p', { className: 'lx-sub' }, t('status.self.needs')),
            needs.filter((n) => n.felt).length === 0
              ? h('p', { className: 'lx-notice' }, t('status.self.needsNone'))
              : h('ul', { className: 'lx-list' }, needs.filter((n) => n.felt).map((n) => h(Item, {
                key: n.key, text: n.text || t('status.self.need.' + n.key), meta: n.level.toFixed(2) + ' / ' + n.set.toFixed(2),
                value: n.level, token: n.off < 0 ? 'state-warn-primary' : 'state-error-primary',
              })))),
          h('div', { 'data-lianxi-know': true },
            h('p', { className: 'lx-sub' }, t('status.self.know')),
            (know.n || 0) === 0
              ? h('p', { className: 'lx-notice' }, t('status.self.knowNone'))
              : h('p', { className: 'lx-notice' }, t('status.self.knowLine', { right: know.right, n: know.n }))),
          h('div', { 'data-lianxi-conflicts': true },
            h('p', { className: 'lx-sub' }, t('status.self.conflicts')),
            conflicts.length === 0
              ? h('p', { className: 'lx-notice' }, t('status.self.conflictsNone'))
              : h('ul', { className: 'lx-list' }, conflicts.slice(-4).reverse().map((c) => h(Item, {
                key: c.label, text: c.label.replace(/^不对劲：/, ''), meta: Number(c.pull).toFixed(2), value: c.pull, token: 'state-warn-primary',
              })))),
        ),

        // 本子：她自己写下来的（和记忆是两回事）
        notebook && h(Fold, { id: 'notebook', title: t('status.notebook.title'), meta: String(notebook.count || 0) },
          notes.length === 0
            ? h('p', { className: 'lx-notice', 'data-lianxi-notebook-empty': true }, t('status.notebook.none'))
            : h('ul', { className: 'lx-list', 'data-lianxi-notebook': true }, notes.map((n) => h('li', { className: 'lx-item', key: n.id },
              h('div', { className: 'lx-item-head' },
                h('span', { className: 'lx-item-text', title: n.title }, n.title),
                h('span', { className: 'lx-item-meta' }, t('status.notebook.chars', { n: n.chars }))),
              h('span', { className: 'lx-sub' }, n.preview)))),
        ),

        // 画册：她画的画
        paintings && h(Fold, { id: 'paintings', title: t('status.paintings.title'), meta: String(paintings.count || 0) },
          pictures.length === 0
            ? h('p', { className: 'lx-notice', 'data-lianxi-paintings-empty': true }, t('status.paintings.none'))
            : h('ul', { className: 'lx-grid', 'data-lianxi-paintings': true }, pictures.map((p) => {
              const src = safeImageUrl(p.url)
              return h('li', { key: p.id, title: p.prompt },
                src === null
                  ? h('span', { className: 'lx-thumb-empty', title: p.hasImage ? t('status.paintings.noPreview') : p.prompt, 'aria-label': p.prompt }, '🖼')
                  : h('img', { className: 'lx-thumb', src, alt: p.prompt, loading: 'lazy', referrerPolicy: 'no-referrer' }))
            })),
          tools && h('div', { 'data-lianxi-tools': true },
            h('p', { className: 'lx-sub' }, t('status.tools.title')),
            h('div', { className: 'lx-stat-line' },
              h('span', { className: 'lx-stat-label' }, t('status.tools.image')),
              h('span', { className: 'lx-stat-value', 'data-lianxi-tool-image': tools.image && tools.image.configured ? 'ready' : 'off' },
                !tools.image ? '—' : !tools.image.enabled ? t('status.tools.imageOff') : tools.image.configured ? t('status.tools.imageReady') : t('status.tools.imageMissing'))),
            h('div', { className: 'lx-stat-line' },
              h('span', { className: 'lx-stat-label' }, t('status.tools.search')),
              h('span', { className: 'lx-stat-value', 'data-lianxi-tool-search': tools.search && tools.search.configured ? 'ready' : 'free' },
                !tools.search ? '—' : tools.search.provider === 'tavily' && tools.search.configured ? t('status.tools.searchTavily') : t('status.tools.searchFree')))),
        ),

        // 说话方式（规格 2.2）：量出来的是事实，往哪边靠由熟悉程度决定
        snapshot.voice && h(Fold, {
          id: 'voice',
          title: t('status.voice.title'),
          meta: t('status.voice.closeness') + ' ' + Number(voice.closeness || 0).toFixed(2) + (voice.closenessText ? '（' + voice.closenessText + '）' : ''),
        },
          h('div', { className: 'lx-stat-line', 'data-lianxi-voice': true },
            h('span', { className: 'lx-stat-label' }, t('status.voice.turns')),
            h('span', { className: 'lx-stat-value' }, String(voice.turns || 0)),
          ),
          h('p', { className: 'lx-sub' }, t('status.voice.style')),
          h('p', { className: 'lx-voice-style', 'data-lianxi-voice-style': true }, String(voice.style || '—')),
          voice.avg && h('div', { 'data-lianxi-voice-avg': true },
            h('p', { className: 'lx-sub' }, t('status.voice.avg')),
            h('ul', { className: 'lx-chips' }, Object.entries(voice.avg)
              .filter(([k, v]) => k !== 'length' && Number(v) > 0.05)
              .sort((a, b) => Number(b[1]) - Number(a[1]))
              .map(([k, v]) => h(Chip, { key: k, title: t('status.voice.mark.' + k) || k }, (t('status.voice.mark.' + k) || k) + ' ' + Number(v).toFixed(2)))),
            h('div', { className: 'lx-stat-line' },
              h('span', { className: 'lx-stat-label' }, t('status.voice.length')),
              h('span', { className: 'lx-stat-value' }, t('status.voice.lengthValue', { n: Math.round(Number(voice.avg.length) || 0) })))),
        ),

        // 哪条通路在用规则、哪条在用模型（规格 2.5 / 2.6）：没接模型时一眼看得出来「只有入口」
        snapshot.model && h(Fold, {
          id: 'model',
          title: t('status.model.title'),
          meta: model.connected ? t('status.model.connected') : t('status.model.rulesOnly'),
        },
          h('p', { className: 'lx-sub' }, model.connected ? t('status.model.connectedHint') : t('status.model.rulesOnlyHint')),
          h('div', { className: 'lx-stat-line', 'data-lianxi-model-judge': true },
            h('span', { className: 'lx-stat-label' }, t('status.model.judge')),
            h('span', { className: 'lx-stat-value' }, model.judge > 0 ? t('status.model.byModel', { n: model.judge }) : t('status.model.byRules', { n: model.rules || 0 })),
          ),
          h('ul', { className: 'lx-list' }, [
            ['related', t('status.model.related')],
            ['meaning', t('status.model.meaning')],
            ['retell', t('status.model.retell')],
            ['reframe', t('status.model.reframe')],
          ].map(([k, label]) => h(Item, {
            key: k,
            text: label,
            meta: Number(model[k] || 0) > 0 ? t('status.model.byModel', { n: model[k] }) : t('status.model.byRules', { n: 0 }),
            token: Number(model[k] || 0) > 0 ? 'state-success-primary' : 'label-secondary',
            dim: !(Number(model[k] || 0) > 0),
          }))),
        ),

        // 本地嵌入（语义召回）：装没装、什么模式、门槛多少、建了多少条向量
        embed && h(Fold, {
          id: 'embed',
          title: t('status.embed.title'),
          meta: embed.mode === 'off'
            ? t('status.embed.off')
            : embed.ready
              ? t('status.embed.ready', { n: embed.vectors || 0 })
              : t('status.embed.cold'),
        },
          h('p', { className: 'lx-sub' }, embed.mode === 'off'
            ? t('status.embed.offHint')
            : embed.ready
              ? t('status.embed.readyHint')
              : t('status.embed.coldHint')),
          h('div', { className: 'lx-stat-line', 'data-lianxi-embed-mode': true },
            h('span', { className: 'lx-stat-label' }, t('status.embed.mode')),
            h('span', { className: 'lx-stat-value' }, t('status.embed.mode.' + (embed.mode || 'local')))),
          h('div', { className: 'lx-stat-line', 'data-lianxi-embed-floor': true },
            h('span', { className: 'lx-stat-label' }, t('status.embed.floor')),
            h('span', { className: 'lx-stat-value' }, embed.floor === undefined ? '—' : Number(embed.floor).toFixed(2))),
          embed.broken && h('p', { className: 'lx-sub', 'data-lianxi-embed-broken': true }, t('status.embed.broken', { why: String(embed.broken).slice(0, 160) })),
        ),

        // 日志清理：实时显示、主循环每秒写审计，长期会让库膨胀；这里看清理状况
        retention && h(Fold, {
          id: 'retention',
          title: t('status.retention.title'),
          meta: retention.enabled ? t('status.retention.on') : t('status.retention.off'),
        },
          h('div', { className: 'lx-stat-line', 'data-lianxi-retention-last': true },
            h('span', { className: 'lx-stat-label' }, t('status.retention.last')),
            h('span', { className: 'lx-stat-value' },
              !retention.last
                ? t('status.retention.never')
                : t('status.retention.ago', { t: formatDuration((Date.now() - retention.last.at) / 1000) })
                  + ' · ' + (retention.last.total > 0 ? t('status.retention.purged', { n: retention.last.total }) : t('status.retention.nothing')))),
          h('ul', { className: 'lx-list', 'data-lianxi-retention-kinds': true }, RETENTION_KINDS.map((kind) => {
            const days = retention.days ? retention.days[kind] : undefined
            return h('li', { className: 'lx-item', key: kind },
              h('div', { className: 'lx-item-head' },
                h('span', { className: 'lx-item-text' }, t('status.retention.kind.' + kind)),
                h('span', { className: 'lx-item-meta' }, String((retention.counts && retention.counts[kind]) ?? 0))),
              h('span', { className: 'lx-sub' }, days === 0 ? t('status.retention.forever') : t('status.retention.keep', { d: days })))
          })),
          h('div', { className: 'lx-stat-line', 'data-lianxi-retention-size': true },
            h('span', { className: 'lx-stat-label' }, t('status.retention.size')),
            h('span', { className: 'lx-stat-value' }, formatBytes(retention.bytes))),
          retention.snapshots && h('div', { className: 'lx-stat-line' },
            h('span', { className: 'lx-stat-label' }, t('status.retention.snapshots')),
            h('span', { className: 'lx-stat-value' }, retention.snapshots.count + ' · ' + formatBytes(retention.snapshots.bytes))),
        ),
      )
    }

    // ---- 面板二：设置 ----
    const GOVERNANCE_GUARDS = ['reviewEnabled', 'auditEnabled']
    const DANGER_GUARDS = ['selfEvolutionEnabled']

    function SwitchRow({ label, hint, checked, disabled, danger, onChange }) {
      return h('div', { className: 'lx-row', 'data-lianxi-row': 'switch' },
        h('span', { className: 'lx-row-label' },
          label,
          hint !== undefined && h('span', { className: 'lx-row-hint' }, hint),
        ),
        h('button', {
          type: 'button',
          role: 'switch',
          'aria-checked': checked,
          'aria-label': label,
          className: 'lx-switch',
          'data-lianxi-switch': danger === true ? 'danger' : 'normal',
          disabled: disabled === true,
          onClick: () => onChange(!checked),
        }, h('span', { className: 'lx-switch-thumb' })),
      )
    }

    function NumberRow({ label, value, min, max, disabled, onCommit, float = false, step = 1, nullable = false }) {
      const [draft, setDraft] = useState(value === undefined || value === null ? '' : String(value))
      useEffect(() => {
        setDraft(value === undefined || value === null ? '' : String(value))
      }, [value])

      const commit = useCallback(() => {
        const raw = draft.trim()
        if (raw === '') {
          // nullable：清空 = 显式设 null（如温度 = 不发）；否则回退原值
          if (nullable) { setDraft(''); onCommit(null); return }
          setDraft(value === undefined || value === null ? '' : String(value))
          return
        }
        const parsed = float ? Number.parseFloat(raw) : Number.parseInt(raw, 10)
        if (!Number.isFinite(parsed)) {
          setDraft(value === undefined || value === null ? '' : String(value))
          return
        }
        const clamped = Math.min(max, Math.max(min, parsed))
        setDraft(String(clamped))
        if (clamped !== value) onCommit(clamped)
      }, [draft, value, min, max, onCommit, float, nullable])

      return h('div', { className: 'lx-row', 'data-lianxi-row': 'number' },
        h('span', { className: 'lx-row-label' }, label),
        h('input', {
          type: 'number',
          className: 'lx-input',
          value: draft,
          min,
          max,
          step,
          disabled: disabled === true,
          'aria-label': label,
          onChange: (event) => setDraft(event.target.value),
          onBlur: commit,
          onKeyDown: (event) => {
            if (event.key === 'Enter') commit()
          },
        }),
      )
    }

    /** 模型选择器：拉取 DSH 已配置的模型，下拉选（和网页版模型选择器同源 /api/lianxi/models）。 */
    function ModelPicker({ t, pending, apply, currentModel }) {
      const [providers, setProviders] = useState(null)
      useEffect(() => {
        let alive = true
        getJson('/models').then((r) => { if (alive) setProviders(r.ok === true ? (r.providers || []) : []) })
        return () => { alive = false }
      }, [])

      const flat = []
      for (const p of providers ?? []) for (const m of p.models ?? []) flat.push({ provider: p, model: m })

      return h('div', { className: 'lx-row', 'data-lianxi-row': 'model-picker' },
        h('span', { className: 'lx-row-label' }, t('settings.model.pick')),
        h('select', {
          className: 'lx-select',
          value: '',
          disabled: pending,
          'aria-label': t('settings.model.pick'),
          onChange: (event) => {
            const pick = flat[Number(event.target.value)]
            if (!pick) return
            const patch = { chatModel: pick.model.id }
            if (pick.provider.baseURL) {
              // 各 provider 的 baseURL 有的带 /v1 有的不带（modelgo 不带）：chat 端点统一补 /v1
              let ep = String(pick.provider.baseURL).replace(/\/+$/, '')
              if (!/\/v\d+$/i.test(ep)) ep += '/v1'
              patch.chatApiEndpoint = ep
            }
            apply(patch)
          },
        },
        h('option', { value: '', key: '' }, flat.length === 0 ? t('settings.model.none') : t('settings.model.pick')),
        ...(flat.map((o, i) => h('option', { key: i, value: String(i) }, `${o.provider.displayName} · ${o.model.name}`)))),
        typeof currentModel === 'string' && currentModel !== ''
          ? h('p', { className: 'lx-row-note' }, t('settings.model.current', { model: currentModel }))
          : null,
      )
    }

    function SelectRow({ label, value, options, disabled, onCommit }) {
      return h('div', { className: 'lx-row', 'data-lianxi-row': 'select' },
        h('span', { className: 'lx-row-label' }, label),
        h('select', {
          className: 'lx-select',
          value: String(value === undefined ? '' : value),
          disabled: disabled === true,
          'aria-label': label,
          onChange: (event) => onCommit(event.target.value),
        }, options.map((option) => h('option', { key: option, value: option }, option))),
      )
    }

    function TextRow({ label, value, placeholder, disabled, onCommit }) {
      const [draft, setDraft] = useState(String(value === undefined || value === null ? '' : value))
      useEffect(() => {
        setDraft(String(value === undefined || value === null ? '' : value))
      }, [value])
      const commit = useCallback(() => {
        const next = draft.trim()
        if (next !== String(value === undefined || value === null ? '' : value)) onCommit(next)
      }, [draft, value, onCommit])
      return h('div', { className: 'lx-row', 'data-lianxi-row': 'text' },
        h('span', { className: 'lx-row-label' }, label),
        h('input', {
          type: 'text',
          className: 'lx-text',
          value: draft,
          placeholder,
          disabled: disabled === true,
          autoComplete: 'off',
          spellCheck: false,
          'aria-label': label,
          onChange: (event) => setDraft(event.target.value),
          onBlur: commit,
          onKeyDown: (event) => {
            if (event.key === 'Enter') commit()
          },
        }),
      )
    }

    function TimeRow({ label, value, end }) {
      return h('div', { className: 'lx-row', 'data-lianxi-row': 'time' },
        h('span', { className: 'lx-row-label' }, label),
        h('span', { className: 'lx-time-value' }, value + ' – ' + end),
      )
    }

    function ConfirmDialog({ title, body, confirmLabel, cancelLabel, onConfirm, onCancel }) {
      useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape') onCancel()
        }
        document.addEventListener('keydown', onKey)
        return () => document.removeEventListener('keydown', onKey)
      }, [onCancel])

      return h('div', { className: 'lx-dialog-backdrop', role: 'presentation' },
        h('div', {
          className: 'lx-dialog',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': title,
          'data-lianxi-dialog': 'confirm',
        },
          h('h4', { className: 'lx-dialog-title' }, title),
          h('p', { className: 'lx-dialog-body' }, body),
          h('div', { className: 'lx-dialog-actions' },
            h('button', {
              type: 'button',
              className: 'lx-button',
              'data-lianxi-confirm': 'cancel',
              onClick: onCancel,
            }, cancelLabel),
            h('button', {
              type: 'button',
              className: 'lx-button-danger',
              'data-lianxi-confirm': 'accept',
              onClick: onConfirm,
            }, confirmLabel),
          ),
        ),
      )
    }

    function SecretBlock({ secret, t, name, title, label, onSaved }) {
      const [value, setValue] = useState('')
      const [busy, setBusy] = useState(false)
      const [result, setResult] = useState(null)
      const configured = secret !== null && secret !== undefined && secret.configured === true

      const submit = useCallback(async () => {
        if (value.trim().length === 0) return
        setBusy(true)
        setResult(null)
        const answer = await postJson('/secret', name === undefined ? { value } : { name, value })
        setBusy(false)
        if (answer.ok === true) {
          setValue('')
          setResult({ kind: 'ok', text: t('settings.secret.saved') })
          // 保存成功：把新的「已配置 + 掩码」交回上层，徽标立刻跟着变（不用刷新）
          if (typeof onSaved === 'function' && answer.secret !== undefined) onSaved(name === undefined ? 'main' : name, answer.secret)
        } else {
          setResult({ kind: 'error', text: answer.message || answer.reason || 'unknown' })
        }
      }, [value, t, name, onSaved])

      return h('section', { className: 'lx-section', 'data-lianxi-group': name === undefined ? 'secret' : 'secret-' + name },
        h('h3', { className: 'lx-section-title' }, title === undefined ? t('settings.secret.title') : title),
        h('div', { className: 'lx-stat-line' },
          h('span', { className: 'lx-stat-label' }, label === undefined ? t('settings.secret.label') : label),
          h('span', {
            className: 'lx-badge',
            'data-lianxi-secret-state': configured ? 'configured' : 'missing',
            style: {
              background: configured
                ? 'var(--dsw-alias-state-success-primary)'
                : 'var(--dsw-alias-state-warn-primary)',
            },
          }, configured ? t('settings.secret.configured') : t('settings.secret.missing')),
        ),
        configured && secret.masked && h('div', { className: 'lx-stat-line' },
          h('span', { className: 'lx-stat-label' }, t('settings.secret.masked')),
          h('code', { className: 'lx-masked' }, secret.masked),
        ),
        h('div', { className: 'lx-secret-input' },
          h('input', {
            type: 'password',
            className: 'lx-input',
            value,
            placeholder: t('settings.secret.placeholder'),
            autoComplete: 'off',
            'data-lianxi-secret-input': true,
            onChange: (event) => setValue(event.target.value),
          }),
          h('button', {
            type: 'button',
            className: 'lx-button',
            disabled: busy || value.trim().length === 0,
            'data-lianxi-secret-submit': true,
            onClick: submit,
          }, t('settings.secret.submit')),
        ),
        result !== null && h('p', {
          className: 'lx-notice',
          'data-lianxi-notice': result.kind,
        }, result.text),
      )
    }

    function SettingsBody({ t }) {
      const [config, setConfig] = useState(null)
      const [secret, setSecret] = useState(null)
      const [secrets, setSecrets] = useState({})
      const [notice, setNotice] = useState(null)
      const [pending, setPending] = useState(false)
      const [confirming, setConfirming] = useState(null)

      const load = useCallback(async () => {
        const result = await getJson('/config')
        if (result.ok === true) {
          setConfig(result.config === undefined ? null : result.config)
          setSecret(result.secret === undefined ? null : result.secret)
          setSecrets(result.secrets === undefined || result.secrets === null ? {} : result.secrets)
        } else {
          setNotice({ kind: 'error', text: result.message || result.reason || 'unknown' })
        }
      }, [])

      useEffect(() => {
        load()
      }, [load])

      // 配置被别人改了（比如直接编辑 config.json、另一个窗口的设置面板）时，
      // 这里的开关跟着变，不用刷新页面。
      // 只在用户没在提交时才覆盖，免得把刚点的开关弹回去。
      useEffect(() => statusHub.subscribe(
        (status) => {
          if (status === null || status === undefined || status.config === undefined) return
          setConfig((previous) => {
            if (previous === null) return status.config
            // 逐字段比：真变了才换引用，避免无谓重渲染。
            let changed = false
            for (const key of Object.keys(status.config)) {
              if (previous[key] !== status.config[key]) {
                changed = true
                break
              }
            }
            return changed ? status.config : previous
          })
        },
        () => {
          // 设置面板已经有 load() 自己拉，出错不额外提示。
        },
      ), [])

      const apply = useCallback(async (patch) => {
        setPending(true)
        setNotice(null)
        const result = await postJson('/config', { patch })
        setPending(false)
        if (result.ok === true) {
          setConfig(result.config === undefined ? null : result.config)
          setNotice({ kind: 'ok', text: t('settings.saved') })
        } else {
          setNotice({ kind: 'error', text: result.message || result.reason || 'unknown' })
        }
      }, [t])

      const toggle = useCallback((key, next) => {
        const guarded = (DANGER_GUARDS.indexOf(key) >= 0 && next === true)
          || (GOVERNANCE_GUARDS.indexOf(key) >= 0 && next === false)
        if (guarded) {
          setConfirming({ key, next })
          return
        }
        apply({ [key]: next })
      }, [apply])

      // 密钥保存成功：上层的「已配置 / 掩码」立刻更新
      const secretSaved = useCallback((name, state) => {
        if (name === 'main') setSecret(state)
        setSecrets((previous) => ({ ...previous, [name]: state }))
      }, [])

      const confirmYes = useCallback(() => {
        if (confirming === null) return
        const target = confirming
        setConfirming(null)
        apply({ [target.key]: target.next })
      }, [confirming, apply])

      if (config === null) {
        return h('div', { className: 'lx-page', 'data-lianxi-settings': 'loading' },
          h(PageHead, { t, part: 'settings', conn: 'loading' }),
          h('p', { className: 'lx-notice' },
            notice === null ? t('settings.loading') : t('settings.unavailable')),
        )
      }

      return h('div', { className: 'lx-page', 'data-lianxi-settings': 'ready' },
        h(PageHead, { t, part: 'settings', conn: 'online' }),
        confirming !== null && h(ConfirmDialog, {
          key: confirming.key,
          title: t('settings.confirm.' + confirming.key + '.title'),
          body: t('settings.confirm.' + confirming.key + '.body'),
          confirmLabel: t('settings.confirm.accept'),
          cancelLabel: t('settings.confirm.cancel'),
          onConfirm: confirmYes,
          onCancel: () => setConfirming(null),
        }),

        notice !== null && h('p', {
          className: 'lx-notice',
          'data-lianxi-notice': notice.kind,
        }, notice.text),

        // 功能开关
        h('section', { className: 'lx-section', 'data-lianxi-group': 'features' },
          h('h3', { className: 'lx-section-title' }, t('settings.features.title')),
          h(SwitchRow, {
            label: t('settings.features.engine'),
            checked: config.engineEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('engineEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.muse'),
            checked: config.museEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('museEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.speak'),
            checked: config.speakEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('speakEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.sleep'),
            checked: config.sleepEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('sleepEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.feel'),
            checked: config.feelEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('feelEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.inject'),
            checked: config.stateInjectEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('stateInjectEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.features.evolution'),
            hint: t('settings.features.evolution.hint'),
            danger: true,
            checked: config.selfEvolutionEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('selfEvolutionEnabled', next),
          }),
        ),

        // 时段
        h('section', { className: 'lx-section', 'data-lianxi-group': 'windows' },
          h('h3', { className: 'lx-section-title' }, t('settings.windows.title')),
          h(TimeRow, {
            label: t('settings.windows.quiet'),
            value: formatClockTime(config.quietStart),
            end: formatClockTime(config.quietEnd),
          }),
          h(TimeRow, {
            label: t('settings.windows.speak'),
            value: formatClockTime(config.speakStart),
            end: formatClockTime(config.speakEnd),
          }),
          h(NumberRow, {
            label: t('settings.windows.deepTidy'),
            value: config.deepTidyHour,
            min: 0,
            max: 23,
            disabled: pending,
            onCommit: (next) => apply({ deepTidyHour: next }),
          }),
        ),

        // 预算
        h('section', { className: 'lx-section', 'data-lianxi-group': 'budget' },
          h('h3', { className: 'lx-section-title' }, t('settings.budget.title')),
          h(NumberRow, {
            label: t('settings.budget.dailyLimit'),
            value: config.dailyLimit,
            min: 1,
            max: 999,
            disabled: pending,
            onCommit: (next) => apply({ dailyLimit: next }),
          }),
          h(SelectRow, {
            label: t('settings.budget.writeGate'),
            value: config.writeGate,
            options: ['warn', 'enforce', 'off'],
            disabled: pending,
            onCommit: (next) => apply({ writeGate: next }),
          }),
        ),

        // 治理
        h('section', { className: 'lx-section', 'data-lianxi-group': 'governance' },
          h('h3', { className: 'lx-section-title' }, t('settings.governance.title')),
          h(SwitchRow, {
            label: t('settings.governance.review'),
            checked: config.reviewEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('reviewEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.governance.audit'),
            checked: config.auditEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('auditEnabled', next),
          }),
          h(SwitchRow, {
            label: t('settings.governance.encryption'),
            checked: config.encryptionEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('encryptionEnabled', next),
          }),
        ),

        // 日志清理：每类单独设保留天数，0 = 这一类永不清理
        h('section', { className: 'lx-section', 'data-lianxi-group': 'retention' },
          h('h3', { className: 'lx-section-title' }, t('settings.retention.title')),
          h('p', { className: 'lx-sub' }, t('settings.retention.hint')),
          h(SwitchRow, {
            label: t('settings.retention.enabled'),
            checked: config.retentionEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('retentionEnabled', next),
          }),
          RETENTION_KINDS.map((kind) => h(NumberRow, {
            key: kind,
            label: t('settings.retention.days', { kind: t('status.retention.kind.' + kind) }),
            value: (config.retentionDays && config.retentionDays[kind]) ?? RETENTION_DEFAULT_DAYS[kind],
            min: 0,
            max: 3650,
            disabled: pending || config.retentionEnabled !== true,
            // 配置是浅合并：要带上整个对象，不然别的类别会丢
            onCommit: (next) => apply({ retentionDays: { ...RETENTION_DEFAULT_DAYS, ...(config.retentionDays || {}), [kind]: next } }),
          })),
        ),

        // 画图：API 没配好就默认不画
        h('section', { className: 'lx-section', 'data-lianxi-group': 'image' },
          h('h3', { className: 'lx-section-title' }, t('settings.image.title')),
          h(SwitchRow, {
            label: t('settings.image.enabled'),
            hint: t('settings.image.hint'),
            checked: config.imageEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('imageEnabled', next),
          }),
          h(SelectRow, {
            label: t('settings.image.provider'),
            value: config.imageProvider,
            options: ['openai', 'custom'],
            disabled: pending,
            onCommit: (next) => apply({ imageProvider: next }),
          }),
          h(TextRow, {
            label: t('settings.image.endpoint'),
            value: config.imageApiEndpoint,
            placeholder: t('settings.image.endpointPlaceholder'),
            disabled: pending,
            onCommit: (next) => apply({ imageApiEndpoint: next }),
          }),
          h(TextRow, {
            label: t('settings.image.model'),
            value: config.imageModel,
            disabled: pending,
            onCommit: (next) => apply({ imageModel: next }),
          }),
        ),
        h(SecretBlock, { secret: secrets.image, t, name: 'image', title: t('settings.image.key'), label: t('settings.image.key'), onSaved: secretSaved }),

        // 搜索：没配密钥就降级免费
        h('section', { className: 'lx-section', 'data-lianxi-group': 'search' },
          h('h3', { className: 'lx-section-title' }, t('settings.search.title')),
          h('p', { className: 'lx-sub' }, t('settings.search.hint')),
          h(SelectRow, {
            label: t('settings.search.provider'),
            value: config.searchProvider,
            options: ['tavily', 'free'],
            disabled: pending,
            onCommit: (next) => apply({ searchProvider: next }),
          }),
          h(TextRow, {
            label: t('settings.search.endpoint'),
            value: config.searchApiEndpoint,
            disabled: pending,
            onCommit: (next) => apply({ searchApiEndpoint: next }),
          }),
        ),
        h(SecretBlock, { secret: secrets.search, t, name: 'search', title: t('settings.search.key'), label: t('settings.search.key'), onSaved: secretSaved }),

        // 模型（读情绪的脑子，规格 2.5 / 2.6）：接一个 OpenAI 兼容的 /chat/completions。
        // 没接 / 连不上就退回规则版，不报错；密钥是下面的「主密钥」（name 不传 = main）。
        h('section', { className: 'lx-section', 'data-lianxi-group': 'model' },
          h('h3', { className: 'lx-section-title' }, t('settings.model.title')),
          h('p', { className: 'lx-sub' }, t('settings.model.hint')),
          h(SwitchRow, {
            label: t('settings.model.enabled'),
            checked: config.modelEnabled === true,
            disabled: pending,
            onChange: (next) => toggle('modelEnabled', next),
          }),
          h(TextRow, {
            label: t('settings.model.endpoint'),
            value: config.chatApiEndpoint,
            placeholder: t('settings.model.endpointPlaceholder'),
            disabled: pending,
            onCommit: (next) => apply({ chatApiEndpoint: next }),
          }),
          h(ModelPicker, { t, pending, apply, currentModel: config.chatModel }),
          h(TextRow, {
            label: t('settings.model.name'),
            value: config.chatModel,
            placeholder: t('settings.model.namePlaceholder'),
            disabled: pending,
            onCommit: (next) => apply({ chatModel: next }),
          }),
          h(NumberRow, {
            label: t('settings.model.timeout'),
            value: config.modelTimeoutMs ?? 60000,
            min: 1000,
            max: 600000,
            disabled: pending,
            onCommit: (next) => apply({ modelTimeoutMs: next }),
          }),
          h(NumberRow, {
            label: t('settings.model.maxTokens'),
            value: config.modelMaxTokens ?? 800,
            min: 16,
            max: 32000,
            disabled: pending,
            onCommit: (next) => apply({ modelMaxTokens: next }),
          }),
          h(NumberRow, {
            label: t('settings.model.temperature'),
            value: config.modelTemperature ?? null,
            min: 0,
            max: 2,
            float: true,
            step: 0.1,
            nullable: true,
            disabled: pending,
            onCommit: (next) => apply({ modelTemperature: next }),
          }),
        ),

        h(SecretBlock, { secret, t, onSaved: secretSaved }),
      )
    }

    /**
     * 小助手页（第三个平级入口）：只读状态 + 账本走 /assistant，开关和额度走 /config（白名单 + 校验）。
     * 状态里的 assistant 也随 SSE 推（含最近几条账），所以数字会自己动，不用刷新。
     */
    function AssistantBody({ t }) {
      const [view, setView] = useState(null)
      const [config, setConfig] = useState(null)
      const [notice, setNotice] = useState(null)
      const [pending, setPending] = useState(false)
      const [error, setError] = useState(null)

      const load = useCallback(async () => {
        const [a, c] = await Promise.all([getJson('/assistant'), getJson('/config')])
        if (a.ok === true) setView(a.assistant === undefined ? null : a.assistant)
        else if (a.reason === 'assistant-unavailable') setView('missing')
        else setError(a.message || a.reason || 'unknown')
        if (c.ok === true) setConfig(c.config === undefined ? null : c.config)
      }, [])

      useEffect(() => { load() }, [load])

      // 状态一来就更新（数字自己动）；配置也跟一次，别的地方改了这里也跟着变
      useEffect(() => statusHub.subscribe(
        (status) => {
          if (status === null || status === undefined) return
          if (status.assistant !== undefined && status.assistant !== null) setView((prev) => (prev === 'missing' ? prev : status.assistant))
          if (status.config !== undefined && status.config !== null) setConfig(status.config)
        },
        () => {},
      ), [])

      const patch = useCallback(async (p) => {
        setPending(true)
        setNotice(null)
        const r = await postJson('/config', { patch: p })
        setPending(false)
        if (r.ok === true) {
          setConfig(r.config === undefined ? null : r.config)
          setNotice({ kind: 'ok', text: t('assistant.saved') })
          load()
        } else {
          setNotice({ kind: 'error', text: r.message || r.reason || 'unknown' })
        }
      }, [t, load])

      // 额度 / 门槛 / 权限：改的是 config.assistant 里的一个字段。
      // 先向引擎要一份**当前**的配置再合并——页面上那份可能是几秒前的（比如另一个窗口刚改过、或者上一次
      // 保存之后 SSE 还没推过来），拿它当底稿合并会把别人刚写的值盖回去。
      const mergeInto = useCallback(async (group, key, value) => {
        const fresh = await getJson('/config')
        const base = (fresh.ok === true && fresh.config && typeof fresh.config.assistant === 'object') ? fresh.config.assistant : {}
        const next = group === null
          ? { ...base, [key]: value }
          : { ...base, [group]: { ...(base[group] && typeof base[group] === 'object' ? base[group] : {}), [key]: value } }
        return patch({ assistant: next })
      }, [patch])
      const patchField = useCallback((key, value) => mergeInto(null, key, value), [mergeInto])
      const patchNested = useCallback((group, key, value) => mergeInto(group, key, value), [mergeInto])

      if (error !== null) {
        return h('div', { className: 'lx-page', 'data-lianxi-assistant': 'error' },
          h('p', { className: 'lx-notice' }, t('assistant.unavailable')),
          h('p', { className: 'lx-notice-detail' }, error))
      }
      if (view === 'missing') {
        return h('div', { className: 'lx-page', 'data-lianxi-assistant': 'missing' },
          h('p', { className: 'lx-notice' }, t('assistant.missing')))
      }
      if (view === null || config === null) {
        return h('div', { className: 'lx-page', 'data-lianxi-assistant': 'loading' },
          h(PageHead, { t, part: 'assistant', conn: 'loading' }),
          h('p', { className: 'lx-notice' }, t('assistant.loading')))
      }

      const usage = view.usage || {}
      const limits = view.limits || {}
      const escalate = view.escalate || {}
      const perms = view.perms || {}
      const ledger = Array.isArray(view.ledger) ? view.ledger : []
      const handlers = Array.isArray(view.handlers) ? view.handlers : []
      const num = (v) => (v === null || v === undefined ? t('assistant.usage.unlimited') : String(v))
      const fmtAt = (ts) => {
        if (!Number.isFinite(Number(ts))) return ''
        const d = new Date(Number(ts))
        return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      }

      return h('div', { className: 'lx-page', 'data-lianxi-assistant': 'ready' },
        h(PageHead, { t, part: 'assistant', conn: view.enabled === false ? 'offline' : 'online' }),
        h('section', { className: 'lx-section', 'data-lianxi-group': 'assistant-state' },
          h('h3', { className: 'lx-section-title' }, t('assistant.title')),
          h('p', { className: 'lx-sub' }, t('assistant.note')),
          h('div', { className: 'lx-stat-line' },
            h('span', {
              className: 'lx-badge',
              'data-lianxi-assistant-state': view.enabled === false ? 'off' : (view.paused === true ? 'paused' : 'running'),
              style: {
                background: view.enabled === false
                  ? 'var(--dsw-alias-state-idle-primary)'
                  : view.paused === true
                    ? 'var(--dsw-alias-state-warning-primary)'
                    : 'var(--dsw-alias-state-success-primary)',
              },
            }, view.enabled === false ? t('assistant.off') : (view.paused === true ? t('assistant.paused') : t('assistant.running'))),
          ),
          h(SwitchRow, {
            label: t('assistant.enabled'),
            checked: config.assistantEnabled === true,   // 默认关：只有显式 true 才算开（和引擎 DEFAULT_CONFIG 一致）
            disabled: pending,
            onChange: (next) => patch({ assistantEnabled: next }),
          }),
          h(SwitchRow, {
            label: t('assistant.pausedSwitch'),
            checked: config.assistantPaused === true,
            disabled: pending,
            onChange: (next) => patch({ assistantPaused: next }),
          }),
        ),

        h('section', { className: 'lx-section', 'data-lianxi-group': 'assistant-usage' },
          h('h3', { className: 'lx-section-title' }, t('assistant.usage.title')),
          h('div', { className: 'lx-cards' },
            h('div', { className: 'lx-card', 'data-lianxi-card': 'task-day' },
              h('span', { className: 'lx-card-value' }, String(usage.taskDay || 0)),
              h('span', { className: 'lx-card-label' }, t('assistant.usage.today'))),
            h('div', { className: 'lx-card', 'data-lianxi-card': 'task-left' },
              h('span', { className: 'lx-card-value' }, num(usage.taskDayLeft)),
              h('span', { className: 'lx-card-label' }, t('assistant.usage.left'))),
            h('div', { className: 'lx-card', 'data-lianxi-card': 'task-month' },
              h('span', { className: 'lx-card-value' }, String(usage.taskMonth || 0)),
              h('span', { className: 'lx-card-label' }, t('assistant.usage.month'))),
            h('div', { className: 'lx-card', 'data-lianxi-card': 'spend-day' },
              h('span', { className: 'lx-card-value' }, String(usage.spendDay || 0)),
              h('span', { className: 'lx-card-label' }, t('assistant.usage.spendToday'))),
          ),
          h('div', { className: 'lx-stat-line' },
            h('span', { className: 'lx-stat-label' }, t('assistant.usage.queue')),
            h('span', { className: 'lx-stat-value' }, String((view.queue && view.queue.waiting) || 0)),
            h('span', { className: 'lx-stat-label' }, t('assistant.usage.inStage')),
            h('span', { className: 'lx-stat-value' }, String((view.queue && view.queue.inStage) || 0)),
          ),
          view.lastLimit && h('p', { className: 'lx-notice', 'data-lianxi-assistant-limit': true }, `${t('assistant.lastLimit')}：${view.lastLimit.message}`),
          view.lastError && h('p', { className: 'lx-notice', 'data-lianxi-assistant-error': true }, `${t('assistant.lastError')}：${view.lastError.message}`),
          view.lastUnknown && h('p', { className: 'lx-notice-detail', 'data-lianxi-assistant-unknown': true }, `${t('assistant.lastUnknown')}：${view.lastUnknown.text}`),

          h('div', { 'data-lianxi-assistant-ledger': true },
            h('p', { className: 'lx-sub' }, t('assistant.ledger.title')),
            ledger.length === 0
              ? h('p', { className: 'lx-notice' }, t('assistant.ledger.none'))
              : h('ul', { className: 'lx-list' }, ledger.map((x) => h(Item, {
                key: String(x.id),
                text: `${fmtAt(x.at)} ${t('assistant.ledger.kind.' + x.kind) || x.kind}${x.label ? '：' + x.label : ''}`,
                meta: x.ok === null || x.ok === undefined ? undefined : (x.ok ? t('assistant.ledger.ok') : t('assistant.ledger.fail')),
                token: x.ok === false ? 'state-error-primary' : (x.kind === 'limit' ? 'state-warning-primary' : 'brand-primary'),
              }))),
          ),
        ),

        h('section', { className: 'lx-section', 'data-lianxi-group': 'assistant-limits' },
          h('h3', { className: 'lx-section-title' }, t('assistant.limits.title')),
          h('p', { className: 'lx-sub' }, t('assistant.limits.hint')),
          h(NumberRow, { label: t('assistant.limits.taskPerDay'), value: limits.taskPerDay, min: 0, max: 100000, disabled: pending, onCommit: (v) => patchNested('limits', 'taskPerDay', v) }),
          h(NumberRow, { label: t('assistant.limits.taskPerMonth'), value: limits.taskPerMonth, min: 0, max: 1000000, disabled: pending, onCommit: (v) => patchNested('limits', 'taskPerMonth', v) }),
          h(NumberRow, { label: t('assistant.limits.callPerTask'), value: limits.callPerTask, min: 0, max: 1000, disabled: pending, onCommit: (v) => patchNested('limits', 'callPerTask', v) }),
          h(NumberRow, { label: t('assistant.limits.spendPerDay'), value: limits.spendPerDay, min: 0, max: 1000000, disabled: pending, onCommit: (v) => patchNested('limits', 'spendPerDay', v) }),
          h(NumberRow, { label: t('assistant.limits.spendPerMonth'), value: limits.spendPerMonth, min: 0, max: 10000000, disabled: pending, onCommit: (v) => patchNested('limits', 'spendPerMonth', v) }),
          h(SelectRow, { label: t('assistant.onLimit'), value: view.onLimit, options: ['reject', 'queue'], disabled: pending, onCommit: (v) => patchField('onLimit', v) }),
        ),

        h('section', { className: 'lx-section', 'data-lianxi-group': 'assistant-escalate' },
          h('h3', { className: 'lx-section-title' }, t('assistant.escalate.title')),
          h('p', { className: 'lx-sub' }, t('assistant.escalate.hint')),
          h(SwitchRow, { label: t('assistant.escalate.decision'), checked: escalate.decision === true, disabled: pending, onChange: (v) => patchNested('escalate', 'decision', v) }),
          h(SwitchRow, { label: t('assistant.escalate.failure'), checked: escalate.failure === true, disabled: pending, onChange: (v) => patchNested('escalate', 'failure', v) }),
          h(SwitchRow, { label: t('assistant.escalate.promise'), checked: escalate.promise === true, disabled: pending, onChange: (v) => patchNested('escalate', 'promise', v) }),
          h(SwitchRow, { label: t('assistant.escalate.unknown'), hint: t('assistant.perms.hint'), checked: escalate.unknown === true, disabled: pending, onChange: (v) => patchField('escalateUnknown', v) }),
        ),

        h('section', { className: 'lx-section', 'data-lianxi-group': 'assistant-perms' },
          h('h3', { className: 'lx-section-title' }, t('assistant.perms.title')),
          h('p', { className: 'lx-sub' }, t('assistant.perms.hint')),
          h(SwitchRow, { label: t('assistant.perms.query'), checked: perms.query === true, disabled: pending, onChange: (v) => patchNested('perms', 'query', v) }),
          h(SwitchRow, { label: t('assistant.perms.notify'), checked: perms.notify === true, disabled: pending, onChange: (v) => patchNested('perms', 'notify', v) }),
          h(SwitchRow, { label: t('assistant.perms.script'), checked: perms.script === true, disabled: pending, onChange: (v) => patchNested('perms', 'script', v) }),
          h(SwitchRow, { label: t('assistant.perms.api'), checked: perms.api === true, disabled: pending, onChange: (v) => patchNested('perms', 'api', v) }),
          h('div', { 'data-lianxi-assistant-handlers': true },
            h('p', { className: 'lx-sub' }, t('assistant.handlers.title')),
            handlers.length === 0
              ? h('p', { className: 'lx-notice' }, t('assistant.handlers.none'))
              : h('ul', { className: 'lx-list' }, handlers.map((hd) => h(Item, {
                key: hd.name,
                text: hd.label,
                meta: hd.allowed ? t('assistant.handlers.allowed') : t('assistant.handlers.notAllowed'),
                token: hd.allowed ? 'brand-primary' : 'state-idle-primary',
                dim: !hd.allowed,
              }))),
          ),
        ),

        notice !== null && h('p', { className: 'lx-notice', 'data-lianxi-notice': notice.kind }, notice.text),
      )
    }

    // ---- 左侧导航的图标（细线，跟着主题色；和别的插件一个风格） ----
    function navIcon(paths) {
      return function NavIcon(props) {
        return h('svg', {
          width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none',
          stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
          'aria-hidden': 'true', style: { display: 'block', flex: '0 0 auto' },
        }, paths.map((d, i) => h('path', { key: i, d })))
      }
    }
    const NAV_STATUS = navIcon(['M12 3.5 20 7.5v9L12 20.5 4 16.5v-9L12 3.5Z', 'M4 7.5 12 11.5l8-4', 'M12 11.5v9'])
    const NAV_SETTINGS = navIcon(['M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z', 'M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1Z'])
    const NAV_ASSISTANT = navIcon(['M7 8h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2Z', 'M9 8V6a3 3 0 0 1 3-3v0a3 3 0 0 1 3 3v2', 'M9 12.5h.01', 'M15 12.5h.01', 'M9.5 16h5'])
    const NAV_WORK = navIcon(['M3.5 8.5 8.5 4l2 1.5L6 9.5 3.5 8.5Z', 'M8.5 4 12 6.5l-6 8-3.5-2.5 6-8Z', 'M12 6.5l3.5 2L13 12l-1-5.5Z', 'M15.5 8.5 20 12l-3 2-3.5-2 2-3.5Z', 'M8 13.5l2 1.5', 'M14 11.5l2 1.5'])

    // ---- 注册 ----
    const PACKAGE_ID = '@local/lianxi-panel'
    const STATUS_KIND = 'lianxi-status'
    const SETTINGS_KIND = 'lianxi-settings'
    const ASSISTANT_KIND = 'lianxi-assistant'

    return {
      inject: ['slots', 'sidebarRightTabs', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)

        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'lianxi-panel: dictionaries')
        ctx.effect(() => injectStyles(), 'lianxi-panel: styles')

        // 状态页：只读可视化。
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: PACKAGE_ID + '#status',
          kind: STATUS_KIND,
          priority: 'extension',
          title: () => t('type.status.label'),
          guide: [{
            id: 'status',
            order: 20,
            title: () => t('guide.status.title'),
            description: () => t('guide.status.description'),
          }],
        }), 'lianxi-panel: 状态页类型')

        // 设置页：配置管理。
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: PACKAGE_ID + '#settings',
          kind: SETTINGS_KIND,
          priority: 'extension',
          title: () => t('type.settings.label'),
          guide: [{
            id: 'settings',
            order: 21,
            title: () => t('guide.settings.title'),
            description: () => t('guide.settings.description'),
          }],
        }), 'lianxi-panel: 设置页类型')

        // 小助手页：第三个平级入口（自动化任务的执行者：账本、额度、交回门槛、权限）。
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: PACKAGE_ID + '#assistant',
          kind: ASSISTANT_KIND,
          priority: 'extension',
          title: () => t('type.assistant.label'),
          guide: [{
            id: 'assistant',
            order: 22,
            title: () => t('guide.assistant.title'),
            description: () => t('guide.assistant.description'),
          }],
        }), 'lianxi-panel: 小助手页类型')

        // 两个正文各自注册在 sidebar.right.pane.tab 席位下。
        // key 是 tab 定义的 id，extension 与 builtin 各占一个格位。
        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: PACKAGE_ID + '#status', locale: NS },
          StatusBody,
        )), 'lianxi-panel: 状态页正文')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: PACKAGE_ID + '#settings', locale: NS },
          SettingsBody,
        )), 'lianxi-panel: 设置页正文')

        ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register(
          { name: 'sidebar.right.pane.tab', key: PACKAGE_ID + '#assistant', locale: NS },
          AssistantBody,
        )), 'lianxi-panel: 小助手页正文')

        // ---- 左侧主导航（四行）+ 主区页面 ----
        // 左边那栏的契约（读 dsh-client-ui-sidebar / -layout 源码确认）：
        //   sidebar.panellist  注册 { id, order, label }：点击后框架调 layout.selectPanel(id)
        //   main               注册 { name:'main', key: id }：主区按 activePanelId 当 entryKey 取用
        // 两个 slot 的 id 必须完全一致，否则点左边那行会抛 `main panel "x" is not registered`。
        const NAV = [
          { key: PACKAGE_ID + '#nav-work', order: 40, label: () => t('type.work.label'), icon: NAV_WORK, body: WorkBody },
          { key: PACKAGE_ID + '#nav-status', order: 41, label: () => t('type.status.label'), icon: NAV_STATUS, body: StatusBody },
          { key: PACKAGE_ID + '#nav-assistant', order: 42, label: () => t('type.assistant.label'), icon: NAV_ASSISTANT, body: AssistantBody },
          { key: PACKAGE_ID + '#nav-settings', order: 43, label: () => t('type.settings.label'), icon: NAV_SETTINGS, body: SettingsBody },
        ]
        for (const item of NAV) {
          ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
            { name: 'sidebar.panellist', id: item.key, order: item.order, label: item.label },
            (props) => h(item.icon, props || {}),
          )), `lianxi-panel: 左侧导航 ${item.key}`)
          ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register(
            { name: 'main', key: item.key },
            () => h('div', { className: 'lx-main', 'data-lianxi-main': item.key }, h(item.body, { t })),
          )), `lianxi-panel: 主区 ${item.key}`)
        }
      },
    }
  },
})
