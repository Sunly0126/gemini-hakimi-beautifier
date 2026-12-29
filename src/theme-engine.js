/**
 * Gemini Hakimi Beautifier - 主题引擎（阶段 2.5：背景、独立护眼、代码块柔化、侧边栏与多配色/冰霜输入框边框）
 * 仅处理视觉层 DOM 节点与 CSS 变量，严禁拦截网络请求或读取聊天内容。
 */
(function initGHBThemeEngine(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});
  const Config = GHB.Config;

  const BG_LAYER_ID = 'ghb-bg-layer';
  const EYECARE_LAYER_ID = 'ghb-eyecare-layer';

  /** 需同步到 document_start 首屏轻量镜像（localStorage）的 <html> 类名集合 */
  const EARLY_BOOT_CLASSES = Object.freeze([
    'ghb-bg-active',
    'ghb-bg-mode-solid',
    'ghb-bg-mode-image',
    'ghb-bg-mode-floating',
    'ghb-bg-cards',
    'ghb-card-has-blur',
    'ghb-bg-has-blur',
    'ghb-sidebar-active',
    'ghb-sidebar-mode-solid',
    'ghb-eyecare-active',
    'ghb-soft-code',
    'ghb-input-active',
    'ghb-input-style-starlight',
    'ghb-input-style-morandi',
    'ghb-input-style-frost',
    'ghb-input-style-glass'
  ]);

  /** 需同步到首屏轻量镜像的 <html> 语义属性集合 */
  const EARLY_BOOT_ATTRS = Object.freeze([
    'data-ghb-bg-tone',
    'data-ghb-card-tone',
    'data-ghb-card-border',
    'data-ghb-sidebar-tone',
    'data-ghb-mobile-header-tone'
  ]);

  /** 需同步到首屏轻量镜像的关键 CSS 变量集合（严格排除 --ghb-bg-image 大图数据） */
  const EARLY_BOOT_VARS = Object.freeze([
    '--ghb-bg-color',
    '--ghb-bg-gradient',
    '--ghb-bg-blur',
    '--ghb-bg-scale',
    '--ghb-overlay-color',
    '--ghb-surface-alpha',
    '--ghb-header-alpha',
    '--ghb-eyecare-alpha',
    '--ghb-sidebar-bg',
    '--ghb-sidebar-blur',
    '--ghb-sidebar-border',
    '--ghb-sidebar-hover',
    '--ghb-sidebar-text',
    '--ghb-sidebar-text-muted',
    '--ghb-sidebar-icon',
    '--ghb-mobile-header-bg',
    '--ghb-mobile-header-border',
    '--ghb-mobile-header-text',
    '--ghb-mobile-header-icon',
    '--ghb-mobile-header-hover',
    '--ghb-input-bg',
    '--ghb-input-blur',
    '--ghb-input-radius',
    '--ghb-input-glow-alpha',
    '--ghb-input-glow-spread',
    '--ghb-border-c1',
    '--ghb-border-c2',
    '--ghb-border-cmid',
    '--ghb-border-c1-rgb',
    '--ghb-border-c2-rgb',
    '--ghb-border-frost-1',
    '--ghb-border-frost-2',
    '--ghb-card-bg',
    '--ghb-user-card-bg',
    '--ghb-card-blur',
    '--ghb-card-max-width',
    '--ghb-card-text',
    '--ghb-card-text-muted',
    '--ghb-card-heading',
    '--ghb-card-link',
    '--ghb-card-code-inline-bg',
    '--ghb-card-code-inline-text',
    '--ghb-card-quote-bg',
    '--ghb-card-quote-border',
    '--ghb-card-table-border',
    '--ghb-card-table-head-bg',
    '--ghb-card-shadow',
    '--ghb-user-card-shadow'
  ]);

  /** Blob URL 图像解码与 CSP 兼容探针超时时间（ms） */
  const WALLPAPER_PROBE_TIMEOUT_MS = 4000;

  class ThemeEngine {
    constructor() {
      this._currentConfig = Config.deepClone(Config.DEFAULT_CONFIG);
      this._bgLayer = null;
      this._bgImageEl = null;
      this._bgOverlayEl = null;
      this._bgSurfaceEl = null;
      this._eyeCareLayer = null;
      this._inputCardEl = null;
      this._interactionState = 'idle';
      this._pageActive = true;
      this._appliedThemeReady = false;
      this._dirtyWhileInactive = false;

      // 壁纸内存单例缓存（优先 Blob URL，若被页面 CSP 拦截或解码失败自动回退内存 DataURL）
      this._wallpaperSourceDataUrl = '';
      this._wallpaperBlobUrl = '';
      this._wallpaperRenderUrl = '';
      this._wallpaperAppliedUrl = '';
      this._wallpaperBlobUnsupported = false;
      this._wallpaperResolveToken = 0;

      this._fadeInRafId = null;
      this._themeObserver = null;
      this._mediaQuery = null;
      this._lastEarlyBootJson = '';
      this._listeningUnload = false;
      this._boundRefreshPageTheme = () => this._syncPageThemeAttribute();
      this._boundPageUnload = () => this._revokeWallpaperBlobUrl();
    }

    /**
     * 初始化入口（图层与 MutationObserver 延迟至 apply(config) 确认 enabled === true 时按需挂载）
     */
    init() {
      if (!this._listeningUnload) {
        global.addEventListener('pagehide', this._boundPageUnload);
        global.addEventListener('beforeunload', this._boundPageUnload);
        this._listeningUnload = true;
      }
    }

    /**
     * 确保底层全视口背景节点（图/遮罩/统一柔光面）与顶层护眼滤镜节点常驻挂载在 document.documentElement 下：
     * - 直接复用 early-boot.js 已创建的持久化固定层，杜绝二次重建闪烁；
     * - 若节点被外部意外移出 <html>，平滑移回而不销毁内容。
     */
    _ensureLayers() {
      const root = document.documentElement;
      if (!root) return;

      // 1. 底层全视口背景容器（独立于 <body> 与 Gemini Angular 根节点之外）
      let bgLayer = this._bgLayer && this._bgLayer.isConnected
        ? this._bgLayer
        : document.getElementById(BG_LAYER_ID);

      if (!bgLayer) {
        bgLayer = document.createElement('div');
        bgLayer.id = BG_LAYER_ID;
        bgLayer.setAttribute('aria-hidden', 'true');

        const imageEl = document.createElement('div');
        imageEl.className = 'ghb-bg-image';

        const overlayEl = document.createElement('div');
        overlayEl.className = 'ghb-bg-overlay';

        const surfaceEl = document.createElement('div');
        surfaceEl.className = 'ghb-bg-surface';

        bgLayer.appendChild(imageEl);
        bgLayer.appendChild(overlayEl);
        bgLayer.appendChild(surfaceEl);
        root.appendChild(bgLayer);
      } else {
        if (!bgLayer.querySelector('.ghb-bg-image')) {
          const imageEl = document.createElement('div');
          imageEl.className = 'ghb-bg-image';
          bgLayer.appendChild(imageEl);
        }
        if (!bgLayer.querySelector('.ghb-bg-overlay')) {
          const overlayEl = document.createElement('div');
          overlayEl.className = 'ghb-bg-overlay';
          bgLayer.appendChild(overlayEl);
        }
        if (!bgLayer.querySelector('.ghb-bg-surface')) {
          const surfaceEl = document.createElement('div');
          surfaceEl.className = 'ghb-bg-surface';
          bgLayer.appendChild(surfaceEl);
        }
        if (bgLayer.parentNode !== root) {
          root.appendChild(bgLayer);
        }
      }

      this._bgLayer = bgLayer;
      this._bgImageEl = bgLayer.querySelector('.ghb-bg-image');
      this._bgOverlayEl = bgLayer.querySelector('.ghb-bg-overlay');
      this._bgSurfaceEl = bgLayer.querySelector('.ghb-bg-surface');

      // 2. 顶层护眼滤镜层
      let eyeCareLayer = this._eyeCareLayer && this._eyeCareLayer.isConnected
        ? this._eyeCareLayer
        : document.getElementById(EYECARE_LAYER_ID);

      if (!eyeCareLayer) {
        eyeCareLayer = document.createElement('div');
        eyeCareLayer.id = EYECARE_LAYER_ID;
        eyeCareLayer.setAttribute('aria-hidden', 'true');
        root.appendChild(eyeCareLayer);
      } else if (eyeCareLayer.parentNode !== root) {
        root.appendChild(eyeCareLayer);
      }

      this._eyeCareLayer = eyeCareLayer;
    }

    /**
     * 彻底卸载背景层与护眼滤镜层 DOM 节点（总开关关闭时释放合成图层）
     */
    _removeLayers() {
      if (this._bgLayer && this._bgLayer.parentNode) {
        this._bgLayer.parentNode.removeChild(this._bgLayer);
      } else {
        const bgOrphan = document.getElementById(BG_LAYER_ID);
        if (bgOrphan && bgOrphan.parentNode) {
          bgOrphan.parentNode.removeChild(bgOrphan);
        }
      }

      if (this._eyeCareLayer && this._eyeCareLayer.parentNode) {
        this._eyeCareLayer.parentNode.removeChild(this._eyeCareLayer);
      } else {
        const eyeOrphan = document.getElementById(EYECARE_LAYER_ID);
        if (eyeOrphan && eyeOrphan.parentNode) {
          eyeOrphan.parentNode.removeChild(eyeOrphan);
        }
      }

      this._bgLayer = null;
      this._bgImageEl = null;
      this._bgOverlayEl = null;
      this._bgSurfaceEl = null;
      this._eyeCareLayer = null;
    }

    /**
     * 检测 Gemini 当前使用的是浅色还是深色主题，用于匹配半透明底衬与顶栏毛玻璃基色
     * @returns {'dark' | 'light'}
     */
    _detectPageTheme() {
      const body = document.body;
      if (body) {
        if (body.classList.contains('dark-theme') || body.classList.contains('dark_theme')) {
          return 'dark';
        }
        if (body.classList.contains('light-theme') || body.classList.contains('light_theme')) {
          return 'light';
        }

        try {
          const color = global.getComputedStyle(body).color;
          const match = color && color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
          if (match) {
            const r = Number(match[1]);
            const g = Number(match[2]);
            const b = Number(match[3]);
            const textLuminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
            return textLuminance > 0.55 ? 'dark' : 'light';
          }
        } catch (_err) {
          // 忽略计算样式异常，走系统主题兜底
        }
      }

      if (global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches) {
        return 'dark';
      }
      return 'light';
    }

    /**
     * 将侦测到的 Gemini 原生明暗状态同步到 html[data-ghb-page-theme]，并刷新侧边栏自适应色调
     */
    _syncPageThemeAttribute() {
      const root = document.documentElement;
      if (!root) return;
      const nextTheme = this._detectPageTheme();
      const prevTheme = root.getAttribute('data-ghb-page-theme');
      if (prevTheme === nextTheme) return;

      root.setAttribute('data-ghb-page-theme', nextTheme);

      if (prevTheme && this._currentConfig && this._currentConfig.enabled && this._pageActive) {
        this._applySidebar(root, this._currentConfig.sidebar, this._currentConfig.background);
        this._applyInputBox(root, this._currentConfig.inputBox);
        this._syncEarlyBootSnapshot(root, this._currentConfig);
      }
    }

    /**
     * 监听 body 类名变更与系统配色变更，实时适配 Gemini 原生切换深浅主题
     */
    _startPageThemeWatcher() {
      const attachBodyObserver = () => {
        if (!document.body || this._themeObserver) return;
        this._syncPageThemeAttribute();
        this._themeObserver = new MutationObserver(() => {
          this._syncPageThemeAttribute();
        });
        this._themeObserver.observe(document.body, {
          attributes: true,
          attributeFilter: ['class', 'data-theme']
        });
      };

      if (document.body) {
        attachBodyObserver();
      } else {
        document.addEventListener('DOMContentLoaded', attachBodyObserver, { once: true });
      }

      if (global.matchMedia && !this._mediaQuery) {
        this._mediaQuery = global.matchMedia('(prefers-color-scheme: dark)');
        if (typeof this._mediaQuery.addEventListener === 'function') {
          this._mediaQuery.addEventListener('change', this._boundRefreshPageTheme);
        }
      }
    }

    /**
     * 彻底断开页面主题 MutationObserver 与系统主题 matchMedia 监听（总开关关闭时零后台监听）
     */
    _stopPageThemeWatcher() {
      if (this._themeObserver) {
        this._themeObserver.disconnect();
        this._themeObserver = null;
      }
      if (this._mediaQuery && typeof this._mediaQuery.removeEventListener === 'function') {
        this._mediaQuery.removeEventListener('change', this._boundRefreshPageTheme);
        this._mediaQuery = null;
      }
    }

    /**
     * 将当前生效的轻量主题状态同步镜像到 gemini.google.com 域下 localStorage，
     * 供下次冷启动 document_start 阶段 0ms 抢先盖住原皮肤（绝不写入壁纸大图数据）。
     * @param {HTMLElement} root
     * @param {ReturnType<typeof Config.normalizeConfig>} config
     */
    _syncEarlyBootSnapshot(root, config) {
      const Storage = GHB.Storage;
      if (!Storage || typeof Storage.writeEarlyBootSnapshot !== 'function') return;

      let snapshot;
      if (!config || !config.enabled) {
        snapshot = { v: 1, enabled: false };
      } else {
        const classes = [];
        for (let i = 0; i < EARLY_BOOT_CLASSES.length; i += 1) {
          const cls = EARLY_BOOT_CLASSES[i];
          if (root.classList.contains(cls)) {
            classes.push(cls);
          }
        }

        const attrs = {};
        for (let i = 0; i < EARLY_BOOT_ATTRS.length; i += 1) {
          const attr = EARLY_BOOT_ATTRS[i];
          const val = root.getAttribute(attr);
          if (val) {
            attrs[attr] = val;
          }
        }

        const vars = {};
        for (let i = 0; i < EARLY_BOOT_VARS.length; i += 1) {
          const key = EARLY_BOOT_VARS[i];
          const val = root.style.getPropertyValue(key);
          if (val) {
            vars[key] = val.trim();
          }
        }

        const pageTheme = root.getAttribute('data-ghb-page-theme') || this._detectPageTheme();
        snapshot = {
          v: 1,
          enabled: true,
          bgMode: config.background.mode,
          hasWallpaper: Boolean(config.background.hasWallpaper),
          pageTheme: pageTheme === 'dark' ? 'dark' : 'light',
          classes,
          attrs,
          vars
        };
      }

      let serialized = '';
      try {
        serialized = JSON.stringify(snapshot);
      } catch (_err) {
        return;
      }
      if (serialized === this._lastEarlyBootJson) return;
      this._lastEarlyBootJson = serialized;
      Storage.writeEarlyBootSnapshot(snapshot);
    }

    /**
     * 安全释放当前内存中缓存的壁纸 Blob URL（仅在更换/清除壁纸、关闭总开关或卸载页面时调用）
     */
    _revokeWallpaperBlobUrl() {
      if (this._wallpaperBlobUrl) {
        try {
          URL.revokeObjectURL(this._wallpaperBlobUrl);
        } catch (_err) {
          // 忽略释放异常
        }
        this._wallpaperBlobUrl = '';
      }
    }

    /**
     * 探测图片 URL 是否可被页面 CSP（img-src）放行并成功解码（兼顾 GPU 预解码，零闪烁上屏）
     * @param {string} url
     * @returns {Promise<boolean>}
     */
    _probeImageUrl(url) {
      return new Promise((resolve) => {
        if (!url) {
          resolve(false);
          return;
        }
        let settled = false;
        const img = new Image();
        img.decoding = 'async';

        const finish = (ok) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          img.onload = null;
          img.onerror = null;
          resolve(ok);
        };

        const timer = setTimeout(() => finish(false), WALLPAPER_PROBE_TIMEOUT_MS);

        img.onload = () => {
          if (img.naturalWidth > 0 && img.naturalHeight > 0) {
            if (typeof img.decode === 'function') {
              img.decode().then(() => finish(true)).catch(() => finish(true));
            } else {
              finish(true);
            }
          } else {
            finish(false);
          }
        };
        img.onerror = () => finish(false);
        img.src = url;
      });
    }

    /**
     * 将完整配置实时应用到页面：
     * - 总开关 enabled === false 时彻底断开观察器、移除图层、释放壁纸内存并清除全部自定义 class/属性；
     * - non-chat 非聊天子页仅切换 html[data-ghb-page-mode="non-chat"] 实现 CSS 静默退让，
     *   绝不销毁全局层、主题变量与壁纸内存缓存，切回 chat 时 0ms 原地瞬时恢复。
     * @param {ReturnType<typeof Config.normalizeConfig>} rawConfig
     */
    apply(rawConfig) {
      const config = Config.normalizeConfig(rawConfig);
      this._currentConfig = config;

      const root = document.documentElement;
      if (!root) return;

      if (!config.enabled) {
        this._stopPageThemeWatcher();
        if (this._inputCardEl) {
          this._inputCardEl.classList.remove('ghb-input-card', 'ghb-input-rel');
          this._inputCardEl.removeAttribute('data-ghb-ai-state');
          this._inputCardEl = null;
        }
        root.classList.remove('ghb-input-located');
        this._clearBackground(root, true);
        this._clearSidebar(root);
        this._clearInputBox(root);
        this._clearEyeCare(root);
        root.removeAttribute('data-ghb-page-mode');
        root.removeAttribute('data-ghb-page-theme');
        root.removeAttribute('data-ghb-ai-state');
        this._removeLayers();
        this._appliedThemeReady = false;
        this._dirtyWhileInactive = false;
        this._syncEarlyBootSnapshot(root, config);
        return;
      }

      // 若调用方传入了新壁纸 DataURL 或明确清除了壁纸，同步更新内存壁纸单例（绝不绕过 Blob URL 缓存）
      if (config.background.imageDataUrl && config.background.imageDataUrl !== this._wallpaperSourceDataUrl) {
        this.setWallpaper(config.background.imageDataUrl);
      } else if (!config.background.hasWallpaper && this._wallpaperSourceDataUrl) {
        this.setWallpaper('');
      }

      this._startPageThemeWatcher();
      this._syncPageThemeAttribute();
      root.setAttribute('data-ghb-page-mode', this._pageActive ? 'chat' : 'non-chat');

      // 非聊天子页静默退让：不清空已有全局层、样式变量与壁纸缓存；记录脏标记待切回 chat 时按需刷新
      if (!this._pageActive) {
        this._dirtyWhileInactive = true;
        return;
      }

      this._ensureLayers();
      this._applyBackground(root, config.background);
      this._applySidebar(root, config.sidebar, config.background);
      this._applyInputBox(root, config.inputBox);
      this._applyEyeCare(root, config.eyeCare);
      this._appliedThemeReady = true;
      this._dirtyWhileInactive = false;
      this._syncEarlyBootSnapshot(root, config);
    }

    /**
     * 切换标准聊天页 / 非聊天子页（如图片与风格画廊）激活状态：
     * - 切入 non-chat：仅切换 data-ghb-page-mode="non-chat" 让 CSS 全面静默退让回原生外观，
     *   保留持久化全局层、CSS 变量及内存壁纸 Blob URL 不销毁；
     * - 切回 chat：改回 data-ghb-page-mode="chat" 0ms 原地瞬时恢复，绝不重解码、绝不重淡入壁纸。
     * @param {boolean} active
     */
    setPageActive(active) {
      const next = Boolean(active);
      if (next === this._pageActive) return;
      this._pageActive = next;

      const root = document.documentElement;
      if (!root) return;

      if (!next) {
        if (this._inputCardEl) {
          this._inputCardEl.classList.remove('ghb-input-card', 'ghb-input-rel');
          this._inputCardEl.removeAttribute('data-ghb-ai-state');
          this._inputCardEl = null;
        }
        root.classList.remove('ghb-input-located');
        if (this._currentConfig && this._currentConfig.enabled) {
          root.setAttribute('data-ghb-page-mode', 'non-chat');
        }
        return;
      }

      if (!this._currentConfig || !this._currentConfig.enabled) {
        return;
      }

      root.setAttribute('data-ghb-page-mode', 'chat');

      // 若在非聊天页期间从未应用过主题，或期间发生过配置变更，则执行一次轻量同步（仍复用内存壁纸缓存）
      if (!this._appliedThemeReady || this._dirtyWhileInactive) {
        this.apply(this._currentConfig);
      } else {
        this._ensureLayers();
      }
    }

    /**
     * 绑定由 DomLocator 定位到的当前输入框卡片元素（消费批量预读的 styleSnapshot，零同步回流）
     * @param {HTMLElement | null} element
     * @param {{ isStaticPosition?: boolean } | null} [styleSnapshot]
     */
    setInputBoxTarget(element, styleSnapshot) {
      const root = document.documentElement;
      if (!this._currentConfig || !this._currentConfig.enabled) {
        if (this._inputCardEl) {
          this._inputCardEl.classList.remove('ghb-input-card', 'ghb-input-rel');
          this._inputCardEl.removeAttribute('data-ghb-ai-state');
          this._inputCardEl = null;
        }
        if (root) root.classList.remove('ghb-input-located');
        return;
      }
      if (element === this._inputCardEl) return;

      if (this._inputCardEl) {
        this._inputCardEl.classList.remove('ghb-input-card', 'ghb-input-rel');
        this._inputCardEl.removeAttribute('data-ghb-ai-state');
      }

      this._inputCardEl = element instanceof HTMLElement ? element : null;

      if (this._inputCardEl && this._pageActive) {
        let isStatic = false;
        if (styleSnapshot && typeof styleSnapshot.isStaticPosition === 'boolean') {
          isStatic = styleSnapshot.isStaticPosition;
        } else {
          try {
            isStatic = global.getComputedStyle(this._inputCardEl).position === 'static';
          } catch (_err) {
            isStatic = true;
          }
        }
        this._inputCardEl.classList.add('ghb-input-card');
        if (isStatic) {
          this._inputCardEl.classList.add('ghb-input-rel');
        }
        this._inputCardEl.setAttribute('data-ghb-ai-state', this._interactionState);
        if (root) root.classList.add('ghb-input-located');
      } else if (root) {
        root.classList.remove('ghb-input-located');
      }

      if (root && this._currentConfig && this._currentConfig.enabled && this._pageActive) {
        this._applyInputBox(root, this._currentConfig.inputBox);
      }
    }

    /**
     * 同步 AI 生命周期交互状态（仅在局部输入框容器上标记，彻底避免修改 <html> 根属性引发长对话全树样式重算）
     * @param {'idle' | 'typing' | 'thinking' | 'delivered'} state
     */
    setInteractionState(state) {
      const nextState = state || 'idle';
      if (nextState === this._interactionState) return;
      this._interactionState = nextState;
      if (this._inputCardEl && this._inputCardEl.isConnected) {
        this._inputCardEl.setAttribute('data-ghb-ai-state', this._interactionState);
      }
    }

    /**
     * 注入或更新内存壁纸单例缓存：
     * 1. 优先通过纯内存 Blob + URL.createObjectURL 生成短 URL 并经 Image 探针验证页面 CSP（img-src）与解码；
     * 2. 若页面 CSP 拦截 blob: 或解码失败，自动回退至内存缓存的 DataURL，保证壁纸 100% 必出；
     * 3. 切对话/滑块微调时如壁纸源未变更则直接复用现有内存缓存，零重复解码与零闪烁。
     * @param {string} dataUrl
     */
    setWallpaper(dataUrl) {
      const safeUrl = typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') ? dataUrl : '';
      this._currentConfig.background.imageDataUrl = safeUrl;
      this._currentConfig.background.hasWallpaper = Boolean(safeUrl);

      const root = document.documentElement;

      // 情况 1：清除壁纸
      if (!safeUrl) {
        this._wallpaperResolveToken += 1;
        this._wallpaperSourceDataUrl = '';
        this._wallpaperRenderUrl = '';
        this._wallpaperAppliedUrl = '';
        this._revokeWallpaperBlobUrl();
        if (root) {
          root.style.setProperty('--ghb-bg-image', 'none');
          root.classList.remove('ghb-bg-image-ready');
        }
        return;
      }

      // 情况 2：同图命中内存缓存，零重复转换与零重新解码
      if (safeUrl === this._wallpaperSourceDataUrl && this._wallpaperRenderUrl) {
        if (root && this._currentConfig.enabled && this._pageActive) {
          const mode = this._currentConfig.background.mode;
          if (mode === 'image' || mode === 'floating_cards') {
            this._applyWallpaperImageLayer(root, this._wallpaperRenderUrl);
          }
        }
        return;
      }

      // 情况 3：首次载入或用户主动更换新壁纸
      const token = ++this._wallpaperResolveToken;
      this._wallpaperSourceDataUrl = safeUrl;

      const commitRenderUrl = (renderUrl, nextBlobUrl) => {
        if (token !== this._wallpaperResolveToken) {
          if (nextBlobUrl) {
            try {
              URL.revokeObjectURL(nextBlobUrl);
            } catch (_err) {
              // 忽略过期 Blob 释放异常
            }
          }
          return;
        }

        const prevBlobUrl = this._wallpaperBlobUrl;
        this._wallpaperBlobUrl = nextBlobUrl || '';
        this._wallpaperRenderUrl = renderUrl;

        const curRoot = document.documentElement;
        if (curRoot && this._currentConfig.enabled) {
          const mode = this._currentConfig.background.mode;
          if (mode === 'image' || mode === 'floating_cards') {
            this._applyWallpaperImageLayer(curRoot, renderUrl);
          }
        }

        // 待新壁纸已切换生效后再释放旧 Blob URL，避免切换瞬间闪黑
        if (prevBlobUrl && prevBlobUrl !== this._wallpaperBlobUrl) {
          setTimeout(() => {
            try {
              URL.revokeObjectURL(prevBlobUrl);
            } catch (_err) {
              // 忽略释放异常
            }
          }, 500);
        }
      };

      const Storage = GHB.Storage;
      const canTryBlob =
        !this._wallpaperBlobUnsupported &&
        Storage &&
        typeof Storage.dataUrlToBlob === 'function' &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function';

      if (canTryBlob) {
        const blob = Storage.dataUrlToBlob(safeUrl);
        if (blob) {
          let nextBlobUrl = '';
          try {
            nextBlobUrl = URL.createObjectURL(blob);
          } catch (_err) {
            nextBlobUrl = '';
          }

          if (nextBlobUrl) {
            this._probeImageUrl(nextBlobUrl).then((ok) => {
              if (token !== this._wallpaperResolveToken) {
                try {
                  URL.revokeObjectURL(nextBlobUrl);
                } catch (_err) {
                  // 忽略
                }
                return;
              }
              if (ok) {
                commitRenderUrl(nextBlobUrl, nextBlobUrl);
              } else {
                // 页面 CSP 拦截 blob: 或解码失败，自动无缝回退至内存缓存 DataURL
                try {
                  URL.revokeObjectURL(nextBlobUrl);
                } catch (_err) {
                  // 忽略
                }
                this._wallpaperBlobUnsupported = true;
                console.info(
                  '[GHB ThemeEngine] 检测到页面环境不兼容 blob: 壁纸，已自动回退至内存 DataURL 渲染'
                );
                commitRenderUrl(safeUrl, '');
              }
            });
            return;
          }
        }
      }

      // 回退路径：直接使用内存缓存的 DataURL（同样长驻内存，切对话绝不清空重解码）
      commitRenderUrl(safeUrl, '');
    }

    /**
     * 将已缓存的壁纸 URL（优先 Blob URL，降级为 DataURL）平滑应用到全视口背景图节点：
     * 相同 URL 时直接复用当前合成纹理，绝不重置 opacity 或重播淡入动画。
     * @param {HTMLElement} root
     * @param {string} imageUrl
     */
    _applyWallpaperImageLayer(root, imageUrl) {
      if (imageUrl) {
        if (this._wallpaperAppliedUrl !== imageUrl) {
          const isFirstReveal = !this._wallpaperAppliedUrl;
          this._wallpaperAppliedUrl = imageUrl;
          if (isFirstReveal) {
            root.classList.remove('ghb-bg-image-ready');
          }
          root.style.setProperty('--ghb-bg-image', `url("${imageUrl}")`);
          if (this._fadeInRafId !== null) {
            cancelAnimationFrame(this._fadeInRafId);
          }
          this._fadeInRafId = requestAnimationFrame(() => {
            this._fadeInRafId = null;
            if (
              (root.classList.contains('ghb-bg-mode-image') ||
                root.classList.contains('ghb-bg-mode-floating')) &&
              this._wallpaperAppliedUrl
            ) {
              root.classList.add('ghb-bg-image-ready');
            }
          });
        } else if (!root.classList.contains('ghb-bg-image-ready')) {
          root.classList.add('ghb-bg-image-ready');
        }
      } else {
        if (this._wallpaperAppliedUrl) {
          this._wallpaperAppliedUrl = '';
          root.style.setProperty('--ghb-bg-image', 'none');
        }
        root.classList.remove('ghb-bg-image-ready');
      }
    }

    /**
     * 计算并注入高清浮卡模式的对话卡片护眼底色、用户气泡微色调、磨砂模糊与高对比文字变量
     * @param {HTMLElement} root
     * @param {typeof Config.DEFAULT_CONFIG.background} bg
     */
    _applyFloatingCards(root, bg) {
      const cardHex = Config.normalizeHex(bg.cardBgColor, '#FAF7F2');
      const isDarkCard = Config.isDarkHex(cardHex);
      const [r, g, b] = Config.hexToRgb(cardHex, '#FAF7F2');
      const cardAlpha = Number((bg.cardOpacity / 100).toFixed(3));
      const userCardAlpha = Math.min(0.98, Number((cardAlpha + 0.02).toFixed(3)));

      // 为用户提问气泡生成与 Gemini 卡片视觉统一、又一眼可区分的柔和微色调
      let userMixTarget = isDarkCard ? '#323C58' : '#DCE7F8';
      let userMixRatio = isDarkCard ? 0.52 : 0.34;
      if (cardHex === '#EDF5EF') {
        userMixTarget = '#D1E9DF';
        userMixRatio = 0.44;
      } else if (cardHex === '#F4F1FA') {
        userMixTarget = '#DFD6F7';
        userMixRatio = 0.42;
      }
      const userCardHex = Config.mixHex(cardHex, userMixTarget, userMixRatio);
      const [ur, ug, ub] = Config.hexToRgb(userCardHex, userMixTarget);

      const cardBlurCss =
        bg.cardBlurPx > 0 ? `blur(${bg.cardBlurPx}px) saturate(118%)` : 'none';
      const widthPreset = (Config.FLOATING_CARD_WIDTHS || []).find(
        (item) => item.id === bg.cardWidth
      );
      const cardMaxWidthPx = widthPreset ? widthPreset.maxWidthPx : 760;

      root.classList.toggle('ghb-card-has-blur', bg.cardBlurPx > 0);
      root.setAttribute('data-ghb-card-tone', isDarkCard ? 'dark' : 'light');
      root.setAttribute('data-ghb-card-border', bg.cardBorderStyle || 'starlight_corner');

      root.style.setProperty('--ghb-card-bg', `rgba(${r}, ${g}, ${b}, ${cardAlpha})`);
      root.style.setProperty('--ghb-user-card-bg', `rgba(${ur}, ${ug}, ${ub}, ${userCardAlpha})`);
      root.style.setProperty('--ghb-card-blur', cardBlurCss);
      root.style.setProperty('--ghb-card-max-width', `${cardMaxWidthPx}px`);

      if (isDarkCard) {
        root.style.setProperty('--ghb-card-text', '#EEF2F8');
        root.style.setProperty('--ghb-card-text-muted', '#B6C1D4');
        root.style.setProperty('--ghb-card-heading', '#F8FAFC');
        root.style.setProperty('--ghb-card-link', '#8EB9FF');
        root.style.setProperty('--ghb-card-code-inline-bg', 'rgba(255, 255, 255, 0.11)');
        root.style.setProperty('--ghb-card-code-inline-text', '#E6EEFA');
        root.style.setProperty('--ghb-card-quote-bg', 'rgba(255, 255, 255, 0.055)');
        root.style.setProperty('--ghb-card-quote-border', 'rgba(156, 178, 230, 0.46)');
        root.style.setProperty('--ghb-card-table-border', 'rgba(255, 255, 255, 0.14)');
        root.style.setProperty('--ghb-card-table-head-bg', 'rgba(255, 255, 255, 0.075)');
        root.style.setProperty(
          '--ghb-card-shadow',
          '0 12px 32px rgba(4, 7, 14, 0.44), 0 2px 8px rgba(4, 7, 14, 0.24)'
        );
        root.style.setProperty(
          '--ghb-user-card-shadow',
          '0 8px 24px rgba(4, 7, 14, 0.36), 0 2px 6px rgba(4, 7, 14, 0.20)'
        );
      } else {
        root.style.setProperty('--ghb-card-text', '#22262E');
        root.style.setProperty('--ghb-card-text-muted', '#596372');
        root.style.setProperty('--ghb-card-heading', '#151820');
        root.style.setProperty('--ghb-card-link', '#2759B8');
        root.style.setProperty('--ghb-card-code-inline-bg', 'rgba(30, 41, 59, 0.075)');
        root.style.setProperty('--ghb-card-code-inline-text', '#1F2937');
        root.style.setProperty('--ghb-card-quote-bg', 'rgba(30, 41, 59, 0.04)');
        root.style.setProperty('--ghb-card-quote-border', 'rgba(116, 134, 184, 0.44)');
        root.style.setProperty('--ghb-card-table-border', 'rgba(30, 41, 59, 0.13)');
        root.style.setProperty('--ghb-card-table-head-bg', 'rgba(30, 41, 59, 0.045)');
        root.style.setProperty(
          '--ghb-card-shadow',
          '0 10px 30px rgba(15, 23, 42, 0.11), 0 2px 8px rgba(15, 23, 42, 0.05)'
        );
        root.style.setProperty(
          '--ghb-user-card-shadow',
          '0 7px 22px rgba(15, 23, 42, 0.09), 0 2px 6px rgba(15, 23, 42, 0.045)'
        );
      }
    }

    /**
     * 应用背景四模式（native / solid[pure|gradient] / image / floating_cards）
     * 全程消费内存中已缓存的壁纸渲染地址（优先 Blob URL，降级为 DataURL），
     * 绝不在此处二次读取 chrome.storage.local，也不因切换模式销毁内存壁纸缓存。
     * @param {HTMLElement} root
     * @param {typeof Config.DEFAULT_CONFIG.background} bg
     */
    _applyBackground(root, bg) {
      const resolvedImageUrl = bg.hasWallpaper ? this._wallpaperRenderUrl : '';
      const hasImage = Boolean(resolvedImageUrl);
      const pendingWallpaper =
        (bg.mode === 'image' || bg.mode === 'floating_cards') && !hasImage && Boolean(bg.hasWallpaper);

      const effectiveMode =
        bg.mode === 'floating_cards'
          ? 'floating_cards'
          : bg.mode === 'image' && (hasImage || pendingWallpaper)
          ? 'image'
          : bg.mode === 'solid'
          ? 'solid'
          : 'native';

      if (effectiveMode === 'native') {
        this._clearBackground(root, false);
        return;
      }

      root.classList.add('ghb-bg-active');

      // 模式 1：护眼纯色 / 渐变色（全屏纯净呈现，保留内存壁纸缓存不销毁，切回壁纸模式 0ms 瞬时恢复）
      if (effectiveMode === 'solid') {
        root.classList.remove(
          'ghb-bg-mode-image',
          'ghb-bg-mode-floating',
          'ghb-bg-cards',
          'ghb-card-has-blur',
          'ghb-bg-has-blur'
        );
        root.removeAttribute('data-ghb-card-tone');
        root.removeAttribute('data-ghb-card-border');
        root.classList.add('ghb-bg-mode-solid');
        root.style.setProperty('--ghb-bg-blur', '0px');
        root.style.setProperty('--ghb-bg-scale', '1');
        root.style.setProperty('--ghb-overlay-color', 'rgba(14, 17, 24, 0)');
        root.style.setProperty('--ghb-surface-alpha', '0');
        root.style.setProperty('--ghb-header-alpha', '0');

        if (bg.solidType === 'gradient') {
          const gradientCss = `linear-gradient(${bg.gradientAngle}deg, ${bg.gradientStart} 0%, ${bg.gradientEnd} 100%)`;
          root.style.setProperty('--ghb-bg-color', bg.gradientStart);
          root.style.setProperty('--ghb-bg-gradient', gradientCss);

          const avgLuminance =
            (Config.getHexLuminance(bg.gradientStart) + Config.getHexLuminance(bg.gradientEnd)) / 2;
          root.setAttribute('data-ghb-bg-tone', avgLuminance < 0.5 ? 'dark' : 'light');
        } else {
          // pure：全屏严格呈现单一均匀纯色
          root.style.setProperty('--ghb-bg-color', bg.solidColor);
          root.style.setProperty('--ghb-bg-gradient', 'none');
          root.setAttribute('data-ghb-bg-tone', Config.isDarkHex(bg.solidColor) ? 'dark' : 'light');
        }
        return;
      }

      // 模式 3：高清浮卡模式（清晰原图背景 + 悬浮护眼对话卡片）
      if (effectiveMode === 'floating_cards') {
        root.classList.remove('ghb-bg-mode-solid', 'ghb-bg-mode-image');
        root.classList.add('ghb-bg-mode-floating', 'ghb-bg-cards');
        root.classList.toggle('ghb-bg-has-blur', bg.floatingBgBlurPx > 0);

        const isDarkCard = Config.isDarkHex(bg.cardBgColor || '#FAF7F2');
        // 无壁纸或异步加载过渡期提供柔和兜底背景色，避免刺眼闪烁
        root.style.setProperty('--ghb-bg-color', isDarkCard ? '#141720' : '#DDE5E0');
        root.style.setProperty('--ghb-bg-gradient', 'none');
        root.style.setProperty('--ghb-bg-blur', `${bg.floatingBgBlurPx}px`);

        // 0px 时严格不缩放，保持原图 100% 锐利；>0px 时微幅放大消除边缘模糊渗漏
        const floatingScale =
          bg.floatingBgBlurPx > 0
            ? Number((1 + Math.min(0.08, bg.floatingBgBlurPx * 0.005 + 0.015)).toFixed(4))
            : 1;
        root.style.setProperty('--ghb-bg-scale', String(floatingScale));

        // 轻柔防眩压暗（0% ~ 45%，默认 8%），且不叠加柔光壁纸的全屏雾层（surface-alpha = 0）
        const dimAlpha = Number((bg.floatingBgDim / 100).toFixed(3));
        root.style.setProperty('--ghb-overlay-color', `rgba(12, 16, 24, ${dimAlpha})`);
        root.style.setProperty('--ghb-surface-alpha', '0');
        root.style.setProperty('--ghb-header-alpha', '0.28');
        root.setAttribute('data-ghb-bg-tone', isDarkCard ? 'dark' : 'light');

        this._applyFloatingCards(root, bg);
        this._applyWallpaperImageLayer(root, resolvedImageUrl);
        return;
      }

      // 模式 2：本地压缩柔光壁纸（全视口统一模糊 + 护眼遮罩 + 柔和表面底衬，支持异步淡入）
      root.classList.remove(
        'ghb-bg-mode-solid',
        'ghb-bg-mode-floating',
        'ghb-bg-cards',
        'ghb-card-has-blur'
      );
      root.removeAttribute('data-ghb-card-tone');
      root.removeAttribute('data-ghb-card-border');
      root.classList.add('ghb-bg-mode-image');
      root.classList.toggle('ghb-bg-has-blur', bg.blurPx > 0);
      root.style.setProperty('--ghb-bg-color', bg.overlayTone === 'soft' ? '#EAE6DD' : '#1E2028');
      root.style.setProperty('--ghb-bg-gradient', 'none');
      root.style.setProperty('--ghb-bg-blur', `${bg.blurPx}px`);

      // 随模糊度动态微放大背景图，彻底消除高斯模糊边缘渗漏
      const scale =
        bg.blurPx > 0 ? Number((1 + Math.min(0.14, bg.blurPx * 0.0055 + 0.02)).toFixed(4)) : 1;
      root.style.setProperty('--ghb-bg-scale', String(scale));

      // 护眼压暗 / 柔光遮罩（0 ~ 85%，全视口覆盖）
      const overlayAlpha = Number((bg.overlayOpacity / 100).toFixed(3));
      const overlayColor =
        bg.overlayTone === 'soft'
          ? `rgba(246, 241, 232, ${overlayAlpha})`
          : `rgba(14, 17, 24, ${overlayAlpha})`;
      root.style.setProperty('--ghb-overlay-color', overlayColor);

      // 主内容区背景通透度（0~100%）
      const transparencyRatio = bg.contentTransparency / 100;
      const surfaceAlpha = Number((0.86 - transparencyRatio * 0.80).toFixed(3));
      const headerAlpha = Number((0.34 - transparencyRatio * 0.18).toFixed(3));

      root.style.setProperty('--ghb-surface-alpha', String(surfaceAlpha));
      root.style.setProperty('--ghb-header-alpha', String(headerAlpha));
      root.setAttribute('data-ghb-bg-tone', bg.overlayTone === 'soft' ? 'light' : 'dark');

      this._applyWallpaperImageLayer(root, resolvedImageUrl);
    }

    /**
     * 应用左侧侧边栏外观（独立 100% 不透明纯色，自动高对比度适配文字与图标，覆盖收起态与展开态）
     * 并同步刷新窄屏顶栏的高可读不透明底条与反色变量。
     * @param {HTMLElement} root
     * @param {typeof Config.DEFAULT_CONFIG.sidebar} sidebar
     * @param {typeof Config.DEFAULT_CONFIG.background} bg
     */
    _applySidebar(root, sidebar, bg) {
      if (!sidebar || sidebar.mode === 'native') {
        this._clearSidebarOnly(root);
        this._applyMobileHeader(root, sidebar, bg);
        return;
      }

      const hex = Config.normalizeHex(sidebar.customColor, '#F6F2EA');
      const isDarkSolid = Config.isDarkHex(hex);

      root.classList.add('ghb-sidebar-active', 'ghb-sidebar-mode-solid');
      root.classList.remove('ghb-sidebar-mode-glass', 'ghb-sidebar-mode-custom');
      root.removeAttribute('data-ghb-sidebar-contrast');
      root.setAttribute('data-ghb-sidebar-tone', isDarkSolid ? 'dark' : 'light');

      root.style.setProperty('--ghb-sidebar-bg', hex);
      root.style.setProperty('--ghb-sidebar-blur', 'none');
      root.style.setProperty(
        '--ghb-sidebar-border',
        isDarkSolid ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.09)'
      );
      root.style.setProperty(
        '--ghb-sidebar-hover',
        isDarkSolid ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.065)'
      );
      root.style.setProperty('--ghb-sidebar-text', isDarkSolid ? '#ECEFF4' : '#1F242D');
      root.style.setProperty('--ghb-sidebar-text-muted', isDarkSolid ? '#B6C0D2' : '#525B6B');
      root.style.setProperty('--ghb-sidebar-icon', isDarkSolid ? '#E5E9F0' : '#262D38');

      this._applyMobileHeader(root, sidebar, bg);
    }

    /**
     * 计算并注入窄屏顶部导航栏高可读底色条与文字/图标高对比反色变量（不影响宽屏右上角悬浮胶囊）
     * @param {HTMLElement} root
     * @param {typeof Config.DEFAULT_CONFIG.sidebar} sidebar
     * @param {typeof Config.DEFAULT_CONFIG.background} bg
     */
    _applyMobileHeader(root, sidebar, bg) {
      const pageTheme = root.getAttribute('data-ghb-page-theme') || this._detectPageTheme();
      let headerHex = pageTheme === 'dark' ? '#1B1E26' : '#F6F2EA';

      if (sidebar && sidebar.mode === 'solid') {
        headerHex = Config.normalizeHex(sidebar.customColor, '#F6F2EA');
      } else if (bg && bg.mode === 'floating_cards') {
        headerHex = Config.normalizeHex(bg.cardBgColor, '#FAF7F2');
      } else if (bg && bg.mode === 'solid') {
        headerHex = Config.normalizeHex(
          bg.solidType === 'gradient' ? bg.gradientStart : bg.solidColor,
          headerHex
        );
      }

      const [r, g, b] = Config.hexToRgb(headerHex, '#F6F2EA');
      const isDarkHeader = Config.isDarkHex(headerHex);

      root.setAttribute('data-ghb-mobile-header-tone', isDarkHeader ? 'dark' : 'light');
      root.style.setProperty('--ghb-mobile-header-bg', `rgba(${r}, ${g}, ${b}, 0.96)`);
      root.style.setProperty(
        '--ghb-mobile-header-border',
        isDarkHeader ? 'rgba(255, 255, 255, 0.10)' : 'rgba(15, 23, 42, 0.09)'
      );
      root.style.setProperty('--ghb-mobile-header-text', isDarkHeader ? '#ECEFF4' : '#1F242D');
      root.style.setProperty('--ghb-mobile-header-icon', isDarkHeader ? '#E5E9F0' : '#262D38');
      root.style.setProperty(
        '--ghb-mobile-header-hover',
        isDarkHeader ? 'rgba(255, 255, 255, 0.11)' : 'rgba(15, 23, 42, 0.065)'
      );
    }

    /**
     * 仅清除侧边栏自定义样式，恢复 Gemini 原生侧边栏（保留窄屏顶栏兜底逻辑）
     * @param {HTMLElement} root
     */
    _clearSidebarOnly(root) {
      root.classList.remove(
        'ghb-sidebar-active',
        'ghb-sidebar-mode-solid',
        'ghb-sidebar-mode-glass',
        'ghb-sidebar-mode-custom'
      );
      root.removeAttribute('data-ghb-sidebar-contrast');
      root.removeAttribute('data-ghb-sidebar-tone');
      root.style.setProperty('--ghb-sidebar-bg', 'transparent');
      root.style.setProperty('--ghb-sidebar-blur', 'none');
      root.style.setProperty('--ghb-sidebar-border', 'transparent');
      root.style.setProperty('--ghb-sidebar-hover', 'rgba(0, 0, 0, 0.05)');
    }

    /**
     * 清除侧边栏与窄屏顶栏全部自定义样式（扩展总开关关闭时调用）
     * @param {HTMLElement} root
     */
    _clearSidebar(root) {
      this._clearSidebarOnly(root);
      root.removeAttribute('data-ghb-mobile-header-tone');
      root.style.setProperty('--ghb-mobile-header-bg', 'transparent');
      root.style.setProperty('--ghb-mobile-header-border', 'transparent');
    }

    /**
     * 应用阶段 2 & 2.5：输入框美学边框、多配色与质感（none / starlight / morandi / frost / glass）
     * @param {HTMLElement} root
     * @param {typeof Config.DEFAULT_CONFIG.inputBox} inputBox
     */
    _applyInputBox(root, inputBox) {
      if (!inputBox || inputBox.style === 'none') {
        this._clearInputBox(root);
        return;
      }

      const pageTheme = root.getAttribute('data-ghb-page-theme') || this._detectPageTheme();
      const isDark = pageTheme === 'dark';
      const bgAlpha = Number((inputBox.bgOpacity / 100).toFixed(3));
      const bgRgb = isDark ? '30, 32, 40' : '255, 255, 255';
      const blurCss = inputBox.blurPx > 0 ? `blur(${inputBox.blurPx}px) saturate(135%)` : 'none';

      // 发光强度（0 ~ 100%）映射为柔和的光晕透明度和扩散半径，0% 时彻底无外发光
      const glowRatio = inputBox.glowIntensity / 100;
      const glowAlpha = Number((glowRatio * (isDark ? 0.44 : 0.34)).toFixed(3));
      const glowSpread = glowRatio > 0 ? Math.round(8 + glowRatio * 22) : 0;

      // 边框配色变量（作用于 starlight / morandi / frost）
      const c1 = Config.normalizeHex(inputBox.borderColor1, '#7C83FD');
      const c2 = Config.normalizeHex(inputBox.borderColor2, '#F4A7D6');
      const cmid = Config.mixHex(c1, c2, 0.5);
      const c1Rgb = Config.hexToRgb(c1, '#7C83FD').join(', ');
      const c2Rgb = Config.hexToRgb(c2, '#F4A7D6').join(', ');
      const frost1 = Config.mixHex(c1, '#E8F7FF', 0.36);
      const frost2 = Config.mixHex(c2, '#F2FAFF', 0.42);

      root.classList.remove(
        'ghb-input-style-starlight',
        'ghb-input-style-morandi',
        'ghb-input-style-frost',
        'ghb-input-style-glass'
      );
      root.classList.add('ghb-input-active', `ghb-input-style-${inputBox.style}`);

      root.style.setProperty('--ghb-input-bg', `rgba(${bgRgb}, ${bgAlpha})`);
      root.style.setProperty('--ghb-input-blur', blurCss);
      root.style.setProperty('--ghb-input-radius', `${inputBox.borderRadius}px`);
      root.style.setProperty('--ghb-input-glow-alpha', String(glowAlpha));
      root.style.setProperty('--ghb-input-glow-spread', `${glowSpread}px`);

      root.style.setProperty('--ghb-border-c1', c1);
      root.style.setProperty('--ghb-border-c2', c2);
      root.style.setProperty('--ghb-border-cmid', cmid);
      root.style.setProperty('--ghb-border-c1-rgb', c1Rgb);
      root.style.setProperty('--ghb-border-c2-rgb', c2Rgb);
      root.style.setProperty('--ghb-border-frost-1', frost1);
      root.style.setProperty('--ghb-border-frost-2', frost2);
    }

    /**
     * 清除输入框特效，还原 Gemini 原生输入框外观
     * @param {HTMLElement} root
     */
    _clearInputBox(root) {
      root.classList.remove(
        'ghb-input-active',
        'ghb-input-style-starlight',
        'ghb-input-style-morandi',
        'ghb-input-style-frost',
        'ghb-input-style-glass'
      );
      root.style.setProperty('--ghb-input-bg', 'transparent');
      root.style.setProperty('--ghb-input-blur', 'none');
      root.style.setProperty('--ghb-input-glow-alpha', '0');
      root.style.setProperty('--ghb-input-glow-spread', '0px');
    }

    /**
     * 清除自定义背景，100% 还原 Gemini 原生样式
     * @param {HTMLElement} root
     * @param {boolean} [releaseWallpaperMemory] 仅总开关关闭或销毁时才释放内存壁纸 Blob URL
     */
    _clearBackground(root, releaseWallpaperMemory = false) {
      if (this._fadeInRafId !== null) {
        cancelAnimationFrame(this._fadeInRafId);
        this._fadeInRafId = null;
      }
      root.classList.remove(
        'ghb-bg-active',
        'ghb-bg-mode-solid',
        'ghb-bg-mode-image',
        'ghb-bg-mode-floating',
        'ghb-bg-cards',
        'ghb-card-has-blur',
        'ghb-bg-has-blur'
      );
      if (releaseWallpaperMemory) {
        this._wallpaperResolveToken += 1;
        this._wallpaperSourceDataUrl = '';
        this._wallpaperRenderUrl = '';
        this._wallpaperAppliedUrl = '';
        this._revokeWallpaperBlobUrl();
        root.classList.remove('ghb-bg-image-ready');
        root.style.setProperty('--ghb-bg-image', 'none');
      }
      root.removeAttribute('data-ghb-bg-tone');
      root.removeAttribute('data-ghb-card-tone');
      root.removeAttribute('data-ghb-card-border');
      root.style.setProperty('--ghb-bg-color', 'transparent');
      root.style.setProperty('--ghb-bg-gradient', 'none');
      root.style.setProperty('--ghb-bg-blur', '0px');
      root.style.setProperty('--ghb-bg-scale', '1');
      root.style.setProperty('--ghb-overlay-color', 'rgba(14, 17, 24, 0)');
      root.style.setProperty('--ghb-surface-alpha', '0');
      root.style.setProperty('--ghb-header-alpha', '0');
    }

    /**
     * 应用独立顶层护眼低蓝光暖色滤镜（0 ~ 40%，默认 18%）及代码块护眼柔化开关
     * @param {HTMLElement} root
     * @param {typeof Config.DEFAULT_CONFIG.eyeCare} eyeCare
     */
    _applyEyeCare(root, eyeCare) {
      root.classList.toggle('ghb-soft-code', Boolean(eyeCare.softenCodeBlock));

      if (!eyeCare.enabled || eyeCare.warmth <= 0) {
        root.classList.remove('ghb-eyecare-active');
        root.style.setProperty('--ghb-eyecare-alpha', '0');
        return;
      }

      const alpha = Number((eyeCare.warmth / 100).toFixed(3));
      root.style.setProperty('--ghb-eyecare-alpha', String(alpha));
      root.classList.add('ghb-eyecare-active');
    }

    /**
     * 关闭护眼滤镜与代码块护眼柔化
     * @param {HTMLElement} root
     */
    _clearEyeCare(root) {
      root.classList.remove('ghb-eyecare-active', 'ghb-soft-code');
      root.style.setProperty('--ghb-eyecare-alpha', '0');
    }

    getConfig() {
      return Config.deepClone(this._currentConfig);
    }

    destroy() {
      if (this._fadeInRafId !== null) {
        cancelAnimationFrame(this._fadeInRafId);
        this._fadeInRafId = null;
      }
      this._wallpaperResolveToken += 1;
      this._revokeWallpaperBlobUrl();
      if (this._listeningUnload) {
        global.removeEventListener('pagehide', this._boundPageUnload);
        global.removeEventListener('beforeunload', this._boundPageUnload);
        this._listeningUnload = false;
      }
      this._stopPageThemeWatcher();
      this._removeLayers();
    }
  }

  GHB.ThemeEngine = ThemeEngine;
})(typeof globalThis !== 'undefined' ? globalThis : window);
