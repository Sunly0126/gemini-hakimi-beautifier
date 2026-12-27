/**
 * Gemini Hakimi Beautifier - 输入框高鲁棒定位、页面模式识别与 AI 状态监测模块（v1.0.1 性能与稳定性专项强化版）
 *
 * 核心优化：
 * 1. 严禁监听 characterData: true；MutationObserver 入口第一时间极速过滤扩展自身节点（ghb- 前缀 / Shadow DOM）、
 *    浮层（.cdk-overlay-container / mat-ripple）与输入框编辑区内部（rich-textarea / [contenteditable="true"] / textarea）变更，
 *    彻底根除打字逐键触发回调风暴。
 * 2. 打字事件（input）与几何测量完全解耦：打字时零 getBoundingClientRect()、零 querySelectorAll；
 *    仅通过 ResizeObserver（监听输入框外容器与主布局容器）及路由/发送过渡复检驱动特效层与桌宠位置同步。
 * 3. >= 180ms 节流 + requestAnimationFrame 严格分离「批量读（rect + computedStyle 快照）」与「批量写（广播通知）」，
 *    彻底消灭同步交替读写引发的 Layout Thrashing。
 * 4. 路由切换（Navigation API + popstate + URL 变更）或输入框脱离文档/隐藏时，0ms 立即隐藏并重置锚点，杜绝特效框悬空。
 * 5. 页面模式识别（chat vs non-chat）：自动识别「图片/风格画廊」、Gems 管理、设置等非聊天子页面并通知各引擎静默退让。
 */
(function initGHBDomLocator(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});

  /**
   * 输入框主选择器数组（按优先级从高到低排列，仅依赖语义自定义标签与稳定结构）
   */
  const INPUT_BOX_PRIMARY_SELECTORS = Object.freeze([
    'input-area-v2 .text-input-field',
    'input-area-v2 .input-area-container',
    'input-container .text-input-field',
    'chat-window .text-input-field',
    '.text-input-field',
    'input-area-v2',
    'bard-input-area .input-area-container',
    'bard-input-area',
    'input-container .input-area-container'
  ]);

  /** 编辑器元素兜底选择器 */
  const EDITOR_SELECTORS = Object.freeze([
    'rich-textarea [contenteditable="true"]',
    'rich-textarea',
    '[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]',
    'textarea'
  ]);

  /** 绝不允许误识别为聊天输入框的无条件排除区域（弹窗、浮层、扩展自身容器） */
  const HARD_EXCLUDED_ANCESTOR_SELECTOR = [
    '.cdk-overlay-container',
    'mat-dialog-container',
    '[role="dialog"]',
    '#ghb-ui-host',
    '#ghb-nav-host',
    '#ghb-fx-stage',
    '#ghb-pet-stage'
  ].join(', ');

  /** 侧边栏/顶栏/搜索栏排除区域（注意：严禁包含可能包裹整页主内容区的 side-navigation-v2 外壳组件） */
  const SOFT_EXCLUDED_ANCESTOR_SELECTOR = [
    'bard-sidenav',
    'mat-sidenav',
    'side-navigation-content',
    'header',
    'bard-header',
    '[role="search"]'
  ].join(', ');

  /**
   * 判断候选元素是否位于应排除的非聊天输入区域内：
   * 1. 弹窗/浮层与扩展自身容器无条件排除；
   * 2. 侧边栏/顶栏/搜索栏区域排除，但若命中的排除容器位于明确聊天主区（chat-window / input-container / input-area-v2 / bard-input-area）外侧，
   *    说明其为外层布局外壳而非内嵌侧栏，绝不误杀主聊天输入框。
   * @param {Element | null} el
   */
  function isInExcludedInputAncestor(el) {
    if (!el || typeof el.closest !== 'function') return false;
    if (el.closest(HARD_EXCLUDED_ANCESTOR_SELECTOR)) return true;

    const excluded = el.closest(SOFT_EXCLUDED_ANCESTOR_SELECTOR);
    if (!excluded) return false;

    const chatScope = el.closest('chat-window, input-container, input-area-v2, bard-input-area');
    if (chatScope && excluded !== chatScope && excluded.contains(chatScope)) {
      return false;
    }
    return true;
  }

  /** “停止生成”按钮语义特征选择器（用于侦测 AI thinking 状态） */
  const STOP_BUTTON_SELECTORS = Object.freeze([
    'button[aria-label*="Stop" i]',
    'button[aria-label*="停止"]',
    'button[mattooltip*="Stop" i]',
    'button[mattooltip*="停止"]',
    'button[data-test-id*="stop" i]',
    '[role="button"][aria-label*="Stop" i]',
    '[role="button"][aria-label*="停止"]',
    'button .stop-icon',
    'button mat-icon[fonticon="stop"]',
    'button mat-icon[data-mat-icon-name="stop"]'
  ]);

  const STOP_BUTTON_COMBINED_SELECTOR = STOP_BUTTON_SELECTORS.join(', ');

  /** “发送消息”按钮语义特征选择器（用于发消息瞬间 0ms 乐观切入 thinking） */
  const SEND_BUTTON_SELECTORS = Object.freeze([
    'button.send-button',
    'button[aria-label*="Send" i]',
    'button[aria-label*="发送"]',
    'button[mattooltip*="Send" i]',
    'button[mattooltip*="发送"]',
    'button[data-test-id*="send" i]',
    '[role="button"][aria-label*="Send" i]',
    '[role="button"][aria-label*="发送"]',
    'button mat-icon[fonticon="send"]',
    'button mat-icon[data-mat-icon-name="send"]'
  ]);

  const SEND_BUTTON_COMBINED_SELECTOR = SEND_BUTTON_SELECTORS.join(', ');

  /** 非聊天专页路由黑名单（图片/风格画廊、我的内容、Gems 列表、记忆/设置/扩展/公开链接等） */
  const NON_CHAT_ROUTE_RE =
    /^\/(?:app\/)?(?:mystuff|my-stuff|library|gallery|image-gallery|style-gallery|images|media|styles|creations|gems|saved-info|memories|personalization|extensions|apps|workspace|scheduled|public-links|sharing|settings|updates|faq|privacy|about|advanced|upgrade|pricing|download)(?:\/|$)/i;

  /** Gem 编辑/创建/管理子页路由黑名单（区别于 /gem/<gemId> 标准对话页） */
  const NON_CHAT_GEM_SUBROUTE_RE =
    /^\/gem\/(?:view|create|edit|new|manage|gallery|explore)(?:\/|$)/i;

  /** 标准聊天路由白名单前缀（首页 /、/app、/app/<chatId>、/gem/<gemId>、/share/<shareId>） */
  const CHAT_ROUTE_ALLOW_RE = /^\/(?:$|app(?:\/|$)|gem\/|share\/)/i;

  /** 非聊天独立专页 DOM 容器选择器（图片/风格画廊、媒体库、Gems 管理器等独立深色/专页视图） */
  const NON_CHAT_VIEW_COMBINED_SELECTOR = [
    'my-stuff',
    'mystuff-page',
    'my-stuff-page',
    'media-gallery',
    'image-gallery',
    'style-gallery',
    'styles-gallery',
    'gallery-page',
    'library-page',
    'gems-manager',
    'gem-manager',
    'gems-view',
    'bot-list-page',
    'saved-info-page',
    'memories-page',
    'extensions-page',
    'apps-page',
    'public-links-page',
    'scheduled-actions-page',
    '[data-test-id*="mystuff" i]',
    '[data-test-id*="style-gallery" i]',
    '[data-test-id*="image-gallery" i]',
    '[data-test-id*="media-gallery" i]'
  ].join(', ');

  /** 标准聊天核心视图特征选择器 */
  const CHAT_CORE_VIEW_SELECTOR =
    'chat-window, input-area-v2, bard-input-area, user-query, model-response, zero-state';

  /** MutationObserver 回调最小节流间隔（>= 150ms，设为 180ms） */
  const MUTATION_THROTTLE_MS = 180;
  /** 触发坐标同步的最小像素阈值，避免亚像素抖动引起无效重绘 */
  const RECT_EPSILON = 0.5;
  /** 停止打字后回落 idle 的超时时间（ms） */
  const TYPING_IDLE_DELAY_MS = 1500;
  /** 思考结束触发 delivered 后回落 idle 的超时时间（ms） */
  const DELIVERED_IDLE_DELAY_MS = 3000;
  /** 发送瞬间乐观切入 thinking 后，若未检测到真正生成的自动回落超时（ms） */
  const OPTIMISTIC_THINKING_TTL_MS = 2500;
  /** 首屏 DOM 挂载宽限期（ms）：在标准聊天 URL 下首屏挂载完成前保持护眼背景不闪白 */
  const BOOT_CHAT_GRACE_MS = 1400;

  /**
   * 快速判断节点是否属于扩展自身注入的独立 DOM 容器（仅匹配 ghb- 前缀容器 ID 或 ShadowRoot，
   * 绝不向上检查 <html>/<body> 或原生节点上的标记类如 .ghb-input-card，避免误过滤整页变更）
   * @param {Node | null} node
   */
  function isGhbOwnNode(node) {
    if (!node) return false;
    const root = typeof node.getRootNode === 'function' ? node.getRootNode() : null;
    if (root && typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
      const host = root.host;
      if (host && typeof host.id === 'string' && host.id.startsWith('ghb-')) {
        return true;
      }
    }
    let el = node.nodeType === 1 ? /** @type {Element} */ (node) : node.parentElement;
    while (el && el !== document.documentElement && el !== document.body) {
      if (typeof el.id === 'string' && el.id.startsWith('ghb-')) {
        return true;
      }
      el = el.parentElement;
    }
    return false;
  }

  /**
   * 快速判断 Mutation 是否仅发生在输入框编辑器内部或无关瞬态浮层（打字、光标、涟漪、Tooltip）
   * 注意：在尚未定位到输入框（!hasLocatedInput）时，绝不过滤编辑区自身的 childList 挂载变更！
   * @param {MutationRecord} record
   * @param {HTMLElement | null} cachedEditor
   * @param {boolean} hasLocatedInput
   */
  function isIgnorableMutationRecord(record, cachedEditor, hasLocatedInput) {
    const target = record.target;
    if (!target) return true;
    if (isGhbOwnNode(target)) return true;

    const el = target.nodeType === 1 ? /** @type {Element} */ (target) : target.parentElement;
    if (!el) return true;

    // 1. 过滤无关瞬态浮层与涟漪
    if (el.closest && el.closest('.cdk-overlay-container, .mat-ripple, mat-ripple')) {
      return true;
    }

    // 2. 仅在已成功定位输入框后，才跳过输入框富文本编辑器内部文字/换行变更（尺寸撑高由 ResizeObserver 专门负责）
    if (hasLocatedInput) {
      if (cachedEditor && cachedEditor.contains(el)) {
        return true;
      }
      if (el.closest && el.closest('rich-textarea, [contenteditable="true"], textarea')) {
        return true;
      }
    }

    // 3. 若 childList 增删的节点全部是扩展自身独立容器，也直接忽略
    if (record.type === 'childList') {
      const totalChanged = record.addedNodes.length + record.removedNodes.length;
      if (totalChanged === 0) return true;
      let hasNonOwn = false;
      for (let i = 0; i < record.addedNodes.length; i += 1) {
        if (!isGhbOwnNode(record.addedNodes[i])) {
          hasNonOwn = true;
          break;
        }
      }
      if (!hasNonOwn) {
        for (let i = 0; i < record.removedNodes.length; i += 1) {
          if (!isGhbOwnNode(record.removedNodes[i])) {
            hasNonOwn = true;
            break;
          }
        }
      }
      if (!hasNonOwn) return true;
    }

    return false;
  }

  /**
   * 解析 CSS rgb/rgba 字符串明暗（供批量 Read 阶段一次性快照输入框表面明暗，避免下游引擎重复 getComputedStyle）
   * @param {string} colorStr
   * @returns {boolean | null} true=浅色表面，false=深色表面，null=透明/未知
   */
  function parseSurfaceIsLight(colorStr) {
    if (typeof colorStr !== 'string' || !colorStr) return null;
    const m = colorStr.match(
      /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i
    );
    if (!m) return null;
    const a = m[4] === undefined ? 1 : Number(m[4]);
    if (a < 0.25) return null;
    const lum = (0.299 * Number(m[1]) + 0.587 * Number(m[2]) + 0.114 * Number(m[3])) / 255;
    return lum >= 0.52;
  }

  /**
   * 在 rAF Read 阶段一次性读取输入框几何与计算样式快照，避免下游引擎写后再读引发强制回流
   * @param {HTMLElement | null} el
   */
  function readElementSnapshot(el) {
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;

    let style = null;
    try {
      style = global.getComputedStyle(el);
    } catch (err) {
      console.warn('[GHB DomLocator] readElementSnapshot 样式读取异常，降级使用默认快照:', err);
      return {
        rect: {
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          left: r.left,
          width: r.width,
          height: r.height
        },
        styleSnapshot: {
          isStaticPosition: false,
          borderRadiusNum: 24,
          borderRadiusCss: '24px',
          surfaceIsLight: null
        }
      };
    }
    if (!style || style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return null;
    }

    const tl = parseFloat(style.borderTopLeftRadius);
    const tr = parseFloat(style.borderTopRightRadius);
    const br = parseFloat(style.borderBottomRightRadius);
    const bl = parseFloat(style.borderBottomLeftRadius);
    let borderRadiusNum = Number.isFinite(tl) && tl > 0 ? tl : 24;
    let borderRadiusCss = `${borderRadiusNum}px`;
    if (
      Number.isFinite(tl) &&
      tl > 0 &&
      Number.isFinite(tr) &&
      Number.isFinite(br) &&
      Number.isFinite(bl) &&
      (Math.abs(tl - tr) > 0.5 || Math.abs(tl - br) > 0.5 || Math.abs(tl - bl) > 0.5)
    ) {
      borderRadiusCss = `${tl}px ${tr}px ${br}px ${bl}px`;
    }

    return {
      rect: {
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        left: r.left,
        width: r.width,
        height: r.height
      },
      styleSnapshot: {
        isStaticPosition: style.position === 'static',
        borderRadiusNum,
        borderRadiusCss,
        surfaceIsLight: parseSurfaceIsLight(style.backgroundColor)
      }
    };
  }

  /**
   * 判断两个矩形快照是否实质一致
   */
  function isSameRect(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    return (
      Math.abs(a.top - b.top) < RECT_EPSILON &&
      Math.abs(a.left - b.left) < RECT_EPSILON &&
      Math.abs(a.width - b.width) < RECT_EPSILON &&
      Math.abs(a.height - b.height) < RECT_EPSILON
    );
  }

  /**
   * 快速判断元素是否处于可见渲染态
   * @param {Element | null} el
   */
  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    try {
      const style = global.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        return false;
      }
    } catch (err) {
      console.warn('[GHB DomLocator] isElementVisible 样式读取异常:', err);
      return false;
    }
    return true;
  }

  /**
   * 规范化当前 Gemini pathname（剥离多账号前缀 /u/0、/u/1 等与尾部斜杠）
   * @param {string} [rawPathname]
   * @returns {string}
   */
  function normalizeGeminiSubPath(rawPathname) {
    let path = String(rawPathname || (global.location ? global.location.pathname : '') || '/');
    path = path.replace(/^\/u\/\d+(?=\/|$)/i, '') || '/';
    if (path.length > 1 && path.endsWith('/')) {
      path = path.slice(0, -1);
    }
    return path || '/';
  }

  /**
   * 公共聊天滚动容器缓存与滚轮穿透转发器：
   * 解决鼠标停在 fixed 悬浮热区（桌宠 hitbox、右侧收起导轨、悬浮球）上滚轮无法滚动内部 infinite-scroller 的死区问题。
   */
  let cachedChatScroller = null;
  let cachedScrollerAt = 0;

  function findActiveChatScroller() {
    const now = performance.now();
    if (
      cachedChatScroller &&
      cachedChatScroller.isConnected &&
      now - cachedScrollerAt < 1500 &&
      cachedChatScroller.scrollHeight > cachedChatScroller.clientHeight + 8
    ) {
      return cachedChatScroller;
    }
    cachedScrollerAt = now;
    const selectors = [
      'chat-window infinite-scroller',
      'infinite-scroller',
      '.chat-history-scroll-container',
      'chat-window-content',
      'mat-sidenav-content',
      'main'
    ];
    for (let i = 0; i < selectors.length; i += 1) {
      const list = document.querySelectorAll(selectors[i]);
      for (let j = 0; j < list.length; j += 1) {
        const el = list[j];
        if (!(el instanceof HTMLElement)) continue;
        if (el.scrollHeight <= el.clientHeight + 8) continue;
        try {
          const oy = global.getComputedStyle(el).overflowY;
          if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') {
            cachedChatScroller = el;
            return el;
          }
        } catch (_err) {
          // 忽略样式计算异常
        }
      }
    }
    cachedChatScroller = null;
    return null;
  }

  /**
   * 将悬浮小热区上的 wheel 事件无阻塞转发给聊天滚动容器（以 passive 方式挂载，绝不阻塞浏览器合成线程）
   * @param {WheelEvent} event
   */
  function forwardWheelToChatScroller(event) {
    if (!event || event.defaultPrevented || event.ctrlKey) return;
    let dx = Number(event.deltaX) || 0;
    let dy = Number(event.deltaY) || 0;
    if (dx === 0 && dy === 0) return;

    const scroller = findActiveChatScroller();
    const pageHeight = scroller ? scroller.clientHeight : global.innerHeight || 800;
    if (event.deltaMode === 1) {
      dx *= 32;
      dy *= 32;
    } else if (event.deltaMode === 2) {
      dx *= pageHeight * 0.85;
      dy *= pageHeight * 0.85;
    }

    if (scroller) {
      if (dy !== 0) scroller.scrollTop += dy;
      if (dx !== 0) scroller.scrollLeft += dx;
    } else if (document.scrollingElement) {
      if (dy !== 0) document.scrollingElement.scrollTop += dy;
      if (dx !== 0) document.scrollingElement.scrollLeft += dx;
    }
  }

  class DomLocator {
    constructor() {
      this._started = false;
      this._bootAt = performance.now();
      this._lastHref = global.location ? global.location.href : '';
      this._hasNavigated = false;

      /** @type {'chat' | 'non-chat'} */
      this._pageMode = this._detectPageModeByUrlOnly();

      this._inputBoxEl = null;
      this._editorEl = null;
      this._stopBtnEl = null;
      this._lastRect = null;
      this._lastStyleSnapshot = null;
      this._state = 'idle';

      this._inputListeners = new Set();
      this._stateListeners = new Set();
      this._pageModeListeners = new Set();

      this._mutationObserver = null;
      this._resizeObserver = null;
      this._observedResizeInput = null;
      this._observedResizeLayout = null;
      this._navigationTarget = null;

      // MutationObserver >= 150ms 节流状态
      this._lastMutationRunAt = 0;
      this._mutationThrottleTimer = null;

      this._rafId = null;
      this._pendingReason = '';
      this._settleTimers = [];
      this._typingTimer = null;
      this._deliveredTimer = null;
      this._optimisticThinkingUntil = 0;
      this._optimisticThinkingTimer = null;

      this._boundScheduleResize = () => this._scheduleRefresh('resize', true);
      this._boundRouteChange = () => this._handleRouteChange('navigation');
      this._boundFocusIn = (e) => this._handleFocusIn(e);
      this._boundFocusOut = (e) => this._handleFocusOut(e);
      this._boundInputActivity = (e) => this._handleInputActivity(e);
      this._boundKeyDown = (e) => this._handleKeyDown(e);
      this._boundClick = (e) => this._handleClick(e);
    }

    /**
     * 启动定位追踪、路由/页面模式监测与 AI 状态监测
     */
    start() {
      if (this._started) return;
      this._started = true;
      this._bootAt = performance.now();
      this._lastHref = global.location ? global.location.href : '';
      const initialMode = this._detectPageMode(false);
      if (initialMode !== this._pageMode) {
        this._updatePageMode(initialMode);
      } else {
        this._pageModeListeners.forEach((cb) => {
          try {
            cb(this._pageMode);
          } catch (err) {
            console.warn('[GHB DomLocator] onPageModeChange 回调异常:', err);
          }
        });
      }

      const bootObservers = () => {
        if (!this._started || !document.body) return;

        if (!this._mutationObserver) {
          this._mutationObserver = new MutationObserver((mutations) => {
            this._handleRawMutations(mutations);
          });
          // 严禁监听 characterData: true！仅监听必要的结构与无障碍标签变更
          this._mutationObserver.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: false,
            attributes: true,
            attributeFilter: ['aria-label', 'hidden']
          });
        }

        if (typeof ResizeObserver === 'function' && !this._resizeObserver) {
          this._resizeObserver = new ResizeObserver(() => {
            if (this._pageMode !== 'chat') return;
            this._scheduleRefresh('element-resize', false);
          });
        }

        this._scheduleRefresh('init', true);
      };

      if (document.body) {
        bootObservers();
      } else {
        document.addEventListener('DOMContentLoaded', bootObservers, { once: true });
      }

      global.addEventListener('resize', this._boundScheduleResize, { passive: true });
      global.addEventListener('popstate', this._boundRouteChange, { passive: true });
      global.addEventListener('hashchange', this._boundRouteChange, { passive: true });

      // Chrome Navigation API：0ms 捕获 SPA pushState / replaceState 路由跳转（切换对话、进入图片/风格画廊等）
      const nav = global.navigation;
      if (nav && typeof nav.addEventListener === 'function') {
        this._navigationTarget = nav;
        nav.addEventListener('currententrychange', this._boundRouteChange);
        nav.addEventListener('navigatesuccess', this._boundRouteChange);
      }

      // 文档级事件委托监听输入与发送交互
      document.addEventListener('focusin', this._boundFocusIn, true);
      document.addEventListener('focusout', this._boundFocusOut, true);
      document.addEventListener('input', this._boundInputActivity, true);
      document.addEventListener('keydown', this._boundKeyDown, true);
      document.addEventListener('click', this._boundClick, true);
    }

    /**
     * 销毁观察器与事件监听（永久释放并清空所有订阅回调）
     */
    destroy() {
      this.stop();
      this._inputListeners.clear();
      this._stateListeners.clear();
      this._pageModeListeners.clear();
    }

    /**
     * 按扩展总开关启停定位追踪（关闭总开关时彻底断开全部 Observer 与全局监听，重新开启时无缝恢复）
     * @param {boolean} enabled
     */
    setEnabled(enabled) {
      if (enabled) {
        this.start();
      } else {
        this.stop();
      }
    }

    /**
     * 暂停并彻底卸载所有 MutationObserver / ResizeObserver、定时器与全局高频监听（保留订阅集合供重开恢复）
     */
    stop() {
      if (!this._started) return;
      this._started = false;

      if (this._mutationObserver) {
        this._mutationObserver.disconnect();
        this._mutationObserver = null;
      }
      if (this._resizeObserver) {
        this._resizeObserver.disconnect();
        this._resizeObserver = null;
        this._observedResizeInput = null;
        this._observedResizeLayout = null;
      }
      if (this._rafId !== null) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
      clearTimeout(this._mutationThrottleTimer);
      this._clearSettleTimers();
      clearTimeout(this._typingTimer);
      clearTimeout(this._deliveredTimer);
      clearTimeout(this._optimisticThinkingTimer);
      this._mutationThrottleTimer = null;
      this._optimisticThinkingUntil = 0;
      this._optimisticThinkingTimer = null;
      cachedChatScroller = null;

      global.removeEventListener('resize', this._boundScheduleResize);
      global.removeEventListener('popstate', this._boundRouteChange);
      global.removeEventListener('hashchange', this._boundRouteChange);
      if (this._navigationTarget) {
        this._navigationTarget.removeEventListener('currententrychange', this._boundRouteChange);
        this._navigationTarget.removeEventListener('navigatesuccess', this._boundRouteChange);
        this._navigationTarget = null;
      }
      document.removeEventListener('focusin', this._boundFocusIn, true);
      document.removeEventListener('focusout', this._boundFocusOut, true);
      document.removeEventListener('input', this._boundInputActivity, true);
      document.removeEventListener('keydown', this._boundKeyDown, true);
      document.removeEventListener('click', this._boundClick, true);

      this._resetAnchorImmediately('master-disabled');
      this._setState('idle');
    }

    /**
     * 订阅页面模式变化（'chat' 标准聊天页 | 'non-chat' 图片/风格画廊等非聊天子页）
     * @param {(mode: 'chat' | 'non-chat') => void} callback
     * @returns {() => void}
     */
    onPageModeChange(callback) {
      if (typeof callback !== 'function') return () => {};
      this._pageModeListeners.add(callback);
      callback(this._pageMode);
      return () => {
        this._pageModeListeners.delete(callback);
      };
    }

    /**
     * 获取当前页面模式
     * @returns {'chat' | 'non-chat'}
     */
    getPageMode() {
      return this._pageMode;
    }

    /**
     * 订阅输入框容器与坐标变化
     * @param {(payload: { element: HTMLElement | null, editor: HTMLElement | null, rect: object | null, styleSnapshot: object | null, isConnected: boolean, reason: string }) => void} callback
     * @returns {() => void}
     */
    onInputBoxChange(callback) {
      if (typeof callback !== 'function') return () => {};
      this._inputListeners.add(callback);

      callback({
        element: this._inputBoxEl,
        editor: this._editorEl,
        rect: this._lastRect ? { ...this._lastRect } : null,
        styleSnapshot: this._lastStyleSnapshot ? { ...this._lastStyleSnapshot } : null,
        isConnected: Boolean(this._inputBoxEl && this._inputBoxEl.isConnected),
        reason: 'subscribe'
      });

      return () => {
        this._inputListeners.delete(callback);
      };
    }

    /**
     * 订阅 AI 生命周期状态变化（idle / typing / thinking / delivered）
     * @param {(state: 'idle' | 'typing' | 'thinking' | 'delivered', prevState: string) => void} callback
     * @returns {() => void}
     */
    onStateChange(callback) {
      if (typeof callback !== 'function') return () => {};
      this._stateListeners.add(callback);
      callback(this._state, this._state);
      return () => {
        this._stateListeners.delete(callback);
      };
    }

    /**
     * 获取当前输入框定位快照
     */
    getInputBox() {
      return {
        element: this._inputBoxEl,
        editor: this._editorEl,
        rect: this._lastRect ? { ...this._lastRect } : null,
        styleSnapshot: this._lastStyleSnapshot ? { ...this._lastStyleSnapshot } : null
      };
    }

    /**
     * 获取当前 AI 生命周期状态
     * @returns {'idle' | 'typing' | 'thinking' | 'delivered'}
     */
    getState() {
      return this._state;
    }

    /**
     * 仅基于 URL 快速判断是否为标准聊天路由（供 document_start 首屏零闪烁判定）
     * @returns {'chat' | 'non-chat'}
     */
    _detectPageModeByUrlOnly() {
      const subPath = normalizeGeminiSubPath();
      if (NON_CHAT_ROUTE_RE.test(subPath) || NON_CHAT_GEM_SUBROUTE_RE.test(subPath)) {
        return 'non-chat';
      }
      if (!CHAT_ROUTE_ALLOW_RE.test(subPath)) {
        return 'non-chat';
      }
      return 'chat';
    }

    /**
     * 综合 URL 路由与主内容区 DOM 特征识别当前页面是否为标准聊天页
     * @param {boolean} allowDomAbsenceCheck 是否在无任何可见聊天容器时判定为 non-chat
     * @returns {'chat' | 'non-chat'}
     */
    _detectPageMode(allowDomAbsenceCheck) {
      if (this._detectPageModeByUrlOnly() === 'non-chat') {
        return 'non-chat';
      }

      if (!document.body) {
        return 'chat';
      }

      // 检查主内容区是否挂载了独立的图片/风格画廊、Gems 管理器等非聊天专页视图
      const specialViews = document.querySelectorAll(NON_CHAT_VIEW_COMBINED_SELECTOR);
      for (let i = 0; i < specialViews.length; i += 1) {
        const viewEl = specialViews[i];
        if (!(viewEl instanceof HTMLElement)) continue;
        // 排除聊天对话流内部附图预览、侧边栏菜单项或弹窗（严禁包含包裹整页的 side-navigation-v2）
        if (
          viewEl.closest(
            'chat-window, model-response, user-query, bard-sidenav, side-navigation-content, .cdk-overlay-container'
          )
        ) {
          continue;
        }
        const r = viewEl.getBoundingClientRect();
        if (r.width > 160 && r.height > 160) {
          return 'non-chat';
        }
      }

      // 首屏宽限期过后（或发生过 SPA 路由切换后），若主视图已渲染内容却不存在任何可见的标准聊天容器/输入区，自动退让
      const pastBootGrace =
        this._hasNavigated ||
        (document.readyState === 'complete' && performance.now() - this._bootAt > BOOT_CHAT_GRACE_MS);

      if (allowDomAbsenceCheck && pastBootGrace) {
        const mainHost = document.querySelector('mat-sidenav-content, main');
        if (mainHost instanceof HTMLElement && mainHost.children.length > 0) {
          const hostRect = mainHost.getBoundingClientRect();
          if (hostRect.width > 200 && hostRect.height > 200) {
            const chatNodes = mainHost.querySelectorAll(CHAT_CORE_VIEW_SELECTOR);
            let hasVisibleChatCore = false;
            for (let i = 0; i < chatNodes.length; i += 1) {
              const node = chatNodes[i];
              const nr = node.getBoundingClientRect();
              if (nr.width >= 120 && nr.height >= 36) {
                hasVisibleChatCore = true;
                break;
              }
            }
            if (!hasVisibleChatCore) {
              return 'non-chat';
            }
          }
        }
      }

      return 'chat';
    }

    /**
     * 更新页面模式；切入 non-chat 时立即重置输入框锚点并通知所有引擎静默退让
     * @param {'chat' | 'non-chat'} nextMode
     */
    _updatePageMode(nextMode) {
      if (nextMode === this._pageMode) return;
      this._pageMode = nextMode;

      if (nextMode === 'non-chat') {
        this._clearSettleTimers();
        this._clearOptimisticThinking();
        clearTimeout(this._typingTimer);
        clearTimeout(this._deliveredTimer);
        this._resetAnchorImmediately('non-chat');
        this._setState('idle');
      }

      this._pageModeListeners.forEach((cb) => {
        try {
          cb(nextMode);
        } catch (err) {
          console.warn('[GHB DomLocator] onPageModeChange 回调异常:', err);
        }
      });

      if (nextMode === 'chat') {
        this._scheduleRefresh('enter-chat', true);
      }
    }

    /**
     * 立即清空并广播输入框锚点失效（用于路由切换、切入非聊天页、节点脱离文档或隐藏，0ms 消除悬空特效框）
     * @param {string} reason
     */
    _resetAnchorImmediately(reason) {
      const hadAnchor = Boolean(this._inputBoxEl || this._lastRect);
      this._inputBoxEl = null;
      this._editorEl = null;
      this._stopBtnEl = null;
      this._lastRect = null;
      this._lastStyleSnapshot = null;
      this._syncResizeTargets(null);

      if (hadAnchor) {
        const payload = {
          element: null,
          editor: null,
          rect: null,
          styleSnapshot: null,
          isConnected: false,
          reason
        };
        this._inputListeners.forEach((cb) => {
          try {
            cb(payload);
          } catch (err) {
            console.warn('[GHB DomLocator] onInputBoxChange 重置回调异常:', err);
          }
        });
      }
    }

    /**
     * 处理 SPA 路由切换（切换会话、新建对话、进入/离开图片与风格画廊等子页）
     * @param {string} source
     */
    _handleRouteChange(source) {
      const currentHref = global.location ? global.location.href : '';
      const prevSubPath = normalizeGeminiSubPath(this._extractPathFromHref(this._lastHref));
      const nextSubPath = normalizeGeminiSubPath();
      this._lastHref = currentHref;
      this._hasNavigated = true;
      cachedChatScroller = null;

      // 只要子路径发生切换（排除同一新建对话首次发送后 URL 从 /app 原地落地为 /app/<id> 且输入框仍处于底部可见态的情况），立即隐藏旧特效框以防悬空
      const nextUrlMode = this._detectPageModeByUrlOnly();
      if (nextUrlMode === 'non-chat') {
        this._updatePageMode('non-chat');
        return;
      }

      const isFirstMessageIdLanding =
        (prevSubPath === '/' || prevSubPath === '/app') &&
        /^\/app\/[a-zA-Z0-9_-]{6,}$/.test(nextSubPath) &&
        this._state === 'thinking' &&
        Boolean(this._inputBoxEl && this._inputBoxEl.isConnected);

      if (prevSubPath !== nextSubPath && !isFirstMessageIdLanding) {
        this._resetAnchorImmediately(`route:${source}`);
      }

      // 若此前在非聊天子页，且新 URL 为聊天路由，立即唤醒聊天模式并在 rAF 复核 DOM
      if (this._pageMode === 'non-chat' && nextUrlMode === 'chat') {
        this._updatePageMode('chat');
      }

      this._scheduleRefresh(`route:${source}`, true);
    }

    _extractPathFromHref(href) {
      if (!href) return '/';
      try {
        return new URL(href, global.location ? global.location.origin : 'https://gemini.google.com')
          .pathname;
      } catch (_err) {
        return '/';
      }
    }

    /**
     * MutationObserver 回调入口：第一时间检测 URL 变化并过滤扩展自身与输入框内部打字变更
     * @param {MutationRecord[]} mutations
     */
    _handleRawMutations(mutations) {
      const currentHref = global.location ? global.location.href : '';
      if (currentHref !== this._lastHref) {
        this._handleRouteChange('mutation-url');
        return;
      }

      // 第一时间逐条过滤，若本批全是输入框打字或扩展自身变更，0 开销直接短路返回
      const hasLocatedInput = Boolean(this._inputBoxEl && this._inputBoxEl.isConnected);
      let hasRelevant = false;
      for (let i = 0; i < mutations.length; i += 1) {
        if (!isIgnorableMutationRecord(mutations[i], this._editorEl, hasLocatedInput)) {
          hasRelevant = true;
          break;
        }
      }
      if (!hasRelevant) return;

      this._onMutationThrottled();
    }

    /**
     * 对有效 DOM 变更执行 >= 180ms 严格节流（leading + trailing）
     */
    _onMutationThrottled() {
      const now = performance.now();
      const elapsed = now - this._lastMutationRunAt;

      if (elapsed >= MUTATION_THROTTLE_MS) {
        this._lastMutationRunAt = now;
        clearTimeout(this._mutationThrottleTimer);
        this._mutationThrottleTimer = null;
        this._scheduleRefresh('mutation', false);
        return;
      }

      if (this._mutationThrottleTimer === null) {
        this._mutationThrottleTimer = setTimeout(() => {
          this._mutationThrottleTimer = null;
          this._lastMutationRunAt = performance.now();
          this._scheduleRefresh('mutation', false);
        }, MUTATION_THROTTLE_MS - elapsed);
      }
    }

    /**
     * 查找当前作用域内的聊天输入编辑器元素（严格排除侧边栏、顶栏、弹窗与搜索框）
     * @returns {HTMLElement | null}
     */
    _findEditor(scope = document) {
      for (const selector of EDITOR_SELECTORS) {
        const list = scope.querySelectorAll(selector);
        for (const candidate of list) {
          if (!(candidate instanceof HTMLElement)) continue;
          if (isInExcludedInputAncestor(candidate)) continue;
          if (isElementVisible(candidate)) {
            return candidate;
          }
        }
      }
      return null;
    }

    /**
     * 校验候选元素是否为合法的聊天输入框圆角卡片容器
     * @param {Element | null} el
     */
    _isValidInputCard(el) {
      if (!(el instanceof HTMLElement)) return false;
      if (isInExcludedInputAncestor(el)) return false;
      if (!isElementVisible(el)) return false;

      const tag = el.tagName.toLowerCase();
      if (tag === 'html' || tag === 'body' || tag === 'main' || tag === 'chat-window') {
        return false;
      }

      const rect = el.getBoundingClientRect();
      const vw = global.innerWidth || 1280;
      const vh = global.innerHeight || 800;

      if (rect.width < 220 || rect.height < 44 || rect.height > vh * 0.72) {
        return false;
      }
      if (vw >= 960 && rect.width > vw * 0.94) {
        return false;
      }

      const hasEditor = Boolean(
        el.querySelector('rich-textarea, [contenteditable="true"], textarea')
      );
      if (!hasEditor) return false;

      const hasButton = Boolean(el.querySelector('button, [role="button"]'));
      return hasButton;
    }

    /**
     * 兜底策略：从编辑器元素向上回溯查找完整圆角卡片容器
     * @param {HTMLElement | null} editor
     * @returns {HTMLElement | null}
     */
    _findCardByAncestorWalk(editor) {
      if (!editor) return null;

      let node = editor.parentElement;
      let firstCompactCard = null;
      let steps = 0;

      while (node && steps < 9) {
        if (this._isValidInputCard(node)) {
          if (!firstCompactCard) {
            firstCompactCard = node;
          }

          try {
            const style = global.getComputedStyle(node);
            const radius = parseFloat(style.borderTopLeftRadius) || 0;
            const bg = style.backgroundColor || '';
            const hasVisibleBg = bg !== '' && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)';
            const hasBorder = (parseFloat(style.borderTopWidth) || 0) > 0;

            if (radius >= 12 && (hasVisibleBg || hasBorder)) {
              return node;
            }
          } catch (_err) {
            // 忽略样式计算异常
          }
        }
        node = node.parentElement;
        steps += 1;
      }

      return firstCompactCard;
    }

    /**
     * 全量定位聊天输入框卡片容器（仅在标准聊天页且缓存节点失效时调用）
     * @returns {{ element: HTMLElement | null, editor: HTMLElement | null }}
     */
    _locateInputBox() {
      for (const selector of INPUT_BOX_PRIMARY_SELECTORS) {
        const candidates = document.querySelectorAll(selector);
        for (const el of candidates) {
          if (this._isValidInputCard(el)) {
            const editor = this._findEditor(el) || this._findEditor(document);
            return { element: /** @type {HTMLElement} */ (el), editor };
          }
        }
      }

      const editor = this._findEditor(document);
      const fallbackCard = this._findCardByAncestorWalk(editor);
      return { element: fallbackCard, editor };
    }

    _clearSettleTimers() {
      for (let i = 0; i < this._settleTimers.length; i += 1) {
        clearTimeout(this._settleTimers[i]);
      }
      this._settleTimers.length = 0;
    }

    /**
     * 安排过渡动画结束复检（覆盖首页居中输入框发送后滑向底部的多阶段布局过渡）
     */
    _scheduleTransitionSettles() {
      this._clearSettleTimers();
      const delays = [140, 360, 680];
      for (let i = 0; i < delays.length; i += 1) {
        const timer = setTimeout(() => {
          if (this._started && this._pageMode === 'chat') {
            this._scheduleRefresh('settle', false);
          }
        }, delays[i]);
        this._settleTimers.push(timer);
      }
    }

    /**
     * rAF 合并调度刷新（所有几何与样式读取全部收敛至单个 rAF 内批量完成）
     * @param {string} reason
     * @param {boolean} scheduleSettle
     */
    _scheduleRefresh(reason, scheduleSettle) {
      this._pendingReason = reason;
      if (this._rafId === null) {
        this._rafId = requestAnimationFrame(() => {
          this._rafId = null;
          this._refreshInRaf(this._pendingReason || 'raf');
        });
      }

      if (scheduleSettle) {
        this._scheduleTransitionSettles();
      }
    }

    /**
     * 同步 ResizeObserver 观察目标：
     * 1. 观察输入框外容器自身（捕获多行输入换行撑高、附件栏展开）；
     * 2. 观察外层主内容容器 mat-sidenav-content / main（捕获侧边栏开关、顶栏变化引发的输入框平移，打字时零触发）。
     * @param {HTMLElement | null} inputEl
     */
    _syncResizeTargets(inputEl) {
      if (!this._resizeObserver) return;

      if (inputEl !== this._observedResizeInput) {
        if (this._observedResizeInput) {
          try {
            this._resizeObserver.unobserve(this._observedResizeInput);
          } catch (_err) {
            // 忽略已卸载节点异常
          }
        }
        if (inputEl) {
          this._resizeObserver.observe(inputEl);
        }
        this._observedResizeInput = inputEl;
      }

      const nextLayoutHost = inputEl
        ? /** @type {HTMLElement | null} */ (
            inputEl.closest('mat-sidenav-content, main, chat-window')
          )
        : null;

      if (nextLayoutHost !== this._observedResizeLayout) {
        if (this._observedResizeLayout) {
          try {
            this._resizeObserver.unobserve(this._observedResizeLayout);
          } catch (_err) {
            // 忽略异常
          }
        }
        if (nextLayoutHost) {
          this._resizeObserver.observe(nextLayoutHost);
        }
        this._observedResizeLayout = nextLayoutHost;
      }
    }

    /**
     * rAF 内严格分离「Phase 1 批量读」与「Phase 2 批量写」，零交替读写、零强制同步回流
     * @param {string} reason
     */
    _refreshInRaf(reason) {
      // ---------- Phase 1: 纯读取阶段（绝不修改任何 DOM 属性或类名） ----------
      const detectedMode = this._detectPageMode(true);
      if (detectedMode !== this._pageMode) {
        this._updatePageMode(detectedMode);
        if (detectedMode === 'non-chat') {
          return;
        }
      }

      if (this._pageMode === 'non-chat') {
        return;
      }

      let element = this._inputBoxEl;
      let editor = this._editorEl;
      let snap = null;

      // 快路径：缓存节点仍在 DOM 树中，单次读取几何与计算样式快照
      if (element && element.isConnected && !isInExcludedInputAncestor(element)) {
        snap = readElementSnapshot(element);
        if (snap && snap.rect.width >= 220 && snap.rect.height >= 44) {
          if (!editor || !editor.isConnected) {
            editor = this._findEditor(element);
          }
        } else {
          element = null;
          snap = null;
        }
      } else {
        element = null;
      }

      // 慢路径：仅在首次加载或旧输入框失效/卸载时重新定位
      if (!element) {
        const located = this._locateInputBox();
        element = located.element;
        editor = located.editor;
        snap = readElementSnapshot(element);
        if (!snap || snap.rect.width < 220 || snap.rect.height < 44) {
          element = null;
          editor = null;
          snap = null;
        }
      }

      const nextRect = snap ? snap.rect : null;
      const nextStyleSnapshot = snap ? snap.styleSnapshot : null;
      const isThinkingNow = this._detectThinkingNowReadOnly(element);

      // ---------- Phase 2: 纯写入与状态广播阶段（消费 Phase 1 快照） ----------
      this._syncResizeTargets(element);

      const elementChanged = element !== this._inputBoxEl || editor !== this._editorEl;
      const rectChanged = !isSameRect(nextRect, this._lastRect);

      this._inputBoxEl = element;
      this._editorEl = editor;
      this._lastRect = nextRect;
      this._lastStyleSnapshot = nextStyleSnapshot;

      if (elementChanged || rectChanged) {
        const payload = {
          element,
          editor,
          rect: nextRect ? { ...nextRect } : null,
          styleSnapshot: nextStyleSnapshot ? { ...nextStyleSnapshot } : null,
          isConnected: Boolean(element && element.isConnected),
          reason
        };
        this._inputListeners.forEach((cb) => {
          try {
            cb(payload);
          } catch (err) {
            console.warn('[GHB DomLocator] onInputBoxChange 回调异常:', err);
          }
        });

        if (reason !== 'settle' && (elementChanged || (nextRect && reason === 'mutation'))) {
          this._scheduleTransitionSettles();
        }
      }

      this._applyThinkingStateFromRead(isThinkingNow);
    }

    /**
     * 只读检查页面内是否存在可见的“停止生成”按钮（在 rAF Read 阶段执行）
     * @param {HTMLElement | null} activeInputEl
     */
    _detectThinkingNowReadOnly(activeInputEl) {
      if (this._stopBtnEl) {
        if (this._stopBtnEl.isConnected) {
          const aria = this._stopBtnEl.getAttribute('aria-label') || '';
          const tooltip = this._stopBtnEl.getAttribute('mattooltip') || '';
          const stillStop = /stop|停止/i.test(aria) || /stop|停止/i.test(tooltip);
          if (stillStop && isElementVisible(this._stopBtnEl)) {
            return true;
          }
        }
        this._stopBtnEl = null;
      }

      const compactScope =
        activeInputEl && activeInputEl.isConnected
          ? activeInputEl.closest('input-area-v2, bard-input-area, input-container') ||
            activeInputEl
          : null;
      if (!compactScope) return false;

      const nodes = compactScope.querySelectorAll(STOP_BUTTON_COMBINED_SELECTOR);
      for (const node of nodes) {
        const btn = node.closest ? node.closest('button, [role="button"]') || node : node;
        if (isElementVisible(btn)) {
          this._stopBtnEl = btn;
          return true;
        }
      }
      return false;
    }

    /**
     * 根据 Read 阶段测得的停止按钮状态推进 thinking -> delivered -> idle 状态机
     * @param {boolean} isThinking
     */
    _applyThinkingStateFromRead(isThinking) {
      if (isThinking) {
        this._clearOptimisticThinking();
        clearTimeout(this._typingTimer);
        clearTimeout(this._deliveredTimer);
        this._setState('thinking');
        return;
      }

      if (this._state === 'thinking') {
        if (performance.now() < this._optimisticThinkingUntil) {
          return;
        }
        this._clearOptimisticThinking();
        this._setState('delivered');
        clearTimeout(this._deliveredTimer);
        this._deliveredTimer = setTimeout(() => {
          if (this._state === 'delivered') {
            this._setState('idle');
          }
        }, DELIVERED_IDLE_DELAY_MS);
      }
    }

    _clearOptimisticThinking() {
      this._optimisticThinkingUntil = 0;
      clearTimeout(this._optimisticThinkingTimer);
      this._optimisticThinkingTimer = null;
    }

    /**
     * 发消息瞬间（0ms）乐观切入 thinking，并安排过渡复检跟紧首页输入框滑向底部的位移
     */
    _triggerOptimisticThinking() {
      if (this._pageMode !== 'chat') return;

      clearTimeout(this._typingTimer);
      clearTimeout(this._deliveredTimer);
      this._optimisticThinkingUntil = performance.now() + OPTIMISTIC_THINKING_TTL_MS;
      this._setState('thinking');

      // 发送后输入框可能从首页屏幕中央滑落至底部，安排过渡跟随复检
      this._scheduleTransitionSettles();

      clearTimeout(this._optimisticThinkingTimer);
      this._optimisticThinkingTimer = setTimeout(() => {
        this._optimisticThinkingTimer = null;
        this._optimisticThinkingUntil = 0;
        if (this._state === 'thinking') {
          this._scheduleRefresh('optimistic-expire', false);
        }
      }, OPTIMISTIC_THINKING_TTL_MS);
    }

    /**
     * 判断当前输入框是否存在非空文本或已附加图片/文件
     */
    _hasNonEmptyInput() {
      if (this._editorEl && this._editorEl.isConnected) {
        if (this._editorEl.tagName === 'TEXTAREA') {
          if (String(this._editorEl.value || '').trim().length > 0) return true;
        } else {
          const text = String(this._editorEl.textContent || '')
            .replace(/\u200B/g, '')
            .trim();
          if (text.length > 0) return true;
        }
      }
      if (this._inputBoxEl && this._inputBoxEl.isConnected) {
        if (this._inputBoxEl.querySelector('img, uploader-file-preview, .file-preview')) {
          return true;
        }
      }
      return false;
    }

    /**
     * 监听输入框内按 Enter 发送（排除 Shift+Enter 与输入法组词态）
     * @param {KeyboardEvent} event
     */
    _handleKeyDown(event) {
      if (this._pageMode !== 'chat') return;
      if (
        event.key !== 'Enter' ||
        event.shiftKey ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return;
      }
      if (!this._isInsideInputArea(event.target)) return;
      if (!this._hasNonEmptyInput()) return;
      this._triggerOptimisticThinking();
    }

    /**
     * 监听点击输入框内的发送按钮（排除停止按钮与禁用态按钮）
     * @param {MouseEvent} event
     */
    _handleClick(event) {
      if (this._pageMode !== 'chat') return;
      const target = event.target;
      if (!(target instanceof Element)) return;

      const compactScope =
        this._inputBoxEl && this._inputBoxEl.isConnected
          ? this._inputBoxEl.closest('input-area-v2, bard-input-area, input-container') ||
            this._inputBoxEl
          : null;
      if (!compactScope || !compactScope.contains(target)) return;

      const matched = target.closest(SEND_BUTTON_COMBINED_SELECTOR);
      if (!matched) return;
      const btn = matched.closest('button, [role="button"]') || matched;
      if (!btn || btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true') {
        return;
      }
      const aria = btn.getAttribute('aria-label') || '';
      if (/stop|停止/i.test(aria)) return;

      this._triggerOptimisticThinking();
    }

    /**
     * 判断事件目标是否属于当前输入框编辑区
     * @param {EventTarget | null} target
     */
    _isInsideInputArea(target) {
      if (!(target instanceof Node)) return false;
      if (this._editorEl && this._editorEl.contains(target)) return true;
      if (this._inputBoxEl && this._inputBoxEl.contains(target)) {
        if (target instanceof HTMLElement) {
          return Boolean(
            target.isContentEditable ||
              target.tagName === 'TEXTAREA' ||
              target.closest('[contenteditable="true"], rich-textarea, textarea')
          );
        }
      }
      return false;
    }

    _handleFocusIn(event) {
      if (this._pageMode !== 'chat') return;
      if (!this._isInsideInputArea(event.target)) return;
      this._triggerTyping();
    }

    /**
     * 打字活动处理：仅轻量续期 typing 状态定时器，绝不触发 DOM 扫描或 getBoundingClientRect()！
     * 输入框多行换行撑高完全由 ResizeObserver 捕获。
     */
    _handleInputActivity(event) {
      if (this._pageMode !== 'chat') return;
      if (!this._isInsideInputArea(event.target)) return;
      this._triggerTyping();
    }

    _handleFocusOut(event) {
      if (!this._isInsideInputArea(event.target)) return;
      if (this._state === 'typing') {
        clearTimeout(this._typingTimer);
        this._typingTimer = setTimeout(() => {
          if (this._state === 'typing') {
            this._setState('idle');
          }
        }, 280);
      }
    }

    /**
     * 触发 typing 状态并在停止输入 1.5 秒后自动回落 idle
     */
    _triggerTyping() {
      if (this._state === 'thinking') return;

      clearTimeout(this._deliveredTimer);
      this._setState('typing');

      clearTimeout(this._typingTimer);
      this._typingTimer = setTimeout(() => {
        if (this._state === 'typing') {
          this._setState('idle');
        }
      }, TYPING_IDLE_DELAY_MS);
    }

    /**
     * 状态切换并广播
     * @param {'idle' | 'typing' | 'thinking' | 'delivered'} nextState
     */
    _setState(nextState) {
      if (nextState === this._state) return;
      const prevState = this._state;
      this._state = nextState;

      this._stateListeners.forEach((cb) => {
        try {
          cb(nextState, prevState);
        } catch (err) {
          console.warn('[GHB DomLocator] onStateChange 回调异常:', err);
        }
      });
    }
  }

  GHB.DomLocator = DomLocator;
  GHB.INPUT_BOX_PRIMARY_SELECTORS = INPUT_BOX_PRIMARY_SELECTORS;
  GHB.forwardWheelToChatScroller = forwardWheelToChatScroller;
  GHB.normalizeGeminiSubPath = normalizeGeminiSubPath;
})(typeof globalThis !== 'undefined' ? globalThis : window);
