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
  const ChatNav = GHB.ChatNav;
  const PanelUI = GHB.PanelUI;

  let currentConfig = Config.deepClone(Config.DEFAULT_CONFIG);
  let persistTimer = null;
  let pendingLocalSaves = 0;
  let pendingWallpaperSaves = 0;
  let wallpaperLoaded = false;
  let wallpaperLoadingPromise = null;
  let customPets = [];
  let customPetsLoaded = false;
  let customPetsLoadingPromise = null;
  let pendingCustomPetsSaves = 0;
  let panelUI = null;

  const themeEngine = new ThemeEngine();
  const effectsEngine = new EffectsEngine();
  const petEngine = new PetEngine();
  const chatNav = ChatNav ? new ChatNav() : null;
  const domLocator = new DomLocator();

  /**
   * 统一将配置应用到定位器、主题引擎、局部氛围微效引擎、桌宠引擎与右侧对话导航：
   * - 当 config.enabled === false（总开关关闭）时：彻底断开全部 Observer、停止 rAF/视频/定时器、解绑高频全局监听并清理高开销 CSS class；
   * - 当 config.enabled === true（重新开启）时：按需恢复挂载与定位同步。
   * @param {ReturnType<typeof Config.normalizeConfig>} config
   */
  function applyAllEngines(config) {
    const isEnabled = Boolean(config && config.enabled);
    if (!isEnabled) {
      domLocator.setEnabled(false);
    }

    themeEngine.apply(config);
    effectsEngine.apply(config);
    petEngine.apply(config);
    if (chatNav) {
      chatNav.apply(config);
    }

    if (isEnabled) {
      domLocator.setEnabled(true);
      // 若定位器已在运行且已缓存有效输入框，立即补发一次快照，确保从子开关重开（如特效/桌宠/边框）时 0ms 贴合
      const snap = domLocator.getInputBox();
      if (snap && snap.element && snap.element.isConnected && snap.rect) {
        themeEngine.setInputBoxTarget(snap.element, snap.styleSnapshot);
        effectsEngine.setInputBox(snap.element, snap.rect, snap.styleSnapshot);
        petEngine.setInputBox(snap.element, snap.rect, snap.styleSnapshot);
      }
    }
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
   * 按需异步读取独立存储的自定义桌宠列表（ghb_custom_pets），默认 Gemini 娘首屏零 I/O
   */
  function ensureCustomPetsLoaded() {
    if (customPetsLoaded) {
      return Promise.resolve(customPets);
    }
    if (customPetsLoadingPromise) {
      return customPetsLoadingPromise;
    }

    customPetsLoadingPromise = Storage.loadCustomPets()
      .then((list) => {
        customPetsLoaded = true;
        customPets = Array.isArray(list) ? list : [];
        petEngine.setCustomPets(customPets);
        if (panelUI && typeof panelUI.setCustomPets === 'function') {
          panelUI.setCustomPets(customPets);
        }
        return customPets;
      })
      .catch((err) => {
        console.warn('[GHB] 异步读取自定义桌宠失败:', err);
        customPetsLoaded = true;
        petEngine.setCustomPets([]);
        return [];
      })
      .finally(() => {
        customPetsLoadingPromise = null;
      });

    return customPetsLoadingPromise;
  }

  /**
   * 新增或覆盖保存单个自定义桌宠（独立写入 ghb_custom_pets）
   * @param {object} petRecord
   */
  async function handleSaveCustomPet(petRecord) {
    pendingCustomPetsSaves += 1;
    try {
      const nextList = await Storage.saveCustomPet(petRecord);
      customPetsLoaded = true;
      customPets = nextList;
      petEngine.setCustomPets(customPets);
      if (panelUI && typeof panelUI.setCustomPets === 'function') {
        panelUI.setCustomPets(customPets);
      }
      return nextList;
    } finally {
      setTimeout(() => {
        pendingCustomPetsSaves = Math.max(0, pendingCustomPetsSaves - 1);
      }, 60);
    }
  }

  /**
   * 局部更新单个自定义角色属性（如像素锐化、手动行列调整）
   * @param {string} petId
   * @param {(item: any) => any} mutator
   */
  async function handleUpdateCustomPet(petId, mutator) {
    pendingCustomPetsSaves += 1;
    try {
      const nextList = await Storage.updateCustomPet(petId, mutator);
      customPetsLoaded = true;
      customPets = nextList;
      petEngine.setCustomPets(customPets);
      if (panelUI && typeof panelUI.setCustomPets === 'function') {
        panelUI.setCustomPets(customPets);
      }
      return nextList;
    } finally {
      setTimeout(() => {
        pendingCustomPetsSaves = Math.max(0, pendingCustomPetsSaves - 1);
      }, 60);
    }
  }

  /**
   * 删除单个自定义桌宠（若正在使用该角色，自动切回默认 Gemini 娘）
   * @param {string} petId
   */
  async function handleDeleteCustomPet(petId) {
    pendingCustomPetsSaves += 1;
    try {
      const nextList = await Storage.deleteCustomPet(petId);
      customPetsLoaded = true;
      customPets = nextList;
      petEngine.setCustomPets(customPets);

      if (currentConfig.pet.activePetId === petId) {
        const draft = Config.deepClone(currentConfig);
        draft.pet.activePetId = Config.BUILTIN_PET_ID;
        draft.pet.activePetSource = 'builtin_webm';
        handleLocalConfigChange(draft, { persistImmediate: true });
      }
      if (panelUI && typeof panelUI.setCustomPets === 'function') {
        panelUI.setCustomPets(customPets);
      }
      return nextList;
    } finally {
      setTimeout(() => {
        pendingCustomPetsSaves = Math.max(0, pendingCustomPetsSaves - 1);
      }, 60);
    }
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
      (currentConfig.background.mode === 'image' || currentConfig.background.mode === 'floating_cards') &&
      currentConfig.background.hasWallpaper &&
      !currentConfig.background.imageDataUrl
    ) {
      ensureWallpaperLoaded();
    }

    // 若用户切换到自定义角色且尚未读取 ghb_custom_pets，立即按需异步加载
    if (
      currentConfig.enabled &&
      currentConfig.pet.enabled &&
      currentConfig.pet.activePetId !== Config.BUILTIN_PET_ID &&
      !customPetsLoaded
    ) {
      ensureCustomPetsLoaded();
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
   * 独立持久化壁纸上传或清除操作（仅操作 ghb_wallpaper，并同步刷新内存壁纸单例）
   * @param {{ dataUrl: string, meta: { name: string, width: number, height: number, sizeBytes: number } }} payload
   */
  async function handleWallpaperChange(payload) {
    pendingWallpaperSaves += 1;
    try {
      if (payload && payload.dataUrl) {
        await Storage.saveWallpaper(payload.dataUrl, payload.meta);
        wallpaperLoaded = true;
        currentConfig.background.imageDataUrl = payload.dataUrl;
        currentConfig.background.hasWallpaper = true;
        themeEngine.setWallpaper(payload.dataUrl);
      } else {
        await Storage.clearWallpaper();
        wallpaperLoaded = true;
        currentConfig.background.imageDataUrl = '';
        currentConfig.background.hasWallpaper = false;
        themeEngine.setWallpaper('');
      }
    } finally {
      setTimeout(() => {
        pendingWallpaperSaves = Math.max(0, pendingWallpaperSaves - 1);
      }, 60);
    }
  }

  /**
   * 重置全部配置（同时清空 ghb_config 与 ghb_wallpaper，并同步刷新首屏镜像）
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
      themeEngine.setWallpaper('');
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
      initialCustomPets: customPets,
      onConfigChange: handleLocalConfigChange,
      onWallpaperChange: handleWallpaperChange,
      onNeedWallpaper: ensureWallpaperLoaded,
      onNeedCustomPets: ensureCustomPetsLoaded,
      onSaveCustomPet: handleSaveCustomPet,
      onUpdateCustomPet: handleUpdateCustomPet,
      onDeleteCustomPet: handleDeleteCustomPet,
      onPreviewPetAction: (actionId) => petEngine.previewAction(actionId),
      onNeedBuiltinProbe: () => petEngine.probeBuiltinWebm(),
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
      (currentConfig.background.mode === 'image' || currentConfig.background.mode === 'floating_cards') &&
      currentConfig.background.hasWallpaper &&
      !currentConfig.background.imageDataUrl
    ) {
      ensureWallpaperLoaded();
    }

    if (
      currentConfig.enabled &&
      currentConfig.pet.enabled &&
      currentConfig.pet.activePetId !== Config.BUILTIN_PET_ID &&
      !customPetsLoaded
    ) {
      ensureCustomPetsLoaded();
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
   * 监听来自其他标签页的自定义桌宠列表变更（ghb_custom_pets）
   */
  Storage.onCustomPetsChange((nextPets) => {
    if (pendingCustomPetsSaves > 0) {
      return;
    }
    customPetsLoaded = true;
    customPets = Array.isArray(nextPets) ? nextPets : [];
    petEngine.setCustomPets(customPets);
    if (panelUI && typeof panelUI.setCustomPets === 'function') {
      panelUI.setCustomPets(customPets);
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
   * 轻量优先启动入口：
   * 1. 先毫秒级读取 ghb_config：若总开关关闭则全程不挂载任何 Observer、画布、视频与背景图层（零后台开销）；
   * 2. 若总开关开启，立即渲染护眼背景、侧边栏、边框与局部特效，并按需异步淡入壁纸；
   * 3. DOM 就绪后仅挂载轻量悬浮球，设置抽屉与 Esc 监听均延迟到首次展开时按需启用。
   */
  async function bootstrap() {
    themeEngine.init();
    effectsEngine.init();
    petEngine.init();
    if (chatNav) {
      chatNav.init();
    }

    // 鼠标沿输入框上沿慢拖桌宠后，同步持久化水平微调偏移并刷新面板滑块
    petEngine.setOffsetXChangeHandler((nextOffsetX) => {
      const draft = Config.deepClone(currentConfig);
      draft.pet.offsetX = nextOffsetX;
      handleLocalConfigChange(draft, { persistImmediate: true });
      if (panelUI) {
        panelUI.setConfig(currentConfig);
      }
    });

    // 绑定页面模式识别（标准聊天页启用全套增强；图片/风格画廊等非聊天子页自动静默退让，切回聊天页无感恢复）
    if (typeof domLocator.onPageModeChange === 'function') {
      domLocator.onPageModeChange((mode) => {
        const isChat = mode === 'chat';
        themeEngine.setPageActive(isChat);
        effectsEngine.setPageActive(isChat);
        petEngine.setPageActive(isChat);
        if (chatNav && typeof chatNav.setPageActive === 'function') {
          chatNav.setPageActive(isChat);
        }
      });
    }

    // 绑定输入框定位变化（消费 rAF 预读的 styleSnapshot，驱动边框标记、四层氛围美学舞台与猫娘桌宠零回流贴合）
    domLocator.onInputBoxChange(({ element, rect, styleSnapshot }) => {
      themeEngine.setInputBoxTarget(element, styleSnapshot);
      effectsEngine.setInputBox(element, rect, styleSnapshot);
      petEngine.setInputBox(element, rect, styleSnapshot);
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
      if (chatNav) {
        chatNav.setInteractionState(state);
      }
      if (panelUI) {
        panelUI.setLocatorStatus({ state });
      }
    });

    // 异步校验同步完整配置，并与 early-boot.js 的首屏镜像无闪烁对齐
    try {
      currentConfig = await Storage.loadLightConfig();
    } catch (err) {
      console.warn('[GHB] 读取轻量配置失败，已回退默认配置:', err);
      currentConfig = Config.deepClone(Config.DEFAULT_CONFIG);
    }

    // 同步当前初始页面模式到各引擎后再应用配置，避免在非聊天页误建图层
    const initialIsChat = domLocator.getPageMode() === 'chat';
    themeEngine.setPageActive(initialIsChat);
    effectsEngine.setPageActive(initialIsChat);
    petEngine.setPageActive(initialIsChat);
    if (chatNav && typeof chatNav.setPageActive === 'function') {
      chatNav.setPageActive(initialIsChat);
    }

    // 按总开关状态应用（enabled === false 时清除 early-boot 抢先状态并保持零挂载）
    applyAllEngines(currentConfig);

    // 仅当当前模式真正需要壁纸时才由单一入口异步读取 ghb_wallpaper 一次，并转入内存 Blob URL 常驻缓存
    if (
      currentConfig.enabled &&
      (currentConfig.background.mode === 'image' || currentConfig.background.mode === 'floating_cards') &&
      currentConfig.background.hasWallpaper
    ) {
      ensureWallpaperLoaded();
    }

    // 仅当当前选中的是自定义桌宠时才按需异步读取 ghb_custom_pets，默认 Gemini 娘首屏零额外存储 I/O
    if (
      currentConfig.enabled &&
      currentConfig.pet.enabled &&
      currentConfig.pet.activePetId !== Config.BUILTIN_PET_ID
    ) {
      ensureCustomPetsLoaded();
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
      chatNav,
      domLocator,
      getPanelUI: () => panelUI,
      getConfig: () => Config.deepClone(currentConfig)
    };
  }

  bootstrap();
})(typeof globalThis !== 'undefined' ? globalThis : window);
