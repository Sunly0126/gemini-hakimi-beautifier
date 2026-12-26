/**
 * Gemini Hakimi Beautifier - Content Script 主入口（阶段 2.6 轻量优先启动版）
 *
 * 启动与运行优化：
 * 1. 存储拆分 + 轻量优先启动：先毫秒级读取 ghb_config 立即应用护眼色、侧边栏、代码块柔化、输入框边框与局部特效；
 *    仅当当前背景模式需要壁纸（或面板首次打开需要预览）时，再异步读取 ghb_wallpaper 淡入渲染，消除首屏卡顿与白屏闪烁。
 * 2. 悬浮抽屉懒加载：首屏仅挂载极简星光猫爪悬浮球，设置抽屉控件与监听器延迟到首次点击时构建。
 * 3. 轻量/壁纸变更解耦：滑块与开关持久化只写 ghb_config，绝不反复读写大体积壁纸数据。
 */
(function initGHBContent(global) {
  'use strict';

  // 防止重复初始化
  if (global.__GHB_CONTENT_INITIALIZED__) {
    return;
  }
  global.__GHB_CONTENT_INITIALIZED__ = true;

  const GHB = (global.GHB = global.GHB || {});
  const Config = GHB.Config;
  const Storage = GHB.Storage;
  const DomLocator = GHB.DomLocator;
  const ThemeEngine = GHB.ThemeEngine;
  const EffectsEngine = GHB.EffectsEngine;
  const PetEngine = GHB.PetEngine;
  const PanelUI = GHB.PanelUI;

  let currentConfig = Config.deepClone(Config.DEFAULT_CONFIG);
  let persistTimer = null;
  let pendingLocalSaves = 0;
  let pendingWallpaperSaves = 0;
  let wallpaperLoaded = false;
  let wallpaperLoadingPromise = null;
  let panelUI = null;

  const themeEngine = new ThemeEngine();
  const effectsEngine = new EffectsEngine();
  const petEngine = new PetEngine();
  const domLocator = new DomLocator();

  /**
   * 统一将配置应用到主题引擎、局部氛围微效引擎与桌宠引擎
   * @param {ReturnType<typeof Config.normalizeConfig>} config
   */
  function applyAllEngines(config) {
    themeEngine.apply(config);
    effectsEngine.apply(config);
    petEngine.apply(config);
  }

  /**
   * 按需异步读取独立存储的壁纸（ghb_wallpaper），并平滑淡入渲染
   */
  function ensureWallpaperLoaded() {
    if (wallpaperLoaded) {
      return Promise.resolve();
    }
    if (wallpaperLoadingPromise) {
      return wallpaperLoadingPromise;
    }

    wallpaperLoadingPromise = Storage.loadWallpaper()
      .then((wp) => {
        wallpaperLoaded = true;
        currentConfig.background.imageDataUrl = wp.dataUrl;
        currentConfig.background.hasWallpaper = Boolean(wp.dataUrl);
        if (wp.dataUrl && wp.meta && wp.meta.sizeBytes > 0) {
          currentConfig.background.imageMeta = wp.meta;
        }
        themeEngine.setWallpaper(wp.dataUrl);
        if (panelUI) {
          panelUI.setConfig(currentConfig);
        }
      })
      .catch((err) => {
        console.warn('[GHB] 异步读取壁纸失败:', err);
      })
      .finally(() => {
        wallpaperLoadingPromise = null;
      });

    return wallpaperLoadingPromise;
  }

  /**
   * 持久化轻量配置到 ghb_config（绝不写入 imageDataUrl 大字符串）
   * @param {ReturnType<typeof Config.normalizeConfig>} nextConfig
   * @param {{ persistImmediate?: boolean }} [options]
   */
  function handleLocalConfigChange(nextConfig, options = {}) {
    const prevImageDataUrl = currentConfig.background.imageDataUrl;
    const normalized = Config.normalizeConfig(nextConfig);

    // 保留内存中已加载的壁纸引用，防止轻量更新把当前渲染壁纸冲掉
    if (!normalized.background.imageDataUrl && normalized.background.hasWallpaper && prevImageDataUrl) {
      normalized.background.imageDataUrl = prevImageDataUrl;
    }

    currentConfig = normalized;
    applyAllEngines(currentConfig);

    // 若用户刚切换到壁纸模式且壁纸尚未从 ghb_wallpaper 读入内存，立即按需异步淡入
    if (
      currentConfig.enabled &&
      currentConfig.background.mode === 'image' &&
      currentConfig.background.hasWallpaper &&
      !currentConfig.background.imageDataUrl
    ) {
      ensureWallpaperLoaded();
    }

    const doSave = async (snapshot) => {
      pendingLocalSaves += 1;
      try {
        await Storage.saveLightConfig(snapshot);
      } catch (err) {
        console.warn('[GHB] 轻量配置保存失败:', err);
      } finally {
        // 延迟一拍递减计数，避免自身写入触发的 onChanged 回弹覆盖正在拖动的滑块
        setTimeout(() => {
          pendingLocalSaves = Math.max(0, pendingLocalSaves - 1);
        }, 60);
      }
    };

    clearTimeout(persistTimer);
    if (options.persistImmediate) {
      persistTimer = null;
      doSave(currentConfig);
    } else {
      const snapshot = Config.stripWallpaperData(currentConfig);
      persistTimer = setTimeout(() => {
        persistTimer = null;
        doSave(snapshot);
      }, 180);
    }
  }

  /**
   * 独立持久化壁纸上传或清除操作（仅操作 ghb_wallpaper）
   * @param {{ dataUrl: string, meta: { name: string, width: number, height: number, sizeBytes: number } }} payload
   */
  async function handleWallpaperChange(payload) {
    pendingWallpaperSaves += 1;
    try {
      if (payload && payload.dataUrl) {
        await Storage.saveWallpaper(payload.dataUrl, payload.meta);
        wallpaperLoaded = true;
      } else {
        await Storage.clearWallpaper();
        wallpaperLoaded = true;
      }
    } finally {
      setTimeout(() => {
        pendingWallpaperSaves = Math.max(0, pendingWallpaperSaves - 1);
      }, 60);
    }
  }

  /**
   * 重置全部配置（同时清空 ghb_config 与 ghb_wallpaper）
   */
  async function handleResetConfig() {
    clearTimeout(persistTimer);
    persistTimer = null;
    pendingLocalSaves += 1;
    pendingWallpaperSaves += 1;
    try {
      const fresh = await Storage.resetConfig();
      wallpaperLoaded = true;
      currentConfig = fresh;
      applyAllEngines(fresh);
      if (panelUI) {
        panelUI.setConfig(fresh);
      }
    } finally {
      setTimeout(() => {
        pendingLocalSaves = Math.max(0, pendingLocalSaves - 1);
        pendingWallpaperSaves = Math.max(0, pendingWallpaperSaves - 1);
      }, 60);
    }
  }

  /**
   * 挂载 Shadow DOM 悬浮球（设置抽屉保持懒加载，直到用户首次点击才构建）
   */
  function mountPanel() {
    if (panelUI) {
      panelUI.mount();
      panelUI.setConfig(currentConfig);
      return;
    }

    panelUI = new PanelUI({
      initialConfig: currentConfig,
      onConfigChange: handleLocalConfigChange,
      onWallpaperChange: handleWallpaperChange,
      onNeedWallpaper: ensureWallpaperLoaded,
      onPreviewPetAction: (actionId) => petEngine.previewAction(actionId),
      onReset: handleResetConfig
    });
    panelUI.mount();

    const snap = domLocator.getInputBox();
    panelUI.setLocatorStatus({
      located: Boolean(snap.element),
      rect: snap.rect,
      state: domLocator.getState()
    });
  }

  /**
   * 监听来自 Popup 或其他标签页的轻量配置变更（ghb_config）
   */
  Storage.onConfigChange((nextLightConfig) => {
    if (persistTimer !== null || pendingLocalSaves > 0) {
      return;
    }

    const prevImageDataUrl = currentConfig.background.imageDataUrl;
    const merged = Config.normalizeConfig(nextLightConfig);
    if (merged.background.hasWallpaper && prevImageDataUrl) {
      merged.background.imageDataUrl = prevImageDataUrl;
    }

    currentConfig = merged;
    applyAllEngines(currentConfig);

    if (
      currentConfig.enabled &&
      currentConfig.background.mode === 'image' &&
      currentConfig.background.hasWallpaper &&
      !currentConfig.background.imageDataUrl
    ) {
      ensureWallpaperLoaded();
    }

    if (panelUI) {
      panelUI.setConfig(currentConfig);
    }
  });

  /**
   * 监听来自其他标签页的壁纸变更（ghb_wallpaper）
   */
  Storage.onWallpaperChange((wp) => {
    if (pendingWallpaperSaves > 0) {
      return;
    }
    wallpaperLoaded = true;
    currentConfig.background.imageDataUrl = wp.dataUrl;
    currentConfig.background.hasWallpaper = Boolean(wp.dataUrl);
    if (wp.dataUrl && wp.meta && wp.meta.sizeBytes > 0) {
      currentConfig.background.imageMeta = wp.meta;
    } else if (!wp.dataUrl) {
      currentConfig.background.imageMeta = { name: '', width: 0, height: 0, sizeBytes: 0 };
    }
    themeEngine.setWallpaper(wp.dataUrl);
    if (panelUI) {
      panelUI.setConfig(currentConfig);
    }
  });

  /**
   * 监听来自 Popup 的控制指令（例如“打开面板”按钮）
   */
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message !== 'object') return undefined;

      if (message.type === 'GHB_OPEN_PANEL') {
        mountPanel();
        if (panelUI) {
          panelUI.open();
        }
        sendResponse({ ok: true });
        return false;
      }

      if (message.type === 'GHB_PING') {
        sendResponse({ ok: true, enabled: currentConfig.enabled });
        return false;
      }

      return undefined;
    });
  }

  /**
   * Esc 快捷收起已展开的设置抽屉（不拦截 Gemini 原生快捷键）
   */
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && panelUI && panelUI.isOpen()) {
      panelUI.close();
    }
  });

  /**
   * 轻量优先启动入口：
   * 1. 先毫秒级读取 ghb_config 立即渲染护眼背景、侧边栏、边框与局部特效；
   * 2. 仅当背景模式为 image 且已存壁纸时，再异步读取 ghb_wallpaper 平滑淡入；
   * 3. DOM 就绪后仅挂载轻量悬浮球，设置抽屉延迟到首次点击再初始化。
   */
  async function bootstrap() {
    themeEngine.init();
    effectsEngine.init();
    petEngine.init();

    // 鼠标沿输入框上沿慢拖桌宠后，同步持久化水平微调偏移并刷新面板滑块
    petEngine.setOffsetXChangeHandler((nextOffsetX) => {
      const draft = Config.deepClone(currentConfig);
      draft.pet.offsetX = nextOffsetX;
      handleLocalConfigChange(draft, { persistImmediate: true });
      if (panelUI) {
        panelUI.setConfig(currentConfig);
      }
    });

    // 绑定输入框定位变化（驱动边框目标标记、四层氛围美学舞台与猫娘桌宠实时贴合）
    domLocator.onInputBoxChange(({ element, rect }) => {
      themeEngine.setInputBoxTarget(element);
      effectsEngine.setInputBox(element, rect);
      petEngine.setInputBox(element, rect);
      if (panelUI) {
        panelUI.setLocatorStatus({
          located: Boolean(element),
          rect
        });
      }
    });

    // 绑定 AI 生命周期状态变化（idle / typing / thinking / delivered）
    domLocator.onStateChange((state) => {
      themeEngine.setInteractionState(state);
      effectsEngine.setInteractionState(state);
      petEngine.setInteractionState(state);
      if (panelUI) {
        panelUI.setLocatorStatus({ state });
      }
    });

    domLocator.start();

    try {
      currentConfig = await Storage.loadLightConfig();
    } catch (err) {
      console.warn('[GHB] 读取轻量配置失败，已回退默认配置:', err);
      currentConfig = Config.deepClone(Config.DEFAULT_CONFIG);
    }

    // 毫秒级立即生效：护眼色、侧边栏、代码块柔化、输入框边框、局部微效
    applyAllEngines(currentConfig);

    // 仅当当前模式真正需要壁纸时才异步读取 ghb_wallpaper 并淡入渲染
    if (
      currentConfig.enabled &&
      currentConfig.background.mode === 'image' &&
      currentConfig.background.hasWallpaper
    ) {
      ensureWallpaperLoaded();
    }

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mountPanel, { once: true });
    } else {
      mountPanel();
    }

    // 运行时模块索引
    GHB.runtime = {
      themeEngine,
      effectsEngine,
      petEngine,
      domLocator,
      getPanelUI: () => panelUI,
      getConfig: () => Config.deepClone(currentConfig)
    };
  }

  bootstrap();
})(typeof globalThis !== 'undefined' ? globalThis : window);
