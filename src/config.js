/**
 * Gemini Hakimi Beautifier - 配置定义与校验模块
 * 阶段 1/4：实现 background 与 eyeCare 配置，并为后续阶段预留 inputBox、pet 区块。
 */
(function initGHBConfig(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});

  /** 本地存储键名 */
  const STORAGE_KEY = 'ghb_config_v1';

  /** WebP 壁纸 DataURL 最大体积限制：1.5MB */
  const MAX_WALLPAPER_BYTES = Math.floor(1.5 * 1024 * 1024);

  /** 4 套内置护眼纯色预设 */
  const EYE_CARE_PRESETS = Object.freeze([
    Object.freeze({
      id: 'bean-green',
      name: '豆沙护眼绿',
      hex: '#DCE8DF',
      tone: 'light',
      desc: '低饱和柔和绿意，缓解长时间阅读疲劳'
    }),
    Object.freeze({
      id: 'xuan-paper',
      name: '宣纸暖白',
      hex: '#F3EFE6',
      tone: 'light',
      desc: '温润纸质感，柔化纯白屏幕刺眼眩光'
    }),
    Object.freeze({
      id: 'morandi-gray',
      name: '莫兰迪柔灰',
      hex: '#E8E5DF',
      tone: 'light',
      desc: '中性低对比柔灰，沉静专注不抢眼'
    }),
    Object.freeze({
      id: 'night-charcoal',
      name: '深夜柔炭',
      hex: '#1E2028',
      tone: 'dark',
      desc: '柔和炭黑底色，适合夜间暗光环境'
    })
  ]);

  /** 4 套内置低饱和护眼渐变预设 */
  const EYE_CARE_GRADIENTS = Object.freeze([
    Object.freeze({
      id: 'morning-mint',
      name: '清晨薄荷',
      start: '#DCE8DF',
      end: '#EBF2EE',
      angle: 135,
      tone: 'light',
      desc: '清爽柔绿渐变，自然透气护眼'
    }),
    Object.freeze({
      id: 'mist-starlight',
      name: '柔雾星光',
      start: '#E7E4F5',
      end: '#F4EBF3',
      angle: 135,
      tone: 'light',
      desc: '低饱和淡紫粉雾，柔和梦幻不刺眼'
    }),
    Object.freeze({
      id: 'warm-apricot-paper',
      name: '暖杏宣纸',
      start: '#F4EFE6',
      end: '#E9E2D4',
      angle: 135,
      tone: 'light',
      desc: '温润宣纸暖杏色调，适合长时间阅读'
    }),
    Object.freeze({
      id: 'deep-space-glow',
      name: '深空微光',
      start: '#1C1F2B',
      end: '#272436',
      angle: 135,
      tone: 'dark',
      desc: '静谧深空微紫炭色，适配夜间暗色环境'
    })
  ]);

  /** 悬浮球默认位置（靠右侧偏上，默认避开右下角发送按钮） */
  const DEFAULT_FAB_POSITION = Object.freeze({
    custom: false,
    anchorX: 'right',
    offsetX: 16,
    anchorY: 'bottom',
    offsetY: 110
  });

  /** 4 套侧边栏护眼快捷色块 */
  const SIDEBAR_PRESETS = Object.freeze([
    Object.freeze({
      id: 'sidebar-bean-green',
      name: '豆沙浅绿',
      hex: '#E4EFE7',
      tone: 'light',
      desc: '清新低饱和豆沙浅绿，柔和护眼'
    }),
    Object.freeze({
      id: 'sidebar-xuan-beige',
      name: '宣纸柔米',
      hex: '#F6F2EA',
      tone: 'light',
      desc: '温润宣纸米白色调，减少视觉疲劳'
    }),
    Object.freeze({
      id: 'sidebar-morandi-gray',
      name: '莫兰迪暖灰',
      hex: '#ECE9E4',
      tone: 'light',
      desc: '沉静中性暖灰，低调百搭'
    }),
    Object.freeze({
      id: 'sidebar-night-charcoal',
      name: '深夜柔炭',
      hex: '#181A22',
      tone: 'dark',
      desc: '深邃柔炭底色，契合暗色护眼氛围'
    })
  ]);

  /** 4 种输入框美学边框风格定义 */
  const INPUT_BOX_STYLES = Object.freeze([
    Object.freeze({
      id: 'starlight',
      name: '星光流光',
      desc: '蓝紫→薰衣草→星粉柔和环绕流动，聚焦打字时光效微增强',
      preview: 'linear-gradient(135deg, #7C83FD 0%, #B784F7 52%, #F4A7D6 100%)'
    }),
    Object.freeze({
      id: 'morandi',
      name: '莫兰迪呼吸',
      desc: '低饱和护眼柔雾渐变，缓慢呼吸发光不刺眼',
      preview: 'linear-gradient(135deg, #8FB09E 0%, #9EB2C2 55%, #CFC6B6 100%)'
    }),
    Object.freeze({
      id: 'glass',
      name: '极简毛玻璃',
      desc: '通透轻盈细边与微光高光，克制耐看',
      preview: 'linear-gradient(135deg, rgba(255,255,255,0.75) 0%, rgba(210,224,230,0.45) 100%)'
    }),
    Object.freeze({
      id: 'none',
      name: '原生无特效',
      desc: '保持 Gemini 原生输入框边框与质感',
      preview: 'linear-gradient(135deg, #4b525c 0%, #2f343c 100%)'
    })
  ]);

  /** 各滑块参数范围常量 */
  const LIMITS = Object.freeze({
    blurPx: Object.freeze({ min: 0, max: 24 }),
    overlayOpacity: Object.freeze({ min: 0, max: 85 }),
    contentTransparency: Object.freeze({ min: 0, max: 100 }),
    eyeCareWarmth: Object.freeze({ min: 0, max: 40 }),
    gradientAngle: Object.freeze({ min: 0, max: 360 }),
    sidebarOpacity: Object.freeze({ min: 10, max: 100 }),
    inputBgOpacity: Object.freeze({ min: 30, max: 100 }),
    inputBlurPx: Object.freeze({ min: 0, max: 24 }),
    inputBorderRadius: Object.freeze({ min: 16, max: 36 }),
    inputGlowIntensity: Object.freeze({ min: 0, max: 100 })
  });

  /** 面板模块注册表元信息（阶段 1 护眼与背景 + 阶段 2 输入框美化，预留阶段 3/4 小桌宠） */
  const PANEL_SECTIONS = Object.freeze([
    Object.freeze({
      id: 'background',
      title: '护眼与背景',
      stage: 1,
      enabled: true
    }),
    Object.freeze({
      id: 'inputBox',
      title: '输入框美化',
      stage: 2,
      enabled: true
    }),
    Object.freeze({
      id: 'pet',
      title: '小桌宠',
      stage: 3,
      enabled: false,
      placeholder: '阶段 3/4 扩展预留模块：页面互动桌宠配置'
    })
  ]);

  /** 默认配置（分模块结构） */
  const DEFAULT_CONFIG = Object.freeze({
    version: 1,
    enabled: true,

    /** 区块 1：背景系统 */
    background: Object.freeze({
      /** 背景模式：'native' | 'solid' | 'image' */
      mode: 'native',
      /** 纯色子模式：'pure'（纯纯色） | 'gradient'（渐变色） */
      solidType: 'pure',
      /** 纯纯色模式 Hex 色值 */
      solidColor: '#DCE8DF',
      /** 渐变色模式起始色 Hex */
      gradientStart: '#DCE8DF',
      /** 渐变色模式结束色 Hex */
      gradientEnd: '#EBF2EE',
      /** 渐变角度（0 ~ 360°，默认 135°） */
      gradientAngle: 135,
      /** 本地上传壁纸（经 canvas 压缩后的 WebP DataURL） */
      imageDataUrl: '',
      /** 壁纸元信息（仅用于 UI 展示） */
      imageMeta: Object.freeze({
        name: '',
        width: 0,
        height: 0,
        sizeBytes: 0
      }),
      /** 背景模糊度（0 ~ 24 px） */
      blurPx: 4,
      /** 护眼压暗 / 柔光遮罩强度（0 ~ 85 %） */
      overlayOpacity: 24,
      /** 遮罩风格：'dark'（护眼压暗） | 'soft'（柔光滤雾） */
      overlayTone: 'dark',
      /** 主内容区背景通透度（0 ~ 100 %，越高越透出底层壁纸） */
      contentTransparency: 48
    }),

    /** 悬浮球位置配置（支持自由拖拽并按相对视口边缘持久化） */
    fabPosition: DEFAULT_FAB_POSITION,

    /** 区块 2：独立护眼模式 */
    eyeCare: Object.freeze({
      /** 是否启用顶层低蓝光暖色滤镜（在任意背景模式下均可叠加） */
      enabled: false,
      /** 暖度（0 ~ 40 %，默认 18%） */
      warmth: 18
    }),

    /** 侧边栏外观配置（同时适配收起态与展开态） */
    sidebar: Object.freeze({
      /** 模式：'glass'（半透明毛玻璃，默认） | 'custom'（自定义颜色） | 'native'（原生默认） */
      mode: 'glass',
      /** 自定义颜色 Hex */
      customColor: '#E4EFE7',
      /** 侧边栏不透明度（10 ~ 100 %，默认 68%） */
      opacity: 68
    }),

    /** 区块 3：阶段 2 —— 输入框美学边框与质感 */
    inputBox: Object.freeze({
      /** 边框风格：'none' | 'starlight'（默认） | 'morandi' | 'glass' */
      style: 'starlight',
      /** 输入框背景不透明度（30 ~ 100 %，默认 78%） */
      bgOpacity: 78,
      /** 输入框毛玻璃模糊度（0 ~ 24 px，默认 14px） */
      blurPx: 14,
      /** 输入框圆角弧度（16 ~ 36 px，默认 24px） */
      borderRadius: 24,
      /** 边框发光强度（0 ~ 100 %，默认 55%） */
      glowIntensity: 55
    }),

    /** 区块 4：预留给阶段 3/4 —— 桌宠模块 */
    pet: Object.freeze({})
  });

  /**
   * 简易深拷贝（仅处理 JSON 兼容配置对象）
   * @template T
   * @param {T} obj
   * @returns {T}
   */
  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  /**
   * 数值范围钳制
   * @param {unknown} value
   * @param {number} min
   * @param {number} max
   * @param {number} fallback
   * @returns {number}
   */
  function clampNumber(value, min, max, fallback) {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.min(max, Math.max(min, Math.round(num)));
  }

  /**
   * 规范化 Hex 颜色字符串（支持 #RGB / #RRGGBB）
   * @param {unknown} input
   * @param {string} fallback
   * @returns {string}
   */
  function normalizeHex(input, fallback) {
    if (typeof input !== 'string') return fallback;
    let raw = input.trim().toUpperCase();
    if (!raw.startsWith('#')) raw = '#' + raw;
    if (/^#[0-9A-F]{3}$/.test(raw)) {
      raw = '#' + raw[1] + raw[1] + raw[2] + raw[2] + raw[3] + raw[3];
    }
    return /^#[0-9A-F]{6}$/.test(raw) ? raw : fallback;
  }

  /**
   * 将合法 Hex 颜色解析为 RGB 数组
   * @param {string} hex
   * @param {string} [fallback]
   * @returns {[number, number, number]}
   */
  function hexToRgb(hex, fallback = '#DCE8DF') {
    const valid = normalizeHex(hex, fallback);
    return [
      parseInt(valid.slice(1, 3), 16),
      parseInt(valid.slice(3, 5), 16),
      parseInt(valid.slice(5, 7), 16)
    ];
  }

  /**
   * 计算 Hex 颜色相对亮度（0 ~ 1）
   * @param {string} hex
   * @returns {number}
   */
  function getHexLuminance(hex) {
    const [r, g, b] = hexToRgb(hex);
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }

  /**
   * 判断 Hex 颜色是否为深色（基于相对亮度）
   * @param {string} hex
   * @returns {boolean}
   */
  function isDarkHex(hex) {
    return getHexLuminance(hex) < 0.5;
  }

  /**
   * 合并并校验配置，确保字段完整且数值安全
   * @param {Partial<typeof DEFAULT_CONFIG> | null | undefined} raw
   * @returns {typeof DEFAULT_CONFIG}
   */
  function normalizeConfig(raw) {
    const base = deepClone(DEFAULT_CONFIG);
    if (!raw || typeof raw !== 'object') {
      return base;
    }

    if (typeof raw.enabled === 'boolean') {
      base.enabled = raw.enabled;
    }

    // 规范化 background 区块
    const rawBg = raw.background && typeof raw.background === 'object' ? raw.background : {};
    if (rawBg.mode === 'native' || rawBg.mode === 'solid' || rawBg.mode === 'image') {
      base.background.mode = rawBg.mode;
    }
    base.background.solidType = rawBg.solidType === 'gradient' ? 'gradient' : 'pure';
    base.background.solidColor = normalizeHex(rawBg.solidColor, base.background.solidColor);
    base.background.gradientStart = normalizeHex(rawBg.gradientStart, base.background.gradientStart);
    base.background.gradientEnd = normalizeHex(rawBg.gradientEnd, base.background.gradientEnd);
    base.background.gradientAngle = clampNumber(
      rawBg.gradientAngle,
      LIMITS.gradientAngle.min,
      LIMITS.gradientAngle.max,
      base.background.gradientAngle
    );

    if (typeof rawBg.imageDataUrl === 'string' && rawBg.imageDataUrl.startsWith('data:image/')) {
      base.background.imageDataUrl = rawBg.imageDataUrl;
    } else {
      base.background.imageDataUrl = '';
    }

    if (rawBg.imageMeta && typeof rawBg.imageMeta === 'object') {
      base.background.imageMeta = {
        name: typeof rawBg.imageMeta.name === 'string' ? rawBg.imageMeta.name.slice(0, 120) : '',
        width: clampNumber(rawBg.imageMeta.width, 0, 10000, 0),
        height: clampNumber(rawBg.imageMeta.height, 0, 10000, 0),
        sizeBytes: clampNumber(rawBg.imageMeta.sizeBytes, 0, MAX_WALLPAPER_BYTES * 2, 0)
      };
    }

    base.background.blurPx = clampNumber(
      rawBg.blurPx,
      LIMITS.blurPx.min,
      LIMITS.blurPx.max,
      base.background.blurPx
    );
    base.background.overlayOpacity = clampNumber(
      rawBg.overlayOpacity,
      LIMITS.overlayOpacity.min,
      LIMITS.overlayOpacity.max,
      base.background.overlayOpacity
    );
    base.background.overlayTone = rawBg.overlayTone === 'soft' ? 'soft' : 'dark';
    base.background.contentTransparency = clampNumber(
      rawBg.contentTransparency,
      LIMITS.contentTransparency.min,
      LIMITS.contentTransparency.max,
      base.background.contentTransparency
    );

    // 规范化 eyeCare 区块
    const rawEye = raw.eyeCare && typeof raw.eyeCare === 'object' ? raw.eyeCare : {};
    if (typeof rawEye.enabled === 'boolean') {
      base.eyeCare.enabled = rawEye.enabled;
    }
    base.eyeCare.warmth = clampNumber(
      rawEye.warmth,
      LIMITS.eyeCareWarmth.min,
      LIMITS.eyeCareWarmth.max,
      base.eyeCare.warmth
    );

    // 规范化 sidebar 区块
    const rawSidebar = raw.sidebar && typeof raw.sidebar === 'object' ? raw.sidebar : {};
    if (rawSidebar.mode === 'glass' || rawSidebar.mode === 'custom' || rawSidebar.mode === 'native') {
      base.sidebar.mode = rawSidebar.mode;
    }
    base.sidebar.customColor = normalizeHex(rawSidebar.customColor, base.sidebar.customColor);
    base.sidebar.opacity = clampNumber(
      rawSidebar.opacity,
      LIMITS.sidebarOpacity.min,
      LIMITS.sidebarOpacity.max,
      base.sidebar.opacity
    );

    // 规范化悬浮球位置
    const rawFab = raw.fabPosition && typeof raw.fabPosition === 'object' ? raw.fabPosition : {};
    base.fabPosition = {
      custom: Boolean(rawFab.custom),
      anchorX: rawFab.anchorX === 'left' ? 'left' : 'right',
      offsetX: clampNumber(rawFab.offsetX, 8, 10000, DEFAULT_FAB_POSITION.offsetX),
      anchorY: rawFab.anchorY === 'top' ? 'top' : 'bottom',
      offsetY: clampNumber(rawFab.offsetY, 8, 10000, DEFAULT_FAB_POSITION.offsetY)
    };

    // 规范化 inputBox 区块（阶段 2：输入框美学边框与质感）
    const rawInput = raw.inputBox && typeof raw.inputBox === 'object' ? raw.inputBox : {};
    if (
      rawInput.style === 'none' ||
      rawInput.style === 'starlight' ||
      rawInput.style === 'morandi' ||
      rawInput.style === 'glass'
    ) {
      base.inputBox.style = rawInput.style;
    }
    base.inputBox.bgOpacity = clampNumber(
      rawInput.bgOpacity,
      LIMITS.inputBgOpacity.min,
      LIMITS.inputBgOpacity.max,
      base.inputBox.bgOpacity
    );
    base.inputBox.blurPx = clampNumber(
      rawInput.blurPx,
      LIMITS.inputBlurPx.min,
      LIMITS.inputBlurPx.max,
      base.inputBox.blurPx
    );
    base.inputBox.borderRadius = clampNumber(
      rawInput.borderRadius,
      LIMITS.inputBorderRadius.min,
      LIMITS.inputBorderRadius.max,
      base.inputBox.borderRadius
    );
    base.inputBox.glowIntensity = clampNumber(
      rawInput.glowIntensity,
      LIMITS.inputGlowIntensity.min,
      LIMITS.inputGlowIntensity.max,
      base.inputBox.glowIntensity
    );

    // 透传阶段 3/4 预留区块（保持未来阶段兼容）
    if (raw.pet && typeof raw.pet === 'object') {
      base.pet = deepClone(raw.pet);
    }

    return base;
  }

  /**
   * 格式化字节大小为人类可读文本
   * @param {number} bytes
   * @returns {string}
   */
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  GHB.Config = {
    STORAGE_KEY,
    MAX_WALLPAPER_BYTES,
    EYE_CARE_PRESETS,
    EYE_CARE_GRADIENTS,
    SIDEBAR_PRESETS,
    INPUT_BOX_STYLES,
    DEFAULT_FAB_POSITION,
    LIMITS,
    PANEL_SECTIONS,
    DEFAULT_CONFIG,
    deepClone,
    clampNumber,
    normalizeHex,
    hexToRgb,
    getHexLuminance,
    isDarkHex,
    normalizeConfig,
    formatBytes
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
