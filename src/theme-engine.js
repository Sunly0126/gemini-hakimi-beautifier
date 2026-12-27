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
      this._lastBgImageUrl = '';
      this._cachedWallpaperUrl = '';
      this._autoLoadingWallpaper = false;
      this._fadeInRafId = null;
      this._themeObserver = null;
      this._mediaQuery = null;
      this._boundRefreshPageTheme = () => this._syncPageThemeAttribute();
    }

    /**
     * 初始化入口（图层与 MutationObserver 延迟至 apply(config) 确认 enabled === true 时按需挂载）
     */
    init() {}

    /**
     * 确保底层全视口背景节点（图/遮罩/统一柔光面）与顶层护眼滤镜节点已挂载在 <html> 下
     */
    _ensureLayers() {
      const root = document.documentElement;
      if (!root) return;

      // 1. 底层全视口背景容器
      let bgLayer = document.getElementById(BG_LAYER_ID);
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
      } else if (!bgLayer.querySelector('.ghb-bg-surface')) {
        const surfaceEl = document.createElement('div');
        surfaceEl.className = 'ghb-bg-surface';
        bgLayer.appendChild(surfaceEl);
      }

      this._bgLayer = bgLayer;
      this._bgImageEl = bgLayer.querySelector('.ghb-bg-image');
      this._bgOverlayEl = bgLayer.querySelector('.ghb-bg-overlay');
      this._bgSurfaceEl = bgLayer.querySelector('.ghb-bg-surface');

      // 2. 顶层护眼滤镜层
      let eyeCareLayer = document.getElementById(EYECARE_LAYER_ID);
      if (!eyeCareLayer) {
        eyeCareLayer = document.createElement('div');
        eyeCareLayer.id = EYECARE_LAYER_ID;
        eyeCareLayer.setAttribute('aria-hidden', 'true');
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
     * 将完整配置实时应用到页面（总开关 enabled === false 时彻底断开观察器、移除图层与全部自定义 class/属性）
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
        this._clearBackground(root);
        this._clearSidebar(root);
        this._clearInputBox(root);
        this._clearEyeCare(root);
        root.removeAttribute('data-ghb-page-mode');
        root.removeAttribute('data-ghb-page-theme');
        root.removeAttribute('data-ghb-ai-state');
        this._removeLayers();
        return;
      }

      this._startPageThemeWatcher();
      this._syncPageThemeAttribute();
      root.setAttribute('data-ghb-page-mode', this._pageActive ? 'chat' : 'non-chat');

      if (!this._pageActive) {
        this._clearBackground(root);
        this._clearSidebar(root);
        this._clearInputBox(root);
        this._clearEyeCare(root);
        return;
      }

      this._ensureLayers();
      this._applyBackground(root, config.background);
      this._applySidebar(root, config.sidebar, config.background);
      this._applyInputBox(root, config.inputBox);
      this._applyEyeCare(root, config.eyeCare);
    }

    /**
     * 切换标准聊天页 / 非聊天子页（如图片与风格画廊）激活状态：
     * 非聊天子页自动移除背景、浅色侧边栏强制深字与护眼层，杜绝污染画廊深色排版；切回聊天页自动无感恢复。
     * @param {boolean} active
     */
    setPageActive(active) {
      const next = Boolean(active);
      if (next === this._pageActive) return;
      this._pageActive = next;
      if (!next && this._inputCardEl) {
        this._inputCardEl.classList.remove('ghb-input-card', 'ghb-input-rel');
        this._inputCardEl.removeAttribute('data-ghb-ai-state');
        this._inputCardEl = null;
      }
      this.apply(this._currentConfig);
    }

    /**
     * 绑定由 DomLocator 定位到的当前输入框卡片元素（消费批量预读的 styleSnapshot，零同步回流）
     * @param {HTMLElement | null} element
     * @param {{ isStaticPosition?: boolean } | null} [styleSnapshot]
     */
    setInputBoxTarget(element, styleSnapshot) {
      if (!this._currentConfig || !this._currentConfig.enabled) {
        if (this._inputCardEl) {
          this._inputCardEl.classList.remove('ghb-input-card', 'ghb-input-rel');
          this._inputCardEl.removeAttribute('data-ghb-ai-state');
          this._inputCardEl = null;
        }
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
      }

      const root = document.documentElement;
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
     * 异步淡入注入独立加载的壁纸 DataURL（用于首屏轻量启动后平滑淡入渲染，同时支持柔光壁纸与高清浮卡）
     * @param {string} dataUrl
     */
    setWallpaper(dataUrl) {
      const safeUrl = typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') ? dataUrl : '';
      this._cachedWallpaperUrl = safeUrl;
      this._currentConfig.background.imageDataUrl = safeUrl;
      this._currentConfig.background.hasWallpaper = Boolean(safeUrl);

      const root = document.documentElement;
      if (!root || !this._currentConfig.enabled || !this._pageActive) return;
      const mode = this._currentConfig.background.mode;
      if (mode === 'image' || mode === 'floating_cards') {
        this._applyBackground(root, this._currentConfig.background);
      }
    }

    /**
     * 兜底按需异步从独立存储 ghb_wallpaper 加载壁纸（确保高清浮卡模式刷新首屏也能无缝复用已存壁纸）
     */
    _ensureWallpaperAsync() {
      if (this._autoLoadingWallpaper) return;
      const Storage = GHB.Storage;
      if (!Storage || typeof Storage.loadWallpaper !== 'function') return;

      this._autoLoadingWallpaper = true;
      Storage.loadWallpaper()
        .then((wp) => {
          const dataUrl = wp && typeof wp.dataUrl === 'string' ? wp.dataUrl : '';
          if (dataUrl) {
            this.setWallpaper(dataUrl);
          } else {
            this._cachedWallpaperUrl = '';
            this._currentConfig.background.hasWallpaper = false;
          }
        })
        .catch((err) => {
          console.warn('[GHB ThemeEngine] 自动读取壁纸失败:', err);
        })
        .finally(() => {
          this._autoLoadingWallpaper = false;
        });
    }

    /**
     * 将壁纸 DataURL 平滑淡入到全视口背景图节点（跨柔光壁纸与高清浮卡共用，避免重复解码大图）
     * @param {HTMLElement} root
     * @param {string} imageUrl
     */
    _applyWallpaperImageLayer(root, imageUrl) {
      if (imageUrl) {
        if (this._lastBgImageUrl !== imageUrl) {
          this._lastBgImageUrl = imageUrl;
          root.classList.remove('ghb-bg-image-ready');
          root.style.setProperty('--ghb-bg-image', `url("${imageUrl}")`);
          if (this._fadeInRafId !== null) {
            cancelAnimationFrame(this._fadeInRafId);
          }
          this._fadeInRafId = requestAnimationFrame(() => {
            this._fadeInRafId = null;
            if (
              (root.classList.contains('ghb-bg-mode-image') ||
                root.classList.contains('ghb-bg-mode-floating')) &&
              this._lastBgImageUrl
            ) {
              root.classList.add('ghb-bg-image-ready');
            }
          });
        } else if (!root.classList.contains('ghb-bg-image-ready')) {
          root.classList.add('ghb-bg-image-ready');
        }
      } else {
        if (this._lastBgImageUrl) {
          this._lastBgImageUrl = '';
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
        bg.cardBlurPx > 0 ? `blur(${bg.cardBlurPx}px) saturate(132%)` : 'none';
      const widthPreset = (Config.FLOATING_CARD_WIDTHS || []).find(
        (item) => item.id === bg.cardWidth
      );
      const cardMaxWidthPx = widthPreset ? widthPreset.maxWidthPx : 760;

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
     * 支持壁纸异步加载期间的护眼底色过渡与平滑淡入，且缓存壁纸 URL 避免调节滑块时重复解析大图。
     * @param {HTMLElement} root
     * @param {typeof Config.DEFAULT_CONFIG.background} bg
     */
    _applyBackground(root, bg) {
      if (bg.imageDataUrl) {
        this._cachedWallpaperUrl = bg.imageDataUrl;
      } else if (!bg.hasWallpaper) {
        this._cachedWallpaperUrl = '';
      }

      const resolvedImageUrl = bg.imageDataUrl || (bg.hasWallpaper ? this._cachedWallpaperUrl : '');
      const hasImage = Boolean(resolvedImageUrl);
      const pendingWallpaper =
        (bg.mode === 'image' || bg.mode === 'floating_cards') && !hasImage && Boolean(bg.hasWallpaper);

      if (pendingWallpaper) {
        this._ensureWallpaperAsync();
      }

      const effectiveMode =
        bg.mode === 'floating_cards'
          ? 'floating_cards'
          : bg.mode === 'image' && (hasImage || pendingWallpaper)
          ? 'image'
          : bg.mode === 'solid'
          ? 'solid'
          : 'native';

      if (effectiveMode === 'native') {
        this._clearBackground(root);
        return;
      }

      root.classList.add('ghb-bg-active');

      // 模式 1：护眼纯色 / 渐变色（全屏纯净呈现，不叠加多余白雾或遮罩层）
      if (effectiveMode === 'solid') {
        root.classList.remove(
          'ghb-bg-mode-image',
          'ghb-bg-mode-floating',
          'ghb-bg-cards',
          'ghb-bg-image-ready',
          'ghb-bg-has-blur'
        );
        root.removeAttribute('data-ghb-card-tone');
        root.removeAttribute('data-ghb-card-border');
        root.classList.add('ghb-bg-mode-solid');
        if (this._lastBgImageUrl) {
          this._lastBgImageUrl = '';
          root.style.setProperty('--ghb-bg-image', 'none');
        }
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
      root.classList.remove('ghb-bg-mode-solid', 'ghb-bg-mode-floating', 'ghb-bg-cards');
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
     */
    _clearBackground(root) {
      if (this._fadeInRafId !== null) {
        cancelAnimationFrame(this._fadeInRafId);
        this._fadeInRafId = null;
      }
      this._lastBgImageUrl = '';
      root.classList.remove(
        'ghb-bg-active',
        'ghb-bg-mode-solid',
        'ghb-bg-mode-image',
        'ghb-bg-mode-floating',
        'ghb-bg-cards',
        'ghb-bg-image-ready',
        'ghb-bg-has-blur'
      );
      root.removeAttribute('data-ghb-bg-tone');
      root.removeAttribute('data-ghb-card-tone');
      root.removeAttribute('data-ghb-card-border');
      root.style.setProperty('--ghb-bg-color', 'transparent');
      root.style.setProperty('--ghb-bg-gradient', 'none');
      root.style.setProperty('--ghb-bg-image', 'none');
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
      this._stopPageThemeWatcher();
      this._removeLayers();
    }
  }

  GHB.ThemeEngine = ThemeEngine;
})(typeof globalThis !== 'undefined' ? globalThis : window);
