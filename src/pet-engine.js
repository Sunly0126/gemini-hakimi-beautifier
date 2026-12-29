/**
 * Gemini Hakimi Beautifier - 原生 VP9-Alpha 透明 WebM 桌宠动画引擎（优化版）
 *
 * 核心升级：
 * 1. 16:9 高度基准（100px ~ 280px，默认 175px）+ 居中窄点击热区（36% × 80% 贴底），
 *    角色显示更大更清晰，同时放大到 280px 也绝不遮挡左右两侧对话文字与按钮点击。
 * 2. 动作播放倍速实时调节（0.8x ~ 2.0x，默认 1.3x），同步应用于 A/B 双 <video> 槽位。
 * 3. 高频动作内存 Blob ObjectURL 热缓存（页面空闲或 1.5s 后静默预热，卸载自动 revokeObjectURL），
 *    跳过磁盘冷加载；readyState >= 2 / loadeddata / playing 即刻 80ms 极速切换。
 * 4. 高优先级即时打断（点击摸头 / AI thinking / AI delivered 立即打断待机与休闲动作）
 *    + 0ms 点击 Q 弹微缩放反馈，手感干脆零拖泥带水。
 * 5. 监听 document.visibilitychange：切后台、最小化或关闭桌宠时立即暂停全部视频并清理定时器。
 */
(function initGHBPetEngine(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});
  const Config = GHB.Config;

  const STAGE_ID = 'ghb-pet-stage';
  const POSTER_ASSET_PATH = 'assets/pet/sprites/idle.png';

  /** 16:9 画布宽高比与居中热区占宽比（与 CSS .ghb-pet-hitbox 严格对齐） */
  const ASPECT_RATIO = 16 / 9;
  const HITBOX_WIDTH_RATIO = 0.36;

  /** 核心高频动作热缓存列表（页面空闲后自动 fetch 为内存 Blob ObjectURL，跳过磁盘冷加载） */
  const HOT_PRELOAD_ACTIONS = Object.freeze([
    'idle',
    'work_think',
    'work_success',
    'click_happy',
    'click_shy',
    'click_tickle',
    'click_wave'
  ]);

  /** 真实素材动作池（与 assets/pet/webm/*.webm 一一对应） */
  const AMBIENT_POOL = Object.freeze([
    'eat_token',
    'click_wave',
    'turn',
    'move_step',
    'move_crab'
  ]);

  const CLICK_POOL = Object.freeze([
    'click_happy',
    'click_shy',
    'click_tickle',
    'click_tsundere',
    'click_wave'
  ]);

  /** 按动作语义倾向匹配的轻萌音效池（全部来自 assets/pet/sounds/*.wav） */
  const ACTION_SOUND_HINTS = Object.freeze({
    click_happy: Object.freeze(['nya.wav', 'palm.wav']),
    click_shy: Object.freeze(['nya.wav', 'nom.wav']),
    click_tickle: Object.freeze(['nya.wav', 'bonk.wav']),
    click_tsundere: Object.freeze(['hiss.wav', 'bonk.wav']),
    click_wave: Object.freeze(['nya.wav', 'alert.wav']),
    eat_token: Object.freeze(['nom.wav']),
    drag_land: Object.freeze(['land.wav'])
  });

  /** 自主随机闲逛触发间隔（25s ~ 45s） */
  const AMBIENT_MIN_MS = 25000;
  const AMBIENT_MAX_MS = 45000;
  /** 长思考阶段切入 work_tool / work_result 轮播前的停留时长（ms） */
  const THINK_CYCLE_DELAY_MS = 6500;
  /** 单次非循环动作的最大安全兜底时长（ms） */
  const ONE_SHOT_FALLBACK_MS = 15000;
  /** 拖拽触发阈值（px，<= 5px 判定为点击摸头） */
  const DRAG_THRESHOLD_PX = 5;
  /** 轻萌音效默认温和音量 */
  const SOUND_VOLUME = 0.35;

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  /**
   * 通过 chrome.runtime.getURL 解析扩展内资源地址，彻底规避页面 CSP 限制
   * @param {string} relativePath
   */
  function resolveAssetUrl(relativePath) {
    if (
      typeof chrome !== 'undefined' &&
      chrome.runtime &&
      typeof chrome.runtime.getURL === 'function'
    ) {
      return chrome.runtime.getURL(relativePath);
    }
    return relativePath;
  }

  /**
   * 从数组中随机选取一个元素，尽量避免与 lastItem 连续重复
   * @template T
   * @param {readonly T[]} list
   * @param {T | null} lastItem
   * @returns {T}
   */
  function pickRandomAvoidRepeat(list, lastItem) {
    if (!list || list.length === 0) return null;
    if (list.length === 1) return list[0];
    const candidates = list.filter((item) => item !== lastItem);
    const pool = candidates.length > 0 ? candidates : list;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  class PetEngine {
    /**
     * @param {{ onOffsetXChange?: (offsetX: number) => void }} [options]
     */
    constructor(options = {}) {
      this._onOffsetXChange =
        typeof options.onOffsetXChange === 'function' ? options.onOffsetXChange : null;

      // DOM 引用
      this._stageEl = null;
      this._mediaWrapEl = null;
      this._bounceLayerEl = null;
      this._hitboxEl = null;
      this._posterEl = null;
      this._slots = [null, null];
      this._activeSlot = 0;

      // 动作映射表（按 id 快速查找真实文件）
      this._animMap = new Map();
      const animList = (Config && Config.PET_ANIMATIONS) || [];
      for (let i = 0; i < animList.length; i += 1) {
        this._animMap.set(animList[i].id, animList[i]);
      }

      // 阶段 4：多源自定义角色渲染器（codex_sprite 精灵图 & custom_media PNG/GIF）
      this._spriteRenderer = GHB.PetSpriteRenderer ? new GHB.PetSpriteRenderer() : null;
      this._customPets = [];
      this._customPetsLoaded = false;
      this._activeCustomPet = null;
      this._activeSource = 'builtin_webm'; // 'builtin_webm' | 'codex_sprite' | 'custom_media' | 'pending_custom'

      // 高频动作内存 Blob ObjectURL 缓存（actionId -> objectUrl）
      this._blobCache = new Map();
      this._blobFetching = new Set();

      // 内置 WebM 素材可用性（null=未探测，true=可用，false=未安装；仅探测一次）
      this._builtinWebmAvailable = null;
      this._builtinProbePromise = null;
      this._builtinAvailabilityListeners = new Set();
      this._preloadScheduled = false;
      this._preloadTimer = null;
      this._preloadStepTimer = null;
      this._preloadIdleId = null;

      // 配置快照
      this._masterEnabled = true;
      this._pageActive = true;
      this._petConfig = Config.deepClone(Config.DEFAULT_CONFIG.pet);

      // 输入框目标与几何缓存
      this._inputEl = null;
      this._inputRect = null;
      this._borderRadiusNum = 24;

      // 状态机：AI 状态 + 临时互动/预览/拖拽覆盖态
      this._aiState = 'idle';
      this._overrideMode = ''; // '' | 'click' | 'ambient' | 'delivered' | 'preview' | 'drag'
      this._currentAction = '';
      this._currentLoop = true;
      this._switchToken = 0;
      this._lastAmbientAction = null;
      this._lastClickAction = null;
      this._lastSoundFile = null;

      // 定时器与音频引用
      this._ambientTimer = null;
      this._thinkCycleTimer = null;
      this._oneShotFallbackTimer = null;
      this._slotCleanups = [null, null];
      this._audioEl = null;

      // 鼠标慢拖横向微调运行态
      this._dragState = null;

      // 全局可见性与页面卸载监听
      this._listeningLifecycle = false;
      this._boundVisibilityChange = () => this._handleVisibilityChange();
      this._boundPageUnload = () => this._revokeAllBlobUrls();
      this._boundPointerDown = (e) => this._handlePointerDown(e);
      this._boundPointerMove = (e) => this._handlePointerMove(e);
      this._boundPointerUp = (e) => this._handlePointerFinish(e, false);
      this._boundPointerCancel = (e) => this._handlePointerFinish(e, true);
      this._boundHitboxWheel = (e) => {
        if (typeof GHB.forwardWheelToChatScroller === 'function') {
          GHB.forwardWheelToChatScroller(e);
        }
      };
    }

    /**
     * 初始化入口（生命周期监听延迟到 apply(config) 确认桌宠启用时按需绑定）
     */
    init() {}

    _bindLifecycle() {
      if (!this._listeningLifecycle) {
        document.addEventListener('visibilitychange', this._boundVisibilityChange);
        global.addEventListener('pagehide', this._boundPageUnload);
        global.addEventListener('beforeunload', this._boundPageUnload);
        this._listeningLifecycle = true;
      }
    }

    _unbindLifecycle() {
      if (this._listeningLifecycle) {
        document.removeEventListener('visibilitychange', this._boundVisibilityChange);
        global.removeEventListener('pagehide', this._boundPageUnload);
        global.removeEventListener('beforeunload', this._boundPageUnload);
        this._listeningLifecycle = false;
      }
    }

    /**
     * 销毁引擎、卸载全部媒体资源并释放 Blob ObjectURL 内存
     */
    /**
     * 查询内置 WebM 素材可用性（null=尚未探测，true=可用，false=未安装）
     * @returns {boolean | null}
     */
    getBuiltinWebmAvailability() {
      return this._builtinWebmAvailable;
    }

    /**
     * 订阅内置素材探测结果（已有结果时立即回调一次；返回退订函数）
     * @param {(available: boolean) => void} listener
     * @returns {() => void}
     */
    onBuiltinWebmAvailability(listener) {
      if (typeof listener !== 'function') return () => {};
      this._builtinAvailabilityListeners.add(listener);
      if (this._builtinWebmAvailable !== null) {
        try {
          listener(this._builtinWebmAvailable);
        } catch (_err) {
          // 忽略监听器异常
        }
      }
      return () => {
        this._builtinAvailabilityListeners.delete(listener);
      };
    }

    /**
     * 全局仅一次的轻量探测：优先 HEAD，不支持则回退 GET 并立即中止读取
     * @returns {Promise<boolean>}
     */
    probeBuiltinWebm() {
      if (this._builtinWebmAvailable !== null) {
        return Promise.resolve(this._builtinWebmAvailable);
      }
      if (this._builtinProbePromise) {
        return this._builtinProbePromise;
      }
      const url = resolveAssetUrl('assets/pet/webm/idle.webm');
      const run = async () => {
        if (typeof fetch !== 'function') return true;
        try {
          const head = await fetch(url, { method: 'HEAD' });
          if (head.ok) return true;
          if (head.status !== 405 && head.status !== 501) return false;
        } catch (_err) {
          // HEAD 不支持或资源缺失，继续尝试一次 GET
        }
        try {
          const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
          const res = await fetch(url, ctrl ? { method: 'GET', signal: ctrl.signal } : { method: 'GET' });
          if (ctrl) ctrl.abort();
          return Boolean(res.ok);
        } catch (_err) {
          return false;
        }
      };
      this._builtinProbePromise = run().then((ok) => {
        this._builtinWebmAvailable = ok;
        if (!ok) {
          this._cancelPreloadSchedule();
          this._revokeAllBlobUrls();
          if (this._activeSource === 'builtin_webm') {
            this._pauseAllMedia();
            this._updatePosition();
          }
        }
        this._builtinAvailabilityListeners.forEach((listener) => {
          try {
            listener(ok);
          } catch (_err) {
            // 忽略监听器异常
          }
        });
        return ok;
      });
      return this._builtinProbePromise;
    }

    destroy() {
      this._cancelPreloadSchedule();
      this._unmountStage();
      this._revokeAllBlobUrls();
      this._unbindLifecycle();
      this._builtinAvailabilityListeners.clear();
      this._inputEl = null;
      this._inputRect = null;
    }

    /**
     * 切换标准聊天页 / 非聊天子页（如图片与风格画廊）激活状态：
     * 非聊天子页立即暂停全部视频/精灵图循环并隐藏桌宠，切回聊天页自动按锚点恢复。
     * @param {boolean} active
     */
    setPageActive(active) {
      const next = Boolean(active);
      if (next === this._pageActive) return;
      this._pageActive = next;

      if (!next) {
        this._inputEl = null;
        this._inputRect = null;
        this._pauseAllMedia();
        if (this._stageEl) {
          this._stageEl.style.display = 'none';
        }
        return;
      }

      if (this._isFeatureEnabled() && document.visibilityState !== 'hidden' && this._inputRect) {
        this._ensureMounted();
        this._syncActiveRenderer();
        this._syncVisualAttrs();
        this._syncPlaybackRate();
        this._updatePosition();
        this._resumeMedia();
      }
    }

    /**
     * 绑定鼠标拖拽横向微调结束后的持久化回调
     * @param {(offsetX: number) => void} callback
     */
    setOffsetXChangeHandler(callback) {
      this._onOffsetXChange = typeof callback === 'function' ? callback : null;
    }

    /**
     * 注入按需异步加载的自定义宠物列表（来自独立存储键 ghb_custom_pets）
     * @param {Array<any>} pets
     */
    setCustomPets(pets) {
      this._customPets = Array.isArray(pets) ? pets : [];
      this._customPetsLoaded = true;

      if (!this._isFeatureEnabled() || document.visibilityState === 'hidden') {
        this._resolveActivePet();
        return;
      }

      const prevSource = this._activeSource;
      const prevCustomId = this._activeCustomPet ? this._activeCustomPet.id : '';
      this._ensureMounted();
      this._syncActiveRenderer();
      this._syncVisualAttrs();
      this._syncPlaybackRate();
      this._updatePosition();

      const nextCustomId = this._activeCustomPet ? this._activeCustomPet.id : '';
      if (prevSource !== this._activeSource || prevCustomId !== nextCustomId) {
        this._interruptTransient();
        this._syncPlaybackForCurrentState(true);
      }
    }

    /**
     * 判断当前是否处于自定义宠物模式（codex_sprite / custom_media）
     */
    _isCustomMode() {
      return (
        (this._activeSource === 'codex_sprite' || this._activeSource === 'custom_media') &&
        Boolean(this._activeCustomPet && this._spriteRenderer)
      );
    }

    /**
     * 根据当前配置 activePetId 与已加载的 _customPets 解析真实渲染源
     */
    _resolveActivePet() {
      const builtinId = (Config && Config.BUILTIN_PET_ID) || 'builtin_gemini';
      const activeId = (this._petConfig && this._petConfig.activePetId) || builtinId;

      if (activeId === builtinId) {
        this._activeCustomPet = null;
        this._activeSource = 'builtin_webm';
        return;
      }

      const found = this._customPets.find((item) => item && item.id === activeId) || null;
      if (found && this._spriteRenderer) {
        this._activeCustomPet = found;
        this._activeSource = found.source;
        return;
      }

      if (!this._customPetsLoaded) {
        this._activeCustomPet = null;
        this._activeSource = 'pending_custom';
        return;
      }

      this._activeCustomPet = null;
      this._activeSource = 'builtin_webm';
    }

    /**
     * 切换并同步当前舞台对应的渲染器（builtin_webm / codex_sprite / custom_media）
     */
    _syncActiveRenderer() {
      this._resolveActivePet();

      // 切离 builtin_webm 时立即取消热预热并释放内存 Blob ObjectURL 缓存，避免后台常驻占用
      if (this._activeSource !== 'builtin_webm') {
        this._cancelPreloadSchedule();
        this._revokeAllBlobUrls();
      }

      if (!this._stageEl || !this._bounceLayerEl) return;

      this._stageEl.setAttribute('data-ghb-pet-source', this._activeSource);

      if (this._activeSource === 'pending_custom') {
        this._stageEl.classList.add('ghb-pet-mode-custom');
        this._pauseWebmVideosOnly(true);
        if (this._spriteRenderer) {
          this._spriteRenderer.stop();
        }
        return;
      }

      if (this._isCustomMode()) {
        this._stageEl.classList.add('ghb-pet-mode-custom');
        this._pauseWebmVideosOnly(true);
        this._spriteRenderer.mount(this._bounceLayerEl);
        this._spriteRenderer.setPet(this._activeCustomPet, this._getPlaybackRate());
        if (this._hitboxEl) {
          this._hitboxEl.setAttribute(
            'aria-label',
            `${this._activeCustomPet.name || '自定义桌宠'}，点击互动，左右拖动可沿输入框上沿微调位置`
          );
        }
        return;
      }

      // 默认内置 Gemini 娘（builtin_webm）：100% 完整走原双缓冲 WebM 管线
      this._stageEl.classList.remove('ghb-pet-mode-custom');
      if (this._spriteRenderer) {
        this._spriteRenderer.stop();
      }
      if (this._hitboxEl) {
        this._hitboxEl.setAttribute(
          'aria-label',
          'Gemini 娘桌宠，点击互动，左右拖动可沿输入框上沿微调位置'
        );
      }
    }

    /**
     * 仅暂停 WebM 视频槽位（切离 builtin_webm 时可一并清理已撤销的 blob: src 防止失效引用）
     * @param {boolean} [releaseBlobSrc]
     */
    _pauseWebmVideosOnly(releaseBlobSrc = false) {
      for (let i = 0; i < this._slots.length; i += 1) {
        const video = this._slots[i];
        if (video) {
          try {
            video.pause();
            if (releaseBlobSrc) {
              const curSrc = video.getAttribute('src') || '';
              if (curSrc.startsWith('blob:')) {
                this._cleanupSlotListeners(i);
                video.removeAttribute('src');
                delete video.dataset.action;
                video.load();
              }
            }
          } catch (_err) {
            // 忽略暂停或释放异常
          }
        }
      }
    }

    /**
     * 获取当前角色对应的舞台宽高比与居中热区占宽比
     * - builtin_webm：严格保持 16:9 与 36% 居中窄热区（与原版 100% 一致）
     * - codex_sprite / custom_media：按单帧/原图真实宽高比紧凑贴合，热区占 82%
     */
    _getStageGeometry() {
      if (this._isCustomMode() && this._spriteRenderer) {
        return {
          aspectRatio: this._spriteRenderer.getAspectRatio(),
          hitboxRatio: 0.82
        };
      }
      return {
        aspectRatio: ASPECT_RATIO,
        hitboxRatio: HITBOX_WIDTH_RATIO
      };
    }

    /**
     * 应用最新配置（实时生效）
     * @param {ReturnType<typeof Config.normalizeConfig>} config
     */
    apply(config) {
      const normalized = Config.normalizeConfig(config);
      const prevDnd = this._petConfig ? this._petConfig.doNotDisturb : false;
      const prevActiveId = this._petConfig ? this._petConfig.activePetId : '';

      this._masterEnabled = Boolean(normalized.enabled);
      this._petConfig = normalized.pet;
      this._borderRadiusNum = normalized.inputBox ? normalized.inputBox.borderRadius : 24;

      if (!this._isFeatureEnabled()) {
        this._cancelPreloadSchedule();
        this._unmountStage();
        this._unbindLifecycle();
        this._revokeAllBlobUrls();
        this._inputEl = null;
        this._inputRect = null;
        return;
      }

      this._bindLifecycle();

      if (!this._pageActive) {
        this._pauseAllMedia();
        if (this._stageEl) {
          this._stageEl.style.display = 'none';
        }
        return;
      }

      if (document.visibilityState === 'hidden') {
        this._resolveActivePet();
        this._pauseAllMedia();
        return;
      }

      const wasMounted = Boolean(this._stageEl && this._stageEl.isConnected);
      const prevSource = this._activeSource;
      this._ensureMounted();
      this._syncActiveRenderer();
      this._syncVisualAttrs();
      this._syncPlaybackRate();
      this._updatePosition();
      if (this._activeSource === 'builtin_webm') {
        if (this._builtinWebmAvailable === null) {
          this.probeBuiltinWebm();
        } else if (this._builtinWebmAvailable) {
          this._scheduleHotPreload();
        }
      }

      const petChanged =
        prevActiveId !== this._petConfig.activePetId || prevSource !== this._activeSource;

      if (!wasMounted || petChanged) {
        if (petChanged) {
          this._interruptTransient();
        }
        this._syncPlaybackForCurrentState(true);
      } else {
        if (this._petConfig.doNotDisturb && !prevDnd) {
          this._clearAmbientTimer();
          if (this._overrideMode === 'ambient') {
            this._overrideMode = '';
            this._syncPlaybackForCurrentState(false);
          }
        } else if (!this._petConfig.doNotDisturb && prevDnd) {
          this._scheduleNextAmbientIfEligible();
        }
      }
    }

    /**
     * 接收来自 DomLocator 的输入框容器、实时坐标与预读样式快照（脱离文档或宽高无效时立即隐藏并暂停，杜绝悬空）
     * @param {HTMLElement | null} element
     * @param {{ top: number, right: number, bottom: number, left: number, width: number, height: number } | null} rect
     * @param {{ borderRadiusNum?: number } | null} [styleSnapshot]
     */
    setInputBox(element, rect, styleSnapshot) {
      if (
        !this._pageActive ||
        !(element instanceof HTMLElement) ||
        !element.isConnected ||
        !rect ||
        rect.width < 120 ||
        rect.height < 36
      ) {
        this._inputEl = null;
        this._inputRect = null;
        this._pauseAllMedia();
        if (this._stageEl) {
          this._stageEl.style.display = 'none';
        }
        return;
      }

      const hadValidRect = Boolean(this._inputRect);
      this._inputEl = element;
      this._inputRect = { ...rect };

      if (styleSnapshot && Number.isFinite(styleSnapshot.borderRadiusNum) && styleSnapshot.borderRadiusNum >= 8) {
        this._borderRadiusNum = styleSnapshot.borderRadiusNum;
      } else {
        try {
          const computed = global.getComputedStyle(element);
          const parsedRadius = parseFloat(computed.borderTopLeftRadius);
          if (Number.isFinite(parsedRadius) && parsedRadius >= 8) {
            this._borderRadiusNum = parsedRadius;
          }
        } catch (_err) {
          // 忽略计算异常
        }
      }

      if (!this._isFeatureEnabled() || !this._pageActive || document.visibilityState === 'hidden') {
        return;
      }

      const wasMounted = Boolean(this._stageEl && this._stageEl.isConnected);
      this._ensureMounted();
      this._syncActiveRenderer();
      this._syncVisualAttrs();
      this._syncPlaybackRate();
      this._updatePosition();
      if (this._activeSource === 'builtin_webm') {
        this._scheduleHotPreload();
      }

      if (!wasMounted) {
        this._syncPlaybackForCurrentState(true);
      } else if (!hadValidRect) {
        this._resumeMedia();
      }
    }

    /**
     * 接收来自 DomLocator 的 AI 生命周期状态（idle / typing / thinking / delivered）
     * thinking 与 delivered 属于高优先级事件，立即打断当前待机或随机休闲动作。
     * @param {'idle' | 'typing' | 'thinking' | 'delivered'} nextState
     */
    setInteractionState(nextState) {
      const valid =
        nextState === 'typing' || nextState === 'thinking' || nextState === 'delivered'
          ? nextState
          : 'idle';
      const prevState = this._aiState;
      this._aiState = valid;

      if (!this._stageEl || !this._stageEl.isConnected || document.visibilityState === 'hidden') {
        return;
      }

      // 拖拽期间不打断手头拖拽，松手后立即同步到最新 AI 状态
      if (this._overrideMode === 'drag') {
        return;
      }

      // 高优先级 1：进入 thinking —— 立即打断当前任何待机/休闲/互动动作
      if (valid === 'thinking') {
        this._interruptTransient();
        this._startThinkingSequence();
        return;
      }

      // 高优先级 2：进入 delivered —— 立即打断并播放庆祝动画
      if (valid === 'delivered' && prevState !== 'delivered') {
        this._interruptTransient();
        this._overrideMode = 'delivered';
        if (this._stageEl) {
          this._stageEl.setAttribute('data-ghb-pet-state', 'delivered');
        }
        const finishDelivered = () => {
          if (this._overrideMode === 'delivered') {
            this._overrideMode = '';
          }
          this._syncPlaybackForCurrentState(false);
        };
        if (this._isCustomMode()) {
          this._spriteRenderer.setState('delivered', finishDelivered);
        } else if (this._activeSource === 'builtin_webm') {
          this._playOneShot('work_success', finishDelivered);
        }
        return;
      }

      // 用户打字：温和打断休闲动作，不打断正在进行的主动点击或预览
      if (valid === 'typing') {
        this._clearAmbientTimer();
        this._clearThinkCycleTimer();
        if (this._overrideMode !== 'click' && this._overrideMode !== 'preview') {
          this._overrideMode = '';
          this._syncPlaybackForCurrentState(false);
        }
        return;
      }

      // valid === 'idle'
      this._clearThinkCycleTimer();
      if (
        this._overrideMode === 'delivered' ||
        this._overrideMode === 'click' ||
        this._overrideMode === 'preview'
      ) {
        return;
      }
      this._overrideMode = '';
      this._syncPlaybackForCurrentState(false);
    }

    /**
     * 从设置面板「动作点播预览」即时试看任意已扫描的 .webm 动作，播完自动回待机
     * @param {string} actionId
     */
    previewAction(actionId) {
      if (!this._animMap.has(actionId)) return;
      if (!this._isFeatureEnabled() || document.visibilityState === 'hidden') return;

      this._ensureMounted();
      this._syncVisualAttrs();
      this._syncPlaybackRate();
      this._updatePosition();

      this._interruptTransient();

      if (actionId === 'idle') {
        this._overrideMode = '';
        this._playAction('idle', { loop: true, force: true });
        this._scheduleNextAmbientIfEligible();
        return;
      }

      this._overrideMode = 'preview';
      this._playOneShot(actionId, () => {
        if (this._overrideMode === 'preview') {
          this._overrideMode = '';
        }
        this._syncPlaybackForCurrentState(false);
      });
    }

    /**
     * 清除所有临时定时与覆盖态（供高优先级事件立即打断）
     */
    _interruptTransient() {
      this._clearAmbientTimer();
      this._clearThinkCycleTimer();
      this._clearOneShotFallbackTimer();
      this._overrideMode = '';
    }

    /**
     * 判断功能是否在配置层面启用
     */
    _isFeatureEnabled() {
      return Boolean(this._masterEnabled && this._petConfig && this._petConfig.enabled);
    }

    /**
     * 获取当前钳制后的合法播放倍速（0.8 ~ 2.0，默认 1.3）
     */
    _getPlaybackRate() {
      const raw = Number(this._petConfig && this._petConfig.playbackRate);
      if (!Number.isFinite(raw)) return 1.3;
      return clamp(Math.round(raw * 20) / 20, 0.8, 2.0);
    }

    /**
     * 将当前倍速实时同步到 A/B 两个 <video> 槽位与自定义精灵图渲染器
     */
    _syncPlaybackRate() {
      const rate = this._getPlaybackRate();
      for (let i = 0; i < this._slots.length; i += 1) {
        const video = this._slots[i];
        if (video) {
          video.defaultPlaybackRate = rate;
          video.playbackRate = rate;
        }
      }
      if (this._spriteRenderer) {
        this._spriteRenderer.setPlaybackRate(rate);
      }
    }

    /**
     * 页面空闲时（或启动 1.5s 后）将高频核心 .webm 预热为内存 Blob ObjectURL，跳过磁盘冷加载
     */
    _scheduleHotPreload() {
      if (this._preloadScheduled || !this._isFeatureEnabled()) return;
      this._preloadScheduled = true;

      const runPreload = () => {
        this._preloadTimer = null;
        this._preloadIdleId = null;
        if (!this._isFeatureEnabled() || document.visibilityState === 'hidden') {
          this._preloadScheduled = false;
          return;
        }
        this._warmHotActionsSequentially(0);
      };

      // 先延迟 1.5s 避开首屏渲染峰值，再借助 requestIdleCallback 温和预热
      this._preloadTimer = setTimeout(() => {
        this._preloadTimer = null;
        if (typeof global.requestIdleCallback === 'function') {
          this._preloadIdleId = global.requestIdleCallback(runPreload, { timeout: 2500 });
        } else {
          runPreload();
        }
      }, 1500);
    }

    _cancelPreloadSchedule() {
      clearTimeout(this._preloadTimer);
      this._preloadTimer = null;
      clearTimeout(this._preloadStepTimer);
      this._preloadStepTimer = null;
      if (this._preloadIdleId !== null && typeof global.cancelIdleCallback === 'function') {
        global.cancelIdleCallback(this._preloadIdleId);
        this._preloadIdleId = null;
      }
      this._preloadScheduled = false;
    }

    /**
     * 串行温和预热高频核心动作（避免并发 fetch 抢占主线程与磁盘 IO）
     * @param {number} index
     */
    _warmHotActionsSequentially(index) {
      if (
        !this._isFeatureEnabled() ||
        this._activeSource !== 'builtin_webm' ||
        this._builtinWebmAvailable === false ||
        index >= HOT_PRELOAD_ACTIONS.length
      ) {
        return;
      }
      const actionId = HOT_PRELOAD_ACTIONS[index];
      const next = () => {
        if (!this._isFeatureEnabled() || this._activeSource !== 'builtin_webm') return;
        clearTimeout(this._preloadStepTimer);
        this._preloadStepTimer = setTimeout(() => {
          this._preloadStepTimer = null;
          this._warmHotActionsSequentially(index + 1);
        }, 120);
      };

      this._cacheActionBlob(actionId).then(next, next);
    }

    /**
     * 将单个动作的 .webm 异步转为内存 Blob ObjectURL 缓存
     * @param {string} actionId
     */
    async _cacheActionBlob(actionId) {
      if (this._blobCache.has(actionId) || this._blobFetching.has(actionId)) {
        return;
      }
      const anim = this._animMap.get(actionId);
      if (!anim || typeof fetch !== 'function' || typeof URL === 'undefined') {
        return;
      }
      if (this._builtinWebmAvailable === false || this._activeSource !== 'builtin_webm') return;

      this._blobFetching.add(actionId);
      try {
        if (this._builtinWebmAvailable === null) {
          const ok = await this.probeBuiltinWebm();
          if (!ok) return;
        }
        const res = await fetch(resolveAssetUrl(`assets/pet/webm/${anim.file}`));
        if (!res.ok) return;
        const blob = await res.blob();
        if (!this._isFeatureEnabled() || this._activeSource !== 'builtin_webm') return;
        const objectUrl = URL.createObjectURL(blob);
        this._blobCache.set(actionId, objectUrl);
      } catch (_err) {
        // 预热失败时保持直接扩展 URL 回退，不影响主功能
      } finally {
        this._blobFetching.delete(actionId);
      }
    }

    /**
     * 释放全部内存 Blob ObjectURL 并清空缓存字典（关闭桌宠、切离 builtin_webm、页面卸载或销毁时调用）
     */
    _revokeAllBlobUrls() {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        this._blobCache.forEach((objectUrl) => {
          try {
            URL.revokeObjectURL(objectUrl);
          } catch (_err) {
            // 忽略释放异常
          }
        });
      }
      this._blobCache.clear();
      this._blobFetching.clear();
      this._preloadScheduled = false;
    }

    /**
     * 优先返回内存 Blob ObjectURL；未命中时返回扩展资源 URL 并静默加入后台缓存
     * @param {{ id: string, file: string }} anim
     */
    _resolveVideoSrc(anim) {
      const cached = this._blobCache.get(anim.id);
      if (cached) {
        return cached;
      }
      // 顺手后台缓存本次播过的动作，下次切换即刻热命中
      if (this._isFeatureEnabled() && this._builtinWebmAvailable !== false) {
        this._cacheActionBlob(anim.id);
      }
      return resolveAssetUrl(`assets/pet/webm/${anim.file}`);
    }

    /**
     * 处理页面前后台切换：后台立即暂停全部视频并停掉定时器，回到前台无缝恢复
     */
    _handleVisibilityChange() {
      if (!this._isFeatureEnabled()) {
        this._cancelPreloadSchedule();
        this._unmountStage();
        this._unbindLifecycle();
        this._revokeAllBlobUrls();
        this._inputEl = null;
        this._inputRect = null;
        return;
      }

      this._bindLifecycle();

      if (!this._pageActive) {
        this._pauseAllMedia();
        if (this._stageEl) {
          this._stageEl.style.display = 'none';
        }
        return;
      }

      if (document.visibilityState === 'hidden' || !this._pageActive) {
        this._pauseAllMedia();
        return;
      }

      if (!this._inputEl || !this._inputEl.isConnected) {
        this._inputEl = null;
        this._inputRect = null;
        this._pauseAllMedia();
        if (this._stageEl) {
          this._stageEl.style.display = 'none';
        }
        return;
      }

      const r = this._inputEl.getBoundingClientRect();
      if (r.width >= 120 && r.height >= 36) {
        this._inputRect = {
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          left: r.left,
          width: r.width,
          height: r.height
        };
      } else {
        this._inputRect = null;
        this._pauseAllMedia();
        if (this._stageEl) {
          this._stageEl.style.display = 'none';
        }
        return;
      }

      this._ensureMounted();
      this._syncActiveRenderer();
      this._syncVisualAttrs();
      this._syncPlaybackRate();
      this._updatePosition();
      if (this._activeSource === 'builtin_webm') {
        this._scheduleHotPreload();
      }
      this._resumeMedia();
    }

    /**
     * 创建并配置单个透明 WebM 缓冲 <video> 槽位
     * @param {string} slotClass
     */
    _createVideoSlot(slotClass) {
      const rate = this._getPlaybackRate();
      const video = document.createElement('video');
      video.className = `ghb-pet-video ${slotClass}`;
      video.autoplay = true;
      video.muted = true;
      video.defaultMuted = true;
      video.playsInline = true;
      video.preload = 'auto';
      video.defaultPlaybackRate = rate;
      video.playbackRate = rate;
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('autoplay', '');
      video.setAttribute('disablepictureinpicture', '');
      video.setAttribute('disableremoteplayback', '');
      video.disablePictureInPicture = true;
      video.disableRemotePlayback = true;
      video.draggable = false;
      return video;
    }

    /**
     * 按需挂载 16:9 双缓冲舞台 + 居中窄交互热区（36% × 80%）
     */
    _ensureMounted() {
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
      stage.setAttribute('data-ghb-pet-state', 'idle');

      // 16:9 透明媒体展示层（全部 pointer-events: none）
      const mediaWrap = document.createElement('div');
      mediaWrap.className = 'ghb-pet-media-wrap';

      // 独立 Q 弹点击反馈层（不与水平镜像 scaleX 冲突）
      const bounceLayer = document.createElement('div');
      bounceLayer.className = 'ghb-pet-bounce-layer';

      const poster = document.createElement('img');
      poster.className = 'ghb-pet-poster';
      poster.src = resolveAssetUrl(POSTER_ASSET_PATH);
      poster.alt = '';
      poster.draggable = false;

      const slotA = this._createVideoSlot('ghb-pet-slot-a');
      const slotB = this._createVideoSlot('ghb-pet-slot-b');

      bounceLayer.appendChild(poster);
      bounceLayer.appendChild(slotA);
      bounceLayer.appendChild(slotB);
      mediaWrap.appendChild(bounceLayer);

      // 居中窄交互热区（宽 36% × 高 80%，居中贴底，仅此处响应点击与拖拽）
      const hitbox = document.createElement('div');
      hitbox.className = 'ghb-pet-hitbox';
      hitbox.setAttribute('role', 'button');
      hitbox.setAttribute('tabindex', '-1');
      hitbox.setAttribute('aria-label', 'Gemini 娘桌宠，点击互动，左右拖动可沿输入框上沿微调位置');

      hitbox.addEventListener('pointerdown', this._boundPointerDown);
      hitbox.addEventListener('pointermove', this._boundPointerMove);
      hitbox.addEventListener('pointerup', this._boundPointerUp);
      hitbox.addEventListener('pointercancel', this._boundPointerCancel);
      hitbox.addEventListener('wheel', this._boundHitboxWheel, { passive: true });

      stage.appendChild(mediaWrap);
      stage.appendChild(hitbox);
      root.appendChild(stage);

      this._stageEl = stage;
      this._mediaWrapEl = mediaWrap;
      this._bounceLayerEl = bounceLayer;
      this._hitboxEl = hitbox;
      this._posterEl = poster;
      this._slots = [slotA, slotB];
      this._activeSlot = 0;
      this._currentAction = '';
      this._currentLoop = true;
    }

    /**
     * 暂停全部视频、自定义精灵图循环、音效与定时器（后台省电）
     */
    _pauseAllMedia() {
      this._clearAmbientTimer();
      this._clearThinkCycleTimer();
      this._clearOneShotFallbackTimer();
      this._stopSound();

      if (this._spriteRenderer) {
        this._spriteRenderer.pause();
      }

      for (let i = 0; i < this._slots.length; i += 1) {
        const video = this._slots[i];
        if (video) {
          try {
            video.pause();
          } catch (_err) {
            // 忽略暂停异常
          }
        }
      }
    }

    /**
     * 回到前台后恢复播放
     */
    _resumeMedia() {
      if (!this._stageEl || !this._stageEl.isConnected) return;

      if (this._activeSource === 'pending_custom') return;

      if (this._isCustomMode()) {
        this._syncPlaybackRate();
        this._spriteRenderer.resume();
        this._syncPlaybackForCurrentState(false);
        return;
      }

      const activeVideo = this._slots[this._activeSlot];
      if (
        activeVideo &&
        activeVideo.classList.contains('ghb-pet-video-active') &&
        this._currentAction
      ) {
        this._syncPlaybackRate();
        try {
          const playPromise = activeVideo.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {
              this._syncPlaybackForCurrentState(true);
            });
          }
        } catch (_err) {
          this._syncPlaybackForCurrentState(true);
        }

        if (this._aiState === 'thinking') {
          this._scheduleThinkNextStep();
        } else if (this._aiState === 'idle' && !this._overrideMode) {
          this._scheduleNextAmbientIfEligible();
        }
        return;
      }

      this._syncPlaybackForCurrentState(true);
    }

    /**
     * 关闭桌宠时彻底卸载节点并释放解码器
     */
    _unmountStage() {
      this._switchToken += 1;
      this._pauseAllMedia();
      this._dragState = null;
      this._overrideMode = '';
      this._currentAction = '';

      if (this._spriteRenderer) {
        this._spriteRenderer.unmount();
      }

      for (let i = 0; i < this._slots.length; i += 1) {
        this._cleanupSlotListeners(i);
        const video = this._slots[i];
        if (video) {
          try {
            video.pause();
            video.removeAttribute('src');
            video.load();
          } catch (_err) {
            // 忽略释放异常
          }
        }
        this._slots[i] = null;
      }

      if (this._hitboxEl) {
        this._hitboxEl.removeEventListener('pointerdown', this._boundPointerDown);
        this._hitboxEl.removeEventListener('pointermove', this._boundPointerMove);
        this._hitboxEl.removeEventListener('pointerup', this._boundPointerUp);
        this._hitboxEl.removeEventListener('pointercancel', this._boundPointerCancel);
        this._hitboxEl.removeEventListener('wheel', this._boundHitboxWheel);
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
      this._mediaWrapEl = null;
      this._bounceLayerEl = null;
      this._hitboxEl = null;
      this._posterEl = null;
    }

    /**
     * 清理指定槽位挂起的事件监听
     * @param {number} slotIdx
     */
    _cleanupSlotListeners(slotIdx) {
      const cleanup = this._slotCleanups[slotIdx];
      if (typeof cleanup === 'function') {
        cleanup();
        this._slotCleanups[slotIdx] = null;
      }
    }

    /**
     * 同步舞台高度基准尺寸、动态宽高比、交互热区与水平镜像属性
     */
    _syncVisualAttrs() {
      if (!this._stageEl) return;
      const { aspectRatio, hitboxRatio } = this._getStageGeometry();
      const heightPx = clamp(Number(this._petConfig.sizePx) || 175, 100, 280);
      const widthPx = Math.round(heightPx * aspectRatio);
      this._stageEl.style.height = `${heightPx}px`;
      this._stageEl.style.width = `${widthPx}px`;
      this._stageEl.style.aspectRatio = String(aspectRatio);
      this._stageEl.setAttribute('data-ghb-pet-flip', this._petConfig.flipX ? '1' : '0');
      if (this._hitboxEl) {
        this._hitboxEl.style.width = `${Math.round(hitboxRatio * 100)}%`;
      }
    }

    /**
     * 精准跟随输入框正上沿定位（兼容 16:9 内置角色与紧凑自定义精灵图/PNG·GIF）
     * @param {number} [overrideOffsetX]
     */
    _updatePosition(overrideOffsetX) {
      if (!this._stageEl) return;

      if (this._activeSource === 'pending_custom') {
        this._stageEl.style.display = 'none';
        return;
      }

      // 内置 WebM 素材未安装：隐藏整个舞台，避免空白占位
      if (this._activeSource === 'builtin_webm' && this._builtinWebmAvailable === false) {
        this._stageEl.style.display = 'none';
        return;
      }

      const rect = this._inputRect;
      if (!rect || rect.width < 120 || rect.height < 36) {
        this._stageEl.style.display = 'none';
        return;
      }

      const { aspectRatio, hitboxRatio } = this._getStageGeometry();
      const heightPx = clamp(Number(this._petConfig.sizePx) || 175, 100, 280);
      const widthPx = Math.round(heightPx * aspectRatio);
      const coreW = widthPx * hitboxRatio;
      const transparentPadX = (widthPx - coreW) / 2;

      const vw = global.innerWidth || 1280;
      const position = this._petConfig.position || 'right';
      const offsetX =
        typeof overrideOffsetX === 'number'
          ? clamp(overrideOffsetX, -260, 260)
          : clamp(Number(this._petConfig.offsetX) || 0, -260, 260);
      const offsetY = clamp(
        Number.isFinite(Number(this._petConfig.offsetY)) ? Number(this._petConfig.offsetY) : -16,
        -60,
        40
      );

      // 避开输入框左右圆角弯折，按角色核心区域边缘对齐停靠位
      const sideInset = Math.max(12, Math.min(28, this._borderRadiusNum * 0.8));

      let baseLeft;
      if (position === 'left') {
        baseLeft = rect.left + sideInset - transparentPadX;
      } else if (position === 'center') {
        baseLeft = rect.left + (rect.width - widthPx) / 2;
      } else {
        baseLeft = rect.right - sideInset - coreW - transparentPadX;
      }

      // 按角色核心区域钳制在视口安全范围内，避免左右透明留白限制停靠自由度
      const minStageLeft = 4 - transparentPadX;
      const maxStageLeft = Math.max(minStageLeft, vw - widthPx - 4 + transparentPadX);
      const finalLeft = Math.round(clamp(baseLeft + offsetX, minStageLeft, maxStageLeft));

      // 垂直微调：负值（默认 -16px，最低 -60px）向下沉以抵消 16:9 底部透明留白；正值（最高 +40px）向上抬
      const rawTop = rect.top - heightPx - offsetY;
      const minTop = -Math.round(heightPx * 0.22);
      const finalTop = Math.round(Math.max(minTop, rawTop));

      this._stageEl.style.transform = `translate3d(${finalLeft}px, ${finalTop}px, 0)`;
      this._stageEl.style.display = 'block';
    }

    /**
     * 按当前状态（aiState 与 overrideMode）同步播放目标动作（三源统一调度）
     * @param {boolean} force
     */
    _syncPlaybackForCurrentState(force) {
      if (!this._stageEl || !this._stageEl.isConnected || document.visibilityState === 'hidden') {
        return;
      }
      if (this._activeSource === 'pending_custom') {
        return;
      }

      if (this._overrideMode === 'drag') {
        this._stageEl.setAttribute('data-ghb-pet-state', 'drag');
        if (this._isCustomMode()) {
          this._spriteRenderer.setState('drag');
        } else {
          this._playAction('drag', { loop: true, force });
        }
        return;
      }

      if (this._aiState === 'thinking') {
        this._startThinkingSequence();
        return;
      }

      if (this._aiState === 'typing') {
        this._clearAmbientTimer();
        this._clearThinkCycleTimer();
        this._stageEl.setAttribute('data-ghb-pet-state', 'typing');
        if (this._isCustomMode()) {
          this._spriteRenderer.setState('typing');
        } else {
          const typingAction = this._animMap.has('work_wait') ? 'work_wait' : 'idle';
          this._playAction(typingAction, { loop: true, force });
        }
        return;
      }

      this._clearThinkCycleTimer();
      this._stageEl.setAttribute('data-ghb-pet-state', 'idle');
      if (this._isCustomMode()) {
        this._spriteRenderer.setState('idle');
      } else {
        this._playAction('idle', { loop: true, force });
      }
      this._scheduleNextAmbientIfEligible();
    }

    /**
     * 启动 AI 思考态动作序列：
     * - builtin_webm：work_think -> work_tool -> work_result 轮播
     * - codex_sprite：第 7 行 running 与第 8 行 review 柔和轮播
     * - custom_media：思考替换图（或主图）+ 轻柔思考悬浮动画
     */
    _startThinkingSequence() {
      this._clearAmbientTimer();
      this._clearThinkCycleTimer();
      if (this._stageEl) {
        this._stageEl.setAttribute('data-ghb-pet-state', 'thinking');
      }
      if (this._isCustomMode()) {
        this._spriteRenderer.setState('thinking');
        return;
      }
      const thinkAction = this._animMap.has('work_think') ? 'work_think' : 'idle';
      this._playAction(thinkAction, { loop: true, force: false });
      this._scheduleThinkNextStep();
    }

    /**
     * 安排思考阶段的后续轮播
     */
    _scheduleThinkNextStep() {
      this._clearThinkCycleTimer();
      if (this._aiState !== 'thinking' || document.visibilityState === 'hidden') return;
      if (!this._animMap.has('work_tool') && !this._animMap.has('work_result')) return;

      this._thinkCycleTimer = setTimeout(() => {
        this._thinkCycleTimer = null;
        if (
          this._aiState !== 'thinking' ||
          this._overrideMode === 'drag' ||
          document.visibilityState === 'hidden'
        ) {
          return;
        }

        const playResultThenBackToThink = () => {
          if (this._aiState !== 'thinking' || this._overrideMode === 'drag') return;
          if (this._animMap.has('work_result')) {
            this._playOneShot('work_result', () => {
              if (this._aiState === 'thinking' && this._overrideMode !== 'drag') {
                this._startThinkingSequence();
              }
            });
          } else {
            this._startThinkingSequence();
          }
        };

        if (this._animMap.has('work_tool')) {
          this._playOneShot('work_tool', playResultThenBackToThink);
        } else {
          playResultThenBackToThink();
        }
      }, THINK_CYCLE_DELAY_MS);
    }

    /**
     * 安排下一次待机自主随机动作（25~45s，仅在 idle 且未开启勿扰模式时启用）
     */
    _scheduleNextAmbientIfEligible() {
      this._clearAmbientTimer();
      if (
        !this._isFeatureEnabled() ||
        this._petConfig.doNotDisturb ||
        this._aiState !== 'idle' ||
        this._overrideMode ||
        document.visibilityState === 'hidden'
      ) {
        return;
      }

      const delay = Math.round(
        AMBIENT_MIN_MS + Math.random() * (AMBIENT_MAX_MS - AMBIENT_MIN_MS)
      );

      this._ambientTimer = setTimeout(() => {
        this._ambientTimer = null;
        if (
          !this._isFeatureEnabled() ||
          this._petConfig.doNotDisturb ||
          this._aiState !== 'idle' ||
          this._overrideMode ||
          document.visibilityState === 'hidden'
        ) {
          return;
        }

        if (this._isCustomMode()) {
          if (this._activeSource !== 'codex_sprite') return;
          this._overrideMode = 'ambient';
          if (this._stageEl) {
            this._stageEl.setAttribute('data-ghb-pet-state', 'ambient');
          }
          this._spriteRenderer.setState('ambient', () => {
            if (this._overrideMode === 'ambient') {
              this._overrideMode = '';
            }
            this._syncPlaybackForCurrentState(false);
          });
          return;
        }

        const available = AMBIENT_POOL.filter((id) => this._animMap.has(id));
        const picked = pickRandomAvoidRepeat(available, this._lastAmbientAction);
        if (!picked) return;

        this._lastAmbientAction = picked;
        this._overrideMode = 'ambient';
        if (this._stageEl) {
          this._stageEl.setAttribute('data-ghb-pet-state', 'ambient');
        }
        this._playOneShot(picked, () => {
          if (this._overrideMode === 'ambient') {
            this._overrideMode = '';
          }
          this._syncPlaybackForCurrentState(false);
        });
      }, delay);
    }

    _clearAmbientTimer() {
      clearTimeout(this._ambientTimer);
      this._ambientTimer = null;
    }

    _clearThinkCycleTimer() {
      clearTimeout(this._thinkCycleTimer);
      this._thinkCycleTimer = null;
    }

    _clearOneShotFallbackTimer() {
      clearTimeout(this._oneShotFallbackTimer);
      this._oneShotFallbackTimer = null;
    }

    /**
     * 播放单次非循环动作，播完自动执行 onComplete 回调
     * @param {string} actionId
     * @param {() => void} onComplete
     */
    _playOneShot(actionId, onComplete) {
      this._clearOneShotFallbackTimer();
      const targetId = this._animMap.has(actionId) ? actionId : 'idle';
      let settled = false;

      const finishOnce = () => {
        if (settled) return;
        settled = true;
        this._clearOneShotFallbackTimer();
        if (typeof onComplete === 'function') {
          onComplete();
        }
      };

      this._oneShotFallbackTimer = setTimeout(finishOnce, ONE_SHOT_FALLBACK_MS);
      this._playAction(targetId, {
        loop: false,
        force: true,
        onEnded: finishOnce
      });
    }

    /**
     * 核心：A/B 双 <video> 零闪烁极速切换管线（优先内存 Blob ObjectURL + 80ms 切入 + 实时倍速）
     * @param {string} actionId
     * @param {{ loop?: boolean, force?: boolean, onEnded?: () => void }} [options]
     */
    _playAction(actionId, options = {}) {
      if (!this._stageEl || !this._stageEl.isConnected) return;
      if (document.visibilityState === 'hidden') return;
      if (this._builtinWebmAvailable === false) return;
      if (this._builtinWebmAvailable === null) {
        // 首次播放前先完成一次性素材探测，通过后再重放本次请求
        this.probeBuiltinWebm().then((ok) => {
          if (ok && this._stageEl && this._stageEl.isConnected && this._isFeatureEnabled()) {
            this._playAction(actionId, options);
          }
        });
        return;
      }

      const anim = this._animMap.get(actionId) || this._animMap.get('idle');
      if (!anim) return;

      const loop = Boolean(options.loop);
      const force = Boolean(options.force);
      const onEnded = typeof options.onEnded === 'function' ? options.onEnded : null;
      const rate = this._getPlaybackRate();

      const currentIdx = this._activeSlot;
      const currentVideo = this._slots[currentIdx];

      // 相同循环动作且非强制重播：直接确保倍速与播放中
      if (
        !force &&
        this._currentAction === anim.id &&
        this._currentLoop === loop &&
        currentVideo &&
        currentVideo.classList.contains('ghb-pet-video-active')
      ) {
        currentVideo.defaultPlaybackRate = rate;
        currentVideo.playbackRate = rate;
        if (currentVideo.paused) {
          const p = currentVideo.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
        return;
      }

      const token = ++this._switchToken;
      const nextIdx = 1 - currentIdx;
      const standbyVideo = this._slots[nextIdx];
      if (!standbyVideo) return;

      this._cleanupSlotListeners(nextIdx);

      const srcUrl = this._resolveVideoSrc(anim);
      standbyVideo.loop = loop;
      standbyVideo.muted = true;
      standbyVideo.defaultPlaybackRate = rate;
      standbyVideo.playbackRate = rate;

      let swapped = false;

      const swapNow = () => {
        if (swapped) return;
        swapped = true;
        cleanupReady();
        if (token !== this._switchToken) return;
        if (!this._stageEl || !this._stageEl.isConnected || document.visibilityState === 'hidden') {
          return;
        }

        // 确保切换前倍速已生效
        const latestRate = this._getPlaybackRate();
        standbyVideo.defaultPlaybackRate = latestRate;
        standbyVideo.playbackRate = latestRate;

        const reveal = () => {
          if (token !== this._switchToken || !this._stageEl || !this._stageEl.isConnected) {
            return;
          }
          standbyVideo.classList.add('ghb-pet-video-active');
          if (currentVideo && currentVideo !== standbyVideo) {
            currentVideo.classList.remove('ghb-pet-video-active');
            try {
              currentVideo.pause();
            } catch (_err) {
              // 忽略暂停异常
            }
          }
          if (this._posterEl) {
            this._posterEl.classList.add('ghb-pet-poster-hidden');
          }

          this._activeSlot = nextIdx;
          this._currentAction = anim.id;
          this._currentLoop = loop;

          if (!loop && onEnded) {
            const handleEnded = () => {
              standbyVideo.removeEventListener('ended', handleEnded);
              if (token === this._switchToken) {
                onEnded();
              }
            };
            standbyVideo.addEventListener('ended', handleEnded, { once: true });
            this._slotCleanups[nextIdx] = () => {
              standbyVideo.removeEventListener('ended', handleEnded);
            };
          }
        };

        try {
          const playPromise = standbyVideo.play();
          if (playPromise && typeof playPromise.then === 'function') {
            playPromise.then(reveal).catch(() => {
              if (!loop && onEnded && token === this._switchToken) {
                onEnded();
              }
            });
          } else {
            reveal();
          }
        } catch (_err) {
          if (!loop && onEnded && token === this._switchToken) {
            onEnded();
          }
        }
      };

      const handleReady = () => swapNow();

      const handleError = () => {
        cleanupReady();
        if (token !== this._switchToken) return;
        // 若是内存 Blob URL 失效，清理缓存回退扩展资源 URL
        if (this._blobCache.get(anim.id) === srcUrl) {
          this._blobCache.delete(anim.id);
        }
        console.warn('[GHB PetEngine] 透明 WebM 加载失败:', srcUrl);
        if (!loop && onEnded) {
          onEnded();
        }
      };

      const cleanupReady = () => {
        standbyVideo.removeEventListener('loadeddata', handleReady);
        standbyVideo.removeEventListener('canplay', handleReady);
        standbyVideo.removeEventListener('playing', handleReady);
        standbyVideo.removeEventListener('error', handleError);
      };

      this._slotCleanups[nextIdx] = cleanupReady;

      const currentStandbySrc = standbyVideo.getAttribute('src') || '';
      const isSameSource = currentStandbySrc === srcUrl && standbyVideo.dataset.action === anim.id;

      // 若后台槽位恰好已经缓存同一源动作且具备可渲染首帧，归零即刻秒切，绝不重复调用 .load()
      if (isSameSource && !standbyVideo.error && standbyVideo.readyState >= 2) {
        try {
          standbyVideo.currentTime = 0;
        } catch (_err) {
          // 忽略 seek 异常
        }
        swapNow();
        return;
      }

      standbyVideo.addEventListener('loadeddata', handleReady, { once: true });
      standbyVideo.addEventListener('canplay', handleReady, { once: true });
      standbyVideo.addEventListener('playing', handleReady, { once: true });
      standbyVideo.addEventListener('error', handleError, { once: true });

      // 若后台槽位已在加载同一源且未报错，直接复用进行中的加载，避免重复赋值 src 与 .load()
      if (isSameSource && !standbyVideo.error && standbyVideo.networkState === 2) {
        if (standbyVideo.readyState >= 2) {
          swapNow();
        }
        return;
      }

      standbyVideo.dataset.action = anim.id;
      if (currentStandbySrc !== srcUrl) {
        // 切换新 src 本身即按 HTMLMediaElement 规范自动发起加载，避免多余二次 .load()
        standbyVideo.src = srcUrl;
      } else if (
        standbyVideo.error ||
        standbyVideo.networkState === 0 ||
        (standbyVideo.readyState < 2 && standbyVideo.networkState !== 2)
      ) {
        // 同源但发生错误、未初始化或处于 readyState < 2 且非加载中（networkState !== 2）时触发重拉兜底
        standbyVideo.load();
      }
      // 内存 Blob 偶发同步就绪时立即触发切换
      if (standbyVideo.readyState >= 2) {
        swapNow();
      }
    }

    /**
     * 0ms 点击 Q 弹微缩放反馈（不等视频切帧即给用户干脆弹性手感）
     */
    _triggerTapBounce() {
      const el = this._bounceLayerEl;
      if (!el) return;
      el.classList.remove('ghb-pet-tap-bounce');
      void el.offsetWidth;
      el.classList.add('ghb-pet-tap-bounce');
    }

    /**
     * 播放轻萌互动音效（严格受 soundEnabled 开关控制，音量温和 0.35）
     * @param {string} [hintKey]
     */
    _playSoundFor(hintKey) {
      if (!this._petConfig || !this._petConfig.soundEnabled) return;
      if (document.visibilityState === 'hidden') return;

      const allSounds = (Config && Config.PET_SOUNDS) || [];
      if (allSounds.length === 0) return;

      const hinted = hintKey && ACTION_SOUND_HINTS[hintKey];
      const pool = hinted && hinted.length > 0 ? hinted : allSounds;
      const chosen = pickRandomAvoidRepeat(pool, this._lastSoundFile);
      if (!chosen) return;

      this._lastSoundFile = chosen;
      this._stopSound();

      try {
        const audio = new Audio(resolveAssetUrl(`assets/pet/sounds/${chosen}`));
        audio.volume = SOUND_VOLUME;
        this._audioEl = audio;
        const p = audio.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {});
        }
      } catch (_err) {
        // 忽略自动播放策略异常
      }
    }

    _stopSound() {
      if (!this._audioEl) return;
      try {
        this._audioEl.pause();
        this._audioEl.currentTime = 0;
      } catch (_err) {
        // 忽略音频停止异常
      }
      this._audioEl = null;
    }

    /**
     * 高优先级左键点击摸头互动：0ms Q 弹微缩放 + 立刻打断当前动作播放互动动画 + 可选温和萌音
     */
    _triggerClickInteraction() {
      this._triggerTapBounce();
      this._interruptTransient();

      if (this._isCustomMode()) {
        this._overrideMode = 'click';
        if (this._stageEl) {
          this._stageEl.setAttribute('data-ghb-pet-state', 'click');
        }
        this._playSoundFor('click_happy');
        this._spriteRenderer.setState('click', () => {
          if (this._overrideMode === 'click') {
            this._overrideMode = '';
          }
          this._syncPlaybackForCurrentState(false);
        });
        return;
      }

      const available = CLICK_POOL.filter((id) => this._animMap.has(id));
      const picked = pickRandomAvoidRepeat(available, this._lastClickAction) || 'idle';
      this._lastClickAction = picked;
      this._overrideMode = 'click';

      if (this._stageEl) {
        this._stageEl.setAttribute('data-ghb-pet-state', 'click');
      }

      this._playSoundFor(picked);
      this._playOneShot(picked, () => {
        if (this._overrideMode === 'click') {
          this._overrideMode = '';
        }
        this._syncPlaybackForCurrentState(false);
      });
    }

    /**
     * 居中窄热区 Pointer 交互：短按（<= 5px）触发摸头互动；慢拖（> 5px）沿输入框上沿横向微调 offsetX
     * @param {PointerEvent} event
     */
    _handlePointerDown(event) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (!this._hitboxEl) return;

      event.stopPropagation();
      this._dragState = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startOffsetX: clamp(Number(this._petConfig.offsetX) || 0, -260, 260),
        currentOffsetX: clamp(Number(this._petConfig.offsetX) || 0, -260, 260),
        moved: false
      };

      try {
        this._hitboxEl.setPointerCapture(event.pointerId);
      } catch (_err) {
        // 忽略 capture 异常
      }
    }

    _handlePointerMove(event) {
      const state = this._dragState;
      if (!state || state.pointerId !== event.pointerId) return;

      const dx = event.clientX - state.startClientX;
      const dy = event.clientY - state.startClientY;

      if (!state.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
        state.moved = true;
        this._interruptTransient();
        this._overrideMode = 'drag';
        if (this._stageEl) {
          this._stageEl.classList.add('ghb-pet-dragging');
          this._stageEl.setAttribute('data-ghb-pet-state', 'drag');
        }
        if (this._isCustomMode()) {
          this._spriteRenderer.setState('drag');
        } else if (this._animMap.has('drag')) {
          this._playAction('drag', { loop: true, force: false });
        }
      }

      if (!state.moved) return;

      const nextOffsetX = Math.round(clamp(state.startOffsetX + dx, -260, 260));
      state.currentOffsetX = nextOffsetX;
      this._updatePosition(nextOffsetX);
    }

    _handlePointerFinish(event, cancelled) {
      const state = this._dragState;
      if (!state || state.pointerId !== event.pointerId) return;

      this._dragState = null;

      try {
        if (
          this._hitboxEl &&
          this._hitboxEl.hasPointerCapture &&
          this._hitboxEl.hasPointerCapture(event.pointerId)
        ) {
          this._hitboxEl.releasePointerCapture(event.pointerId);
        }
      } catch (_err) {
        // 忽略释放异常
      }

      if (this._stageEl) {
        this._stageEl.classList.remove('ghb-pet-dragging');
      }

      if (cancelled) {
        if (this._overrideMode === 'drag') {
          this._overrideMode = '';
          this._updatePosition();
          this._syncPlaybackForCurrentState(false);
        }
        return;
      }

      // 移动距离 <= 5px 视为左键点击摸头互动
      if (!state.moved) {
        this._triggerClickInteraction();
        return;
      }

      // 拖拽完成：保存水平微调偏移并轻柔落地恢复当前状态
      this._overrideMode = '';
      this._petConfig.offsetX = state.currentOffsetX;
      this._updatePosition(state.currentOffsetX);
      this._playSoundFor('drag_land');
      this._syncPlaybackForCurrentState(false);

      if (this._onOffsetXChange) {
        this._onOffsetXChange(state.currentOffsetX);
      }
    }
  }

  GHB.PetEngine = PetEngine;
})(typeof globalThis !== 'undefined' ? globalThis : window);
