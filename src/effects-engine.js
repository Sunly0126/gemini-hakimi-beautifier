/**
 * Gemini Hakimi Beautifier - 输入框局部氛围微效引擎（阶段 2.6 重构版）
 *
 * 视觉与性能设计：
 * 1. 彻底移除全屏粒子干扰，画布严格限定在输入框正上方局部区域（宽度与输入框一致，高度 75px，紧贴上沿），
 *    配合 CSS mask-image 实现顶部与左右边缘自然渐隐，绝不遮挡对话文字。
 * 2. 关闭（type === 'none'）或总开关关闭时直接卸载 <canvas>、停止 rAF 并解绑监听，零后台与显存开销。
 * 3. DPR 上限钳制为 Math.min(window.devicePixelRatio, 1.5)，并内置约 30fps 帧率节流，兼顾丝滑与省电。
 * 4. 3 种高质感局部微效：
 *    - snow_input（冬日微雪尘，默认推荐）：1px ~ 2.8px 不同景深径向渐变柔光细雪点 + 微风漂移 + 触沿渐隐。
 *    - starlight_input（柔光星尘）：低饱和蓝紫/星白散景微光光点缓慢明灭上浮，偶伴极细微半透明星芒。
 *    - sakura_input（微风浅樱）：仅 4~6 片极低饱和半透明小花瓣，在局部区域轻缓飘过消散。
 */
(function initGHBEffectsEngine(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});
  const Config = GHB.Config;

  const CANVAS_ID = 'ghb-effects-canvas';
  /** 局部画布高度（紧贴输入框上沿，含 3px 贴边重叠） */
  const LOCAL_CANVAS_HEIGHT = 75;
  const BOTTOM_OVERLAP_PX = 3;
  /** 最大设备像素比上限 */
  const MAX_DPR = 1.5;
  /** 约 30fps 节流间隔（31ms 在 60Hz/120Hz 屏幕下均稳定锁定 ~30fps） */
  const FRAME_INTERVAL_MS = 31;
  /** 发送消息彩蛋最小间隔（ms） */
  const BURST_COOLDOWN_MS = 800;

  /** 各模式对应 低(1) / 中(2) / 高(3) 档位的克制局部粒子数 */
  const DENSITY_COUNTS = Object.freeze({
    snow_input: Object.freeze({ 1: 14, 2: 22, 3: 32 }),
    starlight_input: Object.freeze({ 1: 12, 2: 18, 3: 26 }),
    sakura_input: Object.freeze({ 1: 4, 2: 5, 3: 6 })
  });

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  /**
   * 预生成径向渐变柔光粒子离屏贴图（彻底避免每帧创建 RadialGradient 对象与生硬圆点）
   * @param {string} coreRgba 中心柔亮色
   * @param {string} midRgba 中段过渡色
   * @param {string} edgeRgba 外缘透明色
   * @param {number} [size] 贴图尺寸（逻辑像素）
   */
  function createRadialSprite(coreRgba, midRgba, edgeRgba, size = 32) {
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');
    if (!octx) return null;

    const half = size / 2;
    const grad = octx.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, coreRgba);
    grad.addColorStop(0.38, midRgba);
    grad.addColorStop(1, edgeRgba);

    octx.fillStyle = grad;
    octx.fillRect(0, 0, size, size);
    return off;
  }

  class EffectsEngine {
    constructor() {
      this._canvas = null;
      this._ctx = null;
      this._width = 0;
      this._height = LOCAL_CANVAS_HEIGHT;
      this._dpr = 1;
      this._lastTransformKey = '';

      this._enabled = true;
      this._effectType = 'none';
      this._density = 1;
      this._speedScale = 1;

      /** 来自 DomLocator 的当前输入框可视矩形 */
      this._inputRect = null;

      this._particles = [];
      this._burstParticles = [];
      this._lastBurstAt = 0;

      /** 离屏径向渐变贴图缓存（按深浅背景自动切换） */
      this._spriteTone = null;
      this._sprites = null;

      this._rafId = null;
      this._lastFrameTs = 0;
      this._listeningVisibility = false;

      this._boundLoop = (ts) => this._tick(ts);
      this._boundVisibilityChange = () => this._handleVisibilityChange();
    }

    /**
     * 初始化引擎（延迟创建 <canvas>，仅在特效开启时才按需挂载）
     */
    init() {
      // 按需懒挂载：init 阶段不提前创建 canvas 节点，保持零开销启动
    }

    /**
     * 按需挂载局部透明 Canvas（位于 <html> 下防止 SPA 切换重建 body 子节点）
     */
    _mountCanvas() {
      if (this._canvas && this._canvas.isConnected) {
        return;
      }
      const root = document.documentElement;
      if (!root) return;

      let canvas = document.getElementById(CANVAS_ID);
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.id = CANVAS_ID;
        canvas.setAttribute('aria-hidden', 'true');
        root.appendChild(canvas);
      }

      this._canvas = canvas;
      this._ctx = canvas.getContext('2d', { alpha: true });
      this._width = 0;
      this._dpr = 1;
      this._lastTransformKey = '';

      if (!this._listeningVisibility) {
        document.addEventListener('visibilitychange', this._boundVisibilityChange);
        this._listeningVisibility = true;
      }
    }

    /**
     * 彻底卸载 <canvas>、释放显存并解除可见性监听（关闭特效时真正零开销）
     */
    _unmountCanvas() {
      this._stopLoop();
      this._particles = [];
      this._burstParticles = [];
      this._sprites = null;
      this._spriteTone = null;
      this._width = 0;
      this._lastTransformKey = '';

      if (this._listeningVisibility) {
        document.removeEventListener('visibilitychange', this._boundVisibilityChange);
        this._listeningVisibility = false;
      }

      if (this._canvas) {
        // 先将尺寸归零主动释放 GPU 画布缓冲，再从 DOM 移除
        this._canvas.width = 0;
        this._canvas.height = 0;
        if (this._canvas.parentNode) {
          this._canvas.parentNode.removeChild(this._canvas);
        }
      } else {
        const orphan = document.getElementById(CANVAS_ID);
        if (orphan && orphan.parentNode) {
          orphan.parentNode.removeChild(orphan);
        }
      }

      this._canvas = null;
      this._ctx = null;
    }

    /**
     * 同步局部画布尺寸与输入框上沿位置（使用 translate3d 零回流定位，DPR 上限 1.5）
     */
    _syncCanvasGeometry() {
      if (!this._canvas || !this._ctx) return false;
      const rect = this._inputRect;
      if (!rect || rect.width < 60 || rect.top < -LOCAL_CANVAS_HEIGHT) {
        this._canvas.style.display = 'none';
        return false;
      }

      const w = Math.max(60, Math.round(rect.width));
      const h = LOCAL_CANVAS_HEIGHT;
      const dpr = Math.min(global.devicePixelRatio || 1, MAX_DPR);
      const left = Math.round(rect.left);
      const top = Math.round(rect.top - h + BOTTOM_OVERLAP_PX);

      if (this._width !== w || this._height !== h || this._dpr !== dpr) {
        this._width = w;
        this._height = h;
        this._dpr = dpr;
        this._canvas.width = Math.round(w * dpr);
        this._canvas.height = Math.round(h * dpr);
        this._canvas.style.width = `${w}px`;
        this._canvas.style.height = `${h}px`;
        this._ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      const transformKey = `${left},${top}`;
      if (this._lastTransformKey !== transformKey) {
        this._lastTransformKey = transformKey;
        this._canvas.style.transform = `translate3d(${left}px, ${top}px, 0)`;
      }

      if (this._canvas.style.display !== 'block') {
        this._canvas.style.display = 'block';
      }
      return true;
    }

    /**
     * 应用最新配置（关闭时直接卸载 canvas 零开销；开启时按需挂载并平滑切换）
     * @param {ReturnType<typeof Config.normalizeConfig>} rawConfig
     */
    apply(rawConfig) {
      const cfg = Config.normalizeConfig(rawConfig);
      const prevType = this._effectType;
      const prevEnabled = this._enabled;

      this._enabled = Boolean(cfg.enabled);
      this._effectType = cfg.effects.type;
      this._density = cfg.effects.density;
      this._speedScale = cfg.effects.speed / 100;

      const isActive = this._enabled && this._effectType !== 'none';
      if (!isActive) {
        this._unmountCanvas();
        return;
      }

      this._mountCanvas();
      const ready = this._syncCanvasGeometry();

      if (prevType !== this._effectType || !prevEnabled) {
        this._particles = [];
        this._burstParticles = [];
      }

      if (ready) {
        this._syncParticleCount();
      }
      this._syncLoopState();
    }

    /**
     * 同步来自 DomLocator 的输入框坐标快照（驱动局部画布实时贴合输入框上沿）
     * @param {{ top: number, right: number, bottom: number, left: number, width: number, height: number } | null} rect
     */
    setInputBoxRect(rect) {
      const prev = this._inputRect;
      this._inputRect = rect ? { ...rect } : null;

      if (!this._enabled || this._effectType === 'none') return;

      this._mountCanvas();
      const ready = this._syncCanvasGeometry();
      if (!ready) {
        this._stopLoop();
        return;
      }

      // 宽度显著变化（如侧边栏展开/收起、窗口缩放）时按比例平滑映射已有粒子 X 坐标，避免突兀重置
      if (prev && prev.width >= 60 && this._width >= 60 && Math.abs(prev.width - this._width) > 4) {
        const ratio = this._width / prev.width;
        for (let i = 0; i < this._particles.length; i += 1) {
          this._particles[i].x *= ratio;
        }
      }

      this._syncParticleCount();
      this._syncLoopState();
    }

    /**
     * 发送消息轻互动彩蛋：AI 切入 thinking 时在局部画布底沿（输入框上沿）轻柔浮散极少量微粒
     */
    triggerSendBurst() {
      if (!this._enabled || this._effectType === 'none') return;
      if (document.visibilityState === 'hidden') return;
      if (!this._canvas || this._width < 80) return;

      const now = performance.now();
      if (now - this._lastBurstAt < BURST_COOLDOWN_MS) return;
      this._lastBurstAt = now;

      const padX = Math.min(36, this._width * 0.12);
      const minX = padX;
      const maxX = Math.max(minX + 12, this._width - padX);
      const baseY = this._height - 5;
      const kind = this._effectType;
      const count = kind === 'sakura_input' ? 3 : 8;

      for (let i = 0; i < count; i += 1) {
        const angle = rand(-Math.PI * 0.82, -Math.PI * 0.18);
        const speed = kind === 'sakura_input' ? rand(14, 28) : rand(18, 42);
        this._burstParticles.push({
          kind,
          x: rand(minX, maxX),
          y: baseY + rand(-2, 1),
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          r:
            kind === 'sakura_input'
              ? rand(3.0, 4.4)
              : kind === 'starlight_input'
              ? rand(2.2, 4.0)
              : rand(1.1, 2.3),
          rot: rand(0, Math.PI * 2),
          vRot: rand(-2.2, 2.2),
          life: 0,
          maxLife: rand(0.75, 1.2),
          colorIndex: Math.floor(Math.random() * 3)
        });
      }

      if (this._burstParticles.length > 24) {
        this._burstParticles.splice(0, this._burstParticles.length - 24);
      }

      this._syncLoopState();
    }

    /**
     * 读取当前背景明暗倾向，动态匹配柔和对比度
     * @returns {boolean} 是否为浅色背景
     */
    _isLightBackdrop() {
      const root = document.documentElement;
      if (!root) return false;
      const bgTone = root.getAttribute('data-ghb-bg-tone');
      if (bgTone === 'light') return true;
      if (bgTone === 'dark') return false;
      return root.getAttribute('data-ghb-page-theme') !== 'dark';
    }

    /**
     * 获取或重建当前背景明暗对应的离屏径向渐变粒子贴图缓存
     */
    _getSprites(isLight) {
      const tone = isLight ? 'light' : 'dark';
      if (this._sprites && this._spriteTone === tone) {
        return this._sprites;
      }

      this._spriteTone = tone;
      if (isLight) {
        // 浅色护眼背景：使用清透冰蓝白与柔和低饱和蓝紫散景，可见而不脏眼
        this._sprites = {
          snowFar: createRadialSprite(
            'rgba(182, 218, 245, 0.86)',
            'rgba(156, 206, 242, 0.36)',
            'rgba(156, 206, 242, 0)',
            24
          ),
          snowNear: createRadialSprite(
            'rgba(255, 255, 255, 0.96)',
            'rgba(148, 204, 244, 0.48)',
            'rgba(148, 204, 244, 0)',
            32
          ),
          star: [
            createRadialSprite(
              'rgba(255, 255, 255, 0.92)',
              'rgba(142, 152, 236, 0.44)',
              'rgba(142, 152, 236, 0)',
              32
            ),
            createRadialSprite(
              'rgba(248, 246, 255, 0.9)',
              'rgba(182, 156, 232, 0.4)',
              'rgba(182, 156, 232, 0)',
              32
            ),
            createRadialSprite(
              'rgba(255, 255, 255, 0.95)',
              'rgba(164, 198, 236, 0.38)',
              'rgba(164, 198, 236, 0)',
              32
            )
          ]
        };
      } else {
        // 暗色背景：纯净星白与柔雾冰蓝紫散景微光
        this._sprites = {
          snowFar: createRadialSprite(
            'rgba(226, 242, 255, 0.85)',
            'rgba(196, 224, 250, 0.32)',
            'rgba(196, 224, 250, 0)',
            24
          ),
          snowNear: createRadialSprite(
            'rgba(255, 255, 255, 0.98)',
            'rgba(218, 238, 255, 0.44)',
            'rgba(218, 238, 255, 0)',
            32
          ),
          star: [
            createRadialSprite(
              'rgba(255, 255, 255, 0.94)',
              'rgba(168, 178, 252, 0.42)',
              'rgba(168, 178, 252, 0)',
              32
            ),
            createRadialSprite(
              'rgba(250, 246, 255, 0.92)',
              'rgba(202, 176, 246, 0.38)',
              'rgba(202, 176, 246, 0)',
              32
            ),
            createRadialSprite(
              'rgba(255, 255, 255, 0.96)',
              'rgba(194, 224, 255, 0.36)',
              'rgba(194, 224, 255, 0)',
              32
            )
          ]
        };
      }
      return this._sprites;
    }

    /**
     * 按当前模式与密度档位平滑增减局部粒子池
     */
    _syncParticleCount() {
      const map = DENSITY_COUNTS[this._effectType];
      if (!map || this._width < 60) {
        this._particles = [];
        return;
      }

      const target = map[this._density] || map[1];
      while (this._particles.length < target) {
        this._particles.push(this._spawnParticle(true));
      }
      if (this._particles.length > target) {
        this._particles.length = target;
      }
    }

    /**
     * 生成单个局部粒子（全部使用局部画布坐标系：x ∈ [0, width], y ∈ [0, 75]）
     * @param {boolean} initialScatter
     */
    _spawnParticle(initialScatter) {
      const w = Math.max(60, this._width);
      const h = this._height;
      const type = this._effectType;

      if (type === 'snow_input') {
        // 不同景深 0..1：远景细小微弱，近景柔亮微润（半径 1px ~ 2.8px）
        const depth = Math.random();
        const r = 1.0 + depth * 1.8;
        return {
          x: rand(12, Math.max(20, w - 12)),
          y: initialScatter ? rand(0, h - 4) : rand(-6, 4),
          r,
          depth,
          vy: 9 + depth * 15,
          driftAmp: 4 + (1 - depth * 0.4) * 8,
          driftFreq: rand(0.75, 1.55),
          phase: rand(0, Math.PI * 2),
          alpha: 0.34 + depth * 0.46
        };
      }

      if (type === 'starlight_input') {
        // 散景柔光光点：在输入框上沿缓慢明灭上浮，偶发细微星芒
        const depth = Math.random();
        return {
          x: rand(16, Math.max(24, w - 16)),
          y: initialScatter ? rand(10, h - 4) : h - rand(2, 14),
          r: 1.5 + depth * 2.5,
          vy: -(4.5 + depth * 7.5),
          vx: rand(-2.5, 2.5),
          phase: rand(0, Math.PI * 2),
          twinkleSpeed: rand(1.0, 2.1),
          alpha: 0.28 + depth * 0.42,
          colorIndex: Math.floor(Math.random() * 3),
          hasGlint: depth > 0.68 && Math.random() < 0.45
        };
      }

      // sakura_input：仅 4~6 片极低饱和半透明浅樱小花瓣，轻缓斜飘消散
      return {
        x: initialScatter ? rand(12, Math.max(24, w - 12)) : rand(-10, w * 0.72),
        y: initialScatter ? rand(6, h - 10) : rand(-4, 16),
        size: rand(3.4, 5.0),
        vx: rand(10, 19),
        vy: rand(6, 13),
        driftAmp: rand(4, 9),
        driftFreq: rand(0.8, 1.5),
        phase: rand(0, Math.PI * 2),
        rot: rand(0, Math.PI * 2),
        vRot: rand(-0.9, 0.9),
        flipPhase: rand(0, Math.PI * 2),
        flipSpeed: rand(1.0, 1.9),
        alpha: rand(0.24, 0.42),
        colorIndex: Math.floor(Math.random() * 3)
      };
    }

    _handleVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        this._stopLoop();
      } else {
        this._lastFrameTs = 0;
        this._syncLoopState();
      }
    }

    _syncLoopState() {
      const shouldRun =
        this._enabled &&
        this._effectType !== 'none' &&
        Boolean(this._canvas) &&
        this._width >= 60 &&
        document.visibilityState !== 'hidden';

      if (shouldRun) {
        if (this._rafId === null) {
          this._lastFrameTs = 0;
          this._rafId = requestAnimationFrame(this._boundLoop);
        }
      } else {
        this._stopLoop();
      }
    }

    _stopLoop() {
      if (this._rafId !== null) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
      this._lastFrameTs = 0;
    }

    /**
     * 主动画循环（内置约 30fps 节流，切页或无输入框自动休眠）
     * @param {number} timestamp
     */
    _tick(timestamp) {
      this._rafId = null;

      if (
        !this._enabled ||
        this._effectType === 'none' ||
        !this._canvas ||
        this._width < 60 ||
        document.visibilityState === 'hidden'
      ) {
        return;
      }

      if (this._lastFrameTs && timestamp - this._lastFrameTs < FRAME_INTERVAL_MS) {
        this._rafId = requestAnimationFrame(this._boundLoop);
        return;
      }

      const dt = this._lastFrameTs
        ? Math.min(0.06, Math.max(0.008, (timestamp - this._lastFrameTs) / 1000))
        : 0.033;
      this._lastFrameTs = timestamp;

      this._update(dt, timestamp / 1000);
      this._render();

      this._rafId = requestAnimationFrame(this._boundLoop);
    }

    /**
     * 更新局部粒子物理状态
     * @param {number} dt 秒
     * @param {number} nowSec 秒级时间
     */
    _update(dt, nowSec) {
      const speed = this._speedScale;
      const type = this._effectType;
      const w = this._width;
      const h = this._height;

      if (type === 'snow_input') {
        for (let i = 0; i < this._particles.length; i += 1) {
          const p = this._particles[i];
          p.y += p.vy * speed * dt;
          p.x += Math.sin(nowSec * p.driftFreq + p.phase) * p.driftAmp * dt;

          if (p.y > h + 2 || p.x < -8 || p.x > w + 8) {
            p.x = rand(12, Math.max(20, w - 12));
            p.y = rand(-5, 3);
            p.phase = rand(0, Math.PI * 2);
          }
        }
      } else if (type === 'starlight_input') {
        for (let i = 0; i < this._particles.length; i += 1) {
          const p = this._particles[i];
          p.y += p.vy * speed * dt;
          p.x += (p.vx + Math.sin(nowSec * 0.7 + p.phase) * 2.2) * speed * dt;
          p.phase += p.twinkleSpeed * dt;

          if (p.y < -4 || p.x < -8 || p.x > w + 8) {
            p.x = rand(16, Math.max(24, w - 16));
            p.y = h - rand(2, 12);
            p.phase = rand(0, Math.PI * 2);
          }
        }
      } else if (type === 'sakura_input') {
        for (let i = 0; i < this._particles.length; i += 1) {
          const p = this._particles[i];
          p.x += (p.vx * speed + Math.sin(nowSec * p.driftFreq + p.phase) * p.driftAmp) * dt;
          p.y += p.vy * speed * dt;
          p.rot += p.vRot * dt;
          p.flipPhase += p.flipSpeed * dt;

          if (p.y > h + 4 || p.x > w + 12) {
            p.x = rand(-8, w * 0.65);
            p.y = rand(-4, 14);
            p.phase = rand(0, Math.PI * 2);
          }
        }
      }

      // 更新发送彩蛋微粒
      for (let i = this._burstParticles.length - 1; i >= 0; i -= 1) {
        const b = this._burstParticles[i];
        b.life += dt;
        if (b.life >= b.maxLife) {
          this._burstParticles.splice(i, 1);
          continue;
        }
        const drag = Math.pow(0.28, dt);
        b.vx *= drag;
        b.vy = b.vy * drag + (b.kind === 'starlight_input' ? -8 : 18) * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.rot += b.vRot * dt;
      }
    }

    /**
     * 渲染单帧局部微效
     */
    _render() {
      const ctx = this._ctx;
      if (!ctx) return;

      ctx.clearRect(0, 0, this._width, this._height);
      const isLight = this._isLightBackdrop();
      const sprites = this._getSprites(isLight);
      const type = this._effectType;

      if (type === 'snow_input') {
        this._renderInputSnow(ctx, sprites);
      } else if (type === 'starlight_input') {
        this._renderInputStarlight(ctx, sprites, isLight);
      } else if (type === 'sakura_input') {
        this._renderInputSakura(ctx, isLight);
      }

      if (this._burstParticles.length > 0) {
        this._renderBurstParticles(ctx, sprites, isLight);
      }
    }

    /**
     * 模式 1：冬日微雪尘（径向柔光雪点，不同景深，触达输入框上沿平滑消融）
     */
    _renderInputSnow(ctx, sprites) {
      const h = this._height;
      const meltStart = h - 20;
      const meltRange = 20;

      for (let i = 0; i < this._particles.length; i += 1) {
        const p = this._particles[i];
        const fadeIn = Math.min(1, Math.max(0, (p.y + 4) / 18));
        const fadeOut = p.y > meltStart ? Math.max(0, 1 - (p.y - meltStart) / meltRange) : 1;
        const alpha = p.alpha * fadeIn * fadeOut;
        if (alpha <= 0.015) continue;

        const sprite = p.depth > 0.52 ? sprites.snowNear : sprites.snowFar;
        if (!sprite) continue;

        // 柔光外晕半径约为核心的 2.6 倍，触沿时轻微收拢消融
        const drawRadius = p.r * (0.75 + 0.25 * fadeOut) * 2.55;
        ctx.globalAlpha = alpha;
        ctx.drawImage(sprite, p.x - drawRadius, p.y - drawRadius, drawRadius * 2, drawRadius * 2);
      }
      ctx.globalAlpha = 1;
    }

    /**
     * 模式 2：柔光星尘（蓝紫/星白低饱和散景微光光点，缓慢明灭上浮，偶伴极细微半透明星芒）
     */
    _renderInputStarlight(ctx, sprites, isLight) {
      const h = this._height;
      const glintColor = isLight ? '146, 158, 238' : '236, 240, 255';

      for (let i = 0; i < this._particles.length; i += 1) {
        const p = this._particles[i];
        const topFade = Math.min(1, Math.max(0, p.y / 22));
        const bottomFade = Math.min(1, Math.max(0, (h - p.y) / 12));
        const twinkle = 0.24 + 0.76 * (0.5 + 0.5 * Math.sin(p.phase));
        const alpha = p.alpha * twinkle * topFade * bottomFade;
        if (alpha <= 0.015) continue;

        const sprite = sprites.star[p.colorIndex % sprites.star.length];
        if (sprite) {
          const haloRadius = p.r * (2.6 + twinkle * 0.8);
          ctx.globalAlpha = alpha;
          ctx.drawImage(sprite, p.x - haloRadius, p.y - haloRadius, haloRadius * 2, haloRadius * 2);
        }

        // 仅在呼吸亮度波峰附近偶发极细微半透明星芒细丝，去掉扁平贴纸感
        if (p.hasGlint && twinkle > 0.82) {
          const glintStrength = ((twinkle - 0.82) / 0.18) * alpha * 0.62;
          const arm = p.r * 2.3;
          ctx.globalAlpha = 1;
          ctx.strokeStyle = `rgba(${glintColor}, ${glintStrength.toFixed(3)})`;
          ctx.lineWidth = 0.75;
          ctx.beginPath();
          ctx.moveTo(p.x - arm, p.y);
          ctx.lineTo(p.x + arm, p.y);
          ctx.moveTo(p.x, p.y - arm);
          ctx.lineTo(p.x, p.y + arm);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    /**
     * 模式 3：微风浅樱（仅 4~6 片极低饱和半透明小花瓣，在局部区域轻缓飘过消散）
     */
    _renderInputSakura(ctx, isLight) {
      const h = this._height;
      const palette = isLight
        ? ['224, 158, 182', '218, 166, 188', '232, 174, 194']
        : ['242, 194, 212', '246, 208, 222', '234, 182, 202'];

      for (let i = 0; i < this._particles.length; i += 1) {
        const p = this._particles[i];
        const fadeIn = Math.min(1, Math.max(0, (p.y + 4) / 14));
        const fadeOut = p.y > h - 18 ? Math.max(0, (h - p.y) / 18) : 1;
        const alpha = p.alpha * fadeIn * fadeOut;
        if (alpha <= 0.015) continue;

        const scaleY = 0.42 + 0.58 * Math.abs(Math.cos(p.flipPhase));
        const rgb = palette[p.colorIndex % palette.length];
        this._drawSoftPetal(ctx, p.x, p.y, p.size, p.rot, scaleY, rgb, alpha);
      }
    }

    /**
     * 绘制极低饱和半透明柔润小花瓣（带微弱渐变，避免硬纸片贴纸感）
     */
    _drawSoftPetal(ctx, x, y, size, rot, scaleY, rgb, alpha) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(1, scaleY);

      const grad = ctx.createLinearGradient(0, -size, 0, size);
      grad.addColorStop(0, `rgba(${rgb}, ${(alpha * 0.95).toFixed(3)})`);
      grad.addColorStop(1, `rgba(255, 245, 248, ${(alpha * 0.42).toFixed(3)})`);

      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.bezierCurveTo(size * 0.78, -size * 0.55, size * 0.82, size * 0.5, 0, size);
      ctx.bezierCurveTo(-size * 0.82, size * 0.5, -size * 0.78, -size * 0.55, 0, -size);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.restore();
    }

    /**
     * 渲染发送消息时局部上沿的轻互动柔光微粒
     */
    _renderBurstParticles(ctx, sprites, isLight) {
      const sakuraRgb = isLight ? '224, 158, 182' : '244, 198, 214';

      for (let i = 0; i < this._burstParticles.length; i += 1) {
        const b = this._burstParticles[i];
        const progress = b.life / b.maxLife;
        const alpha = Math.max(0, (1 - progress) * (1 - progress) * 0.72);
        if (alpha <= 0.015) continue;

        if (b.kind === 'sakura_input') {
          this._drawSoftPetal(ctx, b.x, b.y, b.r, b.rot, 0.72, sakuraRgb, alpha * 0.85);
        } else if (b.kind === 'starlight_input') {
          const sprite = sprites.star[b.colorIndex % sprites.star.length];
          if (sprite) {
            const drawR = b.r * (2.4 - progress * 0.7);
            ctx.globalAlpha = alpha;
            ctx.drawImage(sprite, b.x - drawR, b.y - drawR, drawR * 2, drawR * 2);
          }
        } else {
          const sprite = sprites.snowNear;
          if (sprite) {
            const drawR = b.r * (2.3 - progress * 0.6);
            ctx.globalAlpha = alpha;
            ctx.drawImage(sprite, b.x - drawR, b.y - drawR, drawR * 2, drawR * 2);
          }
        }
      }
      ctx.globalAlpha = 1;
    }

    /**
     * 销毁粒子引擎并彻底释放节点与监听
     */
    destroy() {
      this._unmountCanvas();
    }
  }

  GHB.EffectsEngine = EffectsEngine;
})(typeof globalThis !== 'undefined' ? globalThis : window);
