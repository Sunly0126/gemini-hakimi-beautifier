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

  const QUOTA_MESSAGE =
    '本地存储空间不足（Chrome 10MB 上限），请删除部分壁纸或自定义角色后再试';
  const QUOTA_HEADROOM_RATIO = 0.98;
  const EARLY_BOOT_STORAGE_KEY =
    (typeof global.__GHB_EARLY_BOOT_KEY__ === 'string' && global.__GHB_EARLY_BOOT_KEY__) ||
    'ghb_early_boot_v1';

  /**
   * 仅在 gemini.google.com 域下安全写入 document_start 首屏轻量同步镜像（绝不含壁纸大图）
   * @param {object} snapshot
   */
  function writeEarlyBootSnapshot(snapshot) {
    try {
      if (!global.location || global.location.hostname !== 'gemini.google.com') {
        return;
      }
      if (!global.localStorage) return;
      if (!snapshot || typeof snapshot !== 'object') {
        global.localStorage.removeItem(EARLY_BOOT_STORAGE_KEY);
        return;
      }
      global.localStorage.setItem(EARLY_BOOT_STORAGE_KEY, JSON.stringify(snapshot));
    } catch (_err) {
      // 隐私模式或禁用站点存储时静默降级为纯 chrome.storage.local 启动
    }
  }

  /**
   * 清除 gemini.google.com 域下的首屏同步镜像
   */
  function clearEarlyBootSnapshot() {
    try {
      if (!global.location || global.location.hostname !== 'gemini.google.com') {
        return;
      }
      if (!global.localStorage) return;
      global.localStorage.removeItem(EARLY_BOOT_STORAGE_KEY);
    } catch (_err) {
      // 忽略异常
    }
  }

  /**
   * 纯内存将图片 DataURL 转换为 Blob（不经过 fetch，彻底规避页面 connect-src CSP 限制）
   * @param {string} dataUrl
   * @returns {Blob | null}
   */
  function dataUrlToBlob(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
      return null;
    }
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx <= 0) return null;

    const header = dataUrl.slice(5, commaIdx);
    const payload = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/^([^;]+)/);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/webp';
    const isBase64 = /;base64/i.test(header);

    try {
      if (isBase64) {
        const binary = global.atob(payload);
        const len = binary.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i += 1) {
          bytes[i] = binary.charCodeAt(i);
        }
        return new Blob([bytes], { type: mimeType });
      }
      return new Blob([decodeURIComponent(payload)], { type: mimeType });
    } catch (_err) {
      return null;
    }
  }

  /**
   * 判断错误是否为 chrome.storage 配额不足
   * @param {unknown} err
   */
  function isQuotaError(err) {
    const text = String((err && (err.message || err.name)) || err || '');
    return /QUOTA_BYTES|QuotaExceeded|quota/i.test(text);
  }

  /**
   * 将底层存储异常转换为可读中文错误
   * @param {unknown} err
   */
  function toReadableStorageError(err) {
    if (isQuotaError(err)) {
      const e = new Error(QUOTA_MESSAGE);
      e.code = 'GHB_QUOTA';
      return e;
    }
    const e = new Error(`本地存储写入失败：${(err && err.message) || '未知错误'}`);
    e.code = 'GHB_STORAGE_WRITE';
    return e;
  }

  /**
   * 统一安全写入：同时捕获同步异常、Promise 拒绝与 chrome.runtime.lastError，配额不足时给出中文提示
   * @param {Record<string, unknown>} payload
   * @returns {Promise<void>}
   */
  function safeStorageSet(payload) {
    return new Promise((resolve, reject) => {
      let area;
      try {
        area = getStorageArea();
      } catch (err) {
        reject(toReadableStorageError(err));
        return;
      }
      try {
        area.set(payload, () => {
          const lastErr = chrome.runtime && chrome.runtime.lastError;
          if (lastErr) {
            reject(toReadableStorageError(lastErr));
            return;
          }
          resolve();
        });
      } catch (err) {
        reject(toReadableStorageError(err));
      }
    });
  }

  /**
   * 估算待写入值序列化后的字节数（UTF-8，含键名）
   * @param {string} key
   * @param {unknown} value
   */
  function estimateEntryBytes(key, value) {
    let json = '';
    try {
      json = JSON.stringify(value) || '';
    } catch (_err) {
      return 0;
    }
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(key + json).length;
    }
    return key.length + json.length;
  }

  function getBytesInUse(keys) {
    return new Promise((resolve) => {
      try {
        const area = getStorageArea();
        if (typeof area.getBytesInUse !== 'function') {
          resolve(null);
          return;
        }
        area.getBytesInUse(keys, (bytes) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(typeof bytes === 'number' ? bytes : null);
        });
      } catch (_err) {
        resolve(null);
      }
    });
  }

  /**
   * 写入前配额预检：当前总占用 - 该键已占用 + 新值估算 > 上限时提前抛出中文提示
   * @param {string} key
   * @param {unknown} value
   */
  async function assertQuotaAllows(key, value) {
    const total = await getBytesInUse(null);
    if (total === null) return; // 环境不支持预检时交给 safeStorageSet 兜底
    const existing = (await getBytesInUse(key)) || 0;
    const area = getStorageArea();
    const quota = (area && area.QUOTA_BYTES) || 10485760;
    const projected = total - existing + estimateEntryBytes(key, value);
    if (projected > quota * QUOTA_HEADROOM_RATIO) {
      const e = new Error(QUOTA_MESSAGE);
      e.code = 'GHB_QUOTA';
      throw e;
    }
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
    await safeStorageSet({ [Config.CONFIG_STORAGE_KEY]: light });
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
    await assertQuotaAllows(Config.WALLPAPER_STORAGE_KEY, payload);
    await safeStorageSet({ [Config.WALLPAPER_STORAGE_KEY]: payload });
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
   * 规范化单个自定义宠物记录（支持 codex_sprite 与 custom_media）
   * @param {unknown} raw
   */
  function normalizeCustomPetRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : '';
    if (!id || id === Config.BUILTIN_PET_ID) return null;

    const source =
      raw.source === 'codex_sprite' || raw.source === 'custom_media' ? raw.source : '';
    if (!source) return null;

    const name =
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim().slice(0, 24)
        : source === 'codex_sprite'
          ? '精灵桌宠'
          : '自定义桌宠';

    const thumb =
      typeof raw.thumbnailDataUrl === 'string' && raw.thumbnailDataUrl.startsWith('data:image/')
        ? raw.thumbnailDataUrl
        : '';

    const base = {
      id,
      name,
      source,
      createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now(),
      pixelated:
        typeof raw.pixelated === 'boolean' ? raw.pixelated : source === 'codex_sprite',
      thumbnailDataUrl: thumb
    };

    if (source === 'codex_sprite') {
      const sp = raw.sprite && typeof raw.sprite === 'object' ? raw.sprite : null;
      if (!sp || typeof sp.dataUrl !== 'string' || !sp.dataUrl.startsWith('data:image/')) {
        return null;
      }
      const cols = Config.clampNumber(sp.cols, 1, 24, 8);
      const rows = Config.clampNumber(sp.rows, 1, 24, 9);
      const rowFrameCounts = Array.isArray(sp.rowFrameCounts)
        ? sp.rowFrameCounts.slice(0, rows).map((n) => Config.clampNumber(n, 0, cols, cols))
        : [];
      base.sprite = {
        dataUrl: sp.dataUrl,
        width: Config.clampNumber(sp.width, 1, 16384, 1536),
        height: Config.clampNumber(sp.height, 1, 16384, 1872),
        cols,
        rows,
        version: sp.version === 'v2' ? 'v2' : sp.version === 'custom' ? 'custom' : 'v1',
        rowFrameCounts,
        sizeBytes: Config.clampNumber(sp.sizeBytes, 0, 20 * 1024 * 1024, sp.dataUrl.length)
      };
      return base;
    }

    const md = raw.media && typeof raw.media === 'object' ? raw.media : null;
    if (!md || typeof md.mainDataUrl !== 'string' || !md.mainDataUrl.startsWith('data:image/')) {
      return null;
    }
    base.media = {
      mainDataUrl: md.mainDataUrl,
      thinkingDataUrl:
        typeof md.thinkingDataUrl === 'string' && md.thinkingDataUrl.startsWith('data:image/')
          ? md.thinkingDataUrl
          : '',
      clickDataUrl:
        typeof md.clickDataUrl === 'string' && md.clickDataUrl.startsWith('data:image/')
          ? md.clickDataUrl
          : '',
      width: Config.clampNumber(md.width, 1, 8192, 256),
      height: Config.clampNumber(md.height, 1, 8192, 256),
      mimeType: typeof md.mimeType === 'string' ? md.mimeType.slice(0, 40) : 'image/png',
      sizeBytes: Config.clampNumber(md.sizeBytes, 0, 10 * 1024 * 1024, md.mainDataUrl.length)
    };
    return base;
  }

  /**
   * 规范化独立自定义宠物存储载荷（ghb_custom_pets）
   * @param {unknown} raw
   */
  function normalizeCustomPetsPayload(raw) {
    const rawList =
      raw && typeof raw === 'object' && Array.isArray(raw.pets)
        ? raw.pets
        : Array.isArray(raw)
          ? raw
          : [];
    const seen = new Set();
    const pets = [];
    const maxCount = Config.PET_MAX_CUSTOM_COUNT || 12;

    for (let i = 0; i < rawList.length && pets.length < maxCount; i += 1) {
      const normalized = normalizeCustomPetRecord(rawList[i]);
      if (normalized && !seen.has(normalized.id)) {
        seen.add(normalized.id);
        pets.push(normalized);
      }
    }
    return { version: 1, pets };
  }

  /**
   * 按需异步读取所有自定义桌宠（仅访问 ghb_custom_pets，绝不混入 ghb_config 或 ghb_wallpaper）
   * @returns {Promise<Array<ReturnType<typeof normalizeCustomPetRecord>>>}
   */
  async function loadCustomPets() {
    const area = getStorageArea();
    const res = await area.get(Config.CUSTOM_PETS_STORAGE_KEY);
    return normalizeCustomPetsPayload(res ? res[Config.CUSTOM_PETS_STORAGE_KEY] : null).pets;
  }

  /**
   * 读取 ghb_custom_pets 原始条目数组（不做校验过滤，用于写回时保留未知/异常条目）
   * @returns {Promise<any[]>}
   */
  async function loadRawCustomPets() {
    const area = getStorageArea();
    const res = await area.get(Config.CUSTOM_PETS_STORAGE_KEY);
    const raw = res ? res[Config.CUSTOM_PETS_STORAGE_KEY] : null;
    if (raw && typeof raw === 'object' && Array.isArray(raw.pets)) return raw.pets.slice();
    if (Array.isArray(raw)) return raw.slice();
    return [];
  }

  function findRawPetIndex(rawList, petId) {
    return rawList.findIndex(
      (item) =>
        item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim().slice(0, 64) === petId
    );
  }

  /**
   * 带配额预检的自定义宠物整库写回
   * @param {any[]} rawList
   */
  async function writeRawCustomPets(rawList) {
    const value = { version: 1, pets: rawList };
    await assertQuotaAllows(Config.CUSTOM_PETS_STORAGE_KEY, value);
    await safeStorageSet({ [Config.CUSTOM_PETS_STORAGE_KEY]: value });
  }

  /**
   * 新增或覆盖保存单个自定义桌宠到 ghb_custom_pets
   * @param {object} petRecord
   */
  async function saveCustomPet(petRecord) {
    const normalized = normalizeCustomPetRecord(petRecord);
    if (!normalized) {
      throw new Error('自定义宠物数据无效，请重新选择图片');
    }

    const rawList = await loadRawCustomPets();
    const validCount = normalizeCustomPetsPayload({ pets: rawList }).pets.length;
    const idx = findRawPetIndex(rawList, normalized.id);
    const maxCount = Config.PET_MAX_CUSTOM_COUNT || 12;

    let nextRaw;
    if (idx >= 0) {
      nextRaw = rawList.slice();
      nextRaw[idx] = normalized;
    } else {
      if (validCount >= maxCount) {
        throw new Error(`最多保存 ${maxCount} 个自定义角色，请先删除不需要的角色后再导入`);
      }
      nextRaw = [...rawList, normalized];
    }

    await writeRawCustomPets(nextRaw);
    return normalizeCustomPetsPayload({ pets: nextRaw }).pets;
  }

  /**
   * 局部更新单个自定义角色的元信息（如像素锐化开关、名称或手动调整行列后的网格数据）
   * @param {string} petId
   * @param {(item: any) => any} mutator
   */
  async function updateCustomPet(petId, mutator) {
    const rawList = await loadRawCustomPets();
    const idx = findRawPetIndex(rawList, petId);
    if (idx < 0) return normalizeCustomPetsPayload({ pets: rawList }).pets;

    const currentValid = normalizeCustomPetRecord(rawList[idx]);
    if (!currentValid) {
      throw new Error('该自定义角色数据已损坏，无法修改，请删除后重新导入');
    }
    const draft = JSON.parse(JSON.stringify(currentValid));
    const updated = normalizeCustomPetRecord(mutator(draft) || draft);
    if (!updated) {
      throw new Error('自定义角色更新后的数据无效，已取消修改');
    }

    const nextRaw = rawList.slice();
    nextRaw[idx] = updated;
    await writeRawCustomPets(nextRaw);
    return normalizeCustomPetsPayload({ pets: nextRaw }).pets;
  }

  /**
   * 删除单个自定义桌宠
   * @param {string} petId
   */
  async function deleteCustomPet(petId) {
    const rawList = await loadRawCustomPets();
    const nextRaw = rawList.filter(
      (item) => !(item && typeof item === 'object' && typeof item.id === 'string' && item.id.trim().slice(0, 64) === petId)
    );
    await safeStorageSet({
      [Config.CUSTOM_PETS_STORAGE_KEY]: { version: 1, pets: nextRaw }
    });
    return normalizeCustomPetsPayload({ pets: nextRaw }).pets;
  }

  /**
   * 监听独立自定义宠物列表（ghb_custom_pets）变更，实现多标签页同步
   * @param {(pets: Array<any>) => void} listener
   */
  function onCustomPetsChange(listener) {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) {
      return () => {};
    }
    const handler = (changes, areaName) => {
      if (areaName !== 'local') return;
      if (!changes[Config.CUSTOM_PETS_STORAGE_KEY]) return;
      const payload = normalizeCustomPetsPayload(changes[Config.CUSTOM_PETS_STORAGE_KEY].newValue);
      listener(payload.pets);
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
    EARLY_BOOT_STORAGE_KEY,
    safeStorageSet,
    isQuotaError,
    writeEarlyBootSnapshot,
    clearEarlyBootSnapshot,
    dataUrlToBlob,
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
    loadCustomPets,
    saveCustomPet,
    updateCustomPet,
    deleteCustomPet,
    onCustomPetsChange,
    compressImageToWebP
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
