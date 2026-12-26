/**
 * Gemini Hakimi Beautifier - 多源自定义宠物解析与渲染引擎（阶段 4）
 *
 * 职责：
 * 1. 解析 awesome-codex-pet / codexpet.top 精灵图标准：
 *    - 自动识别 v1（1536×1872，8×9，单帧 192×208）与 v2（1536×2288，8×11）及任意等比缩放图集；
 *    - 支持附带 pet.json 自动读取角色名与元信息；
 *    - 自动逐行扫描透明度，检测每行真实有效帧数，跳过末尾空白透明帧，杜绝动画闪空。
 * 2. 解析用户本地透明 PNG / WebP / GIF：
 *    - 原样保留 GIF 动图帧（绝不用 Canvas 压扁），限制合理大小并生成轻量缩略图；
 *    - 支持主图 + 可选思考图 / 点击开心图。
 * 3. 运行时渲染器（PetSpriteRenderer）：
 *    - codex_sprite：单透明 <canvas> 精确切帧 + playbackRate 帧率联动 + 9 行状态映射 + 像素锐化开关；
 *    - custom_media：<img> 原图/动图呈现 + 三态切换 + 轻量 CSS 呼吸/思考/开心动效；
 *    - 页面隐藏或切回内置 WebM 时彻底停止 rAF，零后台开销。
 */
(function initGHBPetSpriteRenderer(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});
  const Config = GHB.Config;

  /** codex-pet v1 / v2 标准网格常量 */
  const CODEX_V1_WIDTH = 1536;
  const CODEX_V1_HEIGHT = 1872;
  const CODEX_V2_WIDTH = 1536;
  const CODEX_V2_HEIGHT = 2288;
  const CODEX_V1_RATIO = CODEX_V1_WIDTH / CODEX_V1_HEIGHT; // ~0.8205
  const CODEX_V2_RATIO = CODEX_V2_WIDTH / CODEX_V2_HEIGHT; // ~0.6713

  /** 9 行动作默认期望帧数（若某行检测到更少或更多有效帧，优先使用真实有效帧数） */
  const CODEX_DEFAULT_ROW_FRAMES = Object.freeze([
    6, // row 0: idle
    6, // row 1: walk / move
    6, // row 2: secondary / look
    4, // row 3: waving (点击摸头)
    5, // row 4: jumping (回答完成 / 点击摸头)
    4, // row 5: special / drag
    6, // row 6: waiting (打字等待)
    6, // row 7: running (思考轮播 A)
    6  // row 8: review (思考轮播 B)
  ]);

  /** 精灵图基础帧率（乘以 playbackRate 后得到实际 fps） */
  const SPRITE_BASE_FPS = 8;
  /** 静态/GIF 自定义图点击开心态持续时长（ms） */
  const MEDIA_CLICK_DURATION_MS = 1400;
  /** 静态/GIF 自定义图回答完成庆祝态持续时长（ms） */
  const MEDIA_DELIVERED_DURATION_MS = 1800;

  /** 精灵图若单文件过大（如未压缩 4MB PNG），自动转为高清透明 WebP 保护 local storage */
  const SPRITE_AUTO_WEBP_THRESHOLD_BYTES = 1.6 * 1024 * 1024;
  const THUMB_SIZE_PX = 96;

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

  /**
   * 去掉文件扩展名，得到默认角色名
   * @param {string} filename
   * @param {string} [fallback]
   */
  function stripExtension(filename, fallback = '自定义桌宠') {
    if (typeof filename !== 'string' || !filename.trim()) return fallback;
    const base = filename.trim().replace(/\.[^.]+$/, '').trim();
    if (!base || /^spritesheet$/i.test(base)) return fallback;
    return base.slice(0, 24);
  }

  /**
   * 读取 Blob / File 为原始 DataURL（原样保留 GIF 动图帧）
   * @param {Blob} file
   * @returns {Promise<string>}
   */
  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string' && reader.result.startsWith('data:')) {
          resolve(reader.result);
        } else {
          reject(new Error('文件读取失败，请重试'));
        }
      };
      reader.onerror = () => reject(new Error('文件读取异常，请确认文件未损坏'));
      reader.readAsDataURL(file);
    });
  }

  /**
   * 将 DataURL 或 Blob 解码为 HTMLImageElement
   * @param {string | Blob} srcOrBlob
   * @returns {Promise<HTMLImageElement>}
   */
  function decodeImage(srcOrBlob) {
    return new Promise((resolve, reject) => {
      let objectUrl = '';
      const img = new Image();
      img.decoding = 'async';

      const cleanup = () => {
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
          objectUrl = '';
        }
      };

      img.onload = () => {
        cleanup();
        if (!img.naturalWidth || !img.naturalHeight) {
          reject(new Error('无法识别图片尺寸，请换一张图片重试'));
          return;
        }
        resolve(img);
      };

      img.onerror = () => {
        cleanup();
        reject(new Error('图片解码失败，请确认格式为 PNG / WebP / GIF'));
      };

      if (srcOrBlob instanceof Blob) {
        objectUrl = URL.createObjectURL(srcOrBlob);
        img.src = objectUrl;
      } else {
        img.src = String(srcOrBlob || '');
      }
    });
  }

  /**
   * 根据图片尺寸与宽高比自动识别 codex-pet 网格规格（支持 v1 8×9、v2 8×11 及等比缩放）
   * @param {number} width
   * @param {number} height
   * @param {{ cols?: number, rows?: number }} [override]
   * @returns {{ cols: number, rows: number, version: 'v1' | 'v2' | 'custom', frameWidth: number, frameHeight: number, label: string }}
   */
  function detectCodexGrid(width, height, override = {}) {
    const manualCols = Number(override.cols);
    const manualRows = Number(override.rows);
    if (
      Number.isInteger(manualCols) &&
      manualCols >= 1 &&
      manualCols <= 24 &&
      Number.isInteger(manualRows) &&
      manualRows >= 1 &&
      manualRows <= 24
    ) {
      const version =
        manualCols === 8 && manualRows === 9
          ? 'v1'
          : manualCols === 8 && manualRows === 11
            ? 'v2'
            : 'custom';
      return {
        cols: manualCols,
        rows: manualRows,
        version,
        frameWidth: Math.max(1, Math.round(width / manualCols)),
        frameHeight: Math.max(1, Math.round(height / manualRows)),
        label:
          version === 'v1'
            ? 'v1 标准 (8×9)'
            : version === 'v2'
              ? 'v2 标准 (8×11)'
              : `自定义 (${manualCols}×${manualRows})`
      };
    }

    // 精确尺寸命中
    if (width === CODEX_V1_WIDTH && height === CODEX_V1_HEIGHT) {
      return {
        cols: 8,
        rows: 9,
        version: 'v1',
        frameWidth: 192,
        frameHeight: 208,
        label: 'v1 标准 (8×9 · 192×208)'
      };
    }
    if (width === CODEX_V2_WIDTH && height === CODEX_V2_HEIGHT) {
      return {
        cols: 8,
        rows: 11,
        version: 'v2',
        frameWidth: 192,
        frameHeight: 208,
        label: 'v2 标准 (8×11 · 192×208)'
      };
    }

    const ratio = width / Math.max(1, height);
    if (Math.abs(ratio - CODEX_V1_RATIO) <= 0.045) {
      return {
        cols: 8,
        rows: 9,
        version: 'v1',
        frameWidth: Math.max(1, Math.round(width / 8)),
        frameHeight: Math.max(1, Math.round(height / 9)),
        label: `v1 等比 (8×9 · ${Math.round(width / 8)}×${Math.round(height / 9)})`
      };
    }
    if (Math.abs(ratio - CODEX_V2_RATIO) <= 0.045) {
      return {
        cols: 8,
        rows: 11,
        version: 'v2',
        frameWidth: Math.max(1, Math.round(width / 8)),
        frameHeight: Math.max(1, Math.round(height / 11)),
        label: `v2 等比 (8×11 · ${Math.round(width / 8)}×${Math.round(height / 11)})`
      };
    }

    // 兜底推断：假设 8 列且单帧接近 192:208 比例
    const guessedRows = clamp(Math.round((height / Math.max(1, width / 8)) * (192 / 208)), 1, 16);
    return {
      cols: 8,
      rows: guessedRows,
      version: guessedRows === 9 ? 'v1' : guessedRows === 11 ? 'v2' : 'custom',
      frameWidth: Math.max(1, Math.round(width / 8)),
      frameHeight: Math.max(1, Math.round(height / guessedRows)),
      label: `自动推断 (8×${guessedRows})`
    };
  }

  /**
   * 极速离屏扫描精灵图每一行的有效帧数（自动跳过末尾全透明空白帧，防止动画闪空）
   * @param {HTMLImageElement} img
   * @param {number} cols
   * @param {number} rows
   * @returns {number[]} 每行真实有效帧数（长度 = rows）
   */
  function detectRowFrameCounts(img, cols, rows) {
    const safeCols = clamp(Math.round(cols) || 8, 1, 24);
    const safeRows = clamp(Math.round(rows) || 9, 1, 24);
    const fallback = Array.from({ length: safeRows }, (_, r) =>
      Math.min(safeCols, CODEX_DEFAULT_ROW_FRAMES[r] || safeCols)
    );

    try {
      // 将单帧缩放到最多 32×32 做 alpha 检测，毫秒级完成且极省内存
      const sampleCellW = Math.max(8, Math.min(32, Math.floor(img.naturalWidth / safeCols)));
      const sampleCellH = Math.max(8, Math.min(32, Math.floor(img.naturalHeight / safeRows)));
      const canvas = document.createElement('canvas');
      canvas.width = sampleCellW * safeCols;
      canvas.height = sampleCellH * safeRows;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return fallback;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      const counts = [];
      for (let r = 0; r < safeRows; r += 1) {
        let lastNonEmptyCol = -1;
        for (let c = 0; c < safeCols; c += 1) {
          const data = ctx.getImageData(
            c * sampleCellW,
            r * sampleCellH,
            sampleCellW,
            sampleCellH
          ).data;
          let opaquePixels = 0;
          for (let p = 3; p < data.length; p += 4) {
            if (data[p] > 14) {
              opaquePixels += 1;
              if (opaquePixels >= 3) break;
            }
          }
          if (opaquePixels >= 3) {
            lastNonEmptyCol = c;
          }
        }
        counts.push(lastNonEmptyCol + 1);
      }

      canvas.width = 0;
      canvas.height = 0;
      return counts;
    } catch (_err) {
      return fallback;
    }
  }

  /**
   * 裁剪首帧或整图生成 96×96 轻量透明缩略图 DataURL（供“我的宠物栏”极速展示）
   * @param {HTMLImageElement} img
   * @param {{ sx?: number, sy?: number, sw?: number, sh?: number, pixelated?: boolean }} [crop]
   * @returns {string}
   */
  function buildThumbnailDataUrl(img, crop = {}) {
    try {
      const sx = Number.isFinite(crop.sx) ? crop.sx : 0;
      const sy = Number.isFinite(crop.sy) ? crop.sy : 0;
      const sw = Number.isFinite(crop.sw) && crop.sw > 0 ? crop.sw : img.naturalWidth;
      const sh = Number.isFinite(crop.sh) && crop.sh > 0 ? crop.sh : img.naturalHeight;

      const scale = Math.min(THUMB_SIZE_PX / sw, THUMB_SIZE_PX / sh);
      const dw = Math.max(1, Math.round(sw * scale));
      const dh = Math.max(1, Math.round(sh * scale));

      const canvas = document.createElement('canvas');
      canvas.width = THUMB_SIZE_PX;
      canvas.height = THUMB_SIZE_PX;
      const ctx = canvas.getContext('2d', { alpha: true });
      if (!ctx) return '';

      ctx.clearRect(0, 0, THUMB_SIZE_PX, THUMB_SIZE_PX);
      ctx.imageSmoothingEnabled = !crop.pixelated;
      if (!crop.pixelated) {
        ctx.imageSmoothingQuality = 'high';
      }
      const dx = Math.floor((THUMB_SIZE_PX - dw) / 2);
      const dy = Math.floor((THUMB_SIZE_PX - dh) / 2);
      ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);

      let thumb = canvas.toDataURL('image/webp', 0.88);
      if (!thumb.startsWith('data:image/webp')) {
        thumb = canvas.toDataURL('image/png');
      }
      canvas.width = 0;
      canvas.height = 0;
      return thumb;
    } catch (_err) {
      return '';
    }
  }

  /**
   * 若上传的精灵图为超大 PNG，按需无损尺寸转为高质量透明 WebP，保护 chrome.storage.local 配额
   * @param {HTMLImageElement} img
   * @param {File} file
   * @returns {Promise<{ dataUrl: string, sizeBytes: number }>}
   */
  async function encodeSpritesheetSafely(img, file) {
    const rawDataUrl = await readFileAsDataUrl(file);
    const isAlreadyWebp = file.type === 'image/webp' || rawDataUrl.startsWith('data:image/webp');
    if (isAlreadyWebp || rawDataUrl.length <= SPRITE_AUTO_WEBP_THRESHOLD_BYTES) {
      return { dataUrl: rawDataUrl, sizeBytes: rawDataUrl.length };
    }

    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d', { alpha: true });
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        const webpUrl = canvas.toDataURL('image/webp', 0.92);
        canvas.width = 0;
        canvas.height = 0;
        if (webpUrl.startsWith('data:image/webp') && webpUrl.length < rawDataUrl.length) {
          return { dataUrl: webpUrl, sizeBytes: webpUrl.length };
        }
      }
    } catch (_err) {
      // 转换失败则保留原图
    }
    return { dataUrl: rawDataUrl, sizeBytes: rawDataUrl.length };
  }

  /**
   * 解析可选的 pet.json 文件，提取角色名称及可选网格配置
   * @param {File} file
   * @returns {Promise<{ name: string, cols?: number, rows?: number, pixelated?: boolean }>}
   */
  async function parsePetJsonFile(file) {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('pet.json 格式无效');
    }
    const rawName =
      parsed.displayName ||
      parsed.name ||
      parsed.title ||
      (parsed.meta && parsed.meta.name) ||
      '';
    const result = {
      name: typeof rawName === 'string' ? rawName.trim().slice(0, 24) : ''
    };
    const cols = Number(parsed.cols || parsed.columns || (parsed.grid && parsed.grid.cols));
    const rows = Number(parsed.rows || (parsed.grid && parsed.grid.rows));
    if (Number.isInteger(cols) && cols >= 1 && cols <= 24) result.cols = cols;
    if (Number.isInteger(rows) && rows >= 1 && rows <= 24) result.rows = rows;
    if (typeof parsed.pixelated === 'boolean') result.pixelated = parsed.pixelated;
    return result;
  }

  /**
   * 解析用户上传的 awesome-codex-pet / codexpet.top 精灵图
   * @param {File} file
   * @param {{ cols?: number, rows?: number, pixelated?: boolean }} [options]
   */
  async function parseCodexSpritesheet(file, options = {}) {
    if (!(file instanceof Blob)) {
      throw new Error('请选择精灵图文件（spritesheet.webp 或 .png）');
    }
    if (file.type && !file.type.startsWith('image/')) {
      throw new Error('仅支持图片格式（推荐 spritesheet.webp 或透明 PNG）');
    }
    const maxSpriteBytes = (Config && Config.PET_MAX_SPRITE_BYTES) || 6 * 1024 * 1024;
    if (file.size > maxSpriteBytes) {
      throw new Error(
        `精灵图文件过大（${Config.formatBytes(file.size)}），请控制在 ${Config.formatBytes(maxSpriteBytes)} 以内`
      );
    }

    const img = await decodeImage(file);
    const grid = detectCodexGrid(img.naturalWidth, img.naturalHeight, options);
    const rowFrameCounts = detectRowFrameCounts(img, grid.cols, grid.rows);
    const pixelated = typeof options.pixelated === 'boolean' ? options.pixelated : true;

    const encoded = await encodeSpritesheetSafely(img, file);
    const thumb = buildThumbnailDataUrl(img, {
      sx: 0,
      sy: 0,
      sw: img.naturalWidth / grid.cols,
      sh: img.naturalHeight / grid.rows,
      pixelated
    });

    return {
      suggestedName: stripExtension(file.name, '精灵桌宠'),
      thumbnailDataUrl: thumb,
      grid,
      sprite: {
        dataUrl: encoded.dataUrl,
        width: img.naturalWidth,
        height: img.naturalHeight,
        cols: grid.cols,
        rows: grid.rows,
        version: grid.version,
        rowFrameCounts,
        sizeBytes: encoded.sizeBytes
      }
    };
  }

  /**
   * 对已有精灵图 DataURL 重新按手动行列计算有效帧与缩略图（用于网格微调兜底）
   * @param {string} dataUrl
   * @param {number} cols
   * @param {number} rows
   * @param {boolean} pixelated
   */
  async function recomputeSpritesheetGrid(dataUrl, cols, rows, pixelated) {
    const img = await decodeImage(dataUrl);
    const grid = detectCodexGrid(img.naturalWidth, img.naturalHeight, { cols, rows });
    const rowFrameCounts = detectRowFrameCounts(img, grid.cols, grid.rows);
    const thumbnailDataUrl = buildThumbnailDataUrl(img, {
      sx: 0,
      sy: 0,
      sw: img.naturalWidth / grid.cols,
      sh: img.naturalHeight / grid.rows,
      pixelated: Boolean(pixelated)
    });
    return {
      grid,
      rowFrameCounts,
      thumbnailDataUrl
    };
  }

  /**
   * 解析用户上传的本地透明 PNG / WebP / GIF（保留 GIF 动图原始帧，限制 <= 3MB）
   * @param {File} file
   * @param {{ pixelated?: boolean, generateThumb?: boolean }} [options]
   */
  async function parseCustomMediaFile(file, options = {}) {
    if (!(file instanceof Blob)) {
      throw new Error('请选择有效的本地图片或 GIF 文件');
    }
    if (file.type && !file.type.startsWith('image/')) {
      throw new Error('仅支持 PNG / WebP / GIF 等图片格式');
    }
    const maxBytes = (Config && Config.PET_MAX_MEDIA_BYTES) || 3 * 1024 * 1024;
    if (file.size > maxBytes) {
      throw new Error(
        `图片体积过大（${Config.formatBytes(file.size)}），为保障流畅度请控制在 ${Config.formatBytes(maxBytes)} 以内`
      );
    }

    const [img, dataUrl] = await Promise.all([decodeImage(file), readFileAsDataUrl(file)]);
    const pixelated = Boolean(options.pixelated);
    const thumbnailDataUrl =
      options.generateThumb === false
        ? ''
        : buildThumbnailDataUrl(img, {
            sx: 0,
            sy: 0,
            sw: img.naturalWidth,
            sh: img.naturalHeight,
            pixelated
          });

    return {
      suggestedName: stripExtension(file.name, '自定义桌宠'),
      dataUrl,
      thumbnailDataUrl,
      width: img.naturalWidth,
      height: img.naturalHeight,
      mimeType: file.type || (dataUrl.startsWith('data:image/gif') ? 'image/gif' : 'image/png'),
      sizeBytes: file.size || dataUrl.length
    };
  }

  /**
   * 多源自定义宠物运行时渲染器（同时支持 codex_sprite 精灵图与 custom_media 图片/GIF）
   */
  class PetSpriteRenderer {
    constructor() {
      this._containerEl = null;
      this._canvasEl = null;
      this._ctx = null;
      this._imgEl = null;

      this._pet = null;
      this._spriteImg = null;
      this._spriteLoaded = false;
      this._loadToken = 0;

      // 动画运行态
      this._mode = 'idle'; // 'idle' | 'typing' | 'thinking' | 'delivered' | 'click' | 'drag' | 'ambient'
      this._playbackRate = 1.3;
      this._paused = false;

      // 精灵图行与帧进度
      this._currentRow = 0;
      this._currentFrame = 0;
      this._loopRemaining = Infinity;
      this._onOneShotComplete = null;
      this._clickAltToggle = false;
      this._thinkPhase = 0; // 0 -> row 7 running, 1 -> row 8 review
      this._thinkLoopCounter = 0;

      this._rafId = null;
      this._lastFrameTime = 0;
      this._mediaOneShotTimer = null;
      this._boundTick = (ts) => this._tick(ts);
    }

    /**
     * 挂载自定义渲染层到 PetEngine 的 bounceLayer 容器内
     * @param {HTMLElement} parentEl
     */
    mount(parentEl) {
      if (this._containerEl && this._containerEl.parentNode === parentEl) {
        return;
      }
      this.unmount();

      const container = document.createElement('div');
      container.className = 'ghb-pet-custom-layer';

      const canvas = document.createElement('canvas');
      canvas.className = 'ghb-pet-sprite-canvas';
      canvas.setAttribute('aria-hidden', 'true');

      const img = document.createElement('img');
      img.className = 'ghb-pet-media-img';
      img.alt = '';
      img.draggable = false;

      container.appendChild(canvas);
      container.appendChild(img);
      parentEl.appendChild(container);

      this._containerEl = container;
      this._canvasEl = canvas;
      this._ctx = canvas.getContext('2d', { alpha: true });
      this._imgEl = img;
    }

    /**
     * 停止全部动画并卸载 DOM 节点
     */
    unmount() {
      this.stop();
      this._loadToken += 1;
      if (this._containerEl && this._containerEl.parentNode) {
        this._containerEl.parentNode.removeChild(this._containerEl);
      }
      this._containerEl = null;
      this._canvasEl = null;
      this._ctx = null;
      this._imgEl = null;
      this._spriteImg = null;
      this._spriteLoaded = false;
      this._pet = null;
    }

    /**
     * 加载并切换自定义角色（codex_sprite 或 custom_media）
     * @param {object | null} petRecord
     * @param {number} playbackRate
     */
    setPet(petRecord, playbackRate) {
      this._playbackRate = clamp(Number(playbackRate) || 1.3, 0.8, 2.0);
      const prevId = this._pet ? this._pet.id : '';
      const prevDataUrl =
        this._pet && this._pet.sprite ? this._pet.sprite.dataUrl : '';
      const prevCols = this._pet && this._pet.sprite ? this._pet.sprite.cols : 0;
      const prevRows = this._pet && this._pet.sprite ? this._pet.sprite.rows : 0;
      const prevPixelated = this._pet ? Boolean(this._pet.pixelated) : false;

      this._pet = petRecord || null;
      if (!this._containerEl || !this._pet) {
        this.stop();
        if (this._containerEl) {
          this._containerEl.classList.remove('ghb-pet-custom-active');
        }
        return;
      }

      this._containerEl.classList.add('ghb-pet-custom-active');
      this._containerEl.setAttribute('data-ghb-custom-source', this._pet.source);
      this._containerEl.classList.toggle('ghb-pet-pixelated', Boolean(this._pet.pixelated));

      if (this._pet.source === 'codex_sprite' && this._pet.sprite && this._pet.sprite.dataUrl) {
        this._canvasEl.style.display = 'block';
        this._imgEl.style.display = 'none';
        this._imgEl.removeAttribute('src');

        const sameSheet =
          prevId === this._pet.id &&
          prevDataUrl === this._pet.sprite.dataUrl &&
          this._spriteLoaded &&
          this._spriteImg;

        if (sameSheet) {
          if (prevCols !== this._pet.sprite.cols || prevRows !== this._pet.sprite.rows || prevPixelated !== Boolean(this._pet.pixelated)) {
            this._resizeCanvasToFrame();
            this._drawCurrentFrame();
          }
          if (!this._paused && this._rafId === null) {
            this._startLoop();
          }
          return;
        }

        const token = ++this._loadToken;
        this._spriteLoaded = false;
        this._spriteImg = null;
        this._stopLoop();

        decodeImage(this._pet.sprite.dataUrl)
          .then((img) => {
            if (token !== this._loadToken || !this._pet || this._pet.source !== 'codex_sprite') {
              return;
            }
            this._spriteImg = img;
            this._spriteLoaded = true;
            this._resizeCanvasToFrame();
            this._applySpriteState(this._mode, this._onOneShotComplete);
            if (!this._paused) {
              this._startLoop();
            }
          })
          .catch((err) => {
            console.warn('[GHB PetSpriteRenderer] 精灵图解码失败:', err);
          });
        return;
      }

      // custom_media（PNG / WebP / GIF）
      this._stopLoop();
      this._spriteImg = null;
      this._spriteLoaded = false;
      this._canvasEl.style.display = 'none';
      this._imgEl.style.display = 'block';
      this._applyMediaState(this._mode, this._onOneShotComplete);
    }

    /**
     * 获取当前自定义角色建议的舞台宽高比（单帧宽高比或原图宽高比）
     * @returns {number}
     */
    getAspectRatio() {
      if (!this._pet) return 1;
      if (this._pet.source === 'codex_sprite' && this._pet.sprite) {
        const cols = Math.max(1, Number(this._pet.sprite.cols) || 8);
        const rows = Math.max(1, Number(this._pet.sprite.rows) || 9);
        const fw = (Number(this._pet.sprite.width) || 1536) / cols;
        const fh = (Number(this._pet.sprite.height) || 1872) / rows;
        return clamp(fw / Math.max(1, fh), 0.55, 1.8);
      }
      if (this._pet.source === 'custom_media' && this._pet.media) {
        const w = Number(this._pet.media.width) || 1;
        const h = Number(this._pet.media.height) || 1;
        return clamp(w / Math.max(1, h), 0.55, 1.8);
      }
      return 1;
    }

    /**
     * 更新动作播放倍速（0.8 ~ 2.0）
     * @param {number} rate
     */
    setPlaybackRate(rate) {
      this._playbackRate = clamp(Number(rate) || 1.3, 0.8, 2.0);
    }

    /**
     * 切换当前动画状态（由 PetEngine 统一调度）
     * @param {'idle' | 'typing' | 'thinking' | 'delivered' | 'click' | 'drag' | 'ambient'} mode
     * @param {() => void} [onComplete]
     */
    setState(mode, onComplete) {
      this._mode = mode || 'idle';
      this._onOneShotComplete = typeof onComplete === 'function' ? onComplete : null;

      if (this._containerEl) {
        this._containerEl.setAttribute('data-ghb-custom-state', this._mode);
      }

      if (!this._pet) return;

      if (this._pet.source === 'codex_sprite') {
        this._applySpriteState(this._mode, this._onOneShotComplete);
      } else if (this._pet.source === 'custom_media') {
        this._applyMediaState(this._mode, this._onOneShotComplete);
      }
    }

    /**
     * 暂停渲染循环（页面切后台或隐藏时零开销）
     */
    pause() {
      this._paused = true;
      this._stopLoop();
      clearTimeout(this._mediaOneShotTimer);
      this._mediaOneShotTimer = null;
    }

    /**
     * 恢复渲染循环
     */
    resume() {
      this._paused = false;
      if (!this._pet) return;
      if (this._pet.source === 'codex_sprite' && this._spriteLoaded) {
        this._startLoop();
      }
    }

    /**
     * 停止全部定时器并隐藏自定义层（切换回默认 Gemini 娘时调用）
     */
    stop() {
      this._paused = false;
      this._stopLoop();
      clearTimeout(this._mediaOneShotTimer);
      this._mediaOneShotTimer = null;
      this._onOneShotComplete = null;
      if (this._containerEl) {
        this._containerEl.classList.remove('ghb-pet-custom-active');
      }
    }

    /**
     * 查询某行真实有效帧数（自动跳过透明空帧，越界或空行返回 0）
     * @param {number} rowIndex
     */
    _getValidFrameCount(rowIndex) {
      if (!this._pet || !this._pet.sprite) return 0;
      const rows = Math.max(1, Number(this._pet.sprite.rows) || 9);
      const cols = Math.max(1, Number(this._pet.sprite.cols) || 8);
      if (rowIndex < 0 || rowIndex >= rows) return 0;

      const detected = Array.isArray(this._pet.sprite.rowFrameCounts)
        ? Number(this._pet.sprite.rowFrameCounts[rowIndex])
        : NaN;
      if (Number.isFinite(detected) && detected >= 0) {
        return Math.min(cols, Math.round(detected));
      }
      return Math.min(cols, CODEX_DEFAULT_ROW_FRAMES[rowIndex] || cols);
    }

    /**
     * 按优先级选取第一个非空有效行（全空时回退第 0 行）
     * @param {number[]} candidates
     */
    _pickFirstValidRow(candidates) {
      for (let i = 0; i < candidates.length; i += 1) {
        if (this._getValidFrameCount(candidates[i]) > 0) {
          return candidates[i];
        }
      }
      return 0;
    }

    /**
     * codex_sprite 9 行动作映射状态机
     */
    _applySpriteState(mode, onComplete) {
      this._onOneShotComplete = typeof onComplete === 'function' ? onComplete : null;

      if (mode === 'typing') {
        // 第 6 行 waiting，若为空回退第 0 行 idle
        this._currentRow = this._pickFirstValidRow([6, 0]);
        this._currentFrame = 0;
        this._loopRemaining = Infinity;
      } else if (mode === 'thinking') {
        // 第 7 行 running 与第 8 行 review 柔和轮播
        this._thinkPhase = 0;
        this._thinkLoopCounter = 0;
        this._currentRow = this._pickFirstValidRow([7, 8, 6, 0]);
        this._currentFrame = 0;
        this._loopRemaining = Infinity;
      } else if (mode === 'delivered') {
        // 第 4 行 jumping 播放 2 遍后回落 idle
        this._currentRow = this._pickFirstValidRow([4, 3, 0]);
        this._currentFrame = 0;
        this._loopRemaining = 2;
      } else if (mode === 'click') {
        // 第 3 行 waving 与第 4 行 jumping 交替触发
        this._clickAltToggle = !this._clickAltToggle;
        const pref = this._clickAltToggle ? [3, 4, 0] : [4, 3, 0];
        this._currentRow = this._pickFirstValidRow(pref);
        this._currentFrame = 0;
        this._loopRemaining = 2;
      } else if (mode === 'drag') {
        this._currentRow = this._pickFirstValidRow([5, 4, 0]);
        this._currentFrame = 0;
        this._loopRemaining = Infinity;
      } else if (mode === 'ambient') {
        const pool = [1, 2, 3].filter((r) => this._getValidFrameCount(r) > 0);
        this._currentRow = pool.length > 0 ? pool[Math.floor(Math.random() * pool.length)] : 0;
        this._currentFrame = 0;
        this._loopRemaining = 2;
      } else {
        // idle：第 0 行循环
        this._currentRow = 0;
        this._currentFrame = 0;
        this._loopRemaining = Infinity;
      }

      if (this._spriteLoaded) {
        this._drawCurrentFrame();
        if (!this._paused && this._rafId === null) {
          this._startLoop();
        }
      }
    }

    /**
     * custom_media（PNG / WebP / GIF）三态切换与轻动效
     */
    _applyMediaState(mode, onComplete) {
      clearTimeout(this._mediaOneShotTimer);
      this._mediaOneShotTimer = null;

      const media = this._pet && this._pet.media;
      if (!media || !this._imgEl) return;

      let targetSrc = media.mainDataUrl || '';
      if (mode === 'thinking' && media.thinkingDataUrl) {
        targetSrc = media.thinkingDataUrl;
      } else if ((mode === 'click' || mode === 'delivered') && media.clickDataUrl) {
        targetSrc = media.clickDataUrl;
      }

      if (targetSrc && this._imgEl.src !== targetSrc) {
        this._imgEl.src = targetSrc;
      }

      if ((mode === 'click' || mode === 'delivered') && typeof onComplete === 'function') {
        const duration =
          mode === 'delivered' ? MEDIA_DELIVERED_DURATION_MS : MEDIA_CLICK_DURATION_MS;
        this._mediaOneShotTimer = setTimeout(() => {
          this._mediaOneShotTimer = null;
          onComplete();
        }, Math.round(duration / Math.max(0.8, this._playbackRate * 0.8)));
      }
    }

    /**
     * 按精灵图单帧尺寸同步 Canvas 内部分辨率
     */
    _resizeCanvasToFrame() {
      if (!this._canvasEl || !this._spriteImg || !this._pet || !this._pet.sprite) return;
      const cols = Math.max(1, Number(this._pet.sprite.cols) || 8);
      const rows = Math.max(1, Number(this._pet.sprite.rows) || 9);
      const fw = Math.max(1, Math.round(this._spriteImg.naturalWidth / cols));
      const fh = Math.max(1, Math.round(this._spriteImg.naturalHeight / rows));
      this._canvasEl.width = fw;
      this._canvasEl.height = fh;
    }

    /**
     * 绘制当前帧到透明 <canvas>
     */
    _drawCurrentFrame() {
      if (!this._ctx || !this._canvasEl || !this._spriteImg || !this._pet || !this._pet.sprite) {
        return;
      }
      const cols = Math.max(1, Number(this._pet.sprite.cols) || 8);
      const rows = Math.max(1, Number(this._pet.sprite.rows) || 9);
      const cellW = this._spriteImg.naturalWidth / cols;
      const cellH = this._spriteImg.naturalHeight / rows;

      const validCount = Math.max(1, this._getValidFrameCount(this._currentRow));
      const frameCol = this._currentFrame % validCount;

      this._ctx.clearRect(0, 0, this._canvasEl.width, this._canvasEl.height);
      this._ctx.imageSmoothingEnabled = !this._pet.pixelated;
      if (!this._pet.pixelated) {
        this._ctx.imageSmoothingQuality = 'high';
      }
      this._ctx.drawImage(
        this._spriteImg,
        frameCol * cellW,
        this._currentRow * cellH,
        cellW,
        cellH,
        0,
        0,
        this._canvasEl.width,
        this._canvasEl.height
      );
    }

    _startLoop() {
      if (this._rafId !== null || this._paused) return;
      this._lastFrameTime = performance.now();
      this._rafId = requestAnimationFrame(this._boundTick);
    }

    _stopLoop() {
      if (this._rafId !== null) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
    }

    _tick(now) {
      this._rafId = null;
      if (this._paused || !this._pet || this._pet.source !== 'codex_sprite' || !this._spriteLoaded) {
        return;
      }

      const intervalMs = 1000 / (SPRITE_BASE_FPS * this._playbackRate);
      if (now - this._lastFrameTime >= intervalMs) {
        this._lastFrameTime = now;
        this._advanceFrame();
        this._drawCurrentFrame();
      }

      this._rafId = requestAnimationFrame(this._boundTick);
    }

    /**
     * 推进一步精灵图帧索引（处理单次播完回调与 thinking 双行柔和轮播）
     */
    _advanceFrame() {
      const validCount = Math.max(1, this._getValidFrameCount(this._currentRow));
      const nextFrame = this._currentFrame + 1;

      if (nextFrame < validCount) {
        this._currentFrame = nextFrame;
        return;
      }

      // 完成当前行的一轮播放
      this._currentFrame = 0;

      // 单次互动 / 回答完成 / 休闲动作计数递减
      if (Number.isFinite(this._loopRemaining)) {
        this._loopRemaining -= 1;
        if (this._loopRemaining <= 0) {
          this._loopRemaining = Infinity;
          const cb = this._onOneShotComplete;
          this._onOneShotComplete = null;
          if (typeof cb === 'function') {
            cb();
            return;
          }
        }
      }

      // thinking 状态：第 7 行 running（2 遍）与第 8 行 review（2 遍）柔和轮播
      if (this._mode === 'thinking') {
        const hasRow7 = this._getValidFrameCount(7) > 0;
        const hasRow8 = this._getValidFrameCount(8) > 0;
        if (hasRow7 && hasRow8) {
          this._thinkLoopCounter += 1;
          if (this._thinkLoopCounter >= 2) {
            this._thinkLoopCounter = 0;
            this._thinkPhase = 1 - this._thinkPhase;
            this._currentRow = this._thinkPhase === 0 ? 7 : 8;
          }
        }
      }
    }
  }

  GHB.PetSpriteRenderer = PetSpriteRenderer;
  GHB.PetAssetParser = {
    detectCodexGrid,
    detectRowFrameCounts,
    parsePetJsonFile,
    parseCodexSpritesheet,
    recomputeSpritesheetGrid,
    parseCustomMediaFile,
    buildThumbnailDataUrl
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
