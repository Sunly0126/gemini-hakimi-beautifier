/**
 * Gemini Hakimi Beautifier - 本地存储拆分与壁纸 WebP 压缩模块
 *
 * 性能优化设计：
 * 1. 存储拆分：将轻量配置（颜色、开关、滑块）与大体积壁纸数据拆为两个独立 storage key：
 *    - `ghb_config`（毫秒级读取，用于首屏零闪烁应用护眼色、侧边栏与边框）
 *    - `ghb_wallpaper`（仅在需要展示壁纸时按需异步读取，滑动滑块或切换开关绝不触碰壁纸 I/O）
 * 2. 自动兼容迁移：若检测到旧键 `ghb_config_v1`，自动无损拆分迁移至新双键结构并清理旧键。
 * 3. 壁纸压缩优化：等比缩放长边 <= 1920px，默认 WebP 质量 0.82，单图智能控制在 350KB 左右，兼顾清晰度与解码性能。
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
   * 规范化独立壁纸存储结构
   * @param {unknown} raw
   * @returns {{ dataUrl: string, meta: { name: string, width: number, height: number, sizeBytes: number } }}
   */
  function normalizeWallpaperPayload(raw) {
    const empty = {
      dataUrl: '',
      meta: { name: '', width: 0, height: 0, sizeBytes: 0 }
    };
    if (!raw || typeof raw !== 'object') return empty;

    const dataUrl =
      typeof raw.dataUrl === 'string' && raw.dataUrl.startsWith('data:image/')
        ? raw.dataUrl
        : '';
    if (!dataUrl) return empty;

    const rawMeta = raw.meta && typeof raw.meta === 'object' ? raw.meta : {};
    return {
      dataUrl,
      meta: {
        name: typeof rawMeta.name === 'string' ? rawMeta.name.slice(0, 120) : '',
        width: Config.clampNumber(rawMeta.width, 0, 10000, 0),
        height: Config.clampNumber(rawMeta.height, 0, 10000, 0),
        sizeBytes: Config.clampNumber(rawMeta.sizeBytes, 0, 10 * 1024 * 1024, 0)
      }
    };
  }

  /**
   * 毫秒级读取轻量配置（仅读取 ghb_config，不含壁纸 DataURL）。
   * 若新键尚不存在且存在旧版合并键 ghb_config_v1，则自动完成一次无损拆分迁移。
   * @returns {Promise<ReturnType<typeof Config.normalizeConfig>>}
   */
  async function loadLightConfig() {
    const area = getStorageArea();
    const res = await area.get(Config.CONFIG_STORAGE_KEY);
    if (res && res[Config.CONFIG_STORAGE_KEY]) {
      return Config.stripWallpaperData(res[Config.CONFIG_STORAGE_KEY]);
    }

    // 仅在首次升级且新键缺失时检查旧版 ghb_config_v1，避免日常启动读取大体积数据
    const legacyRes = await area.get(Config.LEGACY_STORAGE_KEY);
    const legacyRaw = legacyRes ? legacyRes[Config.LEGACY_STORAGE_KEY] : null;
    if (legacyRaw && typeof legacyRaw === 'object') {
      const fullNormalized = Config.normalizeConfig(legacyRaw);
      const legacyDataUrl = fullNormalized.background.imageDataUrl;
      const legacyMeta = fullNormalized.background.imageMeta;
      const lightConfig = Config.stripWallpaperData(fullNormalized);

      const writes = { [Config.CONFIG_STORAGE_KEY]: lightConfig };
      if (legacyDataUrl) {
        writes[Config.WALLPAPER_STORAGE_KEY] = normalizeWallpaperPayload({
          dataUrl: legacyDataUrl,
          meta: legacyMeta
        });
      }

      try {
        await area.set(writes);
        await area.remove(Config.LEGACY_STORAGE_KEY);
      } catch (err) {
        console.warn('[GHB Storage] 旧版配置拆分迁移写入失败:', err);
      }
      return lightConfig;
    }

    return Config.stripWallpaperData(Config.DEFAULT_CONFIG);
  }

  /**
   * 仅保存轻量配置到 ghb_config（自动剥离 imageDataUrl，零壁纸 I/O）
   * @param {object} nextConfig
   * @returns {Promise<ReturnType<typeof Config.normalizeConfig>>}
   */
  async function saveLightConfig(nextConfig) {
    const area = getStorageArea();
    const light = Config.stripWallpaperData(nextConfig);
    await area.set({ [Config.CONFIG_STORAGE_KEY]: light });
    return light;
  }

  /**
   * 按需异步读取独立存储的壁纸数据（ghb_wallpaper）
   * @returns {Promise<{ dataUrl: string, meta: { name: string, width: number, height: number, sizeBytes: number } }>}
   */
  async function loadWallpaper() {
    const area = getStorageArea();
    const res = await area.get(Config.WALLPAPER_STORAGE_KEY);
    return normalizeWallpaperPayload(res ? res[Config.WALLPAPER_STORAGE_KEY] : null);
  }

  /**
   * 保存压缩后的壁纸到独立 key（ghb_wallpaper）
   * @param {string} dataUrl
   * @param {{ name?: string, width?: number, height?: number, sizeBytes?: number }} [meta]
   */
  async function saveWallpaper(dataUrl, meta = {}) {
    const area = getStorageArea();
    const payload = normalizeWallpaperPayload({ dataUrl, meta });
    if (!payload.dataUrl) {
      await area.remove(Config.WALLPAPER_STORAGE_KEY);
      return payload;
    }
    await area.set({ [Config.WALLPAPER_STORAGE_KEY]: payload });
    return payload;
  }

  /**
   * 清除独立壁纸存储（ghb_wallpaper）
   */
  async function clearWallpaper() {
    const area = getStorageArea();
    await area.remove(Config.WALLPAPER_STORAGE_KEY);
  }

  /**
   * 兼容读取入口：默认仅读轻量配置；若显式传入 { includeWallpaper: true } 则顺带加载壁纸
   * @param {{ includeWallpaper?: boolean }} [options]
   * @returns {Promise<ReturnType<typeof Config.normalizeConfig>>}
   */
  async function loadConfig(options = {}) {
    const light = await loadLightConfig();
    if (options.includeWallpaper && light.background.hasWallpaper) {
      const wp = await loadWallpaper();
      if (wp.dataUrl) {
        light.background.imageDataUrl = wp.dataUrl;
        light.background.imageMeta = wp.meta;
        light.background.hasWallpaper = true;
      } else {
        light.background.hasWallpaper = false;
      }
    }
    return light;
  }

  /**
   * 兼容保存入口：默认仅写轻量 ghb_config；仅当显式指定 syncWallpaper 时才操作 ghb_wallpaper
   * @param {object} nextConfig
   * @param {{ syncWallpaper?: boolean }} [options]
   * @returns {Promise<ReturnType<typeof Config.normalizeConfig>>}
   */
  async function saveConfig(nextConfig, options = {}) {
    const normalized = Config.normalizeConfig(nextConfig);
    const light = await saveLightConfig(normalized);

    if (options.syncWallpaper) {
      if (normalized.background.imageDataUrl) {
        await saveWallpaper(normalized.background.imageDataUrl, normalized.background.imageMeta);
      } else {
        await clearWallpaper();
      }
    }

    return light;
  }

  /**
   * 局部合并更新轻量配置（供 Popup 等快捷开关调用，绝不触碰大体积壁纸数据）
   * @param {object} partial
   * @returns {Promise<ReturnType<typeof Config.normalizeConfig>>}
   */
  async function patchConfig(partial) {
    const current = await loadLightConfig();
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
      sidebar: {
        ...current.sidebar,
        ...(partial && partial.sidebar ? partial.sidebar : {})
      },
      inputBox: {
        ...current.inputBox,
        ...(partial && partial.inputBox ? partial.inputBox : {})
      },
      effects: {
        ...current.effects,
        ...(partial && partial.effects ? partial.effects : {})
      },
      pet: {
        ...current.pet,
        ...(partial && partial.pet ? partial.pet : {})
      }
    };
    const syncWallpaper = Boolean(
      partial && partial.background && Object.prototype.hasOwnProperty.call(partial.background, 'imageDataUrl')
    );
    return saveConfig(merged, { syncWallpaper });
  }

  /**
   * 重置全部配置为默认值（同时清空独立存储的自定义壁纸）
   * @returns {Promise<ReturnType<typeof Config.normalizeConfig>>}
   */
  async function resetConfig() {
    const fresh = Config.stripWallpaperData(Config.DEFAULT_CONFIG);
    await clearWallpaper();
    return saveLightConfig(fresh);
  }

  /**
   * 监听轻量配置（ghb_config）变更，用于 Popup 与多标签页实时同步
   * @param {(config: ReturnType<typeof Config.normalizeConfig>) => void} listener
   * @returns {() => void} 取消监听函数
   */
  function onConfigChange(listener) {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) {
      return () => {};
    }

    const handler = (changes, areaName) => {
      if (areaName !== 'local') return;
      if (!changes[Config.CONFIG_STORAGE_KEY]) return;
      const normalized = Config.stripWallpaperData(changes[Config.CONFIG_STORAGE_KEY].newValue);
      listener(normalized);
    };

    chrome.storage.onChanged.addListener(handler);
    return () => {
      chrome.storage.onChanged.removeListener(handler);
    };
  }

  /**
   * 监听独立壁纸（ghb_wallpaper）变更，用于多标签页同步更换或清除壁纸
   * @param {(wallpaper: ReturnType<typeof normalizeWallpaperPayload>) => void} listener
   * @returns {() => void} 取消监听函数
   */
  function onWallpaperChange(listener) {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) {
      return () => {};
    }

    const handler = (changes, areaName) => {
      if (areaName !== 'local') return;
      if (!changes[Config.WALLPAPER_STORAGE_KEY]) return;
      const payload = normalizeWallpaperPayload(changes[Config.WALLPAPER_STORAGE_KEY].newValue);
      listener(payload);
    };

    chrome.storage.onChanged.addListener(handler);
    return () => {
      chrome.storage.onChanged.removeListener(handler);
    };
  }

  /**
   * 估算 DataURL 字节长度（纯 ASCII 字符串 length 即字节数，无需构造 Blob 拷贝大字符串）
   * @param {string} str
   * @returns {number}
   */
  function getStringByteLength(str) {
    return typeof str === 'string' ? str.length : 0;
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
   * 通过前端 <canvas> 将本地壁纸等比压缩为轻量高清 WebP DataURL：
   * - 长边不超过 1920px
   * - 默认 WebP 质量 0.82
   * - 目标体积控制在约 350KB（极大降低内存占用与解码耗时，同时保留高清观感）
   *
   * @param {File} file
   * @param {{ targetBytes?: number, maxBytes?: number, maxDimension?: number, quality?: number }} [options]
   * @returns {Promise<{ dataUrl: string, width: number, height: number, sizeBytes: number, name: string }>}
   */
  async function compressImageToWebP(file, options = {}) {
    if (!(file instanceof Blob)) {
      throw new Error('请选择有效的本地图片文件');
    }
    if (file.type && !file.type.startsWith('image/')) {
      throw new Error('仅支持图片格式（JPG / PNG / WebP / GIF 等）');
    }

    const targetBytes = options.targetBytes || Config.TARGET_WALLPAPER_BYTES;
    const maxBytes = options.maxBytes || Config.MAX_WALLPAPER_BYTES;
    const maxDimension = Math.min(
      options.maxDimension || Config.WALLPAPER_MAX_DIMENSION,
      Config.WALLPAPER_MAX_DIMENSION
    );
    const baseQuality = options.quality || Config.WALLPAPER_DEFAULT_QUALITY;
    const img = await loadImageFromFile(file);

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('浏览器 Canvas 上下文不可用，无法压缩壁纸');
    }

    // 首档使用长边 <= 1920px 与 WebP 0.82；若高复杂度图超出 350KB 目标，再平滑微调质量/尺寸
    const dimensionSteps = [maxDimension, 1600, 1440, 1280, 1080].filter(
      (dim, idx, arr) => dim <= maxDimension && arr.indexOf(dim) === idx
    );
    const qualitySteps = [baseQuality, 0.76, 0.7, 0.64, 0.56, 0.48].filter(
      (q, idx, arr) => q <= baseQuality && arr.indexOf(q) === idx
    );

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
          canvas.width = 0;
          canvas.height = 0;
          throw new Error('当前浏览器不支持将图片编码为 WebP 格式');
        }

        const sizeBytes = getStringByteLength(dataUrl);
        const candidate = {
          dataUrl,
          width: targetWidth,
          height: targetHeight,
          sizeBytes,
          name: file.name || 'wallpaper.webp'
        };

        if (!bestResult || sizeBytes < bestResult.sizeBytes) {
          bestResult = candidate;
        }

        // 命中 350KB 左右目标体积，立即返回
        if (sizeBytes <= targetBytes) {
          canvas.width = 0;
          canvas.height = 0;
          return candidate;
        }
      }
    }

    // 清理画布显存
    canvas.width = 0;
    canvas.height = 0;

    if (bestResult && bestResult.sizeBytes <= maxBytes) {
      return bestResult;
    }

    throw new Error(
      `图片压缩后仍超出 ${Config.formatBytes(maxBytes)} 上限（当前 ${
        bestResult ? Config.formatBytes(bestResult.sizeBytes) : '未知'
      }），请更换纹理较简或分辨率更低的图片`
    );
  }

  GHB.Storage = {
    loadLightConfig,
    saveLightConfig,
    loadWallpaper,
    saveWallpaper,
    clearWallpaper,
    loadConfig,
    saveConfig,
    patchConfig,
    resetConfig,
    onConfigChange,
    onWallpaperChange,
    compressImageToWebP
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
