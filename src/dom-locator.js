/**
 * Gemini Hakimi Beautifier - 输入框高鲁棒定位与 AI 生命周期状态监测模块（阶段 2/4）
 *
 * 设计目标：
 * 1. 不依赖 Google 易变混淆短类名，优先基于语义标签、属性与卡片结构特征定位输入框完整卡片。
 * 2. 结合 MutationObserver + ResizeObserver + window.resize（rAF 节流）追踪 SPA 切换、
 *    窗口缩放及多行输入/贴图撑高引起的坐标变化。
 * 3. 提供干净的订阅接口 onInputBoxChange / onStateChange，直接供本阶段边框与阶段 3 桌宠使用。
 */
(function initGHBDomLocator(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});

  /**
   * 输入框主选择器数组（按优先级从高到低排列，便于实测微调）
   * 仅使用语义自定义标签与稳定结构特征，不包含混淆类名。
   */
  const INPUT_BOX_PRIMARY_SELECTORS = Object.freeze([
    'input-area-v2 .text-input-field',
    'input-area-v2 .input-area-container',
    'input-container .text-input-field',
    '.text-input-field',
    'input-area-v2',
    'bard-input-area .input-area-container',
    'bard-input-area',
    'input-container .input-area-container'
  ]);

  /** 编辑器元素兜底选择器（用于向上回溯查找完整卡片容器及监听打字事件） */
  const EDITOR_SELECTORS = Object.freeze([
    'rich-textarea [contenteditable="true"]',
    'rich-textarea',
    '[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]',
    'textarea'
  ]);

  /** “停止生成”按钮与流式输出语义特征选择器（用于侦测 AI thinking 状态） */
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

  /** 触发坐标同步的最小像素阈值，避免亚像素抖动引起无效重绘 */
  const RECT_EPSILON = 0.5;
  /** 停止打字后回落 idle 的超时时间（ms） */
  const TYPING_IDLE_DELAY_MS = 1500;
  /** 思考结束触发 delivered 后回落 idle 的超时时间（ms） */
  const DELIVERED_IDLE_DELAY_MS = 3000;

  /**
   * 读取元素可视区域快照（纯对象，方便跨模块传递）
   * @param {Element | null} el
   */
  function readRect(el) {
    if (!el || !el.isConnected) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return {
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      left: r.left,
      width: r.width,
      height: r.height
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
   * 判断元素在视口内是否可见（非 display:none / visibility:hidden / 0 尺寸）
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
    } catch (_err) {
      return false;
    }
    return true;
  }

  class DomLocator {
    constructor() {
      this._started = false;
      this._inputBoxEl = null;
      this._editorEl = null;
      this._lastRect = null;
      this._state = 'idle';

      this._inputListeners = new Set();
      this._stateListeners = new Set();

      this._mutationObserver = null;
      this._resizeObserver = null;
      this._observedResizeTarget = null;

      this._rafId = null;
      this._pendingReason = '';
      this._settleTimer = null;
      this._typingTimer = null;
      this._deliveredTimer = null;

      this._boundScheduleResize = () => this._scheduleRefresh('resize', true);
      this._boundScheduleScroll = () => this._scheduleRefresh('scroll', false);
      this._boundFocusIn = (e) => this._handleFocusIn(e);
      this._boundFocusOut = (e) => this._handleFocusOut(e);
      this._boundInputActivity = (e) => this._handleInputActivity(e);
    }

    /**
     * 启动定位追踪与 AI 状态监测
     */
    start() {
      if (this._started) return;
      this._started = true;

      const bootObservers = () => {
        if (!document.body) return;

        if (!this._mutationObserver) {
          this._mutationObserver = new MutationObserver(() => {
            this._scheduleRefresh('mutation', true);
          });
          this._mutationObserver.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'aria-label', 'hidden', 'style']
          });
        }

        if (typeof ResizeObserver === 'function' && !this._resizeObserver) {
          this._resizeObserver = new ResizeObserver(() => {
            this._scheduleRefresh('element-resize', false);
          });
          this._resizeObserver.observe(document.body);
        }

        this._refreshNow('init');
      };

      if (document.body) {
        bootObservers();
      } else {
        document.addEventListener('DOMContentLoaded', bootObservers, { once: true });
      }

      global.addEventListener('resize', this._boundScheduleResize, { passive: true });
      global.addEventListener('scroll', this._boundScheduleScroll, { passive: true, capture: true });
      global.addEventListener('popstate', this._boundScheduleResize, { passive: true });

      // 使用文档级事件委托监听输入交互，天然免疫 SPA 节点重建
      document.addEventListener('focusin', this._boundFocusIn, true);
      document.addEventListener('focusout', this._boundFocusOut, true);
      document.addEventListener('input', this._boundInputActivity, true);
    }

    /**
     * 销毁观察器与事件监听
     */
    destroy() {
      if (!this._started) return;
      this._started = false;

      if (this._mutationObserver) {
        this._mutationObserver.disconnect();
        this._mutationObserver = null;
      }
      if (this._resizeObserver) {
        this._resizeObserver.disconnect();
        this._resizeObserver = null;
        this._observedResizeTarget = null;
      }
      if (this._rafId !== null) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
      clearTimeout(this._settleTimer);
      clearTimeout(this._typingTimer);
      clearTimeout(this._deliveredTimer);

      global.removeEventListener('resize', this._boundScheduleResize);
      global.removeEventListener('scroll', this._boundScheduleScroll, true);
      global.removeEventListener('popstate', this._boundScheduleResize);
      document.removeEventListener('focusin', this._boundFocusIn, true);
      document.removeEventListener('focusout', this._boundFocusOut, true);
      document.removeEventListener('input', this._boundInputActivity, true);
    }

    /**
     * 订阅输入框容器与坐标变化（阶段 2 边框 & 阶段 3 桌宠统一调用）
     * @param {(payload: { element: HTMLElement | null, editor: HTMLElement | null, rect: ReturnType<typeof readRect>, isConnected: boolean, reason: string }) => void} callback
     * @returns {() => void} 取消订阅函数
     */
    onInputBoxChange(callback) {
      if (typeof callback !== 'function') return () => {};
      this._inputListeners.add(callback);

      // 立即同步当前快照
      callback({
        element: this._inputBoxEl,
        editor: this._editorEl,
        rect: this._lastRect ? { ...this._lastRect } : null,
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
     * @returns {() => void} 取消订阅函数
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
        rect: this._lastRect ? { ...this._lastRect } : null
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
     * 查找当前页面内的输入编辑器元素
     * @returns {HTMLElement | null}
     */
    _findEditor(scope = document) {
      for (const selector of EDITOR_SELECTORS) {
        const list = scope.querySelectorAll(selector);
        for (const candidate of list) {
          if (candidate instanceof HTMLElement && isElementVisible(candidate)) {
            return candidate;
          }
        }
      }
      return null;
    }

    /**
     * 校验候选元素是否为完整的输入框圆角卡片容器（包含编辑区与工具按钮，且非整屏壳体）
     * @param {Element | null} el
     */
    _isValidInputCard(el) {
      if (!(el instanceof HTMLElement) || !isElementVisible(el)) return false;

      const tag = el.tagName.toLowerCase();
      if (tag === 'html' || tag === 'body' || tag === 'main' || tag === 'chat-window') {
        return false;
      }

      const rect = el.getBoundingClientRect();
      const vw = global.innerWidth || 1280;
      const vh = global.innerHeight || 800;

      // 宽度至少 220px，高度至少 44px 且不能大于视口高度的 72%
      if (rect.width < 220 || rect.height < 44 || rect.height > vh * 0.72) {
        return false;
      }
      // 避免误选中横跨整屏宽度的外层布局条（窄屏允许较宽）
      if (vw >= 960 && rect.width > vw * 0.94) {
        return false;
      }

      // 必须包含输入编辑区
      const hasEditor = Boolean(
        el.querySelector('rich-textarea, [contenteditable="true"], textarea')
      );
      if (!hasEditor) return false;

      // 必须包含操作按钮（确保套住含底部工具栏/发送按钮的完整卡片，而不是仅文字区）
      const hasButton = Boolean(el.querySelector('button, [role="button"]'));
      return hasButton;
    }

    /**
     * 兜底策略：从编辑器元素向上回溯查找最贴合的完整圆角卡片容器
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

            // 优先锁定带有明显圆角与背景/边框的原生卡片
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
     * 高鲁棒查找输入框卡片容器：主选择器数组优先，未命中则向上回溯兜底
     * @returns {{ element: HTMLElement | null, editor: HTMLElement | null }}
     */
    _locateInputBox() {
      for (const selector of INPUT_BOX_PRIMARY_SELECTORS) {
        const candidates = document.querySelectorAll(selector);
        for (const el of candidates) {
          if (this._isValidInputCard(el)) {
            const editor = this._findEditor(el) || this._findEditor(document);
            return { element: el, editor };
          }
        }
      }

      // 兜底：从编辑区向上回溯
      const editor = this._findEditor(document);
      const fallbackCard = this._findCardByAncestorWalk(editor);
      return { element: fallbackCard, editor };
    }

    /**
     * rAF 节流调度位置与状态刷新
     * @param {string} reason
     * @param {boolean} scheduleSettle 是否在 320ms 后复检（适配居中态 ↔ 吸底态过渡动画）
     */
    _scheduleRefresh(reason, scheduleSettle) {
      this._pendingReason = reason;
      if (this._rafId === null) {
        this._rafId = requestAnimationFrame(() => {
          this._rafId = null;
          this._refreshNow(this._pendingReason || 'raf');
        });
      }

      if (scheduleSettle) {
        clearTimeout(this._settleTimer);
        this._settleTimer = setTimeout(() => {
          this._refreshNow('settle');
        }, 320);
      }
    }

    /**
     * 立即重新定位输入框并同步 AI 思考状态
     * @param {string} reason
     */
    _refreshNow(reason) {
      const { element, editor } = this._locateInputBox();
      const nextRect = readRect(element);

      // 动态更新 ResizeObserver 监听目标，精准感知多行输入或贴图撑高
      if (this._resizeObserver && element !== this._observedResizeTarget) {
        if (this._observedResizeTarget) {
          try {
            this._resizeObserver.unobserve(this._observedResizeTarget);
          } catch (_err) {
            // 忽略已卸载节点异常
          }
        }
        if (element) {
          this._resizeObserver.observe(element);
        }
        this._observedResizeTarget = element;
      }

      const elementChanged = element !== this._inputBoxEl || editor !== this._editorEl;
      const rectChanged = !isSameRect(nextRect, this._lastRect);

      this._inputBoxEl = element;
      this._editorEl = editor;
      this._lastRect = nextRect;

      if (elementChanged || rectChanged) {
        const payload = {
          element,
          editor,
          rect: nextRect ? { ...nextRect } : null,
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
      }

      // 同步检查 AI 是否处于生成中（thinking）或刚生成完毕（delivered）
      this._checkThinkingState();
    }

    /**
     * 检查页面内是否存在可见的“停止生成”按钮，驱动 thinking / delivered 状态切换
     */
    _detectThinkingNow() {
      for (const selector of STOP_BUTTON_SELECTORS) {
        const nodes = document.querySelectorAll(selector);
        for (const node of nodes) {
          const btn = node.closest ? node.closest('button, [role="button"]') || node : node;
          if (isElementVisible(btn)) {
            return true;
          }
        }
      }
      return false;
    }

    /**
     * 根据停止生成按钮状态更新 thinking -> delivered -> idle 生命周期
     */
    _checkThinkingState() {
      const isThinking = this._detectThinkingNow();

      if (isThinking) {
        clearTimeout(this._typingTimer);
        clearTimeout(this._deliveredTimer);
        this._setState('thinking');
        return;
      }

      // 从 thinking 结束的瞬间，触发一次 delivered，并在 3 秒后自动回落 idle
      if (this._state === 'thinking') {
        this._setState('delivered');
        clearTimeout(this._deliveredTimer);
        this._deliveredTimer = setTimeout(() => {
          if (this._state === 'delivered') {
            this._setState('idle');
          }
        }, DELIVERED_IDLE_DELAY_MS);
      }
    }

    /**
     * 判断事件目标是否属于当前输入框编辑区
     * @param {EventTarget | null} target
     */
    _isInsideInputArea(target) {
      if (!(target instanceof Node)) return false;
      if (this._editorEl && this._editorEl.contains(target)) return true;
      if (this._inputBoxEl && this._inputBoxEl.contains(target)) {
        // 确认是输入元素而非普通按钮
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
      if (!this._isInsideInputArea(event.target)) return;
      this._triggerTyping();
    }

    _handleInputActivity(event) {
      if (!this._isInsideInputArea(event.target)) return;
      this._triggerTyping();
      // 输入多行文字或粘贴内容可能改变输入框高度，同步触发一次坐标刷新
      this._scheduleRefresh('input', false);
    }

    _handleFocusOut(event) {
      if (!this._isInsideInputArea(event.target)) return;
      // 失焦后若仍在 typing，缩短回落时间避免焦点离开后状态滞留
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
      // AI 正在思考生成时优先保持 thinking 状态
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
     * 状态切换并广播（同时输出 console.debug 方便开发调试验证）
     * @param {'idle' | 'typing' | 'thinking' | 'delivered'} nextState
     */
    _setState(nextState) {
      if (nextState === this._state) return;
      const prevState = this._state;
      this._state = nextState;

      console.debug('[GHB State]', nextState);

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
})(typeof globalThis !== 'undefined' ? globalThis : window);
