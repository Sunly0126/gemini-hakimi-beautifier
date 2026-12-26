/**
 * Gemini Hakimi Beautifier - 本地存储封装与壁纸 WebP 压缩模块
 * 严格使用 chrome.storage.local，本地图片通过前端 <canvas> 压缩为 WebP DataURL（<= 1.5MB）。
 */
(function initGHBStorage(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});
  const Config = GHB.Config;

  /**
   * 获取 chrome.storage.local（兼容容错检查）
   */
  function getStorageArea() {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      return chrome.storage.local;
    }
    throw new Error('当前环境不支持 chrome.storage.local');
  }

  /**
   * 读取完整配置并做规范化合并
   * @returns {Promise<ReturnType<typeof Config.normalizeConfig>>}
   */
  async function loadConfig() {
    const area = getStorageArea();
    const result = await area.get(Config.STORAGE_KEY);
    return Config.normalizeConfig(result ? result[Config.STORAGE_KEY] : null);
  }

  /**
   * 保存完整配置到本地存储
   * @param {object} nextConfig
   * @returns {Promise<ReturnType<typeof Config.normalizeConfig>>}
   */
  async function saveConfig(nextConfig) {
    const area = getStorageArea();
    const normalized = Config.normalizeConfig(nextConfig);
    await area.set({ [Config.STORAGE_KEY]: normalized });
    return normalized;
  }

  /**
   * 局部合并更新配置（浅合并顶层与第一层分模块对象）
   * @param {object} partial
   * @returns {Promise<ReturnType<typeof Config.normalizeConfig>>}
   */
  async function patchConfig(partial) {
    const current = await loadConfig();
    const merged = {
      ...current,
      ...partial,
      background: {
        ...current.background,
        ...(partial && partial.background ? partial.background : {})
      },
      eyeCare: {
        ...current.eyeCare,
        ...(partial && partial.eyeCare ? partial.eyeCare : {})
      },
      inputBox: {
        ...current.inputBox,
        ...(partial && partial.inputBox ? partial.inputBox : {})
      },
      pet: {
        ...current.pet,
        ...(partial && partial.pet ? partial.pet : {})
      }
    };
    return saveConfig(merged);
  }

  /**
   * 重置配置为默认值（同时清空本地存储的自定义壁纸）
   * @returns {Promise<ReturnType<typeof Config.normalizeConfig>>}
   */
  async function resetConfig() {
    const fresh = Config.deepClone(Config.DEFAULT_CONFIG);
    return saveConfig(fresh);
  }

  /**
   * 监听 chrome.storage.local 配置变更（用于 Popup 与多标签页实时同步）
   * @param {(config: ReturnType<typeof Config.normalizeConfig>) => void} listener
   * @returns {() => void} 取消监听函数
   */
  function onConfigChange(listener) {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) {
      return () => {};
    }

    const handler = (changes, areaName) => {
      if (areaName !== 'local') return;
      if (!changes[Config.STORAGE_KEY]) return;
      const normalized = Config.normalizeConfig(changes[Config.STORAGE_KEY].newValue);
      listener(normalized);
    };

    chrome.storage.onChanged.addListener(handler);
    return () => {
      chrome.storage.onChanged.removeListener(handler);
    };
  }

  /**
   * 计算字符串占用的字节长度
   * @param {string} str
   * @returns {number}
   */
  function getStringByteLength(str) {
    return new Blob([str]).size;
  }

  /**
   * 将 File/Blob 解码为 HTMLImageElement
   * @param {File} file
   * @returns {Promise<HTMLImageElement>}
   */
  function loadImageFromFile(file) {
    return new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.decoding = 'async';

      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        if (!img.naturalWidth || !img.naturalHeight) {
          reject(new Error('无法识别图片尺寸，请换一张图片重试'));
          return;
        }
        resolve(img);
      };

      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('图片解码失败，请确认选择的是有效的图片文件'));
      };

      img.src = objectUrl;
    });
  }

  /**
   * 通过前端 <canvas> 将本地上传的壁纸压缩为 WebP DataURL（严格限制 <= 1.5MB）
   * 说明：使用 DataURL 存储在 chrome.storage.local，避免外部链接或 blob URL 触发页面 CSP 拦截。
   *
   * @param {File} file
   * @param {{ maxBytes?: number, maxDimension?: number }} [options]
   * @returns {Promise<{ dataUrl: string, width: number, height: number, sizeBytes: number, name: string }>}
   */
  async function compressImageToWebP(file, options = {}) {
    if (!(file instanceof Blob)) {
      throw new Error('请选择有效的本地图片文件');
    }
    if (file.type && !file.type.startsWith('image/')) {
      throw new Error('仅支持图片格式（JPG / PNG / WebP / GIF 等）');
    }

    const maxBytes = options.maxBytes || Config.MAX_WALLPAPER_BYTES;
    const initialMaxDim = options.maxDimension || 2560;
    const img = await loadImageFromFile(file);

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('浏览器 Canvas 上下文不可用，无法压缩壁纸');
    }

    // 分级尺寸与质量档位：优先保留高分辨率，若超 1.5MB 再逐步降质和缩放
    const dimensionSteps = [initialMaxDim, 1920, 1600, 1280, 960];
    const qualitySteps = [0.88, 0.8, 0.72, 0.62, 0.52, 0.42];

    let bestResult = null;

    for (const maxDim of dimensionSteps) {
      const longestSide = Math.max(img.naturalWidth, img.naturalHeight);
      const scale = longestSide > maxDim ? maxDim / longestSide : 1;
      const targetWidth = Math.max(1, Math.round(img.naturalWidth * scale));
      const targetHeight = Math.max(1, Math.round(img.naturalHeight * scale));

      canvas.width = targetWidth;
      canvas.height = targetHeight;

      // 填充深灰底避免透明 PNG 压缩后出现黑边伪影，同时保持高质量双线性采样
      ctx.fillStyle = '#1E2028';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

      for (const quality of qualitySteps) {
        const dataUrl = canvas.toDataURL('image/webp', quality);
        if (!dataUrl.startsWith('data:image/webp')) {
          throw new Error('当前浏览器不支持将图片编码为 WebP 格式');
        }

        const sizeBytes = getStringByteLength(dataUrl);
        bestResult = {
          dataUrl,
          width: targetWidth,
          height: targetHeight,
          sizeBytes,
          name: file.name || 'wallpaper.webp'
        };

        if (sizeBytes <= maxBytes) {
          // 释放画布显存
          canvas.width = 0;
          canvas.height = 0;
          return bestResult;
        }
      }
    }

    // 清理画布
    canvas.width = 0;
    canvas.height = 0;

    throw new Error(
      `图片压缩后仍超出 ${Config.formatBytes(maxBytes)} 限制（当前 ${
        bestResult ? Config.formatBytes(bestResult.sizeBytes) : '未知'
      }），请更换分辨率较低的图片`
    );
  }

  GHB.Storage = {
    loadConfig,
    saveConfig,
    patchConfig,
    resetConfig,
    onConfigChange,
    compressImageToWebP
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
