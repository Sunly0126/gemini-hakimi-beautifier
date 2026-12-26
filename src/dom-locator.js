/**
 * Gemini Hakimi Beautifier - 输入框高鲁棒定位与 AI 生命周期状态监测模块（阶段 2.6 性能优化版）
 *
 * 优化重点：
 * 1. MutationObserver 回调强制 200ms 节流（throttle），并收敛监听属性，避免 Gemini 流式打字期间高频触发。
 * 2. 缓存已定位到的输入框 DOM 引用：若缓存节点仍 isConnected === true 且尺寸位置未变，
 *    直接跳过重复选择器查询、样式重算与下游通知，零多余重排。
 * 3. ResizeObserver 仅精准观察输入框节点本身，移除全局 scroll 捕获监听与 document.body 尺寸监听，
 *    彻底释放长对话滚动与流式输出时的主线程压力。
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

  /** MutationObserver 回调最小节流间隔（ms） */
  const MUTATION_THROTTLE_MS = 200;
  /** 触发坐标同步的最小像素阈值，避免亚像素抖动引起无效重绘 */
  const RECT_EPSILON = 0.5;
  /** 停止打字后回落 idle 的超时时间（ms） */
  const TYPING_IDLE_DELAY_MS = 1500;
  /** 思考结束触发 delivered 后回落 idle 的超时时间（ms） */
  const DELIVERED_IDLE_DELAY_MS = 3000;
  /** 发送瞬间乐观切入 thinking 后，若未检测到真正生成的自动回落超时（ms） */
  const OPTIMISTIC_THINKING_TTL_MS = 2500;

  /**
   * 读取元素可视区域快照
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
      this._stopBtnEl = null;
      this._lastRect = null;
      this._state = 'idle';

      this._inputListeners = new Set();
      this._stateListeners = new Set();

      this._mutationObserver = null;
      this._resizeObserver = null;
      this._observedResizeTarget = null;

      // MutationObserver 200ms 节流状态
      this._lastMutationRunAt = 0;
      this._mutationThrottleTimer = null;

      this._rafId = null;
      this._pendingReason = '';
      this._settleTimer = null;
      this._typingTimer = null;
      this._deliveredTimer = null;
      this._optimisticThinkingUntil = 0;
      this._optimisticThinkingTimer = null;

      this._boundScheduleResize = () => this._scheduleRefresh('resize', true);
      this._boundFocusIn = (e) => this._handleFocusIn(e);
      this._boundFocusOut = (e) => this._handleFocusOut(e);
      this._boundInputActivity = (e) => this._handleInputActivity(e);
      this._boundKeyDown = (e) => this._handleKeyDown(e);
      this._boundClick = (e) => this._handleClick(e);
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
            this._onMutationThrottled();
          });
          // 收敛属性观察范围，避开高频内联 style 动画与无关 class 抖动
          this._mutationObserver.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['aria-label', 'hidden']
          });
        }

        if (typeof ResizeObserver === 'function' && !this._resizeObserver) {
          this._resizeObserver = new ResizeObserver(() => {
            this._scheduleRefresh('element-resize', false);
          });
        }

        this._refreshNow('init');
      };

      if (document.body) {
        bootObservers();
      } else {
        document.addEventListener('DOMContentLoaded', bootObservers, { once: true });
      }

      global.addEventListener('resize', this._boundScheduleResize, { passive: true });
      global.addEventListener('popstate', this._boundScheduleResize, { passive: true });

      // 文档级事件委托监听输入与发送交互，天然免疫 SPA 节点重建
      document.addEventListener('focusin', this._boundFocusIn, true);
      document.addEventListener('focusout', this._boundFocusOut, true);
      document.addEventListener('input', this._boundInputActivity, true);
      document.addEventListener('keydown', this._boundKeyDown, true);
      document.addEventListener('click', this._boundClick, true);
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
      clearTimeout(this._mutationThrottleTimer);
      clearTimeout(this._settleTimer);
      clearTimeout(this._typingTimer);
      clearTimeout(this._deliveredTimer);
      clearTimeout(this._optimisticThinkingTimer);
      this._mutationThrottleTimer = null;
      this._optimisticThinkingUntil = 0;
      this._optimisticThinkingTimer = null;

      global.removeEventListener('resize', this._boundScheduleResize);
      global.removeEventListener('popstate', this._boundScheduleResize);
      document.removeEventListener('focusin', this._boundFocusIn, true);
      document.removeEventListener('focusout', this._boundFocusOut, true);
      document.removeEventListener('input', this._boundInputActivity, true);
      document.removeEventListener('keydown', this._boundKeyDown, true);
      document.removeEventListener('click', this._boundClick, true);
    }

    /**
     * 订阅输入框容器与坐标变化
     * @param {(payload: { element: HTMLElement | null, editor: HTMLElement | null, rect: ReturnType<typeof readRect>, isConnected: boolean, reason: string }) => void} callback
     * @returns {() => void}
     */
    onInputBoxChange(callback) {
      if (typeof callback !== 'function') return () => {};
      this._inputListeners.add(callback);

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
     * 对 MutationObserver 回调执行严格 200ms 节流（leading + trailing），合并流式输出期间的高频 DOM 变动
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
     * 校验候选元素是否为完整的输入框圆角卡片容器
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
     * 全量定位输入框卡片容器（仅在首次定位或缓存节点失效时调用）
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

      const editor = this._findEditor(document);
      const fallbackCard = this._findCardByAncestorWalk(editor);
      return { element: fallbackCard, editor };
    }

    /**
     * rAF 合并调度刷新
     * @param {string} reason
     * @param {boolean} scheduleSettle 是否在 320ms 后复检（仅用于窗口 resize 或节点切换后的过渡动画）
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
     * 优先走缓存快路径校验已定位输入框；若节点仍连接且坐标未变，直接跳过全量查询与下游通知
     * @param {string} reason
     */
    _refreshNow(reason) {
      let element = this._inputBoxEl;
      let editor = this._editorEl;
      let nextRect = null;

      // 快路径：缓存节点仍在 DOM 树中且有有效可见尺寸，无需跑任何 querySelectorAll
      if (element && element.isConnected) {
        nextRect = readRect(element);
        if (nextRect && nextRect.width >= 220 && nextRect.height >= 44) {
          if (!editor || !editor.isConnected) {
            editor = this._findEditor(element);
          }

          if (editor === this._editorEl && isSameRect(nextRect, this._lastRect)) {
            // 节点与尺寸位置均未变化：跳过一切重算与广播，仅轻量检测 AI 生成态
            this._checkThinkingState();
            return;
          }
        } else {
          // 节点暂时隐藏或尺寸异常，走完整定位兜底
          element = null;
          nextRect = null;
        }
      } else {
        element = null;
      }

      // 慢路径：仅在首次加载或 SPA 替换销毁旧节点时重新全量查询
      if (!element) {
        const located = this._locateInputBox();
        element = located.element;
        editor = located.editor;
        nextRect = readRect(element);
      }

      // 动态更新 ResizeObserver，仅精准监听当前输入框节点本身（绝不监听 document.body）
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

        // 仅当输入框发生实际位移或节点切换时安排一次过渡结束复检（如居中态 <-> 吸底态动画）
        if (reason !== 'settle' && (elementChanged || (nextRect && reason === 'mutation'))) {
          clearTimeout(this._settleTimer);
          this._settleTimer = setTimeout(() => {
            this._refreshNow('settle');
          }, 320);
        }
      }

      this._checkThinkingState();
    }

    /**
     * 检查页面内是否存在可见的“停止生成”按钮（优先复用已缓存按钮引用，避免重复全树查询）
     */
    _detectThinkingNow() {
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

      // 优先仅在输入框紧凑容器子树内用复合选择器单次查找，彻底避免扫描长对话历史 DOM 树
      const compactScope =
        this._inputBoxEl && this._inputBoxEl.isConnected
          ? this._inputBoxEl.closest('input-area-v2, bard-input-area, input-container') ||
            this._inputBoxEl
          : document;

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
     * 根据停止生成按钮状态更新 thinking -> delivered -> idle 生命周期
     */
    _checkThinkingState() {
      const isThinking = this._detectThinkingNow();

      if (isThinking) {
        this._clearOptimisticThinking();
        clearTimeout(this._typingTimer);
        clearTimeout(this._deliveredTimer);
        this._setState('thinking');
        return;
      }

      if (this._state === 'thinking') {
        // 发送后的 2.5s 乐观等待期内，等待“停止生成”按钮渲染出来，不提前误判 delivered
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

    /**
     * 清理发送瞬时的乐观思考等待态
     */
    _clearOptimisticThinking() {
      this._optimisticThinkingUntil = 0;
      clearTimeout(this._optimisticThinkingTimer);
      this._optimisticThinkingTimer = null;
    }

    /**
     * 发消息瞬间（0ms）乐观切入 thinking；若 2.5 秒后仍未检测到真正生成则温和回落 idle
     */
    _triggerOptimisticThinking() {
      if (this._state === 'thinking' && this._detectThinkingNow()) {
        return;
      }

      clearTimeout(this._typingTimer);
      clearTimeout(this._deliveredTimer);
      this._optimisticThinkingUntil = performance.now() + OPTIMISTIC_THINKING_TTL_MS;
      this._setState('thinking');

      clearTimeout(this._optimisticThinkingTimer);
      this._optimisticThinkingTimer = setTimeout(() => {
        this._optimisticThinkingTimer = null;
        this._optimisticThinkingUntil = 0;
        if (this._state === 'thinking' && !this._detectThinkingNow()) {
          this._setState('idle');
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
      if (!this._isInsideInputArea(event.target)) return;
      this._triggerTyping();
    }

    _handleInputActivity(event) {
      if (!this._isInsideInputArea(event.target)) return;
      this._triggerTyping();
      this._scheduleRefresh('input', false);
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
