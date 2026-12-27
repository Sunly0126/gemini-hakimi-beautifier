/**
 * Gemini Hakimi Beautifier - Popup 快捷控制脚本
 * 提供总开关、护眼快捷开关、打开页面设置面板、重置配置功能。
 */
(function initGHBPopup(global) {
  'use strict';

  const GHB = global.GHB;
  const Config = GHB.Config;
  const Storage = GHB.Storage;

  const els = {
    summary: document.getElementById('ghb-pop-summary'),
    masterDesc: document.getElementById('ghb-master-desc'),
    eyeCareDesc: document.getElementById('ghb-eyecare-desc'),
    masterToggle: document.getElementById('ghb-pop-master'),
    eyeCareToggle: document.getElementById('ghb-pop-eyecare'),
    openPanelBtn: document.getElementById('ghb-pop-open-panel'),
    resetFabBtn: document.getElementById('ghb-pop-reset-fab'),
    resetBtn: document.getElementById('ghb-pop-reset'),
    tip: document.getElementById('ghb-pop-tip')
  };

  let currentConfig = Config.deepClone(Config.DEFAULT_CONFIG);
  let resetArmed = false;
  let resetTimer = null;
  let tipTimer = null;

  const MODE_LABELS = {
    native: '原生背景',
    solid: '护眼纯色',
    image: '柔光壁纸',
    floating_cards: '高清浮卡'
  };

  /**
   * 展示底部轻量反馈提示
   * @param {'ok' | 'warn' | ''} tone
   * @param {string} message
   */
  function showTip(tone, message) {
    clearTimeout(tipTimer);
    els.tip.textContent = message;
    els.tip.className = `ghb-pop-tip ghb-visible ${
      tone === 'ok' ? 'ghb-tip-ok' : tone === 'warn' ? 'ghb-tip-warn' : ''
    }`.trim();
    tipTimer = setTimeout(() => {
      els.tip.className = 'ghb-pop-tip';
    }, 3200);
  }

  /**
   * 将配置状态同步到 Popup 控件
   * @param {ReturnType<typeof Config.normalizeConfig>} cfg
   */
  function syncUI(cfg) {
    currentConfig = cfg;
    els.masterToggle.checked = cfg.enabled;
    els.eyeCareToggle.checked = cfg.eyeCare.enabled;

    const modeName =
      cfg.background.mode === 'solid'
        ? cfg.background.solidType === 'gradient'
          ? '护眼渐变'
          : '护眼纯色'
        : MODE_LABELS[cfg.background.mode] || '原生背景';
    els.summary.textContent = cfg.enabled
      ? `当前模式：${modeName}${cfg.eyeCare.enabled ? ' + 护眼' : ''}`
      : '扩展已暂停（保持原生外观）';

    els.masterDesc.textContent = cfg.enabled ? '视觉增强运行中' : '已暂停，点击开关恢复';
    els.eyeCareDesc.textContent = `低蓝光暖色滤镜 · 暖度 ${cfg.eyeCare.warmth}%`;
  }

  /**
   * 向当前活动标签页发送打开设置面板指令
   */
  async function openPanelInActiveTab() {
    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const activeTab = tabs && tabs[0];
      if (!activeTab || typeof activeTab.id !== 'number') {
        showTip('warn', '未找到当前活动标签页');
        return;
      }

      const response = await chrome.tabs.sendMessage(activeTab.id, { type: 'GHB_OPEN_PANEL' });
      if (response && response.ok) {
        global.close();
        return;
      }
      showTip('warn', '请在已打开的 Gemini 网页版标签页中使用');
    } catch (_err) {
      showTip('warn', '当前标签页不是 Gemini 网页版（或请刷新 Gemini 页面后重试）');
    }
  }

  // 事件绑定
  els.masterToggle.addEventListener('change', async () => {
    const next = await Storage.patchConfig({ enabled: els.masterToggle.checked });
    syncUI(next);
    showTip('ok', next.enabled ? '已开启视觉增强' : '已暂停视觉增强');
  });

  els.eyeCareToggle.addEventListener('change', async () => {
    const next = await Storage.patchConfig({
      eyeCare: { enabled: els.eyeCareToggle.checked }
    });
    syncUI(next);
    showTip('ok', next.eyeCare.enabled ? '已开启护眼模式' : '已关闭护眼模式');
  });

  els.openPanelBtn.addEventListener('click', () => {
    openPanelInActiveTab();
  });

  els.resetFabBtn.addEventListener('click', async () => {
    const next = await Storage.patchConfig({
      fabPosition: Config.deepClone(Config.DEFAULT_FAB_POSITION)
    });
    syncUI(next);
    showTip('ok', '悬浮球已恢复默认位置');
  });

  els.resetBtn.addEventListener('click', async () => {
    if (!resetArmed) {
      resetArmed = true;
      els.resetBtn.textContent = '再次点击确认重置（将清空壁纸）';
      clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        resetArmed = false;
        els.resetBtn.textContent = '重置全部配置';
      }, 3200);
      return;
    }

    clearTimeout(resetTimer);
    resetArmed = false;
    els.resetBtn.textContent = '重置全部配置';
    const fresh = await Storage.resetConfig();
    syncUI(fresh);
    showTip('ok', '已重置为默认配置');
  });

  // 实时同步来自页面面板的配置变化
  Storage.onConfigChange((nextConfig) => {
    syncUI(nextConfig);
  });

  // 初始加载
  Storage.loadConfig()
    .then(syncUI)
    .catch(() => {
      showTip('warn', '读取本地配置失败，已展示默认状态');
      syncUI(currentConfig);
    });
})(window);
