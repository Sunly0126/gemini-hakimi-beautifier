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
      this._lastBgImageUrl = '';
      this._fadeInRafId = null;
      this._themeObserver = null;
      this._mediaQuery = null;
      this._boundRefreshPageTheme = () => this._syncPageThemeAttribute();
    }

    /**
     * 初始化视觉图层并启动页面浅/深色主题侦测
     */
    init() {
      this._ensureLayers();
      this._syncPageThemeAttribute();
      this._startPageThemeWatcher();
    }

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

      if (prevTheme && this._currentConfig && this._currentConfig.enabled) {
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
     * 将完整配置实时应用到页面
     * @param {ReturnType<typeof Config.normalizeConfig>} rawConfig
     */
    apply(rawConfig) {
      const config = Config.normalizeConfig(rawConfig);
      this._currentConfig = config;
      this._ensureLayers();
      this._syncPageThemeAttribute();

      const root = document.documentElement;
      if (!root) return;

      if (!config.enabled) {
        this._clearBackground(root);
        this._clearSidebar(root);
        this._clearInputBox(root);
        this._clearEyeCare(root);
        return;
      }

      this._applyBackground(root, config.background);
      this._applySidebar(root, config.sidebar, config.background);
      this._applyInputBox(root, config.inputBox);
      this._applyEyeCare(root, config.eyeCare);
    }

    /**
     * 绑定由 DomLocator 定位到的当前输入框卡片元素（安全标记，不修改原生 overflow）
     * @param {HTMLElement | null} element
     */
    setInputBoxTarget(element) {
      if (element === this._inputCardEl) return;

      if (this._inputCardEl) {
        this._inputCardEl.classList.remove('ghb-input-card', 'ghb-input-rel');
      }

      this._inputCardEl = element instanceof HTMLElement ? element : null;

      if (this._inputCardEl) {
        this._inputCardEl.classList.add('ghb-input-card');
        try {
          const pos = global.getComputedStyle(this._inputCardEl).position;
          if (pos === 'static') {
            this._inputCardEl.classList.add('ghb-input-rel');
          }
        } catch (_err) {
          this._inputCardEl.classList.add('ghb-input-rel');
        }
      }

      const root = document.documentElement;
      if (root && this._currentConfig && this._currentConfig.enabled) {
        this._applyInputBox(root, this._currentConfig.inputBox);
      }
    }

    /**
     * 同步 AI 生命周期交互状态（idle / typing / thinking / delivered）
     * @param {'idle' | 'typing' | 'thinking' | 'delivered'} state
     */
    setInteractionState(state) {
      const nextState = state || 'idle';
      if (nextState === this._interactionState) return;
      this._interactionState = nextState;
      const root = document.documentElement;
      if (!root) return;
      root.setAttribute('data-ghb-ai-state', this._interactionState);
    }

    /**
     * 异步淡入注入独立加载的壁纸 DataURL（用于首屏轻量启动后平滑淡入渲染）
     * @param {string} dataUrl
     */
    setWallpaper(dataUrl) {
      const safeUrl = typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') ? dataUrl : '';
      this._currentConfig.background.imageDataUrl = safeUrl;
      this._currentConfig.background.hasWallpaper = Boolean(safeUrl);

      const root = document.documentElement;
      if (!root || !this._currentConfig.enabled) return;
      if (this._currentConfig.background.mode === 'image') {
        this._applyBackground(root, this._currentConfig.background);
      }
    }

    /**
     * 应用背景三模式（native / solid[pure|gradient] / image）
     * 支持壁纸异步加载期间的护眼底色过渡与平滑淡入，且缓存壁纸 URL 避免调节滑块时重复解析大图。
     * @param {HTMLElement} root
     * @param {typeof Config.DEFAULT_CONFIG.background} bg
     */
    _applyBackground(root, bg) {
      const hasImage = Boolean(bg.imageDataUrl);
      const pendingWallpaper = bg.mode === 'image' && !hasImage && Boolean(bg.hasWallpaper);
      const effectiveMode =
        bg.mode === 'image' && (hasImage || pendingWallpaper)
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
        root.classList.remove('ghb-bg-mode-image', 'ghb-bg-image-ready');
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

      // 模式 2：本地压缩壁纸（全视口统一模糊 + 护眼遮罩 + 柔和表面底衬，支持异步淡入）
      root.classList.remove('ghb-bg-mode-solid');
      root.classList.add('ghb-bg-mode-image');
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

      // 仅在壁纸内容实际变化时写入超大 DataURL 字符串，并用 rAF 触发丝滑淡入
      if (hasImage) {
        if (this._lastBgImageUrl !== bg.imageDataUrl) {
          this._lastBgImageUrl = bg.imageDataUrl;
          root.classList.remove('ghb-bg-image-ready');
          root.style.setProperty('--ghb-bg-image', `url("${bg.imageDataUrl}")`);
          if (this._fadeInRafId !== null) {
            cancelAnimationFrame(this._fadeInRafId);
          }
          this._fadeInRafId = requestAnimationFrame(() => {
            this._fadeInRafId = null;
            if (root.classList.contains('ghb-bg-mode-image') && this._lastBgImageUrl) {
              root.classList.add('ghb-bg-image-ready');
            }
          });
        } else if (!root.classList.contains('ghb-bg-image-ready')) {
          root.classList.add('ghb-bg-image-ready');
        }
      } else {
        // 壁纸尚在异步读取中：保持过渡底色，等待 setWallpaper 后淡入，彻底消除白屏闪烁
        root.classList.remove('ghb-bg-image-ready');
      }
    }

    /**
     * 应用左侧侧边栏外观（同时适配收起态与展开态）
     * @param {HTMLElement} root
     * @param {typeof Config.DEFAULT_CONFIG.sidebar} sidebar
     * @param {typeof Config.DEFAULT_CONFIG.background} bg
     */
    _applySidebar(root, sidebar, bg) {
      if (!sidebar || sidebar.mode === 'native') {
        this._clearSidebar(root);
        return;
      }

      const pageTheme = root.getAttribute('data-ghb-page-theme') || this._detectPageTheme();
      const alpha = Number((sidebar.opacity / 100).toFixed(3));

      root.classList.add('ghb-sidebar-active');
      root.classList.remove('ghb-sidebar-mode-glass', 'ghb-sidebar-mode-custom');
      root.removeAttribute('data-ghb-sidebar-contrast');

      if (sidebar.mode === 'custom') {
        root.classList.add('ghb-sidebar-mode-custom');
        const [r, g, b] = Config.hexToRgb(sidebar.customColor, '#E4EFE7');
        const isDarkCustom = Config.isDarkHex(sidebar.customColor);

        root.style.setProperty('--ghb-sidebar-bg', `rgba(${r}, ${g}, ${b}, ${alpha})`);
        root.style.setProperty(
          '--ghb-sidebar-blur',
          sidebar.opacity < 98 ? 'blur(14px) saturate(125%)' : 'none'
        );
        root.style.setProperty(
          '--ghb-sidebar-border',
          isDarkCustom ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.07)'
        );
        root.style.setProperty(
          '--ghb-sidebar-hover',
          isDarkCustom ? 'rgba(255, 255, 255, 0.10)' : 'rgba(0, 0, 0, 0.06)'
        );

        // 仅当自定义色与当前页面明暗相反且具备足够不透明度时，自动切换侧边栏文字反差保护
        if (sidebar.opacity >= 45) {
          if (isDarkCustom && pageTheme === 'light') {
            root.setAttribute('data-ghb-sidebar-contrast', 'light-text');
          } else if (!isDarkCustom && pageTheme === 'dark') {
            root.setAttribute('data-ghb-sidebar-contrast', 'dark-text');
          }
        }
        return;
      }

      // mode === 'glass'（默认：半透明毛玻璃，透出底层壁纸或纯色/渐变背景）
      root.classList.add('ghb-sidebar-mode-glass');

      let baseR;
      let baseG;
      let baseB;
      let isDarkSurface;

      if (bg && bg.mode === 'solid') {
        // 纯色/渐变模式下，基于当前护眼底色柔和微调生成同色系毛玻璃，避免叠加纯白块
        const refHex = bg.solidType === 'gradient' ? bg.gradientStart : bg.solidColor;
        const [sr, sg, sb] = Config.hexToRgb(refHex, '#DCE8DF');
        isDarkSurface = Config.isDarkHex(refHex);

        if (isDarkSurface) {
          // 深色底向微亮柔炭混合，形成清透层次
          baseR = Math.round(sr * 0.78 + 255 * 0.06);
          baseG = Math.round(sg * 0.78 + 255 * 0.06);
          baseB = Math.round(sb * 0.78 + 255 * 0.08);
        } else {
          // 浅色护眼底向微暖柔白轻混合，保留护眼色韵味同时有毛玻璃层次
          baseR = Math.round(sr * 0.72 + 255 * 0.28);
          baseG = Math.round(sg * 0.72 + 255 * 0.28);
          baseB = Math.round(sb * 0.72 + 255 * 0.28);
        }
      } else {
        isDarkSurface = pageTheme === 'dark';
        baseR = isDarkSurface ? 24 : 255;
        baseG = isDarkSurface ? 27 : 255;
        baseB = isDarkSurface ? 35 : 255;
      }

      root.style.setProperty('--ghb-sidebar-bg', `rgba(${baseR}, ${baseG}, ${baseB}, ${alpha})`);
      root.style.setProperty('--ghb-sidebar-blur', 'blur(18px) saturate(140%)');
      root.style.setProperty(
        '--ghb-sidebar-border',
        isDarkSurface ? 'rgba(255, 255, 255, 0.09)' : 'rgba(0, 0, 0, 0.06)'
      );
      root.style.setProperty(
        '--ghb-sidebar-hover',
        isDarkSurface ? 'rgba(255, 255, 255, 0.09)' : 'rgba(0, 0, 0, 0.055)'
      );
    }

    /**
     * 清除侧边栏自定义样式，恢复 Gemini 原生默认侧边栏
     * @param {HTMLElement} root
     */
    _clearSidebar(root) {
      root.classList.remove(
        'ghb-sidebar-active',
        'ghb-sidebar-mode-glass',
        'ghb-sidebar-mode-custom'
      );
      root.removeAttribute('data-ghb-sidebar-contrast');
      root.style.setProperty('--ghb-sidebar-bg', 'transparent');
      root.style.setProperty('--ghb-sidebar-blur', 'none');
      root.style.setProperty('--ghb-sidebar-border', 'transparent');
      root.style.setProperty('--ghb-sidebar-hover', 'rgba(0, 0, 0, 0.05)');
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
        'ghb-bg-image-ready'
      );
      root.removeAttribute('data-ghb-bg-tone');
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
      if (this._themeObserver) {
        this._themeObserver.disconnect();
        this._themeObserver = null;
      }
      if (this._mediaQuery && typeof this._mediaQuery.removeEventListener === 'function') {
        this._mediaQuery.removeEventListener('change', this._boundRefreshPageTheme);
        this._mediaQuery = null;
      }
    }
  }

  GHB.ThemeEngine = ThemeEngine;
})(typeof globalThis !== 'undefined' ? globalThis : window);
