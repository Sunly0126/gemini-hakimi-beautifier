/**
 * Gemini Hakimi Beautifier - 输入框统一四层美学引擎（数据驱动架构）
 *
 * 四层协同渲染（全部 pointer-events: none，严禁修改原生输入框 overflow）：
 * 1. 第 1 层 · 顶边贴合装饰（.ghb-fx-top-rim）：紧贴输入框正上沿，随左右圆角自然收尖融合。
 * 2. 第 2 层 · 内部边角微饰（.ghb-fx-corners）：独立固定贴合层，实时同步 getBoundingClientRect() 与 border-radius，
 *    仅对此独立层设置 overflow: hidden，并限定在左右约 15%~22% 边缘向中间平滑淡出，中央与底部按钮 100% 干净。
 * 3. 第 3 层 · 主题协调细边框（.ghb-fx-rim）：低饱和双层微细边与 1px 内高光，兼容现有边框开关。
 * 4. 第 4 层 · 局部微动 Canvas（.ghb-fx-motion）：仅覆盖输入框上方 72px（等宽），顶部与左右边缘 CSS mask 羽化，
 *    DPR 上限 1.5、30fps 节流，关闭或后台标签页自动停止并销毁循环。
 *
 * 统一轻互动彩蛋：
 * - 发送瞬间轻抖落：AI 切入 thinking 时在输入框上沿短暂迸发主题微粒子。
 * - 随对话微积累：按当前对话消息条数温和映射为 0~1 系数，新对话自动清零。
 */
(function initGHBEffectsEngine(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});
  const Config = GHB.Config;
  const Themes = GHB.InputFxThemes;

  const STAGE_ID = 'ghb-fx-stage';
  const LEGACY_CANVAS_ID = 'ghb-effects-canvas';

  /** 第 4 层局部微动画布高度（px）与底沿贴合重叠 */
  const MOTION_HEIGHT = 72;
  /** 第 1 层顶边贴合画布高度（px）与上沿基准线 Y（对齐输入框 top: 0） */
  const TOP_RIM_HEIGHT = 24;
  const TOP_RIM_BASE_Y = 14;

  /** 最大设备像素比上限 */
  const MAX_DPR = 1.5;
  /** 约 30fps 节流间隔（ms） */
  const FRAME_INTERVAL_MS = 31;
  /** 发送彩蛋冷却间隔（ms） */
  const BURST_COOLDOWN_MS = 800;
  /** 对话微积累低频检测最小间隔（ms） */
  const ACCUM_POLL_INTERVAL_MS = 2200;

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  /**
   * 解析 CSS rgb/rgba 字符串为 { r, g, b, a }
   * @param {string} colorStr
   */
  function parseRgba(colorStr) {
    if (typeof colorStr !== 'string') return null;
    const m = colorStr.match(
      /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i
    );
    if (!m) return null;
    return {
      r: Number(m[1]),
      g: Number(m[2]),
      b: Number(m[3]),
      a: m[4] === undefined ? 1 : Number(m[4])
    };
  }

  /**
   * 按指定 DPR 安全调整 Canvas 尺寸并应用缩放矩阵
   */
  function resizeCanvas(canvas, ctx, width, height, dpr) {
    const pixelW = Math.max(1, Math.round(width * dpr));
    const pixelH = Math.max(1, Math.round(height * dpr));
    if (canvas.width !== pixelW || canvas.height !== pixelH) {
      canvas.width = pixelW;
      canvas.height = pixelH;
    }
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  class EffectsEngine {
    constructor() {
      // 四层 DOM 节点（全部按需懒挂载于 <html> 下，关闭时彻底销毁）
      this._stageEl = null;
      this._topRimCanvas = null;
      this._topRimCtx = null;
      this._cornersWrapEl = null;
      this._cornersCanvas = null;
      this._cornersCtx = null;
      this._rimEl = null;
      this._motionCanvas = null;
      this._motionCtx = null;

      // 配置与状态
      this._enabled = true;
      this._themeId = 'none';
      this._theme = null;
      this._density = 1;
      this._speedScale = 1;
      this._accumEnabled = true;
      this._inputBoxStyle = 'starlight';
      this._configRadius = 24;
      this._interactionState = 'idle';
      this._pageActive = true;

      // 输入框目标与几何缓存
      this._inputEl = null;
      this._inputRect = null;
      this._cachedStyleSnapshot = null;
      this._lastAnchorVerifyAt = 0;
      this._stageW = 0;
      this._stageH = 0;
      this._dpr = 1;
      this._borderRadiusCss = '24px';
      this._borderRadiusNum = 24;
      this._lastGeometryKey = '';

      // 明暗自动感知缓存（页面背景明暗 + 输入框自身表面明暗）
      this._backdropIsLight = true;
      this._surfaceIsLight = true;
      this._lastToneCheckAt = 0;

      // 对话微积累状态（0 ~ 1）
      this._lastRouteKey = '';
      this._messageCount = 0;
      this._accumulation = 0;
      this._lastAccumCheckAt = 0;
      this._accumPollTimer = null;

      // 脏标记（第 1 层静态主题、第 2 层边角、第 3 层细边框按需重绘，避免无意义每帧重绘）
      this._cornersDirty = true;
      this._topRimDirty = true;
      this._rimDirty = true;
      this._cornerAnimFrameTick = 0;

      // 第 4 层粒子与轻互动彩蛋池
      this._particles = [];
      this._motionExtras = {};
      this._burstParticles = [];
      this._lastBurstAt = 0;
      this._burstImpulse = 0;

      // 主循环状态
      this._rafId = null;
      this._lastFrameTs = 0;
      this._listeningVisibility = false;

      this._boundLoop = (ts) => this._tick(ts);
      this._boundVisibilityChange = () => this._handleVisibilityChange();
    }

    /**
     * 延迟初始化（按需挂载，特效关闭时零 DOM 与性能开销）
     */
    init() {
      // 清理可能残留的旧版单画布节点
      const legacy = document.getElementById(LEGACY_CANVAS_ID);
      if (legacy && legacy.parentNode) {
        legacy.parentNode.removeChild(legacy);
      }
    }

    /**
     * 按需挂载四层独立贴合舞台（挂于 <html> 下，免疫 SPA 重建且绝不修改输入框 overflow）
     */
    _mountStage() {
      if (this._stageEl && this._stageEl.isConnected) {
        return;
      }
      const root = document.documentElement;
      if (!root) return;

      const existing = document.getElementById(STAGE_ID);
      if (existing && existing.parentNode) {
        existing.parentNode.removeChild(existing);
      }

      const stage = document.createElement('div');
      stage.id = STAGE_ID;
      stage.setAttribute('aria-hidden', 'true');

      // 第 2 层：内部边角微饰独立容器（仅此层设置 overflow: hidden 与同步 border-radius）
      const cornersWrap = document.createElement('div');
      cornersWrap.className = 'ghb-fx-corners';
      const cornersCanvas = document.createElement('canvas');
      cornersCanvas.className = 'ghb-fx-corners-canvas';
      cornersWrap.appendChild(cornersCanvas);

      // 第 3 层：主题协调细边框
      const rimEl = document.createElement('div');
      rimEl.className = 'ghb-fx-rim';

      // 第 1 层：顶边贴合装饰画布
      const topRimCanvas = document.createElement('canvas');
      topRimCanvas.className = 'ghb-fx-top-rim';

      // 第 4 层：输入框上方 72px 局部微动 Canvas
      const motionCanvas = document.createElement('canvas');
      motionCanvas.className = 'ghb-fx-motion';

      stage.appendChild(cornersWrap);
      stage.appendChild(rimEl);
      stage.appendChild(topRimCanvas);
      stage.appendChild(motionCanvas);
      root.appendChild(stage);

      this._stageEl = stage;
      this._cornersWrapEl = cornersWrap;
      this._cornersCanvas = cornersCanvas;
      this._cornersCtx = cornersCanvas.getContext('2d', { alpha: true });
      this._rimEl = rimEl;
      this._topRimCanvas = topRimCanvas;
      this._topRimCtx = topRimCanvas.getContext('2d', { alpha: true });
      this._motionCanvas = motionCanvas;
      this._motionCtx = motionCanvas.getContext('2d', { alpha: true });

      this._stageW = 0;
      this._stageH = 0;
      this._dpr = 1;
      this._lastGeometryKey = '';
      this._cornersDirty = true;
      this._topRimDirty = true;
      this._rimDirty = true;

      if (!this._listeningVisibility) {
        document.addEventListener('visibilitychange', this._boundVisibilityChange);
        this._listeningVisibility = true;
      }

      this._startAccumPoll();
    }

    /**
     * 彻底卸载四层舞台、释放 Canvas 显存并停止一切循环与计时器
     */
    _unmountStage() {
      this._stopLoop();
      this._stopAccumPoll();

      this._particles = [];
      this._motionExtras = {};
      this._burstParticles = [];
      if (!this._enabled) {
        this._inputEl = null;
        this._inputRect = null;
        this._cachedStyleSnapshot = null;
      }
      this._stageW = 0;
      this._stageH = 0;
      this._lastGeometryKey = '';

      if (this._listeningVisibility) {
        document.removeEventListener('visibilitychange', this._boundVisibilityChange);
        this._listeningVisibility = false;
      }

      const canvases = [this._topRimCanvas, this._cornersCanvas, this._motionCanvas];
      for (let i = 0; i < canvases.length; i += 1) {
        if (canvases[i]) {
          canvases[i].width = 0;
          canvases[i].height = 0;
        }
      }

      if (this._stageEl && this._stageEl.parentNode) {
        this._stageEl.parentNode.removeChild(this._stageEl);
      } else {
        const orphan = document.getElementById(STAGE_ID);
        if (orphan && orphan.parentNode) {
          orphan.parentNode.removeChild(orphan);
        }
      }

      this._stageEl = null;
      this._topRimCanvas = null;
      this._topRimCtx = null;
      this._cornersWrapEl = null;
      this._cornersCanvas = null;
      this._cornersCtx = null;
      this._rimEl = null;
      this._motionCanvas = null;
      this._motionCtx = null;
    }

    /**
     * 切换标准聊天页 / 非聊天子页（图片与风格画廊等）激活状态：
     * 非聊天页立即停止画布循环与后台轮询，隐藏并清空输入框特效锚点，彻底杜绝浮空与空转。
     * @param {boolean} active
     */
    setPageActive(active) {
      const next = Boolean(active);
      if (next === this._pageActive) return;
      this._pageActive = next;

      if (!next) {
        this._hideAndResetAnchor();
        this._stopAccumPoll();
        return;
      }

      if (this._enabled && this._theme) {
        this._mountStage();
        this._stageEl.setAttribute('data-ghb-fx-theme', this._themeId);
        this._refreshToneDetection(true);
        const ready = this._syncStageGeometry(true);
        if (ready) {
          this._syncParticleCount();
          this._flushStaticLayers(performance.now() / 1000);
        }
        this._syncLoopState();
      }
    }

    /**
     * 立即隐藏特效舞台、清空旧几何锚点并停止动画循环（杜绝路由切换或输入框卸载后旧坐标悬空渲染）
     */
    _hideAndResetAnchor() {
      this._stopLoop();
      this._inputEl = null;
      this._inputRect = null;
      this._cachedStyleSnapshot = null;
      this._stageW = 0;
      this._stageH = 0;
      this._lastGeometryKey = '';
      if (this._stageEl) {
        this._stageEl.style.display = 'none';
      }
    }

    /**
     * 应用最新配置（数据驱动加载对应主题；关闭时彻底卸载零开销）
     * @param {ReturnType<typeof Config.normalizeConfig>} rawConfig
     */
    apply(rawConfig) {
      const cfg = Config.normalizeConfig(rawConfig);
      const prevThemeId = this._themeId;
      const prevEnabled = this._enabled;
      const prevAccumEnabled = this._accumEnabled;
      const prevInputStyle = this._inputBoxStyle;

      this._enabled = Boolean(cfg.enabled);
      this._themeId = cfg.effects.type;
      this._theme = Themes && this._themeId !== 'none' ? Themes.getTheme(this._themeId) : null;
      this._density = cfg.effects.density;
      this._speedScale = cfg.effects.speed / 100;
      this._accumEnabled = Boolean(cfg.effects.conversationAccumulation);
      this._inputBoxStyle = cfg.inputBox.style;
      this._configRadius = cfg.inputBox.borderRadius;

      const isActive = this._enabled && Boolean(this._theme);
      if (!isActive) {
        this._unmountStage();
        return;
      }

      if (!this._pageActive) {
        this._hideAndResetAnchor();
        this._stopAccumPoll();
        return;
      }

      this._mountStage();
      this._stageEl.setAttribute('data-ghb-fx-theme', this._themeId);

      // 主题或总开关切换时重置粒子池与静态脏标记
      if (prevThemeId !== this._themeId || !prevEnabled) {
        this._particles = [];
        this._motionExtras = {};
        this._burstParticles = [];
        this._cornersDirty = true;
        this._topRimDirty = true;
        this._rimDirty = true;
      }

      if (prevInputStyle !== this._inputBoxStyle) {
        this._rimDirty = true;
      }

      if (prevAccumEnabled !== this._accumEnabled) {
        if (!this._accumEnabled) {
          if (this._accumulation !== 0) {
            this._accumulation = 0;
            this._cornersDirty = true;
            this._topRimDirty = true;
            this._rimDirty = true;
          }
        } else {
          this._refreshConversationAccumulation(true);
        }
      }

      this._refreshToneDetection(true);
      const ready = this._syncStageGeometry(true);
      if (ready) {
        this._syncParticleCount();
        this._flushStaticLayers(performance.now() / 1000);
      }
      this._syncLoopState();
    }

    /**
     * 同步来自 DomLocator 的输入框元素、坐标与预读样式快照（零强制回流；失效时立即隐藏重置防悬空）
     * @param {HTMLElement | null} element
     * @param {{ top: number, right: number, bottom: number, left: number, width: number, height: number } | null} rect
     * @param {{ borderRadiusNum?: number, borderRadiusCss?: string, surfaceIsLight?: boolean | null } | null} [styleSnapshot]
     */
    setInputBox(element, rect, styleSnapshot) {
      if (
        !this._pageActive ||
        !(element instanceof HTMLElement) ||
        !element.isConnected ||
        !rect ||
        rect.width < 80 ||
        rect.height < 36
      ) {
        this._hideAndResetAnchor();
        return;
      }

      const prevW = this._stageW;
      const elChanged = element !== this._inputEl;
      this._inputEl = element;
      this._inputRect = { ...rect };
      this._cachedStyleSnapshot = styleSnapshot ? { ...styleSnapshot } : null;
      this._lastAnchorVerifyAt = performance.now();

      if (!this._enabled || !this._theme) return;

      this._mountStage();
      if (elChanged || styleSnapshot) {
        this._refreshToneDetection(true);
      }

      const ready = this._syncStageGeometry(elChanged);
      if (!ready) {
        this._hideAndResetAnchor();
        return;
      }

      // 输入框宽度变化时按比例平滑映射已有粒子 X 坐标，避免切换侧边栏时粒子突兀跳动
      if (prevW >= 60 && this._stageW >= 60 && Math.abs(prevW - this._stageW) > 4) {
        const ratio = this._stageW / prevW;
        for (let i = 0; i < this._particles.length; i += 1) {
          this._particles[i].x *= ratio;
        }
      }

      this._refreshConversationAccumulation(false);
      this._syncParticleCount();
      this._flushStaticLayers(performance.now() / 1000);
      this._syncLoopState();
    }

    /**
     * 向后兼容接口：仅更新输入框坐标
     */
    setInputBoxRect(rect) {
      this.setInputBox(this._inputEl, rect);
    }

    /**
     * 同步 AI 生命周期状态（idle / typing / thinking / delivered）
     * @param {'idle' | 'typing' | 'thinking' | 'delivered'} state
     */
    setInteractionState(state) {
      const next = state || 'idle';
      const prev = this._interactionState;
      if (next === prev) return;
      this._interactionState = next;

      if (!this._enabled || !this._theme) return;

      // 聚焦打字态轻微提亮协调细边框
      if ((prev === 'typing') !== (next === 'typing')) {
        this._rimDirty = true;
      }

      // 发送瞬间切入 thinking：触发对应主题上沿轻抖落彩蛋，并刷新对话微积累
      if (next === 'thinking' && prev !== 'thinking') {
        this.triggerSendBurst();
        this._refreshConversationAccumulation(true);
      } else if (next === 'delivered') {
        this._refreshConversationAccumulation(true);
      }
    }

    /**
     * 发送瞬间轻互动彩蛋：在输入框上沿短暂迸发少量对应主题微粒子
     */
    triggerSendBurst() {
      if (!this._enabled || !this._theme || !this._theme.motion) return;
      if (document.visibilityState === 'hidden') return;
      if (!this._stageEl || this._stageW < 80) return;

      const now = performance.now();
      if (now - this._lastBurstAt < BURST_COOLDOWN_MS) return;
      this._lastBurstAt = now;
      this._burstImpulse = 1;

      const spawnBurst = this._theme.motion.spawnBurst;
      if (typeof spawnBurst !== 'function') return;

      const spawned = spawnBurst(this._stageW, MOTION_HEIGHT, this._buildEnv(now / 1000));
      if (Array.isArray(spawned) && spawned.length > 0) {
        this._burstParticles.push(...spawned);
        if (this._burstParticles.length > 30) {
          this._burstParticles.splice(0, this._burstParticles.length - 30);
        }
      }

      this._syncLoopState();
    }

    /**
     * 检测页面背景明暗与输入框自身表面明暗，实现深浅底色自动反差适配
     * @param {boolean} force
     */
    _refreshToneDetection(force) {
      const now = performance.now();
      if (!force && now - this._lastToneCheckAt < 900) return;
      this._lastToneCheckAt = now;

      // 1. 页面背景明暗（作用于第 1 层顶边与第 4 层微动）
      let backdropLight = true;
      const root = document.documentElement;
      if (root) {
        const bgTone = root.getAttribute('data-ghb-bg-tone');
        if (bgTone === 'light') {
          backdropLight = true;
        } else if (bgTone === 'dark') {
          backdropLight = false;
        } else {
          backdropLight = root.getAttribute('data-ghb-page-theme') !== 'dark';
        }
      }

      // 2. 输入框自身表面明暗（优先使用 DomLocator 在 rAF Read 阶段预读的快照，避免交替读写）
      let surfaceLight = backdropLight;
      if (
        this._cachedStyleSnapshot &&
        typeof this._cachedStyleSnapshot.surfaceIsLight === 'boolean'
      ) {
        surfaceLight = this._cachedStyleSnapshot.surfaceIsLight;
      } else if (this._inputEl && this._inputEl.isConnected) {
        try {
          const bgColor = global.getComputedStyle(this._inputEl).backgroundColor;
          const parsed = parseRgba(bgColor);
          if (parsed && parsed.a >= 0.25) {
            const lum = (0.299 * parsed.r + 0.587 * parsed.g + 0.114 * parsed.b) / 255;
            surfaceLight = lum >= 0.52;
          } else if (root) {
            surfaceLight = root.getAttribute('data-ghb-page-theme') !== 'dark';
          }
        } catch (_err) {
          // 忽略样式计算异常
        }
      }

      if (backdropLight !== this._backdropIsLight || surfaceLight !== this._surfaceIsLight) {
        this._backdropIsLight = backdropLight;
        this._surfaceIsLight = surfaceLight;
        this._cornersDirty = true;
        this._topRimDirty = true;
        this._rimDirty = true;
      }
    }

    /**
     * 读取输入框实时圆角（优先消费 DomLocator 批量预读的快照，零同步回流）
     */
    _readInputBorderRadius() {
      if (
        this._cachedStyleSnapshot &&
        typeof this._cachedStyleSnapshot.borderRadiusCss === 'string' &&
        Number.isFinite(this._cachedStyleSnapshot.borderRadiusNum)
      ) {
        return {
          radiusCss: this._cachedStyleSnapshot.borderRadiusCss,
          radiusNum: this._cachedStyleSnapshot.borderRadiusNum
        };
      }

      let radiusCss = `${this._configRadius}px`;
      let radiusNum = this._configRadius;

      if (this._inputEl && this._inputEl.isConnected) {
        try {
          const cs = global.getComputedStyle(this._inputEl);
          const tl = parseFloat(cs.borderTopLeftRadius);
          const tr = parseFloat(cs.borderTopRightRadius);
          const br = parseFloat(cs.borderBottomRightRadius);
          const bl = parseFloat(cs.borderBottomLeftRadius);
          if (Number.isFinite(tl) && tl > 0) {
            radiusNum = tl;
            if (
              Number.isFinite(tr) &&
              Number.isFinite(br) &&
              Number.isFinite(bl) &&
              (Math.abs(tl - tr) > 0.5 || Math.abs(tl - br) > 0.5 || Math.abs(tl - bl) > 0.5)
            ) {
              radiusCss = `${tl}px ${tr}px ${br}px ${bl}px`;
            } else {
              radiusCss = `${tl}px`;
            }
          }
        } catch (_err) {
          // 忽略样式读取异常
        }
      }

      return { radiusCss, radiusNum };
    }

    /**
     * 同步四层独立舞台的精确位置、宽高与圆角（绝不触碰输入框原生 overflow）
     * @param {boolean} forceRadiusCheck
     */
    _syncStageGeometry(forceRadiusCheck) {
      if (!this._stageEl) return false;
      const rect = this._inputRect;
      if (!rect || rect.width < 80 || rect.height < 36 || rect.top < -MOTION_HEIGHT) {
        this._stageEl.style.display = 'none';
        return false;
      }

      const w = Math.max(80, Math.round(rect.width));
      const h = Math.max(36, Math.round(rect.height));
      const left = Math.round(rect.left);
      const top = Math.round(rect.top);
      const dpr = Math.min(global.devicePixelRatio || 1, MAX_DPR);

      const sizeChanged = this._stageW !== w || this._stageH !== h || this._dpr !== dpr;
      if (sizeChanged || forceRadiusCheck) {
        const { radiusCss, radiusNum } = this._readInputBorderRadius();
        if (radiusCss !== this._borderRadiusCss || Math.abs(radiusNum - this._borderRadiusNum) > 0.5) {
          this._borderRadiusCss = radiusCss;
          this._borderRadiusNum = radiusNum;
          this._stageEl.style.setProperty('--ghb-fx-radius', radiusCss);
          this._topRimDirty = true;
          this._cornersDirty = true;
        }
      }

      const geomKey = `${left},${top},${w},${h},${dpr}`;
      if (this._lastGeometryKey !== geomKey) {
        this._lastGeometryKey = geomKey;
        this._stageEl.style.transform = `translate3d(${left}px, ${top}px, 0)`;
        this._stageEl.style.width = `${w}px`;
        this._stageEl.style.height = `${h}px`;
      }

      if (sizeChanged) {
        this._stageW = w;
        this._stageH = h;
        this._dpr = dpr;

        resizeCanvas(this._topRimCanvas, this._topRimCtx, w, TOP_RIM_HEIGHT, dpr);
        resizeCanvas(this._cornersCanvas, this._cornersCtx, w, h, dpr);
        resizeCanvas(this._motionCanvas, this._motionCtx, w, MOTION_HEIGHT, dpr);

        this._cornersDirty = true;
        this._topRimDirty = true;
        this._rimDirty = true;
      }

      if (this._stageEl.style.display !== 'block') {
        this._stageEl.style.display = 'block';
      }
      return true;
    }

    /**
     * 统计当前对话消息条数，温和映射为 0 ~ 1 微积累系数（切到新对话自动清零）
     * @param {boolean} force
     */
    _refreshConversationAccumulation(force) {
      if (!this._accumEnabled) {
        if (this._accumulation !== 0) {
          this._accumulation = 0;
          this._cornersDirty = true;
          this._topRimDirty = true;
          this._rimDirty = true;
        }
        return;
      }

      const now = performance.now();
      const routeKey = `${global.location ? global.location.pathname : ''}${global.location ? global.location.search : ''}`;
      const routeChanged = routeKey !== this._lastRouteKey;

      if (!force && !routeChanged && now - this._lastAccumCheckAt < 1200) {
        return;
      }
      this._lastAccumCheckAt = now;

      if (routeChanged) {
        this._lastRouteKey = routeKey;
      }

      let count = document.querySelectorAll('user-query, model-response').length;
      if (count === 0) {
        count = document.querySelectorAll(
          '[data-message-author-role="user"], [data-message-author-role="model"]'
        ).length;
      }

      // 温和对数饱和映射：0条 -> 0，2条 ≈ 0.25，6条 ≈ 0.54，12条 ≈ 0.78，22+条 -> 1.0
      const nextAccum =
        count <= 0 ? 0 : clamp(Math.log1p(count * 0.42) / Math.log1p(22 * 0.42), 0, 1);

      if (
        count !== this._messageCount ||
        Math.abs(nextAccum - this._accumulation) > 0.025 ||
        (routeChanged && count === 0)
      ) {
        this._messageCount = count;
        this._accumulation = nextAccum;
        this._cornersDirty = true;
        this._topRimDirty = true;
        this._rimDirty = true;
      }
    }

    _startAccumPoll() {
      if (this._accumPollTimer !== null) return;
      this._accumPollTimer = setInterval(() => {
        if (document.visibilityState === 'hidden' || !this._pageActive) return;
        if (!this._inputEl || !this._inputEl.isConnected) {
          this._hideAndResetAnchor();
          return;
        }
        this._refreshToneDetection(false);
        this._refreshConversationAccumulation(false);
        if (this._stageW >= 80 && (this._cornersDirty || this._topRimDirty || this._rimDirty)) {
          this._flushStaticLayers(performance.now() / 1000);
        }
      }, ACCUM_POLL_INTERVAL_MS);
    }

    _stopAccumPoll() {
      if (this._accumPollTimer !== null) {
        clearInterval(this._accumPollTimer);
        this._accumPollTimer = null;
      }
    }

    /**
     * 构造传递给主题渲染函数的统一环境上下文
     */
    _buildEnv(nowSec) {
      return {
        width: this._stageW,
        height: this._stageH,
        topRimHeight: TOP_RIM_HEIGHT,
        baseY: TOP_RIM_BASE_Y,
        motionHeight: MOTION_HEIGHT,
        radius: this._borderRadiusNum,
        backdropIsLight: this._backdropIsLight,
        surfaceIsLight: this._surfaceIsLight,
        accumulation: this._accumEnabled ? this._accumulation : 0,
        isTyping: this._interactionState === 'typing',
        burstImpulse: this._burstImpulse,
        nowSec
      };
    }

    /**
     * 按需刷新第 3 层细边框、第 2 层内部边角与第 1 层静态顶边（脏标记驱动，零冗余绘制）
     */
    _flushStaticLayers(nowSec) {
      if (!this._theme || !this._stageEl || this._stageW < 80) return;
      const env = this._buildEnv(nowSec);

      // 第 3 层：主题协调细边框（与现有 inputBox.style 和谐兼容）
      if (this._rimDirty && this._rimEl && typeof this._theme.getRimStyle === 'function') {
        const rim = this._theme.getRimStyle(env);
        const hasStrongInputBorder =
          this._inputBoxStyle === 'starlight' ||
          this._inputBoxStyle === 'morandi' ||
          this._inputBoxStyle === 'frost';
        this._stageEl.setAttribute(
          'data-ghb-rim-mode',
          hasStrongInputBorder ? 'harmonized' : 'full'
        );
        this._rimEl.style.setProperty('--ghb-fx-rim-outer', rim.outerBorder);
        this._rimEl.style.setProperty('--ghb-fx-rim-inner', rim.innerBorder);
        this._rimEl.style.setProperty('--ghb-fx-rim-top-hi', rim.topHighlight);
        this._rimEl.style.setProperty('--ghb-fx-rim-glow', rim.outerGlow);
        this._rimEl.style.setProperty('--ghb-fx-rim-tint', rim.innerTint);
        this._rimDirty = false;
      }

      // 第 2 层：内部边角微饰（静态/状态变更重绘）
      if (this._cornersDirty && this._cornersCtx && typeof this._theme.renderInnerCorners === 'function') {
        this._theme.renderInnerCorners(this._cornersCtx, env);
        this._cornersDirty = false;
      }

      // 第 1 层：顶边贴合装饰（静态主题仅在此处按需绘制；动态主题亦由主循环平滑驱动）
      if (this._topRimDirty && this._topRimCtx && typeof this._theme.renderTopRim === 'function') {
        this._theme.renderTopRim(this._topRimCtx, env);
        this._topRimDirty = false;
      }
    }

    /**
     * 按当前主题密度表同步第 4 层粒子数量
     */
    _syncParticleCount() {
      if (!this._theme || !this._theme.motion || this._stageW < 80) {
        this._particles = [];
        return;
      }
      const counts = this._theme.motion.densityCounts || { 1: 12, 2: 20, 3: 28 };
      const target = counts[this._density] || counts[1];
      const env = this._buildEnv(performance.now() / 1000);

      while (this._particles.length < target) {
        this._particles.push(this._theme.motion.spawn(this._stageW, MOTION_HEIGHT, true, env));
      }
      if (this._particles.length > target) {
        this._particles.length = target;
      }
    }

    _handleVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        this._stopLoop();
      } else {
        this._lastFrameTs = 0;
        this._refreshToneDetection(true);
        this._refreshConversationAccumulation(true);
        this._syncLoopState();
      }
    }

    _syncLoopState() {
      const shouldRun =
        this._enabled &&
        this._pageActive &&
        Boolean(this._theme) &&
        Boolean(this._stageEl) &&
        Boolean(this._inputEl && this._inputEl.isConnected) &&
        this._stageW >= 80 &&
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
     * 主动画循环（30fps 节流，驱动第 4 层局部微动与第 1 层慢速动态顶边）
     * @param {number} timestamp
     */
    _tick(timestamp) {
      this._rafId = null;

      if (
        !this._enabled ||
        !this._pageActive ||
        !this._theme ||
        !this._stageEl ||
        this._stageW < 80 ||
        document.visibilityState === 'hidden'
      ) {
        return;
      }

      // 防悬空硬核保底：一旦绑定输入框脱离 DOM，0ms 立即隐藏并重置舞台
      if (!this._inputEl || !this._inputEl.isConnected) {
        this._hideAndResetAnchor();
        return;
      }

      if (this._lastFrameTs && timestamp - this._lastFrameTs < FRAME_INTERVAL_MS) {
        this._rafId = requestAnimationFrame(this._boundLoop);
        return;
      }

      // 低频锚点存活与坐标漂移自检（每 ~480ms 在帧起始纯读时机核对一次，杜绝过渡动画后旧坐标悬空）
      if (timestamp - this._lastAnchorVerifyAt >= 480) {
        this._lastAnchorVerifyAt = timestamp;
        const r = this._inputEl.getBoundingClientRect();
        const vh = global.innerHeight || 900;
        if (r.width < 80 || r.height < 36 || r.bottom < 0 || r.top > vh + 40) {
          this._hideAndResetAnchor();
          return;
        }
        if (
          !this._inputRect ||
          Math.abs(r.top - this._inputRect.top) > 1 ||
          Math.abs(r.left - this._inputRect.left) > 1 ||
          Math.abs(r.width - this._inputRect.width) > 1 ||
          Math.abs(r.height - this._inputRect.height) > 1
        ) {
          this._inputRect = {
            top: r.top,
            right: r.right,
            bottom: r.bottom,
            left: r.left,
            width: r.width,
            height: r.height
          };
          if (!this._syncStageGeometry(false)) {
            this._hideAndResetAnchor();
            return;
          }
        }
      }

      const dt = this._lastFrameTs
        ? Math.min(0.06, Math.max(0.008, (timestamp - this._lastFrameTs) / 1000))
        : 0.033;
      this._lastFrameTs = timestamp;

      const nowSec = timestamp / 1000;

      // 发送轻颤冲量平滑阻尼衰减（用于竹影轻颤等即时反馈）
      if (this._burstImpulse > 0.002) {
        this._burstImpulse *= Math.pow(0.08, dt);
        if (this._burstImpulse < 0.005) {
          this._burstImpulse = 0;
        }
      }

      const env = this._buildEnv(nowSec);

      // 按需刷新静态脏层（边角、细边框、静态顶边）
      if (this._rimDirty || this._cornersDirty || this._topRimDirty) {
        this._flushStaticLayers(nowSec);
      }

      // 动态内角（如素墨竹影的缓慢微风轻曳与发送轻颤；静态微风降频至 ~15fps 进一步省电）
      if (
        this._theme.animatedInnerCorners &&
        this._cornersCtx &&
        typeof this._theme.renderInnerCorners === 'function'
      ) {
        this._cornerAnimFrameTick = (this._cornerAnimFrameTick + 1) & 1;
        if (this._burstImpulse > 0.01 || this._cornerAnimFrameTick === 0) {
          this._theme.renderInnerCorners(this._cornersCtx, env);
        }
      }

      // 动态顶边（如春雨微珠凝大、浅夜极光柔纱起伏）
      if (this._theme.animatedTopRim && this._topRimCtx && typeof this._theme.renderTopRim === 'function') {
        this._theme.renderTopRim(this._topRimCtx, env);
      }

      // 第 4 层：局部微动 Canvas（72px 高）
      const motion = this._theme.motion;
      if (motion && this._motionCtx) {
        motion.update(
          this._particles,
          this._motionExtras,
          dt,
          nowSec,
          this._stageW,
          MOTION_HEIGHT,
          this._speedScale,
          env
        );
        if (this._burstParticles.length > 0 && typeof motion.updateBurst === 'function') {
          motion.updateBurst(this._burstParticles, dt, nowSec, env);
        }

        this._motionCtx.clearRect(0, 0, this._stageW, MOTION_HEIGHT);
        motion.render(
          this._motionCtx,
          this._particles,
          this._motionExtras,
          nowSec,
          this._stageW,
          MOTION_HEIGHT,
          env
        );
        if (this._burstParticles.length > 0 && typeof motion.renderBurst === 'function') {
          motion.renderBurst(this._motionCtx, this._burstParticles, env);
        }
      }

      this._rafId = requestAnimationFrame(this._boundLoop);
    }

    destroy() {
      this._unmountStage();
    }
  }

  GHB.EffectsEngine = EffectsEngine;
})(typeof globalThis !== 'undefined' ? globalThis : window);
