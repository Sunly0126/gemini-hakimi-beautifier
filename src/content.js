/**
 * Gemini Hakimi Beautifier - Content Script 主入口
 * 阶段 1/4：调度 ThemeEngine（背景 + 护眼）与 PanelUI（Shadow DOM 抽屉），
 * 并与 chrome.storage.local 及 Popup 保持实时双向同步。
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
  const PanelUI = GHB.PanelUI;

  let currentConfig = Config.deepClone(Config.DEFAULT_CONFIG);
  let persistTimer = null;
  let pendingLocalSaves = 0;
  let panelUI = null;

  const themeEngine = new ThemeEngine();
  const domLocator = new DomLocator();

  /**
   * 将配置持久化到 chrome.storage.local（支持拖动滑块防抖与离散操作立即保存）
   * @param {ReturnType<typeof Config.normalizeConfig>} nextConfig
   * @param {{ persistImmediate?: boolean }} [options]
   */
  function handleLocalConfigChange(nextConfig, options = {}) {
    currentConfig = Config.normalizeConfig(nextConfig);
    themeEngine.apply(currentConfig);

    const doSave = async (snapshot) => {
      pendingLocalSaves += 1;
      try {
        await Storage.saveConfig(snapshot);
      } catch (err) {
        console.warn('[GHB] 配置保存失败:', err);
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
      const snapshot = Config.deepClone(currentConfig);
      persistTimer = setTimeout(() => {
        persistTimer = null;
        doSave(snapshot);
      }, 180);
    }
  }

  /**
   * 重置配置并同步刷新页面与面板
   */
  async function handleResetConfig() {
    clearTimeout(persistTimer);
    persistTimer = null;
    pendingLocalSaves += 1;
    try {
      const fresh = await Storage.resetConfig();
      currentConfig = fresh;
      themeEngine.apply(fresh);
      if (panelUI) {
        panelUI.setConfig(fresh);
      }
    } finally {
      setTimeout(() => {
        pendingLocalSaves = Math.max(0, pendingLocalSaves - 1);
      }, 60);
    }
  }

  /**
   * 挂载 Shadow DOM 设置面板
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
      onReset: handleResetConfig
    });
    panelUI.mount();

    // 挂载完成后同步一次当前定位与 AI 状态快照
    const snap = domLocator.getInputBox();
    panelUI.setLocatorStatus({
      located: Boolean(snap.element),
      rect: snap.rect,
      state: domLocator.getState()
    });
  }

  /**
   * 监听来自 Popup 或其他标签页的存储变更
   */
  Storage.onConfigChange((nextConfig) => {
    // 若当前页面正有滑块防抖保存或刚刚写入，忽略自身回声
    if (persistTimer !== null || pendingLocalSaves > 0) {
      return;
    }
    currentConfig = nextConfig;
    themeEngine.apply(currentConfig);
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
   * 启动入口：尽早初始化主题层、输入框定位器并加载配置，DOM 就绪后挂载悬浮球与抽屉
   */
  async function bootstrap() {
    themeEngine.init();

    // 绑定输入框定位变化（驱动阶段 2 边框，并预留给阶段 3 桌宠订阅）
    domLocator.onInputBoxChange(({ element, rect }) => {
      themeEngine.setInputBoxTarget(element);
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
      if (panelUI) {
        panelUI.setLocatorStatus({ state });
      }
    });

    domLocator.start();

    try {
      currentConfig = await Storage.loadConfig();
    } catch (err) {
      console.warn('[GHB] 读取本地配置失败，已回退默认配置:', err);
      currentConfig = Config.deepClone(Config.DEFAULT_CONFIG);
    }

    themeEngine.apply(currentConfig);

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', mountPanel, { once: true });
    } else {
      mountPanel();
    }

    // 预留运行时接口：阶段 3/4 桌宠模块可直接通过 domLocator.onInputBoxChange / onStateChange 挂载
    GHB.runtime = {
      themeEngine,
      domLocator,
      getPanelUI: () => panelUI,
      getConfig: () => Config.deepClone(currentConfig)
    };
  }

  bootstrap();
})(typeof globalThis !== 'undefined' ? globalThis : window);
