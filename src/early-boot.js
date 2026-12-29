/**
 * Gemini Hakimi Beautifier - 首屏抢先注入脚本（document_start 极轻量同步启动）
 *
 * 职责：
 * 1. 在浏览器首帧绘制前，先按标准聊天路由白名单/非聊天黑名单快速过滤，非聊天页直接退让不上色。
 * 2. 通过 try/catch 安全同步读取 gemini.google.com 域下 localStorage 的轻量视觉快照（ghb_early_boot_v1），
 *    在首帧渲染前即刻将主题类名、data-ghb-* 属性、关键 CSS 变量及持久化固定层挂载至 document.documentElement，
 *    彻底消除冷启动原生白底/黑底闪烁。
 * 3. 完整配置校验、壁纸内存 Blob URL 加载及交互引擎由 document_end 阶段的主脚本无缝接管。
 */
(function initGHBEarlyBoot(global) {
  'use strict';

  const EARLY_BOOT_STORAGE_KEY = 'ghb_early_boot_v1';
  const BG_LAYER_ID = 'ghb-bg-layer';
  const EYECARE_LAYER_ID = 'ghb-eyecare-layer';

  // 供后续 document_end 主脚本复用，避免键名不一致
  global.__GHB_EARLY_BOOT_KEY__ = EARLY_BOOT_STORAGE_KEY;

  if (global.__GHB_EARLY_BOOT_RAN__) {
    return;
  }
  global.__GHB_EARLY_BOOT_RAN__ = true;

  const root = document.documentElement;
  if (!root) return;

  /** 非聊天专页路由黑名单（与 dom-locator.js 保持严格一致） */
  const NON_CHAT_ROUTE_RE =
    /^\/(?:app\/)?(?:mystuff|my-stuff|library|gallery|image-gallery|style-gallery|images|media|styles|creations|gems|saved-info|memories|personalization|extensions|apps|workspace|scheduled|public-links|sharing|settings|updates|faq|privacy|about|advanced|upgrade|pricing|download)(?:\/|$)/i;

  /** Gem 管理/编辑子页路由黑名单（区别于 /gem/<gemId> 标准对话页） */
  const NON_CHAT_GEM_SUBROUTE_RE =
    /^\/gem\/(?:view|create|edit|new|manage|gallery|explore)(?:\/|$)/i;

  /** 标准聊天路由白名单（首页 /、新对话 /app、历史对话 /app/<id>、Gem 对话 /gem/<id>、分享 /share/<id>） */
  const CHAT_ROUTE_ALLOW_RE = /^\/(?:$|app(?:\/|$)|gem\/|share\/)/i;

  /** 允许在 document_start 阶段挂载到 <html> 的安全类名白名单 */
  const ALLOWED_CLASSES = {
    'ghb-bg-active': true,
    'ghb-bg-mode-solid': true,
    'ghb-bg-mode-image': true,
    'ghb-bg-mode-floating': true,
    'ghb-bg-cards': true,
    'ghb-card-has-blur': true,
    'ghb-bg-has-blur': true,
    'ghb-sidebar-active': true,
    'ghb-sidebar-mode-solid': true,
    'ghb-eyecare-active': true,
    'ghb-soft-code': true,
    'ghb-input-active': true,
    'ghb-input-style-starlight': true,
    'ghb-input-style-morandi': true,
    'ghb-input-style-frost': true,
    'ghb-input-style-glass': true
  };

  /** 允许在 document_start 阶段写入 <html> 的安全属性白名单 */
  const ALLOWED_ATTRS = {
    'data-ghb-bg-tone': true,
    'data-ghb-card-tone': true,
    'data-ghb-card-border': true,
    'data-ghb-sidebar-tone': true,
    'data-ghb-mobile-header-tone': true
  };

  /**
   * 规范化 Gemini 子路径（剥离 /u/0、/u/1 多账号前缀与尾部斜杠）
   */
  function normalizeSubPath() {
    let path = '/';
    try {
      path = String((global.location && global.location.pathname) || '/');
    } catch (_err) {
      path = '/';
    }
    path = path.replace(/^\/u\/\d+(?=\/|$)/i, '') || '/';
    if (path.length > 1 && path.endsWith('/')) {
      path = path.slice(0, -1);
    }
    return path || '/';
  }

  /**
   * 仅基于 URL 判断当前页是否为标准聊天路由
   * @returns {'chat' | 'non-chat'}
   */
  function detectInitialPageMode() {
    const subPath = normalizeSubPath();
    if (NON_CHAT_ROUTE_RE.test(subPath) || NON_CHAT_GEM_SUBROUTE_RE.test(subPath)) {
      return 'non-chat';
    }
    if (!CHAT_ROUTE_ALLOW_RE.test(subPath)) {
      return 'non-chat';
    }
    return 'chat';
  }

  /**
   * 安全读取 localStorage 中的轻量首屏快照
   */
  function readEarlySnapshot() {
    try {
      if (!global.localStorage) return null;
      const raw = global.localStorage.getItem(EARLY_BOOT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || parsed.v !== 1) {
        return null;
      }
      return parsed;
    } catch (_err) {
      return null;
    }
  }

  /**
   * 确保底层全局背景容器与顶层护眼遮罩已挂载在 document.documentElement 下（供 ThemeEngine 直接复用）
   */
  function ensurePersistentLayers() {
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
    }

    let eyeCareLayer = document.getElementById(EYECARE_LAYER_ID);
    if (!eyeCareLayer) {
      eyeCareLayer = document.createElement('div');
      eyeCareLayer.id = EYECARE_LAYER_ID;
      eyeCareLayer.setAttribute('aria-hidden', 'true');
      root.appendChild(eyeCareLayer);
    }
  }

  // 1. 路由预判：明确非聊天子页直接标记 non-chat 并立即退让，绝不抢先上色污染画廊/设置页
  const initialMode = detectInitialPageMode();
  if (initialMode === 'non-chat') {
    root.setAttribute('data-ghb-page-mode', 'non-chat');
    return;
  }

  // 2. 读取轻量同步缓存；无缓存或总开关已关闭时零操作返回
  const snapshot = readEarlySnapshot();
  if (!snapshot || snapshot.enabled !== true) {
    return;
  }

  // 3. 同步标记标准聊天页与明暗主题基准
  root.setAttribute('data-ghb-page-mode', 'chat');

  let pageTheme = snapshot.pageTheme === 'dark' || snapshot.pageTheme === 'light'
    ? snapshot.pageTheme
    : '';
  if (!pageTheme) {
    try {
      pageTheme =
        global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches
          ? 'dark'
          : 'light';
    } catch (_err) {
      pageTheme = 'light';
    }
  }
  root.setAttribute('data-ghb-page-theme', pageTheme);

  // 4. 同步写入 data-ghb-* 语义属性
  if (snapshot.attrs && typeof snapshot.attrs === 'object') {
    const attrKeys = Object.keys(snapshot.attrs);
    for (let i = 0; i < attrKeys.length; i += 1) {
      const k = attrKeys[i];
      const v = snapshot.attrs[k];
      if (ALLOWED_ATTRS[k] && typeof v === 'string' && v.length > 0 && v.length <= 48) {
        root.setAttribute(k, v);
      }
    }
  }

  // 5. 同步写入核心首屏 CSS 变量（严格限制 --ghb- 前缀且排除 --ghb-bg-image 大图数据）
  if (snapshot.vars && typeof snapshot.vars === 'object') {
    const varKeys = Object.keys(snapshot.vars);
    for (let i = 0; i < varKeys.length; i += 1) {
      const k = varKeys[i];
      const v = snapshot.vars[k];
      if (
        k.startsWith('--ghb-') &&
        k !== '--ghb-bg-image' &&
        typeof v === 'string' &&
        v.length > 0 &&
        v.length <= 260
      ) {
        root.style.setProperty(k, v);
      }
    }
  }

  // 6. 同步挂载全局背景/护眼/侧边栏/输入框类名
  if (Array.isArray(snapshot.classes)) {
    for (let i = 0; i < snapshot.classes.length; i += 1) {
      const cls = snapshot.classes[i];
      if (typeof cls === 'string' && ALLOWED_CLASSES[cls]) {
        root.classList.add(cls);
      }
    }
  }

  // 7. 同步挂载持久化背景层与护眼遮罩层至 document.documentElement
  ensurePersistentLayers();

  global.__GHB_EARLY_BOOT_APPLIED__ = true;
})(typeof globalThis !== 'undefined' ? globalThis : window);
