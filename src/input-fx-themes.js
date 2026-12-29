/**
 * Gemini Hakimi Beautifier - 输入框四层美学主题注册表（数据驱动架构）
 *
 * 扩展说明：
 * 后续新增主题只需向 src/config.js 的 INPUT_FX_THEMES 追加元数据，
 * 并在此文件调用 registerTheme(themeDef) 注册四层渲染定义即可，无需修改面板与主引擎。
 *
 * 首批实现 3 套高质感主题（低饱和颜料色调 + 离屏柔光纹理 + 深浅底色自动反差适配）：
 * 1. frost_snow     - 冬日窗霜飘雪
 * 2. spring_rain    - 春雨雾窗 · 凝露
 * 3. starlight_mist - 浅夜星雾 · 极光（去贴纸版）
 */
(function initGHBInputFxThemes(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});
  const registry = Object.create(null);

  /** 离屏柔光贴图缓存（按 key 复用，避免每帧创建 RadialGradient） */
  const spriteCache = Object.create(null);

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  /**
   * 轻量确定性伪随机数生成器（用于窗霜分枝、凝露排布与星座坐标，确保静态重绘形态稳定不跳变）
   * @param {number} seed
   */
  function createSeededRng(seed) {
    let s = seed >>> 0;
    return function next() {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /**
   * 获取或创建离屏径向柔光粒子贴图
   */
  function getRadialSprite(key, stops, size = 32) {
    if (spriteCache[key]) {
      return spriteCache[key];
    }
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');
    if (!octx) return null;

    const half = size / 2;
    const grad = octx.createRadialGradient(half, half, 0, half, half, half);
    for (let i = 0; i < stops.length; i += 1) {
      grad.addColorStop(stops[i][0], stops[i][1]);
    }
    octx.fillStyle = grad;
    octx.fillRect(0, 0, size, size);
    spriteCache[key] = off;
    return off;
  }

  /**
   * 释放所有离屏 Canvas 缓存（供 EffectsEngine._unmountStage 卸载时回收显存）
   */
  function clearCache() {
    const keys = Object.keys(spriteCache);
    for (let i = 0; i < keys.length; i += 1) {
      const canvas = spriteCache[keys[i]];
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      delete spriteCache[keys[i]];
    }
  }

  /**
   * 注册主题渲染器
   * @param {object} themeDef
   */
  function registerTheme(themeDef) {
    if (!themeDef || typeof themeDef.id !== 'string') return;
    registry[themeDef.id] = themeDef;
  }

  /**
   * 计算顶边左右收尖安全边距（顺着输入框圆角自然融隐）
   */
  function getTopRimSpan(width, radius) {
    const safeRadius = clamp(Number(radius) || 24, 10, 40);
    const pad = clamp(safeRadius * 0.52, 8, Math.max(10, width * 0.14));
    const startX = pad;
    const endX = Math.max(startX + 24, width - pad);
    return { startX, endX, span: endX - startX };
  }

  /**
   * 绘制带写实微折射与柔影的单颗小水珠（用于春雨雾窗顶边与内部边角）
   */
  function drawDewDrop(ctx, x, y, rx, ry, isLight, opacityScale = 1) {
    const a = clamp(opacityScale, 0, 1.25);
    if (a <= 0.02 || rx <= 0.4 || ry <= 0.4) return;

    ctx.save();
    ctx.translate(x, y);

    // 1. 极淡底部投影（呈现微凸水膜贴附感）
    ctx.beginPath();
    ctx.ellipse(rx * 0.12, ry * 0.24, rx * 1.04, ry * 0.96, 0, 0, Math.PI * 2);
    ctx.fillStyle = isLight
      ? `rgba(74, 104, 112, ${(0.14 * a).toFixed(3)})`
      : `rgba(8, 16, 22, ${(0.24 * a).toFixed(3)})`;
    ctx.fill();

    // 2. 半透明水体底色（左上微凉青灰 -> 右下柔亮透光）
    const bodyGrad = ctx.createRadialGradient(
      -rx * 0.26,
      -ry * 0.28,
      rx * 0.08,
      0,
      0,
      Math.max(rx, ry) * 1.1
    );
    if (isLight) {
      bodyGrad.addColorStop(0, `rgba(255, 255, 255, ${(0.56 * a).toFixed(3)})`);
      bodyGrad.addColorStop(0.55, `rgba(176, 206, 212, ${(0.28 * a).toFixed(3)})`);
      bodyGrad.addColorStop(1, `rgba(104, 144, 152, ${(0.22 * a).toFixed(3)})`);
    } else {
      bodyGrad.addColorStop(0, `rgba(232, 248, 252, ${(0.34 * a).toFixed(3)})`);
      bodyGrad.addColorStop(0.58, `rgba(164, 204, 214, ${(0.18 * a).toFixed(3)})`);
      bodyGrad.addColorStop(1, `rgba(130, 178, 190, ${(0.26 * a).toFixed(3)})`);
    }
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // 3. 柔和轮廓描边
    ctx.lineWidth = 0.65;
    ctx.strokeStyle = isLight
      ? `rgba(102, 138, 146, ${(0.32 * a).toFixed(3)})`
      : `rgba(202, 232, 240, ${(0.32 * a).toFixed(3)})`;
    ctx.stroke();

    // 4. 右下内侧微弱折射焦散弧
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(rx, ry) * 0.72, Math.PI * 0.14, Math.PI * 0.56);
    ctx.lineWidth = Math.max(0.65, Math.min(rx, ry) * 0.24);
    ctx.lineCap = 'round';
    ctx.strokeStyle = isLight
      ? `rgba(255, 255, 255, ${(0.62 * a).toFixed(3)})`
      : `rgba(218, 244, 250, ${(0.44 * a).toFixed(3)})`;
    ctx.stroke();

    // 5. 左上方针尖锐利高光点
    ctx.beginPath();
    ctx.ellipse(-rx * 0.32, -ry * 0.34, Math.max(0.45, rx * 0.22), Math.max(0.35, ry * 0.16), -0.45, 0, Math.PI * 2);
    ctx.fillStyle = isLight
      ? `rgba(255, 255, 255, ${(0.88 * a).toFixed(3)})`
      : `rgba(244, 252, 255, ${(0.76 * a).toFixed(3)})`;
    ctx.fill();

    ctx.restore();
  }

  /**
   * 递归绘制自然树枝状窗霜冰晶（纤细毛羽结构，无贴纸感）
   */
  function drawFrostBranch(ctx, x, y, angle, length, thickness, depth, rng, strokeRgb, alpha) {
    if (depth <= 0 || length < 2.2 || alpha <= 0.02) return;

    const bend = (rng() - 0.5) * 0.18;
    const midX = x + Math.cos(angle + bend * 0.5) * (length * 0.52);
    const midY = y + Math.sin(angle + bend * 0.5) * (length * 0.52);
    const endX = x + Math.cos(angle + bend) * length;
    const endY = y + Math.sin(angle + bend) * length;

    const grad = ctx.createLinearGradient(x, y, endX, endY);
    grad.addColorStop(0, `rgba(${strokeRgb}, ${alpha.toFixed(3)})`);
    grad.addColorStop(0.7, `rgba(${strokeRgb}, ${(alpha * 0.72).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${strokeRgb}, ${(alpha * 0.16).toFixed(3)})`);

    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(midX, midY, endX, endY);
    ctx.strokeStyle = grad;
    ctx.lineWidth = thickness;
    ctx.lineCap = 'round';
    ctx.stroke();

    // 沿主枝生长细腻侧生冰晶羽毛（50°~64° 结晶夹角）
    const pairCount = depth >= 3 ? 3 : 2;
    for (let i = 1; i <= pairCount; i += 1) {
      const t = i / (pairCount + 0.55);
      const bx = x + (endX - x) * t;
      const by = y + (endY - y) * t;
      const sideLen = length * (0.34 + (1 - t) * 0.24) * (0.8 + rng() * 0.34);
      const spread = 0.78 + rng() * 0.28;

      for (const dir of [-1, 1]) {
        if (depth === 1 && rng() < 0.28) continue;
        drawFrostBranch(
          ctx,
          bx,
          by,
          angle + bend * t + dir * spread,
          sideLen,
          Math.max(0.32, thickness * 0.68),
          depth - 1,
          rng,
          strokeRgb,
          alpha * (0.76 - t * 0.16)
        );
      }
    }

    // 主枝自然微延展
    if (depth >= 2 && rng() > 0.22) {
      drawFrostBranch(
        ctx,
        endX,
        endY,
        angle + bend + (rng() - 0.5) * 0.26,
        length * (0.48 + rng() * 0.16),
        Math.max(0.35, thickness * 0.7),
        depth - 1,
        rng,
        strokeRgb,
        alpha * 0.68
      );
    }
  }

  /* ==========================================================================
     主题 1：frost_snow（冬日窗霜飘雪）
     ========================================================================== */
  registerTheme({
    id: 'frost_snow',
    animatedTopRim: false,

    getRimStyle({ surfaceIsLight, accumulation, isTyping }) {
      const boost = (isTyping ? 0.08 : 0) + accumulation * 0.05;
      if (surfaceIsLight) {
        return {
          outerBorder: `rgba(126, 166, 198, ${(0.44 + boost).toFixed(3)})`,
          innerBorder: `rgba(255, 255, 255, ${(0.76 + boost * 0.4).toFixed(3)})`,
          topHighlight: 'rgba(242, 249, 255, 0.90)',
          outerGlow: `rgba(138, 178, 210, ${(0.14 + boost * 0.5).toFixed(3)})`,
          innerTint: 'rgba(172, 206, 232, 0.10)'
        };
      }
      return {
        outerBorder: `rgba(182, 218, 244, ${(0.30 + boost).toFixed(3)})`,
        innerBorder: `rgba(236, 248, 255, ${(0.22 + boost * 0.4).toFixed(3)})`,
        topHighlight: 'rgba(232, 246, 255, 0.44)',
        outerGlow: `rgba(156, 202, 236, ${(0.13 + boost * 0.45).toFixed(3)})`,
        innerTint: 'rgba(196, 226, 248, 0.08)'
      };
    },

    /**
     * 第 1 层 · 顶边薄积雪带（两头收尖、高低微微起伏，随对话微积累增厚 1~3px）
     */
    renderTopRim(ctx, env) {
      const { width, topRimHeight, baseY, radius, backdropIsLight, accumulation } = env;
      ctx.clearRect(0, 0, width, topRimHeight);
      if (width < 80) return;

      const { startX, endX, span } = getTopRimSpan(width, radius);
      const samples = Math.min(120, Math.max(48, Math.round(span / 6)));
      // 对话微积累：在基础薄雪上平滑增厚 0 ~ 2.6px
      const extraThick = clamp(accumulation, 0, 1) * 2.6;
      const baseThickness = 2.6 + extraThick;

      const topPoints = [];
      for (let i = 0; i <= samples; i += 1) {
        const u = i / samples; // 0 ~ 1
        const x = startX + span * u;
        // 两端自然收尖曲线（随左右圆角柔和归零）
        const edgeTaper = Math.pow(Math.sin(Math.PI * u), 0.72);
        // 微微起伏的不对称积雪自然坡度（左肩、中偏右略厚，中间轻柔微凹）
        const organicWave =
          0.74 +
          0.26 * Math.sin(u * Math.PI * 2.3 + 0.55) +
          0.18 * Math.sin(u * Math.PI * 5.2 - 0.9) +
          0.10 * Math.cos(u * Math.PI * 8.4 + 1.1);
        const h = clamp(baseThickness * organicWave * edgeTaper, 0, 8.6);
        topPoints.push({ x, y: baseY - h, h });
      }

      // 1. 贴边极细冷影（让雪带稳稳“坐”在输入框上沿）
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(startX, baseY + 0.4);
      ctx.lineTo(endX, baseY + 0.4);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = backdropIsLight
        ? 'rgba(116, 154, 184, 0.26)'
        : 'rgba(12, 24, 38, 0.34)';
      ctx.stroke();

      // 2. 薄积雪带填充（浅底淡雾冰蓝 / 深底清透冰白）
      ctx.beginPath();
      ctx.moveTo(startX, baseY + 0.6);
      for (let i = 0; i < topPoints.length; i += 1) {
        ctx.lineTo(topPoints[i].x, topPoints[i].y);
      }
      ctx.lineTo(endX, baseY + 0.6);
      ctx.closePath();

      const fillGrad = ctx.createLinearGradient(0, baseY - 8.5, 0, baseY + 1);
      if (backdropIsLight) {
        fillGrad.addColorStop(0, 'rgba(220, 236, 248, 0.88)');
        fillGrad.addColorStop(0.55, 'rgba(184, 214, 236, 0.66)');
        fillGrad.addColorStop(1, 'rgba(196, 222, 242, 0.16)');
      } else {
        fillGrad.addColorStop(0, 'rgba(244, 250, 255, 0.90)');
        fillGrad.addColorStop(0.58, 'rgba(206, 230, 248, 0.62)');
        fillGrad.addColorStop(1, 'rgba(176, 212, 240, 0.14)');
      }
      ctx.fillStyle = fillGrad;
      ctx.fill();

      // 3. 细腻顶缘线（浅底冷雾蓝勾边防隐身 / 深底清冷冰白微光）
      ctx.beginPath();
      for (let i = 0; i < topPoints.length; i += 1) {
        if (i === 0) ctx.moveTo(topPoints[i].x, topPoints[i].y);
        else ctx.lineTo(topPoints[i].x, topPoints[i].y);
      }
      const rimGrad = ctx.createLinearGradient(startX, 0, endX, 0);
      if (backdropIsLight) {
        rimGrad.addColorStop(0, 'rgba(116, 156, 190, 0)');
        rimGrad.addColorStop(0.1, 'rgba(116, 156, 190, 0.62)');
        rimGrad.addColorStop(0.5, 'rgba(130, 168, 200, 0.56)');
        rimGrad.addColorStop(0.9, 'rgba(116, 156, 190, 0.62)');
        rimGrad.addColorStop(1, 'rgba(116, 156, 190, 0)');
      } else {
        rimGrad.addColorStop(0, 'rgba(240, 248, 255, 0)');
        rimGrad.addColorStop(0.1, 'rgba(240, 248, 255, 0.84)');
        rimGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.90)');
        rimGrad.addColorStop(0.9, 'rgba(240, 248, 255, 0.84)');
        rimGrad.addColorStop(1, 'rgba(240, 248, 255, 0)');
      }
      ctx.strokeStyle = rimGrad;
      ctx.lineWidth = 0.95;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();

      // 4. 极少量微晶霜点贴附在雪脊上（随积累度略增）
      const rng = createSeededRng(20260115);
      const speckCount = 5 + Math.round(accumulation * 4);
      for (let i = 0; i < speckCount; i += 1) {
        const idx = Math.floor(clamp(0.12 + rng() * 0.76, 0.1, 0.9) * samples);
        const pt = topPoints[idx];
        if (!pt || pt.h < 1.2) continue;
        const sr = 0.65 + rng() * 0.8;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y + rng() * Math.min(2.2, pt.h * 0.6), sr, 0, Math.PI * 2);
        ctx.fillStyle = backdropIsLight
          ? 'rgba(255, 255, 255, 0.78)'
          : 'rgba(255, 255, 255, 0.82)';
        ctx.fill();
      }
      ctx.restore();
    },

    /**
     * 第 2 层 · 内部边角窗霜冰晶（左右四角生长树枝状窗霜 + 碎霜散点；右侧略舒展、左侧更轻盈）
     */
    renderInnerCorners(ctx, env) {
      const { width, height, surfaceIsLight, accumulation } = env;
      ctx.clearRect(0, 0, width, height);
      if (width < 120 || height < 40) return;

      const rng = createSeededRng(1739201);
      const accumBoost = clamp(accumulation, 0, 1);
      // 严控边角横向覆盖不超过 15%~20%，中央打字区 100% 干净
      const rightReach = Math.min(width * 0.19, 124) * (1 + accumBoost * 0.12);
      const leftReach = Math.min(width * 0.145, 92) * (1 + accumBoost * 0.10);
      const vertReach = Math.min(height * 0.56, 62);

      const frostMistRgb = surfaceIsLight ? '148, 188, 218' : '200, 230, 252';
      const branchRgb = surfaceIsLight ? '106, 150, 186' : '216, 238, 254';
      const glintRgb = surfaceIsLight ? '255, 255, 255' : '242, 250, 255';
      const baseAlpha = (surfaceIsLight ? 0.44 : 0.40) + accumBoost * 0.10;

      // 1. 四角极淡冷雾底晕（复刻真实玻璃角微微起霜）
      const mists = [
        { x: width - 2, y: 2, r: rightReach * 0.92, a: surfaceIsLight ? 0.16 : 0.13 },
        { x: 2, y: 2, r: leftReach * 0.84, a: surfaceIsLight ? 0.13 : 0.10 },
        { x: width - 2, y: height - 2, r: Math.min(rightReach * 0.62, 66), a: surfaceIsLight ? 0.10 : 0.08 },
        { x: 2, y: height - 2, r: Math.min(leftReach * 0.54, 54), a: surfaceIsLight ? 0.08 : 0.07 }
      ];
      for (let i = 0; i < mists.length; i += 1) {
        const m = mists[i];
        const g = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r);
        g.addColorStop(0, `rgba(${frostMistRgb}, ${(m.a * (1 + accumBoost * 0.18)).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(${frostMistRgb}, ${(m.a * 0.36).toFixed(3)})`);
        g.addColorStop(1, `rgba(${frostMistRgb}, 0)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      }

      // 2. 右上角：主视觉窗霜（略舒展，3 簇向内斜生树枝冰晶）
      drawFrostBranch(ctx, width - 3, 2, Math.PI * 0.84, rightReach * 0.46, 0.95, 3, rng, branchRgb, baseAlpha);
      drawFrostBranch(ctx, width - 14, 1, Math.PI * 0.72, rightReach * 0.34, 0.78, 2, rng, branchRgb, baseAlpha * 0.84);
      drawFrostBranch(ctx, width - 1, 14, Math.PI * 0.62, Math.min(vertReach * 0.52, rightReach * 0.30), 0.72, 2, rng, branchRgb, baseAlpha * 0.78);

      // 3. 左上角：轻盈呼应窗霜（2 簇更纤细小巧的霜枝）
      drawFrostBranch(ctx, 3, 2, Math.PI * 0.17, leftReach * 0.42, 0.82, 3, rng, branchRgb, baseAlpha * 0.84);
      drawFrostBranch(ctx, 1, 13, Math.PI * 0.34, Math.min(vertReach * 0.42, leftReach * 0.28), 0.65, 2, rng, branchRgb, baseAlpha * 0.68);

      // 4. 下方两角：极轻克制余韵（仅紧贴底圆角，绝不干扰底部按钮）
      drawFrostBranch(ctx, width - 3, height - 2, -Math.PI * 0.82, Math.min(rightReach * 0.28, 34), 0.64, 2, rng, branchRgb, baseAlpha * 0.56);
      drawFrostBranch(ctx, 3, height - 2, -Math.PI * 0.18, Math.min(leftReach * 0.24, 28), 0.58, 2, rng, branchRgb, baseAlpha * 0.48);

      // 5. 极淡雾蓝碎霜散点（集中在左右上圆角与侧沿）
      const speckTotal = 16 + Math.round(accumBoost * 8);
      for (let i = 0; i < speckTotal; i += 1) {
        const onRight = rng() < 0.58;
        const onTop = rng() < 0.76;
        const reach = onRight ? rightReach : leftReach;
        const distRatio = Math.pow(rng(), 1.6);
        const sx = onRight ? width - 4 - distRatio * reach : 4 + distRatio * reach;
        const sy = onTop ? 3 + Math.pow(rng(), 1.5) * vertReach : height - 3 - Math.pow(rng(), 1.7) * (vertReach * 0.55);
        const sr = 0.65 + rng() * 1.15;
        const sa = (1 - distRatio) * (surfaceIsLight ? 0.48 : 0.44);

        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fillStyle = rng() < 0.45
          ? `rgba(${glintRgb}, ${sa.toFixed(3)})`
          : `rgba(${branchRgb}, ${(sa * 0.85).toFixed(3)})`;
        ctx.fill();
      }
    },

    motion: {
      densityCounts: { 1: 12, 2: 20, 3: 30 },

      spawn(w, h, initialScatter) {
        const depth = Math.random();
        // 直径 2px ~ 4px（半径 1.0px ~ 2.0px）
        const r = 1.0 + depth * 1.0;
        return {
          x: rand(14, Math.max(24, w - 14)),
          y: initialScatter ? rand(0, h - 6) : rand(-6, 4),
          r,
          depth,
          vy: 8.5 + depth * 13.5,
          driftAmp: 3.5 + (1 - depth * 0.35) * 7.5,
          driftFreq: rand(0.7, 1.45),
          phase: rand(0, Math.PI * 2),
          alpha: 0.36 + depth * 0.44
        };
      },

      update(particles, _extras, dt, nowSec, w, h, speedScale) {
        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          p.y += p.vy * speedScale * dt;
          p.x += Math.sin(nowSec * p.driftFreq + p.phase) * p.driftAmp * dt;
          if (p.y > h - 1 || p.x < -8 || p.x > w + 8) {
            p.x = rand(14, Math.max(24, w - 14));
            p.y = rand(-5, 3);
            p.phase = rand(0, Math.PI * 2);
          }
        }
      },

      render(ctx, particles, _extras, _nowSec, _w, h, env) {
        const isLight = env.backdropIsLight;
        const spriteNear = isLight
          ? getRadialSprite('frost_snow_light_near', [
              [0, 'rgba(130, 170, 204, 0.92)'],
              [0.42, 'rgba(154, 192, 222, 0.46)'],
              [1, 'rgba(154, 192, 222, 0)']
            ], 28)
          : getRadialSprite('frost_snow_dark_near', [
              [0, 'rgba(248, 252, 255, 0.96)'],
              [0.42, 'rgba(208, 232, 250, 0.42)'],
              [1, 'rgba(208, 232, 250, 0)']
            ], 28);

        const spriteFar = isLight
          ? getRadialSprite('frost_snow_light_far', [
              [0, 'rgba(152, 188, 218, 0.80)'],
              [0.45, 'rgba(176, 208, 232, 0.32)'],
              [1, 'rgba(176, 208, 232, 0)']
            ], 24)
          : getRadialSprite('frost_snow_dark_far', [
              [0, 'rgba(224, 240, 255, 0.82)'],
              [0.45, 'rgba(186, 218, 244, 0.28)'],
              [1, 'rgba(186, 218, 244, 0)']
            ], 24);

        const meltStart = h - 18;
        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          const fadeIn = clamp((p.y + 4) / 16, 0, 1);
          const fadeOut = p.y > meltStart ? clamp(1 - (p.y - meltStart) / 16, 0, 1) : 1;
          const alpha = p.alpha * fadeIn * fadeOut;
          if (alpha <= 0.015) continue;

          const sprite = p.depth > 0.5 ? spriteNear : spriteFar;
          if (!sprite) continue;
          // 落到雪帽上平滑收拢消融
          const drawR = p.r * (0.68 + 0.32 * fadeOut) * 2.2;
          ctx.globalAlpha = alpha;
          ctx.drawImage(sprite, p.x - drawR, p.y - drawR, drawR * 2, drawR * 2);
        }
        ctx.globalAlpha = 1;
      },

      spawnBurst(w, h) {
        const padX = Math.min(40, w * 0.14);
        const list = [];
        for (let i = 0; i < 10; i += 1) {
          const angle = rand(-Math.PI * 0.82, -Math.PI * 0.18);
          const speed = rand(18, 38);
          list.push({
            x: rand(padX, Math.max(padX + 16, w - padX)),
            y: h - rand(4, 7),
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            r: rand(1.1, 2.0),
            life: 0,
            maxLife: rand(0.75, 1.15)
          });
        }
        return list;
      },

      updateBurst(bursts, dt) {
        const drag = Math.pow(0.26, dt);
        for (let i = bursts.length - 1; i >= 0; i -= 1) {
          const b = bursts[i];
          b.life += dt;
          if (b.life >= b.maxLife) {
            bursts.splice(i, 1);
            continue;
          }
          b.vx *= drag;
          b.vy = b.vy * drag + 22 * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
        }
      },

      renderBurst(ctx, bursts, env) {
        const isLight = env.backdropIsLight;
        const sprite = isLight
          ? getRadialSprite('frost_snow_light_near', [
              [0, 'rgba(130, 170, 204, 0.92)'],
              [0.42, 'rgba(154, 192, 222, 0.46)'],
              [1, 'rgba(154, 192, 222, 0)']
            ], 28)
          : getRadialSprite('frost_snow_dark_near', [
              [0, 'rgba(248, 252, 255, 0.96)'],
              [0.42, 'rgba(208, 232, 250, 0.42)'],
              [1, 'rgba(208, 232, 250, 0)']
            ], 28);
        if (!sprite) return;

        for (let i = 0; i < bursts.length; i += 1) {
          const b = bursts[i];
          const progress = b.life / b.maxLife;
          const alpha = (1 - progress) * (1 - progress) * 0.78;
          if (alpha <= 0.015) continue;
          const drawR = b.r * (2.2 - progress * 0.7);
          ctx.globalAlpha = alpha;
          ctx.drawImage(sprite, b.x - drawR, b.y - drawR, drawR * 2, drawR * 2);
        }
        ctx.globalAlpha = 1;
      }
    }
  });

  /* ==========================================================================
     主题 2：spring_rain（春雨雾窗 · 凝露）
     ========================================================================== */
  registerTheme({
    id: 'spring_rain',
    animatedTopRim: true,

    getRimStyle({ surfaceIsLight, accumulation, isTyping }) {
      const boost = (isTyping ? 0.07 : 0) + accumulation * 0.05;
      if (surfaceIsLight) {
        return {
          outerBorder: `rgba(112, 148, 154, ${(0.38 + boost).toFixed(3)})`,
          innerBorder: `rgba(255, 255, 255, ${(0.78 + boost * 0.35).toFixed(3)})`,
          topHighlight: 'rgba(246, 252, 252, 0.92)',
          outerGlow: `rgba(124, 162, 168, ${(0.12 + boost * 0.45).toFixed(3)})`,
          innerTint: 'rgba(156, 192, 198, 0.09)'
        };
      }
      return {
        outerBorder: `rgba(164, 204, 212, ${(0.28 + boost).toFixed(3)})`,
        innerBorder: `rgba(224, 246, 250, ${(0.20 + boost * 0.35).toFixed(3)})`,
        topHighlight: 'rgba(222, 244, 248, 0.40)',
        outerGlow: `rgba(136, 182, 190, ${(0.11 + boost * 0.4).toFixed(3)})`,
        innerTint: 'rgba(168, 208, 214, 0.07)'
      };
    },

    /**
     * 第 1 层 · 青灰水润边线 + 悬垂微水珠（偶有单颗微珠缓慢凝大后淡出消失）
     */
    renderTopRim(ctx, env) {
      const { width, topRimHeight, baseY, radius, backdropIsLight, accumulation, nowSec } = env;
      ctx.clearRect(0, 0, width, topRimHeight);
      if (width < 80) return;

      const { startX, endX, span } = getTopRimSpan(width, radius);
      const accum = clamp(accumulation, 0, 1);

      // 1. 极淡青灰水润边线 + 上沿细水膜反光
      const lineGrad = ctx.createLinearGradient(startX, 0, endX, 0);
      if (backdropIsLight) {
        lineGrad.addColorStop(0, 'rgba(104, 142, 150, 0)');
        lineGrad.addColorStop(0.12, 'rgba(104, 142, 150, 0.44)');
        lineGrad.addColorStop(0.5, 'rgba(122, 158, 166, 0.50)');
        lineGrad.addColorStop(0.88, 'rgba(104, 142, 150, 0.44)');
        lineGrad.addColorStop(1, 'rgba(104, 142, 150, 0)');
      } else {
        lineGrad.addColorStop(0, 'rgba(178, 214, 222, 0)');
        lineGrad.addColorStop(0.12, 'rgba(178, 214, 222, 0.38)');
        lineGrad.addColorStop(0.5, 'rgba(206, 234, 240, 0.46)');
        lineGrad.addColorStop(0.88, 'rgba(178, 214, 222, 0.38)');
        lineGrad.addColorStop(1, 'rgba(178, 214, 222, 0)');
      }

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(startX, baseY);
      ctx.lineTo(endX, baseY);
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 1.4 + accum * 0.45;
      ctx.lineCap = 'round';
      ctx.stroke();

      // 水膜顶部 0.8px 微高光丝线
      const wetGloss = ctx.createLinearGradient(startX, 0, endX, 0);
      wetGloss.addColorStop(0, 'rgba(255, 255, 255, 0)');
      wetGloss.addColorStop(0.18, backdropIsLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(232, 248, 252, 0.42)');
      wetGloss.addColorStop(0.82, backdropIsLight ? 'rgba(255, 255, 255, 0.72)' : 'rgba(232, 248, 252, 0.42)');
      wetGloss.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.beginPath();
      ctx.moveTo(startX + 6, baseY - 0.8);
      ctx.lineTo(endX - 6, baseY - 0.8);
      ctx.strokeStyle = wetGloss;
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // 2. 挂在顶边的小巧透明微水珠（部分静谧附着，偶有单颗缓慢凝大后消失）
      const anchors = [
        { u: 0.11, r: 1.8, swell: false },
        { u: 0.24, r: 2.3, swell: true, period: 9.5, offset: 1.2 },
        { u: 0.43, r: 1.6, swell: false },
        { u: 0.67, r: 2.4, swell: true, period: 11.2, offset: 5.8 },
        { u: 0.86, r: 1.9, swell: false },
        // 随对话微积累渐现的 2 颗额外小水珠
        { u: 0.34, r: 1.75, swell: false, minAccum: 0.32 },
        { u: 0.77, r: 1.85, swell: false, minAccum: 0.68 }
      ];

      for (let i = 0; i < anchors.length; i += 1) {
        const item = anchors[i];
        let visibility = 1;
        if (item.minAccum !== undefined) {
          visibility = clamp((accum - item.minAccum + 0.16) / 0.24, 0, 1);
          if (visibility <= 0.02) continue;
        }

        const x = startX + span * item.u;
        let rx = item.r * (0.94 + accum * 0.12);
        let ry = rx * 0.92;
        let y = baseY + ry * 0.56;
        let alpha = 0.88 * visibility;

        if (item.swell) {
          // 慢周期凝大后轻柔消失：0~0.68 缓慢凝大，0.68~0.84 下坠微融，0.84~1.0 重新酝酿
          const cycle = ((nowSec + item.offset) % item.period) / item.period;
          if (cycle < 0.68) {
            const grow = cycle / 0.68;
            const ease = grow * grow * (3 - 2 * grow);
            const scale = 0.62 + ease * 0.76;
            rx *= scale;
            ry *= scale * (1 + ease * 0.16);
            y = baseY + ry * (0.45 + ease * 0.35);
            alpha *= 0.48 + ease * 0.52;
          } else if (cycle < 0.84) {
            const drop = (cycle - 0.68) / 0.16;
            rx *= 1.38 * (1 - drop * 0.35);
            ry *= 1.56 * (1 - drop * 0.25);
            y = baseY + ry * 0.8 + drop * 3.2;
            alpha *= (1 - drop) * (1 - drop);
          } else {
            // 酝酿静默期仅留极微湿润点
            const regen = (cycle - 0.84) / 0.16;
            rx *= 0.4 + regen * 0.22;
            ry *= 0.4 + regen * 0.22;
            y = baseY + ry * 0.45;
            alpha *= regen * 0.48;
          }
        } else {
          // 静态挂珠极轻微呼吸感
          const breathe = 0.96 + 0.04 * Math.sin(nowSec * 0.8 + i * 1.9);
          rx *= breathe;
          ry *= breathe;
        }

        drawDewDrop(ctx, x, y, rx, ry, backdropIsLight, alpha);
      }
      ctx.restore();
    },

    /**
     * 第 2 层 · 内部边角雾窗与凝露水珠（左右角落薄雾 + 错落折射小水珠，随对话多 1~2 颗）
     */
    renderInnerCorners(ctx, env) {
      const { width, height, surfaceIsLight, accumulation } = env;
      ctx.clearRect(0, 0, width, height);
      if (width < 120 || height < 40) return;

      const accum = clamp(accumulation, 0, 1);
      const rightReach = Math.min(width * 0.18, 116);
      const leftReach = Math.min(width * 0.16, 102);

      // 1. 极淡雾窗潮气薄雾（贴合左右圆角，向中央平滑归零）
      const mistRgb = surfaceIsLight ? '156, 188, 192' : '188, 220, 226';
      const mistCorners = [
        { x: 0, y: 0, r: leftReach * 0.95, a: surfaceIsLight ? 0.14 : 0.11 },
        { x: width, y: 0, r: rightReach * 1.0, a: surfaceIsLight ? 0.16 : 0.12 },
        { x: 0, y: height, r: leftReach * 0.62, a: surfaceIsLight ? 0.09 : 0.07 },
        { x: width, y: height, r: rightReach * 0.66, a: surfaceIsLight ? 0.10 : 0.08 }
      ];
      for (let i = 0; i < mistCorners.length; i += 1) {
        const m = mistCorners[i];
        const grad = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r);
        grad.addColorStop(0, `rgba(${mistRgb}, ${(m.a * (1 + accum * 0.2)).toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(${mistRgb}, ${(m.a * 0.35).toFixed(3)})`);
        grad.addColorStop(1, `rgba(${mistRgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, width, height);
      }

      // 2. 错落排布的半透明折射凝露水珠（避开中央打字区与底部按钮区）
      const topH = Math.min(height * 0.48, 46);
      const drops = [
        // 左上角错落组
        { x: 14, y: 12, rx: 4.1, ry: 3.7, a: 0.88 },
        { x: 25, y: 8, rx: 2.2, ry: 2.1, a: 0.78 },
        { x: 9, y: Math.min(25, topH * 0.68), rx: 2.6, ry: 2.8, a: 0.76 },
        { x: 35, y: 15, rx: 1.7, ry: 1.6, a: 0.62 },
        // 右上角错落组（略疏朗丰富）
        { x: width - 16, y: 13, rx: 4.6, ry: 4.2, a: 0.90 },
        { x: width - 29, y: 9, rx: 2.6, ry: 2.4, a: 0.80 },
        { x: width - 11, y: Math.min(27, topH * 0.74), rx: 2.9, ry: 3.1, a: 0.78 },
        { x: width - 42, y: 14, rx: 1.8, ry: 1.7, a: 0.62 },
        // 下方圆角极小余韵微珠
        { x: 12, y: height - 9, rx: 1.9, ry: 1.7, a: 0.54 },
        { x: width - 13, y: height - 10, rx: 2.1, ry: 1.9, a: 0.56 },
        // 对话微积累额外凝结的 2 颗小凝露
        { x: 21, y: Math.min(22, topH * 0.62), rx: 2.1, ry: 2.0, a: 0.76, minAccum: 0.30 },
        { x: width - 25, y: Math.min(24, topH * 0.66), rx: 2.5, ry: 2.4, a: 0.82, minAccum: 0.65 }
      ];

      for (let i = 0; i < drops.length; i += 1) {
        const d = drops[i];
        // 严格防越界侵入中央区域
        if (d.x > leftReach && d.x < width - rightReach) continue;
        let vis = 1;
        if (d.minAccum !== undefined) {
          vis = clamp((accum - d.minAccum + 0.16) / 0.24, 0, 1);
          if (vis <= 0.02) continue;
        }
        drawDewDrop(ctx, d.x, d.y, d.rx, d.ry, surfaceIsLight, d.a * vis);
      }
    },

    motion: {
      densityCounts: { 1: 10, 2: 17, 3: 25 },

      spawn(w, h, initialScatter) {
        return {
          x: rand(12, Math.max(24, w - 6)),
          y: initialScatter ? rand(-8, h - 6) : rand(-18, -2),
          len: rand(11, 21),
          speed: rand(72, 118),
          width: rand(0.7, 1.0),
          alpha: rand(0.22, 0.42),
          // 轻微斜雨角（微向左下倾斜约 13°）
          slant: -0.23 + rand(-0.03, 0.03)
        };
      },

      update(particles, extras, dt, _nowSec, w, h, speedScale) {
        if (!extras.ripples) extras.ripples = [];
        const hitY = h - 4;

        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          const step = p.speed * speedScale * dt;
          p.y += step;
          p.x += step * p.slant;

          if (p.y >= hitY) {
            // 落到输入框上沿时偶尔激起微小水纹涟漪
            if (p.x > 16 && p.x < w - 16 && extras.ripples.length < 10 && Math.random() < 0.36) {
              extras.ripples.push({
                x: p.x,
                y: hitY + rand(-0.6, 0.8),
                r: 1.6,
                maxR: rand(5.0, 8.2),
                life: 0,
                maxLife: rand(0.42, 0.62)
              });
            }
            p.x = rand(18, Math.max(30, w + 8));
            p.y = rand(-22, -4);
          }
        }

        for (let i = extras.ripples.length - 1; i >= 0; i -= 1) {
          const rp = extras.ripples[i];
          rp.life += dt;
          if (rp.life >= rp.maxLife) {
            extras.ripples.splice(i, 1);
          }
        }
      },

      render(ctx, particles, extras, _nowSec, _w, h, env) {
        const isLight = env.backdropIsLight;
        const rainRgb = isLight ? '98, 136, 146' : '202, 232, 240';

        // 1. 极低透明度斜向细雨丝（尾端渐隐）
        ctx.lineCap = 'round';
        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          const topFade = clamp((p.y + 6) / 18, 0, 1);
          const bottomFade = p.y > h - 10 ? clamp((h - p.y) / 10, 0, 1) : 1;
          const alpha = p.alpha * topFade * bottomFade;
          if (alpha <= 0.015) continue;

          const tailX = p.x - p.len * p.slant;
          const tailY = p.y - p.len;
          const grad = ctx.createLinearGradient(tailX, tailY, p.x, p.y);
          grad.addColorStop(0, `rgba(${rainRgb}, 0)`);
          grad.addColorStop(0.65, `rgba(${rainRgb}, ${(alpha * 0.55).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${rainRgb}, ${alpha.toFixed(3)})`);

          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(p.x, p.y);
          ctx.strokeStyle = grad;
          ctx.lineWidth = p.width;
          ctx.stroke();
        }

        // 2. 落沿微小水纹涟漪
        const ripples = extras.ripples || [];
        for (let i = 0; i < ripples.length; i += 1) {
          const rp = ripples[i];
          const progress = rp.life / rp.maxLife;
          const ease = 1 - Math.pow(1 - progress, 2);
          const rx = rp.r + (rp.maxR - rp.r) * ease;
          const ry = Math.max(0.8, rx * 0.26);
          const alpha = (1 - progress) * (isLight ? 0.44 : 0.42);
          if (alpha <= 0.015) continue;

          ctx.beginPath();
          ctx.ellipse(rp.x, rp.y, rx, ry, 0, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(${rainRgb}, ${alpha.toFixed(3)})`;
          ctx.lineWidth = 0.8;
          ctx.stroke();
        }
      },

      spawnBurst(w, h) {
        const padX = Math.min(40, w * 0.14);
        const list = [];
        // 雨檐震落微珠 + 2 个小涟漪
        for (let i = 0; i < 8; i += 1) {
          const angle = rand(-Math.PI * 0.84, -Math.PI * 0.16);
          const speed = rand(22, 46);
          list.push({
            kind: 'drop',
            x: rand(padX, Math.max(padX + 16, w - padX)),
            y: h - 4,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            r: rand(1.1, 2.0),
            life: 0,
            maxLife: rand(0.55, 0.92)
          });
        }
        for (let i = 0; i < 3; i += 1) {
          list.push({
            kind: 'ripple',
            x: rand(padX, Math.max(padX + 16, w - padX)),
            y: h - 4,
            r: 2.0,
            maxR: rand(7.5, 11.5),
            life: 0,
            maxLife: rand(0.48, 0.68)
          });
        }
        return list;
      },

      updateBurst(bursts, dt) {
        for (let i = bursts.length - 1; i >= 0; i -= 1) {
          const b = bursts[i];
          b.life += dt;
          if (b.life >= b.maxLife) {
            bursts.splice(i, 1);
            continue;
          }
          if (b.kind === 'drop') {
            b.vx *= Math.pow(0.45, dt);
            b.vy += 88 * dt;
            b.x += b.vx * dt;
            b.y += b.vy * dt;
          }
        }
      },

      renderBurst(ctx, bursts, env) {
        const isLight = env.backdropIsLight;
        const rgb = isLight ? '98, 136, 146' : '212, 238, 246';

        for (let i = 0; i < bursts.length; i += 1) {
          const b = bursts[i];
          const progress = b.life / b.maxLife;
          const alpha = (1 - progress) * (1 - progress);
          if (alpha <= 0.02) continue;

          if (b.kind === 'ripple') {
            const rx = b.r + (b.maxR - b.r) * (1 - Math.pow(1 - progress, 2));
            ctx.beginPath();
            ctx.ellipse(b.x, b.y, rx, rx * 0.25, 0, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(${rgb}, ${(alpha * 0.52).toFixed(3)})`;
            ctx.lineWidth = 0.85;
            ctx.stroke();
          } else {
            drawDewDrop(ctx, b.x, b.y, b.r, b.r * 1.05, isLight, alpha * 0.88);
          }
        }
      }
    }
  });

  /* ==========================================================================
     主题 3：starlight_mist（浅夜星雾 · 极光，去贴纸版）
     ========================================================================== */
  registerTheme({
    id: 'starlight_mist',
    animatedTopRim: true,

    getRimStyle({ surfaceIsLight, accumulation, isTyping }) {
      const boost = (isTyping ? 0.07 : 0) + accumulation * 0.05;
      if (surfaceIsLight) {
        return {
          outerBorder: `rgba(130, 134, 186, ${(0.38 + boost).toFixed(3)})`,
          innerBorder: `rgba(250, 250, 255, ${(0.74 + boost * 0.35).toFixed(3)})`,
          topHighlight: 'rgba(232, 244, 252, 0.88)',
          outerGlow: `rgba(128, 152, 198, ${(0.13 + boost * 0.45).toFixed(3)})`,
          innerTint: 'rgba(154, 150, 206, 0.09)'
        };
      }
      return {
        outerBorder: `rgba(170, 168, 224, ${(0.28 + boost).toFixed(3)})`,
        innerBorder: `rgba(226, 238, 252, ${(0.20 + boost * 0.35).toFixed(3)})`,
        topHighlight: 'rgba(210, 236, 248, 0.42)',
        outerGlow: `rgba(146, 166, 218, ${(0.13 + boost * 0.45).toFixed(3)})`,
        innerTint: 'rgba(164, 158, 218, 0.08)'
      };
    },

    /**
     * 第 1 层 · 雾紫与浅青蓝交织的柔纱极光微光带（缓慢轻柔起伏，无塑料感）
     */
    renderTopRim(ctx, env) {
      const { width, topRimHeight, baseY, radius, backdropIsLight, accumulation, nowSec } = env;
      ctx.clearRect(0, 0, width, topRimHeight);
      if (width < 80) return;

      const { startX, endX, span } = getTopRimSpan(width, radius);
      const accum = clamp(accumulation, 0, 1);
      const samples = Math.min(110, Math.max(44, Math.round(span / 7)));

      // 绘制两层交错缓慢起伏的柔纱丝带（雾薰衣草紫 + 浅海青蓝）
      const ribbons = [
        {
          phaseSpeed: 0.42,
          freq1: 2.1,
          freq2: 4.3,
          shift: 0.3,
          amp: 4.4 + accum * 1.6,
          topColor: backdropIsLight ? 'rgba(142, 130, 192, 0)' : 'rgba(176, 162, 232, 0)',
          midColor: backdropIsLight
            ? `rgba(142, 130, 192, ${(0.28 + accum * 0.08).toFixed(3)})`
            : `rgba(176, 162, 232, ${(0.30 + accum * 0.09).toFixed(3)})`,
          baseColor: backdropIsLight
            ? `rgba(136, 126, 186, ${(0.08 + accum * 0.04).toFixed(3)})`
            : `rgba(162, 152, 224, ${(0.10 + accum * 0.04).toFixed(3)})`
        },
        {
          phaseSpeed: 0.34,
          freq1: 2.6,
          freq2: 5.1,
          shift: 2.2,
          amp: 3.8 + accum * 1.4,
          topColor: backdropIsLight ? 'rgba(104, 164, 186, 0)' : 'rgba(136, 206, 224, 0)',
          midColor: backdropIsLight
            ? `rgba(104, 164, 186, ${(0.24 + accum * 0.08).toFixed(3)})`
            : `rgba(136, 206, 224, ${(0.28 + accum * 0.08).toFixed(3)})`,
          baseColor: backdropIsLight
            ? `rgba(104, 164, 186, ${(0.07 + accum * 0.03).toFixed(3)})`
            : `rgba(136, 206, 224, ${(0.08 + accum * 0.03).toFixed(3)})`
        }
      ];

      ctx.save();
      for (let r = 0; r < ribbons.length; r += 1) {
        const rb = ribbons[r];
        ctx.beginPath();
        ctx.moveTo(startX, baseY + 0.8);
        for (let i = 0; i <= samples; i += 1) {
          const u = i / samples;
          const x = startX + span * u;
          const taper = Math.pow(Math.sin(Math.PI * u), 0.9);
          const wave =
            0.58 +
            0.28 * Math.sin(u * Math.PI * rb.freq1 + nowSec * rb.phaseSpeed + rb.shift) +
            0.14 * Math.cos(u * Math.PI * rb.freq2 - nowSec * rb.phaseSpeed * 0.72);
          const h = rb.amp * wave * taper;
          ctx.lineTo(x, baseY - h);
        }
        ctx.lineTo(endX, baseY + 0.8);
        ctx.closePath();

        const grad = ctx.createLinearGradient(0, baseY - rb.amp - 1, 0, baseY + 1);
        grad.addColorStop(0, rb.topColor);
        grad.addColorStop(0.55, rb.midColor);
        grad.addColorStop(1, rb.baseColor);
        ctx.fillStyle = grad;
        ctx.fill();
      }

      // 紧贴上沿的一道极细银雾微光丝线（两头渐隐，无荧光管硬边）
      const seamGrad = ctx.createLinearGradient(startX, 0, endX, 0);
      if (backdropIsLight) {
        seamGrad.addColorStop(0, 'rgba(132, 134, 188, 0)');
        seamGrad.addColorStop(0.2, 'rgba(132, 134, 188, 0.42)');
        seamGrad.addColorStop(0.55, 'rgba(108, 164, 186, 0.46)');
        seamGrad.addColorStop(0.84, 'rgba(146, 136, 194, 0.38)');
        seamGrad.addColorStop(1, 'rgba(132, 134, 188, 0)');
      } else {
        seamGrad.addColorStop(0, 'rgba(186, 182, 238, 0)');
        seamGrad.addColorStop(0.2, 'rgba(186, 182, 238, 0.44)');
        seamGrad.addColorStop(0.55, 'rgba(154, 214, 232, 0.50)');
        seamGrad.addColorStop(0.84, 'rgba(202, 190, 242, 0.40)');
        seamGrad.addColorStop(1, 'rgba(186, 182, 238, 0)');
      }
      ctx.beginPath();
      ctx.moveTo(startX, baseY);
      ctx.lineTo(endX, baseY);
      ctx.strokeStyle = seamGrad;
      ctx.lineWidth = 0.95;
      ctx.stroke();
      ctx.restore();
    },

    /**
     * 第 2 层 · 内部边角星云轻晕 + 0.8px 极细星座连线与针尖星点 + 极细银白新月弧
     */
    renderInnerCorners(ctx, env) {
      const { width, height, surfaceIsLight, accumulation } = env;
      ctx.clearRect(0, 0, width, height);
      if (width < 120 || height < 40) return;

      const accum = clamp(accumulation, 0, 1);
      const rightReach = Math.min(width * 0.20, 128);
      const leftReach = Math.min(width * 0.16, 104);
      const topH = Math.min(height * 0.58, 56);

      // 1. 低饱和细腻星云轻晕（仅分布于左右边缘，向中间完全淡出）
      const nebulae = [
        { x: width - 10, y: 8, r: rightReach * 0.95, rgb: surfaceIsLight ? '138, 132, 194' : '164, 152, 224', a: surfaceIsLight ? 0.14 : 0.13 },
        { x: width - 38, y: 18, r: rightReach * 0.68, rgb: surfaceIsLight ? '106, 166, 188' : '124, 194, 214', a: surfaceIsLight ? 0.10 : 0.10 },
        { x: 12, y: 10, r: leftReach * 0.90, rgb: surfaceIsLight ? '122, 156, 188' : '142, 182, 218', a: surfaceIsLight ? 0.12 : 0.11 },
        { x: width - 10, y: height - 8, r: rightReach * 0.55, rgb: surfaceIsLight ? '146, 138, 196' : '168, 156, 226', a: surfaceIsLight ? 0.07 : 0.07 }
      ];
      for (let i = 0; i < nebulae.length; i += 1) {
        const n = nebulae[i];
        const g = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, n.r);
        g.addColorStop(0, `rgba(${n.rgb}, ${(n.a * (1 + accum * 0.22)).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(${n.rgb}, ${(n.a * 0.32).toFixed(3)})`);
        g.addColorStop(1, `rgba(${n.rgb}, 0)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      }

      // 2. 右上角：0.8px 极细星座连线与针尖星点
      const starRgb = surfaceIsLight ? '110, 118, 174' : '232, 238, 255';
      const lineRgb = surfaceIsLight ? '124, 132, 186' : '196, 208, 244';
      const constellation = [
        { x: width - 16, y: 12, r: 1.35 },
        { x: width - 34, y: 19, r: 1.05 },
        { x: width - 54, y: 11, r: 1.2 },
        { x: width - 74, y: Math.min(24, topH * 0.52), r: 0.95 },
        { x: width - 25, y: Math.min(32, topH * 0.68), r: 0.9 }
      ].filter((pt) => pt.x >= width - rightReach + 8);

      ctx.save();
      ctx.strokeStyle = `rgba(${lineRgb}, ${(0.28 + accum * 0.14).toFixed(3)})`;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      if (constellation.length >= 2) {
        ctx.moveTo(constellation[0].x, constellation[0].y);
        for (let i = 1; i < Math.min(4, constellation.length); i += 1) {
          ctx.lineTo(constellation[i].x, constellation[i].y);
        }
        if (constellation.length >= 5) {
          ctx.moveTo(constellation[1].x, constellation[1].y);
          ctx.lineTo(constellation[4].x, constellation[4].y);
        }
      }
      ctx.stroke();

      // 绘制针尖星点（含极淡柔晕）
      const extraStars = [
        { x: width - 11, y: Math.min(25, topH * 0.55), r: 0.75 },
        { x: width - 44, y: 6, r: 0.7 },
        { x: 30, y: 9, r: 0.95 },
        { x: 42, y: Math.min(18, topH * 0.42), r: 0.75 },
        { x: 11, y: Math.min(27, topH * 0.62), r: 0.8 },
        { x: width - 16, y: height - 10, r: 0.85 }
      ];
      const allStars = constellation.concat(extraStars);
      const starBrightness = 1 + accum * 0.28;

      for (let i = 0; i < allStars.length; i += 1) {
        const s = allStars[i];
        const haloR = s.r * 3.2;
        const hg = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, haloR);
        hg.addColorStop(0, `rgba(${starRgb}, ${clamp(0.55 * starBrightness, 0, 0.85).toFixed(3)})`);
        hg.addColorStop(1, `rgba(${starRgb}, 0)`);
        ctx.fillStyle = hg;
        ctx.beginPath();
        ctx.arc(s.x, s.y, haloR, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = surfaceIsLight
          ? `rgba(255, 255, 255, ${clamp(0.75 * starBrightness, 0, 0.95).toFixed(3)})`
          : `rgba(250, 252, 255, ${clamp(0.84 * starBrightness, 0, 0.98).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r * 0.78, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. 左上角：一弯极细银白新月弧（去贴纸感：纤细镰刀银线，非粗笨图标）
      const moonX = 18;
      const moonY = 15;
      const moonR = 5.6;
      ctx.save();
      ctx.translate(moonX, moonY);
      ctx.rotate(-0.42);
      // 极淡月晕
      const moonHalo = ctx.createRadialGradient(0, 0, 0, 0, 0, moonR * 2.2);
      moonHalo.addColorStop(
        0,
        surfaceIsLight
          ? `rgba(148, 156, 208, ${(0.16 + accum * 0.08).toFixed(3)})`
          : `rgba(220, 232, 255, ${(0.18 + accum * 0.08).toFixed(3)})`
      );
      moonHalo.addColorStop(1, 'rgba(220, 232, 255, 0)');
      ctx.fillStyle = moonHalo;
      ctx.beginPath();
      ctx.arc(0, 0, moonR * 2.2, 0, Math.PI * 2);
      ctx.fill();

      // 外弧 + 内偏心弧勾勒纤细新月
      ctx.beginPath();
      ctx.arc(0, 0, moonR, 0.42 * Math.PI, 1.58 * Math.PI, false);
      ctx.arc(2.4, 0, moonR * 0.88, 1.46 * Math.PI, 0.54 * Math.PI, true);
      ctx.closePath();
      ctx.fillStyle = surfaceIsLight
        ? `rgba(122, 130, 182, ${(0.56 + accum * 0.16).toFixed(3)})`
        : `rgba(238, 244, 255, ${(0.64 + accum * 0.16).toFixed(3)})`;
      ctx.fill();
      ctx.restore();

      ctx.restore();
    },

    motion: {
      densityCounts: { 1: 11, 2: 18, 3: 26 },

      spawn(w, h, initialScatter) {
        const depth = Math.random();
        return {
          x: rand(16, Math.max(26, w - 16)),
          y: initialScatter ? rand(8, h - 5) : h - rand(2, 12),
          // 针尖级核心半径 0.7px ~ 1.5px
          r: 0.7 + depth * 0.8,
          vy: -(3.6 + depth * 6.4),
          vx: rand(-1.8, 1.8),
          phase: rand(0, Math.PI * 2),
          twinkleSpeed: rand(0.95, 1.85),
          alpha: 0.30 + depth * 0.44,
          colorIndex: Math.floor(Math.random() * 3),
          hasGlint: depth > 0.62 && Math.random() < 0.48
        };
      },

      update(particles, _extras, dt, nowSec, w, h, speedScale) {
        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          p.y += p.vy * speedScale * dt;
          p.x += (p.vx + Math.sin(nowSec * 0.65 + p.phase) * 1.6) * speedScale * dt;
          p.phase += p.twinkleSpeed * dt;

          if (p.y < -4 || p.x < -8 || p.x > w + 8) {
            p.x = rand(16, Math.max(26, w - 16));
            p.y = h - rand(2, 10);
            p.phase = rand(0, Math.PI * 2);
          }
        }
      },

      render(ctx, particles, _extras, _nowSec, _w, h, env) {
        const isLight = env.backdropIsLight;
        const accumBright = 1 + clamp(env.accumulation, 0, 1) * 0.22;
        const sprites = isLight
          ? [
              getRadialSprite('star_mist_l0', [
                [0, 'rgba(116, 122, 184, 0.92)'],
                [0.4, 'rgba(146, 144, 202, 0.38)'],
                [1, 'rgba(146, 144, 202, 0)']
              ], 24),
              getRadialSprite('star_mist_l1', [
                [0, 'rgba(98, 154, 178, 0.90)'],
                [0.4, 'rgba(126, 178, 198, 0.36)'],
                [1, 'rgba(126, 178, 198, 0)']
              ], 24),
              getRadialSprite('star_mist_l2', [
                [0, 'rgba(138, 134, 190, 0.88)'],
                [0.4, 'rgba(176, 178, 218, 0.34)'],
                [1, 'rgba(176, 178, 218, 0)']
              ], 24)
            ]
          : [
              getRadialSprite('star_mist_d0', [
                [0, 'rgba(248, 250, 255, 0.96)'],
                [0.4, 'rgba(182, 174, 236, 0.40)'],
                [1, 'rgba(182, 174, 236, 0)']
              ], 24),
              getRadialSprite('star_mist_d1', [
                [0, 'rgba(244, 252, 255, 0.95)'],
                [0.4, 'rgba(146, 208, 228, 0.38)'],
                [1, 'rgba(146, 208, 228, 0)']
              ], 24),
              getRadialSprite('star_mist_d2', [
                [0, 'rgba(255, 255, 255, 0.96)'],
                [0.4, 'rgba(202, 214, 246, 0.36)'],
                [1, 'rgba(202, 214, 246, 0)']
              ], 24)
            ];

        const glintRgb = isLight ? '122, 130, 188' : '236, 244, 255';

        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          const topFade = clamp(p.y / 20, 0, 1);
          const bottomFade = clamp((h - p.y) / 11, 0, 1);
          const twinkle = 0.24 + 0.76 * (0.5 + 0.5 * Math.sin(p.phase));
          const alpha = clamp(p.alpha * twinkle * topFade * bottomFade * accumBright, 0, 0.95);
          if (alpha <= 0.015) continue;

          const sprite = sprites[p.colorIndex % sprites.length];
          if (sprite) {
            const haloR = p.r * (2.6 + twinkle * 0.9);
            ctx.globalAlpha = alpha;
            ctx.drawImage(sprite, p.x - haloR, p.y - haloR, haloR * 2, haloR * 2);
          }

          // 极细十字微芒（仅在波峰偶闪，纤细克制无贴纸感）
          if (p.hasGlint && twinkle > 0.80) {
            const gAlpha = ((twinkle - 0.80) / 0.20) * alpha * 0.68;
            const arm = p.r * 3.1;
            ctx.globalAlpha = 1;
            ctx.strokeStyle = `rgba(${glintRgb}, ${gAlpha.toFixed(3)})`;
            ctx.lineWidth = 0.65;
            ctx.beginPath();
            ctx.moveTo(p.x - arm, p.y);
            ctx.lineTo(p.x + arm, p.y);
            ctx.moveTo(p.x, p.y - arm);
            ctx.lineTo(p.x, p.y + arm);
            ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
      },

      spawnBurst(w, h) {
        const padX = Math.min(40, w * 0.14);
        const list = [];
        for (let i = 0; i < 10; i += 1) {
          const angle = rand(-Math.PI * 0.82, -Math.PI * 0.18);
          const speed = rand(14, 34);
          list.push({
            x: rand(padX, Math.max(padX + 16, w - padX)),
            y: h - rand(4, 7),
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            r: rand(0.9, 1.6),
            colorIndex: Math.floor(Math.random() * 3),
            life: 0,
            maxLife: rand(0.8, 1.25)
          });
        }
        return list;
      },

      updateBurst(bursts, dt) {
        const drag = Math.pow(0.30, dt);
        for (let i = bursts.length - 1; i >= 0; i -= 1) {
          const b = bursts[i];
          b.life += dt;
          if (b.life >= b.maxLife) {
            bursts.splice(i, 1);
            continue;
          }
          b.vx *= drag;
          b.vy = b.vy * drag - 9 * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
        }
      },

      renderBurst(ctx, bursts, env) {
        const isLight = env.backdropIsLight;
        const sprite = isLight
          ? getRadialSprite('star_mist_l0', [
              [0, 'rgba(116, 122, 184, 0.92)'],
              [0.4, 'rgba(146, 144, 202, 0.38)'],
              [1, 'rgba(146, 144, 202, 0)']
            ], 24)
          : getRadialSprite('star_mist_d0', [
              [0, 'rgba(248, 250, 255, 0.96)'],
              [0.4, 'rgba(182, 174, 236, 0.40)'],
              [1, 'rgba(182, 174, 236, 0)']
            ], 24);
        const glintRgb = isLight ? '122, 130, 188' : '236, 244, 255';

        for (let i = 0; i < bursts.length; i += 1) {
          const b = bursts[i];
          const progress = b.life / b.maxLife;
          const alpha = (1 - progress) * (1 - progress) * 0.80;
          if (alpha <= 0.015) continue;

          if (sprite) {
            const drawR = b.r * (3.0 - progress * 0.9);
            ctx.globalAlpha = alpha;
            ctx.drawImage(sprite, b.x - drawR, b.y - drawR, drawR * 2, drawR * 2);
          }

          if (progress < 0.55) {
            const arm = b.r * 2.8 * (1 - progress);
            ctx.globalAlpha = 1;
            ctx.strokeStyle = `rgba(${glintRgb}, ${(alpha * 0.65).toFixed(3)})`;
            ctx.lineWidth = 0.65;
            ctx.beginPath();
            ctx.moveTo(b.x - arm, b.y);
            ctx.lineTo(b.x + arm, b.y);
            ctx.moveTo(b.x, b.y - arm);
            ctx.lineTo(b.x, b.y + arm);
            ctx.stroke();
          }
        }
        ctx.globalAlpha = 1;
      }
    }
  });

  /* ==========================================================================
     第二批主题共享笔刷：水彩微卷樱瓣 / 水墨细竹叶 / 初秋低饱和小落叶
     ========================================================================== */

  /**
   * 绘制带微卷明暗面与柔和瓣尖缺口的水彩半透明樱花瓣（支持 3D 椭圆翻转透视）
   */
  function drawWatercolorPetal(ctx, x, y, size, rot, flipCos, isLight, alpha, curl = false) {
    const a = clamp(alpha, 0, 1);
    if (a <= 0.015 || size <= 0.6) return;

    const absFlip = Math.abs(flipCos);
    const scaleY = 0.24 + 0.76 * absFlip;
    const facingBack = flipCos < 0;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(1, scaleY);

    // 柔和底影（仅静卧或微卷花瓣时轻压一层极淡投影）
    if (curl) {
      ctx.beginPath();
      ctx.ellipse(size * 0.1, size * 0.24, size * 0.74, size * 0.44, 0.12, 0, Math.PI * 2);
      ctx.fillStyle = isLight
        ? `rgba(148, 108, 114, ${(a * 0.16).toFixed(3)})`
        : `rgba(16, 10, 14, ${(a * 0.24).toFixed(3)})`;
      ctx.fill();
    }

    // 樱瓣自然微缺口轮廓
    ctx.beginPath();
    ctx.moveTo(0, size * 0.92);
    ctx.bezierCurveTo(size * 0.78, size * 0.56, size * 0.86, -size * 0.34, size * 0.28, -size * 0.86);
    ctx.quadraticCurveTo(size * 0.08, -size * 0.66, 0, -size * 0.54);
    ctx.quadraticCurveTo(-size * 0.08, -size * 0.66, -size * 0.28, -size * 0.86);
    ctx.bezierCurveTo(-size * 0.86, -size * 0.34, -size * 0.78, size * 0.56, 0, size * 0.92);
    ctx.closePath();

    const grad = ctx.createLinearGradient(-size * 0.4, -size * 0.9, size * 0.4, size * 0.9);
    if (isLight) {
      if (facingBack) {
        grad.addColorStop(0, `rgba(214, 158, 168, ${(a * 0.88).toFixed(3)})`);
        grad.addColorStop(1, `rgba(244, 224, 226, ${(a * 0.54).toFixed(3)})`);
      } else {
        grad.addColorStop(0, `rgba(232, 178, 188, ${(a * 0.92).toFixed(3)})`);
        grad.addColorStop(0.55, `rgba(246, 214, 218, ${(a * 0.78).toFixed(3)})`);
        grad.addColorStop(1, `rgba(255, 244, 243, ${(a * 0.52).toFixed(3)})`);
      }
    } else {
      if (facingBack) {
        grad.addColorStop(0, `rgba(224, 182, 192, ${(a * 0.76).toFixed(3)})`);
        grad.addColorStop(1, `rgba(242, 218, 224, ${(a * 0.40).toFixed(3)})`);
      } else {
        grad.addColorStop(0, `rgba(248, 216, 224, ${(a * 0.86).toFixed(3)})`);
        grad.addColorStop(0.6, `rgba(236, 196, 206, ${(a * 0.68).toFixed(3)})`);
        grad.addColorStop(1, `rgba(255, 242, 245, ${(a * 0.38).toFixed(3)})`);
      }
    }
    ctx.fillStyle = grad;
    ctx.fill();

    // 微卷边缘一抹极细水彩高光与浅脉
    ctx.beginPath();
    ctx.moveTo(0, size * 0.72);
    ctx.quadraticCurveTo(size * 0.08, 0, 0, -size * 0.44);
    ctx.strokeStyle = isLight
      ? `rgba(186, 128, 140, ${(a * 0.28).toFixed(3)})`
      : `rgba(255, 242, 246, ${(a * 0.32).toFixed(3)})`;
    ctx.lineWidth = 0.55;
    ctx.stroke();

    ctx.restore();
  }

  /**
   * 绘制水墨风细长竹叶（饱满起笔、清瘦弧腹、尖锐收锋，自带淡墨晕染渐变）
   */
  function drawInkBambooLeaf(ctx, x, y, angle, length, width, inkRgb, alpha, bend = 0.18) {
    const a = clamp(alpha, 0, 1);
    if (a <= 0.015 || length < 4) return;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    const tipX = length;
    const tipY = length * bend;
    const grad = ctx.createLinearGradient(0, 0, tipX, tipY);
    grad.addColorStop(0, `rgba(${inkRgb}, ${(a * 0.96).toFixed(3)})`);
    grad.addColorStop(0.52, `rgba(${inkRgb}, ${(a * 0.78).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${inkRgb}, ${(a * 0.24).toFixed(3)})`);

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(length * 0.34, -width, tipX, tipY);
    ctx.quadraticCurveTo(length * 0.42, width * 0.62 + tipY * 0.45, 0, 0);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.restore();
  }

  /**
   * 绘制低饱和初秋小落叶（焦糖/浅杏色调，带极细中央叶脉与贴边柔影）
   */
  function drawAutumnLeaf(ctx, x, y, size, rot, flipCos, toneRgb, veinRgb, alpha, grounded = false) {
    const a = clamp(alpha, 0, 1);
    if (a <= 0.015 || size < 1.2) return;

    const scaleY = 0.34 + 0.66 * Math.abs(flipCos);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(1, scaleY);

    if (grounded) {
      ctx.beginPath();
      ctx.ellipse(size * 0.08, size * 0.26, size * 0.92, size * 0.36, 0.06, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(88, 62, 42, ${(a * 0.16).toFixed(3)})`;
      ctx.fill();
    }

    // 柔润杏叶/小榆叶轮廓（自然微弧非卡通锯齿）
    ctx.beginPath();
    ctx.moveTo(-size * 0.95, 0);
    ctx.bezierCurveTo(-size * 0.46, -size * 0.68, size * 0.38, -size * 0.62, size * 0.98, 0);
    ctx.bezierCurveTo(size * 0.38, size * 0.62, -size * 0.46, size * 0.68, -size * 0.95, 0);
    ctx.closePath();

    const grad = ctx.createLinearGradient(-size, -size * 0.4, size, size * 0.4);
    grad.addColorStop(0, `rgba(${toneRgb}, ${(a * 0.94).toFixed(3)})`);
    grad.addColorStop(0.62, `rgba(${toneRgb}, ${(a * 0.72).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${veinRgb}, ${(a * 0.44).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fill();

    // 极细叶柄与主脉
    ctx.beginPath();
    ctx.moveTo(-size * 1.15, size * 0.05);
    ctx.quadraticCurveTo(0, -size * 0.04, size * 0.76, 0);
    ctx.strokeStyle = `rgba(${veinRgb}, ${(a * 0.42).toFixed(3)})`;
    ctx.lineWidth = 0.6;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.restore();
  }

  /* ==========================================================================
     主题 4：sakura_letter（落樱微风 · 花笺）
     ========================================================================== */
  registerTheme({
    id: 'sakura_letter',
    animatedTopRim: false,

    getRimStyle({ surfaceIsLight, accumulation, isTyping }) {
      const boost = (isTyping ? 0.07 : 0) + accumulation * 0.05;
      if (surfaceIsLight) {
        // 手账信笺米白淡粉双细边
        return {
          outerBorder: `rgba(186, 146, 152, ${(0.42 + boost).toFixed(3)})`,
          innerBorder: `rgba(252, 245, 240, ${(0.84 + boost * 0.25).toFixed(3)})`,
          topHighlight: 'rgba(255, 246, 244, 0.92)',
          outerGlow: `rgba(198, 156, 162, ${(0.12 + boost * 0.4).toFixed(3)})`,
          innerTint: 'rgba(222, 182, 188, 0.09)'
        };
      }
      return {
        outerBorder: `rgba(218, 180, 188, ${(0.28 + boost).toFixed(3)})`,
        innerBorder: `rgba(248, 232, 234, ${(0.22 + boost * 0.3).toFixed(3)})`,
        topHighlight: 'rgba(250, 232, 236, 0.38)',
        outerGlow: `rgba(196, 152, 164, ${(0.12 + boost * 0.4).toFixed(3)})`,
        innerTint: 'rgba(226, 188, 198, 0.07)'
      };
    },

    /**
     * 第 1 层 · 一侧水彩浅褐细花枝剪影（≤ 宽度 18%）+ 上沿静卧 1~2 片浅粉落瓣
     */
    renderTopRim(ctx, env) {
      const { width, topRimHeight, baseY, radius, backdropIsLight, accumulation } = env;
      ctx.clearRect(0, 0, width, topRimHeight);
      if (width < 80) return;

      const { startX, endX, span } = getTopRimSpan(width, radius);
      const accum = clamp(accumulation, 0, 1);

      // 1. 极淡信笺茶粉顶沿细边（两头渐隐）
      const lineGrad = ctx.createLinearGradient(startX, 0, endX, 0);
      if (backdropIsLight) {
        lineGrad.addColorStop(0, 'rgba(182, 146, 150, 0)');
        lineGrad.addColorStop(0.14, 'rgba(182, 146, 150, 0.38)');
        lineGrad.addColorStop(0.55, 'rgba(206, 174, 176, 0.30)');
        lineGrad.addColorStop(0.88, 'rgba(182, 146, 150, 0.36)');
        lineGrad.addColorStop(1, 'rgba(182, 146, 150, 0)');
      } else {
        lineGrad.addColorStop(0, 'rgba(232, 198, 206, 0)');
        lineGrad.addColorStop(0.14, 'rgba(232, 198, 206, 0.34)');
        lineGrad.addColorStop(0.55, 'rgba(244, 218, 224, 0.28)');
        lineGrad.addColorStop(0.88, 'rgba(232, 198, 206, 0.34)');
        lineGrad.addColorStop(1, 'rgba(232, 198, 206, 0)');
      }
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(startX, baseY);
      ctx.lineTo(endX, baseY);
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 0.95;
      ctx.stroke();

      // 2. 左侧角落斜搭一小截水彩风浅褐细花枝剪影（严格 ≤ 宽度 18%）
      const branchLen = Math.min(width * 0.165, 112);
      const bx0 = startX + 2;
      const by0 = baseY + 0.5;
      const bx1 = bx0 + branchLen;
      const by1 = baseY - 5.2;

      const branchRgb = backdropIsLight ? '138, 112, 102' : '196, 174, 166';
      const branchGrad = ctx.createLinearGradient(bx0, by0, bx1, by1);
      branchGrad.addColorStop(0, `rgba(${branchRgb}, 0.16)`);
      branchGrad.addColorStop(0.22, `rgba(${branchRgb}, 0.54)`);
      branchGrad.addColorStop(0.75, `rgba(${branchRgb}, 0.42)`);
      branchGrad.addColorStop(1, `rgba(${branchRgb}, 0.08)`);

      // 主细枝（自然微弯）
      ctx.beginPath();
      ctx.moveTo(bx0, by0);
      ctx.bezierCurveTo(
        bx0 + branchLen * 0.34,
        baseY - 4.8,
        bx0 + branchLen * 0.68,
        baseY - 1.2,
        bx1,
        by1
      );
      ctx.strokeStyle = branchGrad;
      ctx.lineWidth = 1.45;
      ctx.lineCap = 'round';
      ctx.stroke();

      // 一缕极细小分叉
      const forkX = bx0 + branchLen * 0.48;
      const forkY = baseY - 3.0;
      const forkEndX = forkX + branchLen * 0.30;
      const forkEndY = baseY - 8.2;
      ctx.beginPath();
      ctx.moveTo(forkX, forkY);
      ctx.quadraticCurveTo(forkX + branchLen * 0.16, baseY - 6.6, forkEndX, forkEndY);
      ctx.strokeStyle = `rgba(${branchRgb}, 0.38)`;
      ctx.lineWidth = 0.9;
      ctx.stroke();

      // 枝梢 2~3 朵水彩淡粉小花苞晕（克制柔润，绝无贴纸感）
      const buds = [
        { x: forkEndX - 1, y: forkEndY + 0.6, r: 3.1, a: 0.64 },
        { x: bx1 - 6, y: by1 + 0.8, r: 2.7, a: 0.58 },
        { x: bx0 + branchLen * 0.66, y: baseY - 3.6, r: 2.3, a: 0.46 + accum * 0.18 }
      ];
      const budRgb = backdropIsLight ? '218, 158, 170' : '244, 204, 214';
      for (let i = 0; i < buds.length; i += 1) {
        const b = buds[i];
        const bg = ctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.r * 1.9);
        bg.addColorStop(0, `rgba(${budRgb}, ${b.a.toFixed(3)})`);
        bg.addColorStop(0.55, `rgba(${budRgb}, ${(b.a * 0.38).toFixed(3)})`);
        bg.addColorStop(1, `rgba(${budRgb}, 0)`);
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r * 1.9, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. 上沿安静卧着 1~2 片浅粉落瓣（随对话微积累可多卧 1 片）
      const restingPetals = [
        { x: startX + span * 0.78, y: baseY - 1.6, s: 4.3, rot: -0.35, a: 0.78 },
        { x: startX + span * 0.84, y: baseY - 1.1, s: 3.2, rot: 0.52, a: 0.64 },
        { x: startX + span * 0.26, y: baseY - 1.3, s: 3.5, rot: 0.24, a: 0.68, minAccum: 0.42 }
      ];
      for (let i = 0; i < restingPetals.length; i += 1) {
        const pt = restingPetals[i];
        let vis = 1;
        if (pt.minAccum !== undefined) {
          vis = clamp((accum - pt.minAccum + 0.18) / 0.26, 0, 1);
          if (vis <= 0.02) continue;
        }
        drawWatercolorPetal(ctx, pt.x, pt.y, pt.s, pt.rot, 0.78, backdropIsLight, pt.a * vis, true);
      }
      ctx.restore();
    },

    /**
     * 第 2 层 · 柔淡茶粉水彩暗晕 + 角落 1~2 片微卷半透明花瓣
     */
    renderInnerCorners(ctx, env) {
      const { width, height, surfaceIsLight, accumulation } = env;
      ctx.clearRect(0, 0, width, height);
      if (width < 120 || height < 40) return;

      const accum = clamp(accumulation, 0, 1);
      const rightReach = Math.min(width * 0.19, 118);
      const leftReach = Math.min(width * 0.16, 100);

      // 1. 柔淡茶粉水彩暗晕（仅分布在左右边缘，中央 100% 干净）
      const teaPinkRgb = surfaceIsLight ? '208, 166, 170' : '218, 176, 186';
      const paperWarmRgb = surfaceIsLight ? '216, 192, 178' : '210, 190, 182';
      const washes = [
        { x: width - 4, y: 4, r: rightReach * 0.96, rgb: teaPinkRgb, a: surfaceIsLight ? 0.15 : 0.12 },
        { x: 4, y: 4, r: leftReach * 0.88, rgb: paperWarmRgb, a: surfaceIsLight ? 0.13 : 0.10 },
        { x: width - 6, y: height - 6, r: rightReach * 0.56, rgb: teaPinkRgb, a: surfaceIsLight ? 0.08 : 0.07 },
        { x: 6, y: height - 6, r: leftReach * 0.52, rgb: teaPinkRgb, a: surfaceIsLight ? 0.07 : 0.06 }
      ];
      for (let i = 0; i < washes.length; i += 1) {
        const wsh = washes[i];
        const g = ctx.createRadialGradient(wsh.x, wsh.y, 0, wsh.x, wsh.y, wsh.r);
        g.addColorStop(0, `rgba(${wsh.rgb}, ${(wsh.a * (1 + accum * 0.18)).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(${wsh.rgb}, ${(wsh.a * 0.34).toFixed(3)})`);
        g.addColorStop(1, `rgba(${wsh.rgb}, 0)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      }

      // 2. 角落 1~2 片微卷半透明花瓣（右上角主韵 + 左上极轻呼应，随对话积累多 1 片微瓣）
      const topH = Math.min(height * 0.44, 42);
      drawWatercolorPetal(
        ctx,
        width - 19,
        Math.min(16, topH * 0.42),
        5.8,
        0.62,
        0.84,
        surfaceIsLight,
        0.66 + accum * 0.12,
        true
      );
      drawWatercolorPetal(
        ctx,
        width - 33,
        Math.min(11, topH * 0.30),
        3.9,
        -0.48,
        0.72,
        surfaceIsLight,
        0.52 + accum * 0.10,
        true
      );

      if (accum > 0.25) {
        const vis = clamp((accum - 0.25) / 0.35, 0, 1);
        drawWatercolorPetal(
          ctx,
          17,
          Math.min(15, topH * 0.40),
          4.2,
          0.95,
          0.76,
          surfaceIsLight,
          0.52 * vis,
          true
        );
      }
    },

    motion: {
      // 严格克制：仅 3~5 片立体翻转浅樱花瓣
      densityCounts: { 1: 3, 2: 4, 3: 5 },

      spawn(w, h, initialScatter) {
        return {
          x: initialScatter ? rand(18, Math.max(28, w - 18)) : rand(-8, w * 0.65),
          y: initialScatter ? rand(6, h - 10) : rand(-6, 16),
          size: rand(3.6, 5.2),
          vx: rand(12, 22),
          vy: rand(5.5, 11.5),
          swayAmp: rand(4, 9),
          swayFreq: rand(0.75, 1.35),
          phase: rand(0, Math.PI * 2),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-0.75, 0.75),
          // 慢速椭圆翻转透视相位
          flipPhase: rand(0, Math.PI * 2),
          flipSpeed: rand(0.95, 1.75),
          alpha: rand(0.42, 0.64)
        };
      },

      update(particles, _extras, dt, nowSec, w, h, speedScale) {
        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          p.x += (p.vx * speedScale + Math.sin(nowSec * p.swayFreq + p.phase) * p.swayAmp) * dt;
          p.y += (p.vy * speedScale + Math.cos(nowSec * p.swayFreq * 0.8 + p.phase) * 2.4) * dt;
          p.rot += p.vRot * speedScale * dt;
          p.flipPhase += p.flipSpeed * speedScale * dt;

          if (p.y > h + 4 || p.x > w + 12) {
            p.x = rand(-8, w * 0.62);
            p.y = rand(-4, 14);
            p.phase = rand(0, Math.PI * 2);
          }
        }
      },

      render(ctx, particles, _extras, _nowSec, _w, h, env) {
        const isLight = env.backdropIsLight;
        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          const fadeIn = clamp((p.y + 6) / 16, 0, 1);
          const fadeOut = p.y > h - 18 ? clamp((h - p.y) / 18, 0, 1) : 1;
          const alpha = p.alpha * fadeIn * fadeOut;
          if (alpha <= 0.015) continue;

          drawWatercolorPetal(
            ctx,
            p.x,
            p.y,
            p.size,
            p.rot,
            Math.cos(p.flipPhase),
            isLight,
            alpha,
            false
          );
        }
      },

      // 发送消息时轻扬起 2~3 片微瓣
      spawnBurst(w, h) {
        const padX = Math.min(44, w * 0.16);
        const count = Math.random() < 0.5 ? 2 : 3;
        const list = [];
        for (let i = 0; i < count; i += 1) {
          const angle = rand(-Math.PI * 0.78, -Math.PI * 0.22);
          const speed = rand(16, 30);
          list.push({
            x: rand(padX, Math.max(padX + 16, w - padX)),
            y: h - rand(4, 7),
            vx: Math.cos(angle) * speed + rand(4, 10),
            vy: Math.sin(angle) * speed,
            size: rand(3.2, 4.5),
            rot: rand(0, Math.PI * 2),
            vRot: rand(-1.8, 1.8),
            flipPhase: rand(0, Math.PI * 2),
            flipSpeed: rand(2.0, 3.2),
            life: 0,
            maxLife: rand(0.95, 1.35)
          });
        }
        return list;
      },

      updateBurst(bursts, dt) {
        const drag = Math.pow(0.34, dt);
        for (let i = bursts.length - 1; i >= 0; i -= 1) {
          const b = bursts[i];
          b.life += dt;
          if (b.life >= b.maxLife) {
            bursts.splice(i, 1);
            continue;
          }
          b.vx *= drag;
          b.vy = b.vy * drag + 11 * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.rot += b.vRot * dt;
          b.flipPhase += b.flipSpeed * dt;
        }
      },

      renderBurst(ctx, bursts, env) {
        const isLight = env.backdropIsLight;
        for (let i = 0; i < bursts.length; i += 1) {
          const b = bursts[i];
          const progress = b.life / b.maxLife;
          const alpha = (1 - progress) * (1 - progress) * 0.74;
          if (alpha <= 0.015) continue;
          drawWatercolorPetal(
            ctx,
            b.x,
            b.y,
            b.size,
            b.rot,
            Math.cos(b.flipPhase),
            isLight,
            alpha,
            false
          );
        }
      }
    }
  });

  /* ==========================================================================
     主题 5：ink_bamboo（素墨竹影 · 云烟）
     ========================================================================== */
  registerTheme({
    id: 'ink_bamboo',
    animatedTopRim: false,
    // 启用低频慢速微风轻曳与发送瞬间的竹影轻颤
    animatedInnerCorners: true,

    getRimStyle({ surfaceIsLight, accumulation, isTyping }) {
      const boost = (isTyping ? 0.07 : 0) + accumulation * 0.04;
      if (surfaceIsLight) {
        // 砚台青灰细边 + 宣纸白内高光
        return {
          outerBorder: `rgba(102, 118, 116, ${(0.40 + boost).toFixed(3)})`,
          innerBorder: `rgba(248, 250, 248, ${(0.78 + boost * 0.3).toFixed(3)})`,
          topHighlight: 'rgba(244, 248, 246, 0.88)',
          outerGlow: `rgba(98, 114, 112, ${(0.11 + boost * 0.35).toFixed(3)})`,
          innerTint: 'rgba(130, 146, 142, 0.08)'
        };
      }
      return {
        outerBorder: `rgba(164, 182, 178, ${(0.26 + boost).toFixed(3)})`,
        innerBorder: `rgba(222, 234, 230, ${(0.18 + boost * 0.3).toFixed(3)})`,
        topHighlight: 'rgba(218, 232, 228, 0.34)',
        outerGlow: `rgba(134, 154, 150, ${(0.10 + boost * 0.35).toFixed(3)})`,
        innerTint: 'rgba(168, 186, 182, 0.06)'
      };
    },

    /**
     * 第 1 层 · 紧贴上沿的远山淡墨脊剪影（随左右圆角自然晕散）
     */
    renderTopRim(ctx, env) {
      const { width, topRimHeight, baseY, radius, backdropIsLight, accumulation } = env;
      ctx.clearRect(0, 0, width, topRimHeight);
      if (width < 80) return;

      const { startX, endX, span } = getTopRimSpan(width, radius);
      const accum = clamp(accumulation, 0, 1);
      const samples = Math.min(120, Math.max(48, Math.round(span / 6)));

      const inkRgb = backdropIsLight ? '84, 98, 96' : '192, 208, 204';

      // 绘制远/近两叠水墨山脊（极低淡、两头顺圆角完全晕散）
      const ridges = [
        {
          height: 5.2 + accum * 1.8,
          alphaTop: backdropIsLight ? 0.24 + accum * 0.06 : 0.22 + accum * 0.06,
          alphaBase: 0.03,
          strokeAlpha: backdropIsLight ? 0.30 : 0.26,
          shape: (u) =>
            0.55 +
            0.35 * Math.sin(u * Math.PI * 1.8 + 0.4) +
            0.22 * Math.sin(u * Math.PI * 4.4 - 1.1)
        },
        {
          height: 3.4 + accum * 1.2,
          alphaTop: backdropIsLight ? 0.34 + accum * 0.06 : 0.30 + accum * 0.06,
          alphaBase: 0.05,
          strokeAlpha: backdropIsLight ? 0.40 : 0.34,
          shape: (u) =>
            0.48 +
            0.34 * Math.cos(u * Math.PI * 2.5 - 0.8) +
            0.18 * Math.sin(u * Math.PI * 6.2 + 0.7)
        }
      ];

      ctx.save();
      for (let r = 0; r < ridges.length; r += 1) {
        const rg = ridges[r];
        const pts = [];
        for (let i = 0; i <= samples; i += 1) {
          const u = i / samples;
          const x = startX + span * u;
          const taper = Math.pow(Math.sin(Math.PI * u), 1.1);
          const h = clamp(rg.height * rg.shape(u) * taper, 0, 9.2);
          pts.push({ x, y: baseY - h });
        }

        ctx.beginPath();
        ctx.moveTo(startX, baseY + 0.6);
        for (let i = 0; i < pts.length; i += 1) {
          ctx.lineTo(pts[i].x, pts[i].y);
        }
        ctx.lineTo(endX, baseY + 0.6);
        ctx.closePath();

        const fillGrad = ctx.createLinearGradient(0, baseY - rg.height - 1, 0, baseY + 1);
        fillGrad.addColorStop(0, `rgba(${inkRgb}, ${rg.alphaTop.toFixed(3)})`);
        fillGrad.addColorStop(0.7, `rgba(${inkRgb}, ${(rg.alphaTop * 0.42).toFixed(3)})`);
        fillGrad.addColorStop(1, `rgba(${inkRgb}, ${rg.alphaBase})`);
        ctx.fillStyle = fillGrad;
        ctx.fill();

        // 远山淡墨山脊线（两端平滑消失）
        ctx.beginPath();
        for (let i = 0; i < pts.length; i += 1) {
          if (i === 0) ctx.moveTo(pts[i].x, pts[i].y);
          else ctx.lineTo(pts[i].x, pts[i].y);
        }
        const strokeGrad = ctx.createLinearGradient(startX, 0, endX, 0);
        strokeGrad.addColorStop(0, `rgba(${inkRgb}, 0)`);
        strokeGrad.addColorStop(0.14, `rgba(${inkRgb}, ${rg.strokeAlpha.toFixed(3)})`);
        strokeGrad.addColorStop(0.86, `rgba(${inkRgb}, ${rg.strokeAlpha.toFixed(3)})`);
        strokeGrad.addColorStop(1, `rgba(${inkRgb}, 0)`);
        ctx.strokeStyle = strokeGrad;
        ctx.lineWidth = 0.85;
        ctx.stroke();
      }
      ctx.restore();
    },

    /**
     * 第 2 层 · 宣纸淡墨晕 + 右上角低透明（15%~25%）水墨细竹叶剪影（微风轻曳 + 发送轻颤）
     */
    renderInnerCorners(ctx, env) {
      const { width, height, surfaceIsLight, accumulation, nowSec, burstImpulse } = env;
      ctx.clearRect(0, 0, width, height);
      if (width < 120 || height < 40) return;

      const accum = clamp(accumulation, 0, 1);
      const rightReach = Math.min(width * 0.20, 128);
      const leftReach = Math.min(width * 0.15, 96);
      const inkRgb = surfaceIsLight ? '66, 82, 80' : '206, 222, 218';

      // 1. 淡淡宣纸墨晕（贴合左右边缘，中央 100% 干净）
      const inkWashes = [
        { x: width - 4, y: 4, r: rightReach * 0.96, a: surfaceIsLight ? 0.12 : 0.10 },
        { x: 4, y: 4, r: leftReach * 0.82, a: surfaceIsLight ? 0.08 : 0.07 },
        { x: width - 4, y: height - 4, r: rightReach * 0.50, a: surfaceIsLight ? 0.06 : 0.05 }
      ];
      for (let i = 0; i < inkWashes.length; i += 1) {
        const wsh = inkWashes[i];
        const g = ctx.createRadialGradient(wsh.x, wsh.y, 0, wsh.x, wsh.y, wsh.r);
        g.addColorStop(0, `rgba(${inkRgb}, ${(wsh.a * (1 + accum * 0.16)).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(${inkRgb}, ${(wsh.a * 0.30).toFixed(3)})`);
        g.addColorStop(1, `rgba(${inkRgb}, 0)`);
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      }

      // 2. 右上角斜探出两三缕低透明（15%~25%）水墨细竹叶剪影（极缓慢微风轻曳 + 发送轻颤）
      const impulse = clamp(burstImpulse || 0, 0, 1);
      const slowSway = Math.sin(nowSec * 0.72) * 0.032 + Math.sin(nowSec * 0.31 + 1.2) * 0.018;
      const flutter = impulse > 0 ? Math.sin(nowSec * 28) * 0.085 * impulse : 0;
      const swayAngle = slowSway + flutter;

      // 竹叶透明度严格克制在 0.16 ~ 0.25 之间，清逸雅致不遮内容
      const leafAlpha = clamp(0.18 + accum * 0.05, 0.16, 0.25);

      ctx.save();
      ctx.translate(width - 2, -1);
      ctx.rotate(swayAngle);

      // 细竹枝 1（主枝斜向左下）
      const stem1Len = Math.min(rightReach * 0.56, 68);
      ctx.beginPath();
      ctx.moveTo(0, 2);
      ctx.quadraticCurveTo(-stem1Len * 0.45, 11, -stem1Len, 21);
      ctx.strokeStyle = `rgba(${inkRgb}, ${(leafAlpha * 0.85).toFixed(3)})`;
      ctx.lineWidth = 0.95;
      ctx.lineCap = 'round';
      ctx.stroke();

      // 细竹枝 2（次枝偏上更纤细）
      const stem2Len = Math.min(rightReach * 0.72, 86);
      ctx.beginPath();
      ctx.moveTo(-10, 0);
      ctx.quadraticCurveTo(-stem2Len * 0.48, 5, -stem2Len, 10);
      ctx.strokeStyle = `rgba(${inkRgb}, ${(leafAlpha * 0.68).toFixed(3)})`;
      ctx.lineWidth = 0.75;
      ctx.stroke();

      // 主枝竹叶簇（3~4 片细长竹叶）
      const node1X = -stem1Len * 0.52;
      const node1Y = 12;
      drawInkBambooLeaf(ctx, node1X, node1Y, Math.PI * 0.88 + swayAngle * 0.5, 25, 3.0, inkRgb, leafAlpha * 1.05, 0.14);
      drawInkBambooLeaf(ctx, node1X, node1Y, Math.PI * 0.70 + swayAngle * 0.7, 21, 2.5, inkRgb, leafAlpha * 0.92, 0.20);
      drawInkBambooLeaf(ctx, -stem1Len * 0.92, 19.5, Math.PI * 0.96 + swayAngle * 0.8, 22, 2.6, inkRgb, leafAlpha * 0.86, 0.12);

      // 次枝远梢竹叶（更淡远）
      const node2X = -stem2Len * 0.66;
      const node2Y = 7;
      drawInkBambooLeaf(ctx, node2X, node2Y, Math.PI * 0.93 + swayAngle * 0.6, 20, 2.3, inkRgb, leafAlpha * 0.76, 0.10);
      drawInkBambooLeaf(ctx, node2X + 4, node2Y - 1, Math.PI * 0.78 + swayAngle * 0.9, 16, 2.0, inkRgb, leafAlpha * 0.68, 0.16);

      // 随对话微积累，竹梢多探出 1 片极淡嫩叶
      if (accum > 0.35) {
        const vis = clamp((accum - 0.35) / 0.35, 0, 1);
        drawInkBambooLeaf(
          ctx,
          -stem2Len * 0.92,
          9.5,
          Math.PI * 1.02 + swayAngle,
          17,
          2.0,
          inkRgb,
          leafAlpha * 0.65 * vis,
          0.08
        );
      }

      ctx.restore();
    },

    motion: {
      // 1~2 缕极淡横向缓移薄烟云气（extras 中附带偶发虚化细竹叶影）
      densityCounts: { 1: 1, 2: 2, 3: 2 },

      spawn(w, h, initialScatter) {
        return {
          x: initialScatter ? rand(w * 0.08, w * 0.88) : -rand(60, 140),
          y: rand(h * 0.42, h - 13),
          rx: rand(68, 118),
          ry: rand(12, 20),
          vx: rand(6.5, 12.5),
          phase: rand(0, Math.PI * 2),
          alpha: rand(0.11, 0.19)
        };
      },

      update(particles, extras, dt, nowSec, w, h, speedScale) {
        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          p.x += p.vx * speedScale * dt;
          p.y += Math.sin(nowSec * 0.45 + p.phase) * 1.8 * dt;
          if (p.x - p.rx > w + 24) {
            p.x = -p.rx - rand(18, 64);
            p.y = rand(h * 0.42, h - 13);
          }
        }

        // 偶尔掠过一片虚化细竹影（长间隔、极低频）
        if (!extras.driftingLeaf) {
          extras.leafCooldown = (extras.leafCooldown || rand(2.5, 5.5)) - dt;
          if (extras.leafCooldown <= 0) {
            extras.driftingLeaf = {
              x: w + 18,
              y: rand(14, h * 0.56),
              vx: -rand(26, 40),
              vy: rand(5, 11),
              angle: Math.PI * 0.88 + rand(-0.18, 0.18),
              vAngle: rand(-0.35, 0.35),
              len: rand(14, 21),
              alpha: rand(0.16, 0.24)
            };
          }
        } else {
          const lf = extras.driftingLeaf;
          lf.x += lf.vx * speedScale * dt;
          lf.y += (lf.vy * speedScale + Math.sin(nowSec * 1.6) * 4.5) * dt;
          lf.angle += lf.vAngle * dt;
          if (lf.x < -30 || lf.y > h + 12) {
            extras.driftingLeaf = null;
            extras.leafCooldown = rand(5.0, 9.5);
          }
        }
      },

      render(ctx, particles, extras, _nowSec, _w, h, env) {
        const isLight = env.backdropIsLight;
        const wispSprite = isLight
          ? getRadialSprite('ink_wisp_light', [
              [0, 'rgba(116, 132, 130, 0.42)'],
              [0.45, 'rgba(138, 152, 150, 0.18)'],
              [1, 'rgba(138, 152, 150, 0)']
            ], 64)
          : getRadialSprite('ink_wisp_dark', [
              [0, 'rgba(218, 232, 228, 0.34)'],
              [0.45, 'rgba(186, 204, 200, 0.14)'],
              [1, 'rgba(186, 204, 200, 0)']
            ], 64);

        // 1. 横向缓移薄烟云气（双叠椭圆精灵呈现氤氲层次）
        if (wispSprite) {
          for (let i = 0; i < particles.length; i += 1) {
            const p = particles[i];
            ctx.globalAlpha = p.alpha;
            ctx.drawImage(wispSprite, p.x - p.rx, p.y - p.ry, p.rx * 2, p.ry * 2);
            ctx.globalAlpha = p.alpha * 0.65;
            ctx.drawImage(
              wispSprite,
              p.x - p.rx * 0.55,
              p.y - p.ry * 1.18,
              p.rx * 1.45,
              p.ry * 1.6
            );
          }
          ctx.globalAlpha = 1;
        }

        // 2. 偶发掠过的虚化细竹叶影
        const lf = extras.driftingLeaf;
        if (lf) {
          const fadeOut = lf.y > h - 16 ? clamp((h - lf.y) / 16, 0, 1) : 1;
          const inkRgb = isLight ? '78, 94, 92' : '206, 222, 218';
          drawInkBambooLeaf(ctx, lf.x, lf.y, lf.angle, lf.len, 2.3, inkRgb, lf.alpha * fadeOut, 0.14);
        }
      },

      // 发送消息时：竹影轻颤（由 burstImpulse 驱动）+ 微雾轻散
      spawnBurst(w, h) {
        const padX = Math.min(48, w * 0.16);
        const list = [];
        for (let i = 0; i < 4; i += 1) {
          list.push({
            kind: 'mist',
            x: rand(padX, Math.max(padX + 20, w - padX)),
            y: h - rand(5, 10),
            vx: rand(-14, 14),
            vy: -rand(9, 18),
            rx: rand(22, 38),
            ry: rand(8, 13),
            life: 0,
            maxLife: rand(0.95, 1.35)
          });
        }
        // 附带 1~2 片极轻虚化细竹影随风飘起
        const leafCount = Math.random() < 0.5 ? 1 : 2;
        for (let i = 0; i < leafCount; i += 1) {
          list.push({
            kind: 'leaf',
            x: w - rand(18, Math.min(96, w * 0.25)),
            y: h - rand(4, 12),
            vx: -rand(24, 42),
            vy: -rand(10, 22),
            angle: Math.PI * 0.84 + rand(-0.2, 0.2),
            vAngle: rand(-0.9, 0.9),
            len: rand(12, 17),
            life: 0,
            maxLife: rand(0.9, 1.25)
          });
        }
        return list;
      },

      updateBurst(bursts, dt) {
        const drag = Math.pow(0.36, dt);
        for (let i = bursts.length - 1; i >= 0; i -= 1) {
          const b = bursts[i];
          b.life += dt;
          if (b.life >= b.maxLife) {
            bursts.splice(i, 1);
            continue;
          }
          if (b.kind === 'mist') {
            b.x += b.vx * dt;
            b.y += b.vy * dt;
            b.rx += 14 * dt;
            b.ry += 4 * dt;
          } else {
            b.vx *= drag;
            b.vy = b.vy * drag + 8 * dt;
            b.x += b.vx * dt;
            b.y += b.vy * dt;
            b.angle += b.vAngle * dt;
          }
        }
      },

      renderBurst(ctx, bursts, env) {
        const isLight = env.backdropIsLight;
        const wispSprite = isLight
          ? getRadialSprite('ink_wisp_light', [
              [0, 'rgba(116, 132, 130, 0.42)'],
              [0.45, 'rgba(138, 152, 150, 0.18)'],
              [1, 'rgba(138, 152, 150, 0)']
            ], 64)
          : getRadialSprite('ink_wisp_dark', [
              [0, 'rgba(218, 232, 228, 0.34)'],
              [0.45, 'rgba(186, 204, 200, 0.14)'],
              [1, 'rgba(186, 204, 200, 0)']
            ], 64);
        const inkRgb = isLight ? '78, 94, 92' : '206, 222, 218';

        for (let i = 0; i < bursts.length; i += 1) {
          const b = bursts[i];
          const progress = b.life / b.maxLife;
          const alpha = (1 - progress) * (1 - progress);
          if (alpha <= 0.02) continue;

          if (b.kind === 'mist' && wispSprite) {
            ctx.globalAlpha = alpha * 0.32;
            ctx.drawImage(wispSprite, b.x - b.rx, b.y - b.ry, b.rx * 2, b.ry * 2);
            ctx.globalAlpha = 1;
          } else if (b.kind === 'leaf') {
            drawInkBambooLeaf(ctx, b.x, b.y, b.angle, b.len, 2.2, inkRgb, alpha * 0.32, 0.15);
          }
        }
      }
    }
  });

  /* ==========================================================================
     主题 6：autumn_sun（初秋暖阳 · 碎叶）
     ========================================================================== */
  registerTheme({
    id: 'autumn_sun',
    animatedTopRim: false,

    getRimStyle({ surfaceIsLight, accumulation, isTyping }) {
      const boost = (isTyping ? 0.07 : 0) + accumulation * 0.05;
      if (surfaceIsLight) {
        // 浅香槟暖茶双细边
        return {
          outerBorder: `rgba(176, 138, 98, ${(0.40 + boost).toFixed(3)})`,
          innerBorder: `rgba(252, 245, 234, ${(0.82 + boost * 0.25).toFixed(3)})`,
          topHighlight: 'rgba(255, 247, 232, 0.92)',
          outerGlow: `rgba(196, 156, 108, ${(0.12 + boost * 0.42).toFixed(3)})`,
          innerTint: 'rgba(222, 188, 144, 0.09)'
        };
      }
      return {
        outerBorder: `rgba(218, 182, 138, ${(0.28 + boost).toFixed(3)})`,
        innerBorder: `rgba(248, 234, 212, ${(0.20 + boost * 0.3).toFixed(3)})`,
        topHighlight: 'rgba(248, 230, 198, 0.38)',
        outerGlow: `rgba(196, 154, 104, ${(0.12 + boost * 0.4).toFixed(3)})`,
        innerTint: 'rgba(224, 188, 140, 0.07)'
      };
    },

    /**
     * 第 1 层 · 上沿边缘安静停着 2~3 片低饱和焦糖/浅杏色小落叶（随对话微积累可多停 1~2 片）
     */
    renderTopRim(ctx, env) {
      const { width, topRimHeight, baseY, radius, backdropIsLight, accumulation } = env;
      ctx.clearRect(0, 0, width, topRimHeight);
      if (width < 80) return;

      const { startX, endX, span } = getTopRimSpan(width, radius);
      const accum = clamp(accumulation, 0, 1);

      // 1. 极淡暖茶香槟细沿光
      const lineGrad = ctx.createLinearGradient(startX, 0, endX, 0);
      if (backdropIsLight) {
        lineGrad.addColorStop(0, 'rgba(176, 138, 98, 0)');
        lineGrad.addColorStop(0.14, 'rgba(176, 138, 98, 0.38)');
        lineGrad.addColorStop(0.5, 'rgba(202, 166, 122, 0.30)');
        lineGrad.addColorStop(0.86, 'rgba(176, 138, 98, 0.38)');
        lineGrad.addColorStop(1, 'rgba(176, 138, 98, 0)');
      } else {
        lineGrad.addColorStop(0, 'rgba(226, 192, 148, 0)');
        lineGrad.addColorStop(0.14, 'rgba(226, 192, 148, 0.36)');
        lineGrad.addColorStop(0.5, 'rgba(242, 214, 174, 0.30)');
        lineGrad.addColorStop(0.86, 'rgba(226, 192, 148, 0.36)');
        lineGrad.addColorStop(1, 'rgba(226, 192, 148, 0)');
      }
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(startX, baseY);
      ctx.lineTo(endX, baseY);
      ctx.strokeStyle = lineGrad;
      ctx.lineWidth = 0.95;
      ctx.stroke();

      // 2. 低饱和焦糖 / 浅杏色小落叶（基础 3 片，随对话微积累可多停 1~2 片）
      const caramel = backdropIsLight ? '176, 124, 82' : '212, 162, 114';
      const apricot = backdropIsLight ? '198, 158, 108' : '232, 196, 144';
      const veinRgb = backdropIsLight ? '128, 88, 56' : '248, 228, 196';

      const leaves = [
        { u: 0.14, size: 5.0, rot: -0.22, rgb: caramel, a: 0.80 },
        { u: 0.20, size: 3.6, rot: 0.34, rgb: apricot, a: 0.72 },
        { u: 0.82, size: 4.6, rot: 0.20, rgb: apricot, a: 0.78 },
        // 随对话微积累渐现的 2 片小落叶
        { u: 0.76, size: 3.5, rot: -0.36, rgb: caramel, a: 0.72, minAccum: 0.34 },
        { u: 0.33, size: 3.8, rot: 0.15, rgb: apricot, a: 0.68, minAccum: 0.70 }
      ];

      for (let i = 0; i < leaves.length; i += 1) {
        const lf = leaves[i];
        let vis = 1;
        if (lf.minAccum !== undefined) {
          vis = clamp((accum - lf.minAccum + 0.16) / 0.24, 0, 1);
          if (vis <= 0.02) continue;
        }
        const lx = startX + span * lf.u;
        const ly = baseY - 1.7;
        drawAutumnLeaf(ctx, lx, ly, lf.size, lf.rot, 0.82, lf.rgb, veinRgb, lf.a * vis, true);
      }
      ctx.restore();
    },

    /**
     * 第 2 层 · 左上角落斜洒午后斑驳暖阳树影光斑（柔和克制，中央打字区 100% 留白）
     */
    renderInnerCorners(ctx, env) {
      const { width, height, surfaceIsLight, accumulation } = env;
      ctx.clearRect(0, 0, width, height);
      if (width < 120 || height < 40) return;

      const accum = clamp(accumulation, 0, 1);
      const leftReach = Math.min(width * 0.21, 134);
      const rightReach = Math.min(width * 0.15, 96);
      const sunRgb = surfaceIsLight ? '234, 196, 136' : '244, 210, 148';
      const warmShadowRgb = surfaceIsLight ? '186, 146, 102' : '168, 128, 86';

      // 1. 左上角：午后斜向柔和暖阳光束（约 32° 斜洒）
      ctx.save();
      const beamGrad = ctx.createLinearGradient(0, 0, leftReach * 0.92, Math.min(height * 0.76, 76));
      const beamBase = (surfaceIsLight ? 0.22 : 0.17) * (1 + accum * 0.18);
      beamGrad.addColorStop(0, `rgba(${sunRgb}, ${beamBase.toFixed(3)})`);
      beamGrad.addColorStop(0.55, `rgba(${sunRgb}, ${(beamBase * 0.36).toFixed(3)})`);
      beamGrad.addColorStop(1, `rgba(${sunRgb}, 0)`);
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(leftReach * 0.72, 0);
      ctx.lineTo(leftReach * 0.98, Math.min(height * 0.78, 78));
      ctx.lineTo(0, Math.min(height * 0.62, 58));
      ctx.closePath();
      ctx.fill();

      // 2. 斑驳树影切割出的 4 枚柔和暖金光斑（椭圆柔晕）
      const dapples = [
        { x: 22, y: 12, rx: 18, ry: 7.5, rot: 0.42, a: surfaceIsLight ? 0.26 : 0.20 },
        { x: 48, y: 18, rx: 14, ry: 5.5, rot: 0.38, a: surfaceIsLight ? 0.20 : 0.16 },
        { x: 18, y: Math.min(30, height * 0.44), rx: 12, ry: 5.0, rot: 0.45, a: surfaceIsLight ? 0.18 : 0.14 },
        { x: 66, y: 10, rx: 11, ry: 4.5, rot: 0.35, a: surfaceIsLight ? 0.15 : 0.12 }
      ];
      for (let i = 0; i < dapples.length; i += 1) {
        const dp = dapples[i];
        if (dp.x > leftReach * 0.85) continue;
        ctx.save();
        ctx.translate(dp.x, dp.y);
        ctx.rotate(dp.rot);
        ctx.scale(1, dp.ry / dp.rx);
        const g = ctx.createRadialGradient(0, 0, 0, 0, 0, dp.rx);
        g.addColorStop(0, `rgba(255, 244, 214, ${(dp.a * (1 + accum * 0.2)).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(${sunRgb}, ${(dp.a * 0.48).toFixed(3)})`);
        g.addColorStop(1, `rgba(${sunRgb}, 0)`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, dp.rx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 3. 右上角：极淡暖茶微晕 + 1 片安静半透明焦糖小叶影
      const rightWash = ctx.createRadialGradient(width - 4, 4, 0, width - 4, 4, rightReach * 0.82);
      rightWash.addColorStop(0, `rgba(${warmShadowRgb}, ${(surfaceIsLight ? 0.11 : 0.09).toFixed(3)})`);
      rightWash.addColorStop(1, `rgba(${warmShadowRgb}, 0)`);
      ctx.fillStyle = rightWash;
      ctx.fillRect(0, 0, width, height);

      const leafRgb = surfaceIsLight ? '176, 126, 84' : '214, 168, 120';
      const veinRgb = surfaceIsLight ? '132, 92, 58' : '246, 224, 190';
      drawAutumnLeaf(ctx, width - 19, 14, 4.8, -0.58, 0.84, leafRgb, veinRgb, 0.38 + accum * 0.10, false);

      ctx.restore();
    },

    motion: {
      // 光斑上方缓缓浮动的暖金逆光微尘（extras 中偶发滑落一片焦糖小叶影）
      densityCounts: { 1: 9, 2: 15, 3: 22 },

      spawn(w, h, initialScatter) {
        const depth = Math.random();
        // 优先偏聚在暖阳光斑一侧上方，同时柔和过渡覆盖上沿
        const biasedX = Math.random() < 0.62 ? rand(14, Math.max(40, w * 0.48)) : rand(14, Math.max(28, w - 14));
        return {
          x: biasedX,
          y: initialScatter ? rand(10, h - 6) : rand(h * 0.35, h - 6),
          r: 0.7 + depth * 0.85,
          vx: rand(2.0, 6.2),
          vy: rand(-3.4, 2.2),
          phase: rand(0, Math.PI * 2),
          glowSpeed: rand(0.9, 1.8),
          alpha: 0.30 + depth * 0.42
        };
      },

      update(particles, extras, dt, nowSec, w, h, speedScale) {
        for (let i = 0; i < particles.length; i += 1) {
          const p = particles[i];
          p.x += (p.vx * speedScale + Math.sin(nowSec * 0.7 + p.phase) * 2.2) * dt;
          p.y += (p.vy * speedScale + Math.cos(nowSec * 0.6 + p.phase) * 2.0) * dt;
          p.phase += p.glowSpeed * dt;

          if (p.x > w + 8 || p.x < -8 || p.y < 2 || p.y > h - 1) {
            p.x = Math.random() < 0.62 ? rand(14, Math.max(40, w * 0.48)) : rand(14, Math.max(28, w - 14));
            p.y = rand(h * 0.24, h - 8);
            p.phase = rand(0, Math.PI * 2);
          }
        }

        // 偶尔滑落一片半透明焦糖小叶影
        if (!extras.fallingLeaf) {
          extras.leafCooldown = (extras.leafCooldown || rand(2.2, 4.8)) - dt;
          if (extras.leafCooldown <= 0) {
            extras.fallingLeaf = {
              x: rand(18, Math.max(36, w * 0.78)),
              y: -5,
              vx: rand(9, 17),
              vy: rand(11, 18),
              size: rand(3.8, 5.0),
              rot: rand(-0.6, 0.6),
              vRot: rand(-0.7, 0.7),
              flipPhase: rand(0, Math.PI * 2),
              flipSpeed: rand(1.1, 1.9),
              swayPhase: rand(0, Math.PI * 2),
              alpha: rand(0.42, 0.58)
            };
          }
        } else {
          const lf = extras.fallingLeaf;
          lf.x += (lf.vx * speedScale + Math.sin(nowSec * 1.4 + lf.swayPhase) * 8.5) * dt;
          lf.y += lf.vy * speedScale * dt;
          lf.rot += lf.vRot * dt;
          lf.flipPhase += lf.flipSpeed * dt;
          if (lf.y > h + 4 || lf.x > w + 14) {
            extras.fallingLeaf = null;
            extras.leafCooldown = rand(4.5, 8.5);
          }
        }
      },

      render(ctx, particles, extras, _nowSec, _w, h, env) {
        const isLight = env.backdropIsLight;
        const dustSprite = isLight
          ? getRadialSprite('autumn_dust_light', [
              [0, 'rgba(194, 146, 82, 0.90)'],
              [0.42, 'rgba(218, 178, 114, 0.42)'],
              [1, 'rgba(218, 178, 114, 0)']
            ], 24)
          : getRadialSprite('autumn_dust_dark', [
              [0, 'rgba(255, 242, 206, 0.94)'],
              [0.42, 'rgba(232, 192, 128, 0.38)'],
              [1, 'rgba(232, 192, 128, 0)']
            ], 24);

        // 1. 暖金逆光微尘
        if (dustSprite) {
          for (let i = 0; i < particles.length; i += 1) {
            const p = particles[i];
            const topFade = clamp(p.y / 18, 0, 1);
            const bottomFade = clamp((h - p.y) / 10, 0, 1);
            const shimmer = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(p.phase));
            const alpha = p.alpha * shimmer * topFade * bottomFade;
            if (alpha <= 0.015) continue;

            const drawR = p.r * (2.4 + shimmer * 0.65);
            ctx.globalAlpha = alpha;
            ctx.drawImage(dustSprite, p.x - drawR, p.y - drawR, drawR * 2, drawR * 2);
          }
          ctx.globalAlpha = 1;
        }

        // 2. 偶发滑落的半透明焦糖小叶影
        const lf = extras.fallingLeaf;
        if (lf) {
          const fadeIn = clamp((lf.y + 5) / 14, 0, 1);
          const fadeOut = lf.y > h - 18 ? clamp((h - lf.y) / 18, 0, 1) : 1;
          const toneRgb = isLight ? '176, 124, 82' : '216, 168, 118';
          const veinRgb = isLight ? '130, 88, 56' : '248, 226, 190';
          drawAutumnLeaf(
            ctx,
            lf.x,
            lf.y,
            lf.size,
            lf.rot,
            Math.cos(lf.flipPhase),
            toneRgb,
            veinRgb,
            lf.alpha * fadeIn * fadeOut,
            false
          );
        }
      },

      // 发送消息时：暖金尘埃微微轻扬（附带 1 片轻拂小叶）
      spawnBurst(w, h) {
        const padX = Math.min(40, w * 0.14);
        const list = [];
        for (let i = 0; i < 9; i += 1) {
          const angle = rand(-Math.PI * 0.80, -Math.PI * 0.20);
          const speed = rand(14, 30);
          list.push({
            kind: 'dust',
            x: rand(padX, Math.max(padX + 16, w - padX)),
            y: h - rand(4, 8),
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            r: rand(0.85, 1.5),
            life: 0,
            maxLife: rand(0.8, 1.25)
          });
        }
        list.push({
          kind: 'leaf',
          x: rand(padX, Math.max(padX + 20, w * 0.65)),
          y: h - 5,
          vx: rand(12, 24),
          vy: -rand(16, 26),
          size: rand(3.4, 4.3),
          rot: rand(-0.6, 0.6),
          vRot: rand(-1.6, 1.6),
          flipPhase: rand(0, Math.PI * 2),
          flipSpeed: rand(2.0, 3.0),
          life: 0,
          maxLife: rand(0.95, 1.3)
        });
        return list;
      },

      updateBurst(bursts, dt) {
        const drag = Math.pow(0.32, dt);
        for (let i = bursts.length - 1; i >= 0; i -= 1) {
          const b = bursts[i];
          b.life += dt;
          if (b.life >= b.maxLife) {
            bursts.splice(i, 1);
            continue;
          }
          b.vx *= drag;
          b.vy = b.vy * drag + (b.kind === 'dust' ? -7 : 12) * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          if (b.kind === 'leaf') {
            b.rot += b.vRot * dt;
            b.flipPhase += b.flipSpeed * dt;
          }
        }
      },

      renderBurst(ctx, bursts, env) {
        const isLight = env.backdropIsLight;
        const dustSprite = isLight
          ? getRadialSprite('autumn_dust_light', [
              [0, 'rgba(194, 146, 82, 0.90)'],
              [0.42, 'rgba(218, 178, 114, 0.42)'],
              [1, 'rgba(218, 178, 114, 0)']
            ], 24)
          : getRadialSprite('autumn_dust_dark', [
              [0, 'rgba(255, 242, 206, 0.94)'],
              [0.42, 'rgba(232, 192, 128, 0.38)'],
              [1, 'rgba(232, 192, 128, 0)']
            ], 24);
        const toneRgb = isLight ? '176, 124, 82' : '216, 168, 118';
        const veinRgb = isLight ? '130, 88, 56' : '248, 226, 190';

        for (let i = 0; i < bursts.length; i += 1) {
          const b = bursts[i];
          const progress = b.life / b.maxLife;
          const alpha = (1 - progress) * (1 - progress) * 0.80;
          if (alpha <= 0.015) continue;

          if (b.kind === 'dust' && dustSprite) {
            const drawR = b.r * (2.6 - progress * 0.7);
            ctx.globalAlpha = alpha;
            ctx.drawImage(dustSprite, b.x - drawR, b.y - drawR, drawR * 2, drawR * 2);
            ctx.globalAlpha = 1;
          } else if (b.kind === 'leaf') {
            drawAutumnLeaf(
              ctx,
              b.x,
              b.y,
              b.size,
              b.rot,
              Math.cos(b.flipPhase),
              toneRgb,
              veinRgb,
              alpha * 0.85,
              false
            );
          }
        }
      }
    }
  });

  GHB.InputFxThemes = {
    registerTheme,
    clearCache,
    getTheme(id) {
      return id && registry[id] ? registry[id] : null;
    },
    hasTheme(id) {
      return Boolean(id && registry[id]);
    },
    listThemeIds() {
      return Object.keys(registry);
    }
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
