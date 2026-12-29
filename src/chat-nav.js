/**
 * Gemini Hakimi Beautifier - 右侧极简长对话导航目录模块
 *
 * 设计要点：
 * 1. 全量封装在 Shadow DOM（#ghb-nav-host）内，类名统一带 ghb-nav- 前缀，零样式污染。
 * 2. 仅在对话轮数 >= 2 且满足开关与宽屏条件时显示；平时为右侧极细低透明导轨，悬停丝滑展开磨砂目录卡片。
 * 3. 400ms 防抖扫描 + 快照差异比对 + AI 流式输出期抑制重绘，长对话零卡顿。
 * 4. 结合 IntersectionObserver 与节流滚动计算实时高亮当前阅读轮次，点击平滑定位并叠加 1.2s 淡光闪动提示。
 * 5. 支持单轮对话原地自定义命名（独立持久化于 chrome.storage.local 的 ghb_nav_labels，按对话隔离并限 100 条 LRU）。
 */
(function initGHBChatNav(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});
  const Config = GHB.Config;

  const HOST_ID = 'ghb-nav-host';
  const LABELS_STORAGE_KEY = 'ghb_nav_labels';
  const MAX_STORED_CONVERSATIONS = 100;
  const MAX_CUSTOM_LABEL_LEN = 60;

  const NARROW_BREAKPOINT_PX = 900;
  const MIN_TURNS_TO_SHOW = 2;
  const SCAN_DEBOUNCE_MS = 400;
  const HOVER_COLLAPSE_DELAY_MS = 260;
  const SCROLL_PROTECT_MS = 420;
  const SCROLL_THROTTLE_MS = 160;
  const JUMP_LOCK_MS = 500;
  const JUMP_ALIGN_TOLERANCE_PX = 24;
  const JUMP_CALIBRATE_MAX_RETRIES = 5;
  const JUMP_CALIBRATE_MAX_MS = 450;
  const JUMP_STABLE_FRAMES_REQUIRED = 2;
  const JUMP_INSTANT_SPAN_SCREENS = 2;
  const JUMP_SMOOTH_SETTLE_MAX_MS = 260;
  const JUMP_FLASH_MS = 1200;
  const CLEAR_CONFIRM_TTL_MS = 3000;
  const MAX_RAIL_DOTS = 24;

  /** 手动键盘滚动中断校准的按键集合 */
  const SCROLL_INTERRUPT_KEYS = new Set([
    'ArrowUp',
    'ArrowDown',
    'PageUp',
    'PageDown',
    'Home',
    'End',
    ' ',
    'Spacebar'
  ]);

  /** 稳定语义的用户提问节点选择器（按优先级降序，不依赖易变混淆类名） */
  const USER_QUERY_PRIMARY_SELECTOR = 'user-query';
  const USER_QUERY_FALLBACK_SELECTOR =
    '[data-message-author-role="user"], .user-query-container';

  /** 第 1 层：精准正文容器集合（全部命中并合并，绝不因首个空节点提前中断） */
  const QUERY_TEXT_PRECISE_SELECTOR =
    '.query-text, .query-text-line, [data-test-id="query-text"], .user-query-text, .query-text-content';

  /** 第 2 层：用户提问主体内容容器集合 */
  const QUERY_CONTENT_SCOPE_SELECTOR =
    'user-query-content, .user-query-bubble-with-background, .query-content';

  /** 聊天历史滚动容器候选选择器 */
  const SCROLLER_SELECTORS = Object.freeze([
    'infinite-scroller',
    '.chat-history-scroll-container',
    'chat-window-content',
    'main'
  ]);

  /** 提取文本时应跳过的非正文/交互控件/附件文件名节点 */
  const IGNORED_TEXT_SELECTOR = [
    'script',
    'style',
    'noscript',
    'svg',
    'mat-icon',
    '.mat-icon',
    'button',
    '[role="button"]',
    'mat-tooltip-component',
    '.cdk-visually-hidden',
    '.sr-only',
    '.visually-hidden',
    'uploader-file-preview',
    'user-query-file-preview',
    '.file-preview',
    '.file-name',
    '.attachment-name'
  ].join(', ');

  /** 需要剥离的独立原生按钮/无障碍噪音词（整段匹配） */
  const NOISE_EXACT_RE =
    /^(you said|你说|您说|edit|edit prompt|copy|copy prompt|编辑|修改|复制|展开|收起|show more|show less|more|less|download|下载|preview|预览)$/i;

  /** 需要从正文开头剥离的无障碍前缀（如 "You said: ..." / "你说 ..."） */
  const NOISE_PREFIX_RE = /^(?:you said|你说|您说)\s*[:：]?\s*/i;

  /** 纯图片/常见附件文件名特征（避免把截图文件名误当正文） */
  const FILENAME_ONLY_RE =
    /^[\w\u4e00-\u9fa5.\-()\s]{1,100}\.(?:png|jpe?g|webp|gif|bmp|svg|heic|heif|avif|ico|tiff?)$/i;

  /** 图标 SVG（回到顶部 / 回到底部 / 目录 / 编辑 / 清空命名） */
  const ICON_TOP_SVG =
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 3.25H12.5M8 13V5.5M8 5.5L4.75 8.75M8 5.5L11.25 8.75" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const ICON_BOTTOM_SVG =
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 12.75H12.5M8 3V10.5M8 10.5L4.75 7.25M8 10.5L11.25 7.25" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const ICON_LIST_SVG =
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 4.25H13M3 8H10.5M3 11.75H8.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';

  const ICON_EDIT_SVG =
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M11.4 2.6a1.45 1.45 0 0 1 2.05 2.05L6.1 12l-2.9.85.85-2.9 7.35-7.35Z" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const ICON_CLEAR_LABELS_SVG =
    '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.25 4.5h9.5M6.25 4.5V3.4c0-.5.4-.9.9-.9h1.7c.5 0 .9.4.9.9v1.1m-5.1 0 .5 8c.04.55.5.98 1.05.98h3.6c.55 0 1.01-.43 1.05-.98l.5-8" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  /**
   * 构建 Shadow DOM 内部隔离样式（自动适配浅色/深色护眼主题）
   */
  function buildNavStyles() {
    return `
      :host {
        all: initial;
        position: fixed;
        top: 0;
        left: 0;
        width: 0;
        height: 0;
        overflow: visible;
        pointer-events: none !important;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        display: block;
      }

      *, *::before, *::after {
        box-sizing: border-box;
      }

      /* 浅色主题变量（默认） */
      .ghb-nav-root {
        --ghb-nav-rail-bg: rgba(74, 88, 96, 0.08);
        --ghb-nav-rail-border: rgba(74, 88, 96, 0.14);
        --ghb-nav-dot: rgba(66, 82, 92, 0.56);
        --ghb-nav-dot-active: #5a8f74;
        --ghb-nav-dot-glow: rgba(90, 143, 116, 0.42);
        --ghb-nav-bookmark: #c6914b;
        --ghb-nav-bookmark-soft: rgba(198, 145, 75, 0.22);

        --ghb-nav-card-bg: rgba(250, 248, 244, 0.86);
        --ghb-nav-card-border: rgba(34, 48, 56, 0.12);
        --ghb-nav-card-shadow:
          0 14px 36px rgba(18, 28, 36, 0.14),
          0 2px 10px rgba(18, 28, 36, 0.06),
          inset 0 1px 0 rgba(255, 255, 255, 0.72);
        --ghb-nav-text: #222930;
        --ghb-nav-text-muted: rgba(34, 41, 48, 0.56);
        --ghb-nav-divider: rgba(34, 48, 56, 0.085);
        --ghb-nav-hover-bg: rgba(90, 143, 116, 0.1);
        --ghb-nav-active-bg: rgba(90, 143, 116, 0.17);
        --ghb-nav-accent: #477d62;
        --ghb-nav-num-bg: rgba(34, 48, 56, 0.065);
        --ghb-nav-num-active-bg: rgba(71, 125, 98, 0.18);
        --ghb-nav-btn-bg: rgba(34, 48, 56, 0.06);
        --ghb-nav-btn-hover: rgba(71, 125, 98, 0.16);
        --ghb-nav-danger-bg: rgba(196, 86, 86, 0.14);
        --ghb-nav-danger-text: #b84242;
        --ghb-nav-input-bg: rgba(255, 255, 255, 0.9);
        --ghb-nav-input-border: rgba(71, 125, 98, 0.52);
        --ghb-nav-scroll-thumb: rgba(34, 48, 56, 0.2);

        position: fixed;
        right: 8px;
        top: 48%;
        transform: translateY(-50%);
        display: flex;
        align-items: center;
        justify-content: flex-end;
        pointer-events: none !important;
        user-select: none;
        -webkit-user-select: none;
        contain: layout style;
      }

      /* 深色主题变量 */
      .ghb-nav-root[data-theme="dark"] {
        --ghb-nav-rail-bg: rgba(235, 244, 248, 0.07);
        --ghb-nav-rail-border: rgba(235, 244, 248, 0.12);
        --ghb-nav-dot: rgba(220, 232, 238, 0.52);
        --ghb-nav-dot-active: #8cc9aa;
        --ghb-nav-dot-glow: rgba(140, 201, 170, 0.45);
        --ghb-nav-bookmark: #dfb06c;
        --ghb-nav-bookmark-soft: rgba(223, 176, 108, 0.26);

        --ghb-nav-card-bg: rgba(24, 28, 35, 0.86);
        --ghb-nav-card-border: rgba(255, 255, 255, 0.14);
        --ghb-nav-card-shadow:
          0 16px 42px rgba(0, 0, 0, 0.42),
          0 2px 10px rgba(0, 0, 0, 0.24),
          inset 0 1px 0 rgba(255, 255, 255, 0.12);
        --ghb-nav-text: #edf2f5;
        --ghb-nav-text-muted: rgba(226, 236, 240, 0.58);
        --ghb-nav-divider: rgba(255, 255, 255, 0.09);
        --ghb-nav-hover-bg: rgba(140, 201, 170, 0.12);
        --ghb-nav-active-bg: rgba(140, 201, 170, 0.2);
        --ghb-nav-accent: #9bd6b8;
        --ghb-nav-num-bg: rgba(255, 255, 255, 0.08);
        --ghb-nav-num-active-bg: rgba(140, 201, 170, 0.24);
        --ghb-nav-btn-bg: rgba(255, 255, 255, 0.07);
        --ghb-nav-btn-hover: rgba(140, 201, 170, 0.2);
        --ghb-nav-danger-bg: rgba(228, 114, 114, 0.2);
        --ghb-nav-danger-text: #f3a6a6;
        --ghb-nav-input-bg: rgba(16, 20, 26, 0.88);
        --ghb-nav-input-border: rgba(155, 214, 184, 0.56);
        --ghb-nav-scroll-thumb: rgba(255, 255, 255, 0.22);
      }

      .ghb-nav-root.ghb-nav-hidden {
        display: none;
      }

      /* 收起态：右侧极细轻盈导轨（紧凑窄热区 + 默认透明度 0.35，绝不遮挡正文或滚动条） */
      .ghb-nav-rail {
        position: relative;
        z-index: 2;
        display: flex;
        flex-direction: column;
        align-items: flex-end;
        justify-content: center;
        gap: 5px;
        padding: 6px 3px 6px 5px;
        min-height: 36px;
        max-height: 46vh;
        border-radius: 999px;
        background: transparent;
        pointer-events: auto;
        cursor: pointer;
        opacity: 0.35;
        transition: opacity 0.2s ease, transform 0.2s ease, background-color 0.2s ease;
      }

      .ghb-nav-rail:hover,
      .ghb-nav-root.ghb-nav-expanded .ghb-nav-rail {
        opacity: 0.92;
      }

      .ghb-nav-root.ghb-nav-expanded .ghb-nav-rail {
        opacity: 0;
        pointer-events: none !important;
        transform: translate3d(4px, 0, 0);
      }

      .ghb-nav-dot {
        display: block;
        width: 6px;
        height: 3px;
        border-radius: 999px;
        background: var(--ghb-nav-dot);
        transition: width 0.2s ease, background-color 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease;
        flex-shrink: 0;
      }

      .ghb-nav-dot.ghb-nav-dot-labeled {
        width: 9px;
        background: var(--ghb-nav-bookmark);
      }

      .ghb-nav-dot.ghb-nav-active {
        width: 14px;
        height: 3px;
        background: var(--ghb-nav-dot-active);
        box-shadow: 0 0 8px var(--ghb-nav-dot-glow);
      }

      /* 展开态：磨砂玻璃悬浮目录卡片（宽 236px，最大高度 58vh） */
      .ghb-nav-card {
        position: absolute;
        right: 0;
        top: 50%;
        width: 236px;
        max-height: 58vh;
        border-radius: 15px;
        border: 1px solid var(--ghb-nav-card-border);
        background: var(--ghb-nav-card-bg);
        backdrop-filter: blur(18px) saturate(145%);
        -webkit-backdrop-filter: blur(18px) saturate(145%);
        box-shadow: var(--ghb-nav-card-shadow);
        color: var(--ghb-nav-text);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        pointer-events: none !important;
        visibility: hidden;
        opacity: 0;
        transform: translate3d(10px, -50%, 0) scale(0.96);
        transform-origin: right center;
        transition:
          opacity 0.18s ease,
          transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
          visibility 0s linear 0.2s;
        z-index: 3;
      }

      .ghb-nav-root.ghb-nav-expanded .ghb-nav-card {
        pointer-events: auto !important;
        visibility: visible;
        opacity: 1;
        transform: translate3d(0, -50%, 0) scale(1);
        transition:
          opacity 0.18s ease,
          transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
          visibility 0s linear 0s;
      }

      /* 顶部轻量标题 */
      .ghb-nav-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 9px 10px 8px 11px;
        border-bottom: 1px solid var(--ghb-nav-divider);
        flex-shrink: 0;
      }

      .ghb-nav-title {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        font-weight: 600;
        color: var(--ghb-nav-text);
        letter-spacing: 0.2px;
      }

      .ghb-nav-title svg {
        width: 13px;
        height: 13px;
        color: var(--ghb-nav-accent);
        flex-shrink: 0;
      }

      .ghb-nav-header-right {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
      }

      .ghb-nav-pos {
        font-size: 10.5px;
        font-variant-numeric: tabular-nums;
        color: var(--ghb-nav-text-muted);
      }

      .ghb-nav-clear-btn {
        height: 20px;
        min-width: 20px;
        padding: 0 4px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: var(--ghb-nav-text-muted);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 3px;
        cursor: pointer;
        font-family: inherit;
        font-size: 10px;
        line-height: 1;
        transition: background-color 0.14s ease, color 0.14s ease;
        outline: none;
      }

      .ghb-nav-clear-btn:hover,
      .ghb-nav-clear-btn:focus-visible {
        background: var(--ghb-nav-btn-bg);
        color: var(--ghb-nav-text);
      }

      .ghb-nav-clear-btn.ghb-nav-clear-armed {
        background: var(--ghb-nav-danger-bg);
        color: var(--ghb-nav-danger-text);
        padding: 0 6px;
        font-weight: 500;
      }

      .ghb-nav-clear-btn svg {
        width: 12px;
        height: 12px;
        display: block;
      }

      .ghb-nav-clear-btn.ghb-nav-hidden-el {
        display: none;
      }

      /* 提问列表滚动容器 */
      .ghb-nav-list {
        position: relative;
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 6px;
        display: flex;
        flex-direction: column;
        gap: 3px;
      }

      .ghb-nav-list::-webkit-scrollbar {
        width: 4px;
      }

      .ghb-nav-list::-webkit-scrollbar-track {
        background: transparent;
      }

      .ghb-nav-list::-webkit-scrollbar-thumb {
        background: var(--ghb-nav-scroll-thumb);
        border-radius: 999px;
      }

      /* 单条提问行容器（避免 button 嵌套 button，兼容原地编辑输入框；激活态与非激活态高度和边框完全一致） */
      .ghb-nav-row {
        position: relative;
        width: 100%;
        min-height: 30px;
        border: 0;
        border-radius: 9px;
        display: flex;
        align-items: center;
        gap: 2px;
        flex-shrink: 0;
        transition: background-color 0.14s ease;
      }

      .ghb-nav-row:not(.ghb-nav-editing) {
        height: 30px;
      }

      .ghb-nav-row::before {
        content: "";
        position: absolute;
        left: 2px;
        top: 7px;
        bottom: 7px;
        width: 2.5px;
        border-radius: 999px;
        background: transparent;
        transition: background-color 0.16s ease;
        pointer-events: none;
      }

      .ghb-nav-row:hover {
        background: var(--ghb-nav-hover-bg);
      }

      .ghb-nav-row.ghb-nav-active {
        background: var(--ghb-nav-active-bg);
      }

      .ghb-nav-row.ghb-nav-active::before {
        background: var(--ghb-nav-accent);
      }

      .ghb-nav-row.ghb-nav-editing {
        background: var(--ghb-nav-active-bg);
        padding: 4px 6px 4px 9px;
        gap: 6px;
      }

      /* 条目主点击区（固定高度 30px、零边框变化，避免粗细切换引起排版位移） */
      .ghb-nav-item {
        flex: 1;
        min-width: 0;
        height: 30px;
        border: 0;
        background: transparent;
        color: var(--ghb-nav-text);
        padding: 0 26px 0 9px;
        display: flex;
        align-items: center;
        gap: 6px;
        text-align: left;
        cursor: pointer;
        font-family: inherit;
        font-size: 12px;
        line-height: 18px;
        outline: none;
      }

      .ghb-nav-num {
        position: relative;
        flex-shrink: 0;
        min-width: 22px;
        height: 18px;
        padding: 0 4px;
        border-radius: 5px;
        background: var(--ghb-nav-num-bg);
        color: var(--ghb-nav-text-muted);
        font-size: 10.5px;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.14s ease, color 0.14s ease;
      }

      .ghb-nav-row.ghb-nav-active .ghb-nav-num {
        background: var(--ghb-nav-num-active-bg);
        color: var(--ghb-nav-accent);
      }

      /* 已自定义命名的极淡护眼小圆点书签微标 */
      .ghb-nav-mark {
        display: none;
        width: 5px;
        height: 5px;
        border-radius: 50%;
        background: var(--ghb-nav-bookmark);
        box-shadow: 0 0 0 2px var(--ghb-nav-bookmark-soft);
        flex-shrink: 0;
      }

      .ghb-nav-row.ghb-nav-custom .ghb-nav-mark {
        display: inline-block;
      }

      .ghb-nav-text {
        flex: 1;
        min-width: 0;
        line-height: 18px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-weight: 450;
      }

      .ghb-nav-row.ghb-nav-active .ghb-nav-text,
      .ghb-nav-row.ghb-nav-custom .ghb-nav-text {
        font-weight: 600;
      }

      /* 悬停轻柔浮现的极简编辑按钮 */
      .ghb-nav-edit-btn {
        position: absolute;
        right: 4px;
        top: 50%;
        transform: translateY(-50%);
        width: 20px;
        height: 20px;
        border: none;
        border-radius: 6px;
        background: transparent;
        color: var(--ghb-nav-text-muted);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        padding: 0;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.14s ease, background-color 0.14s ease, color 0.14s ease;
        outline: none;
      }

      .ghb-nav-row:hover .ghb-nav-edit-btn,
      .ghb-nav-row:focus-within .ghb-nav-edit-btn {
        opacity: 0.78;
        pointer-events: auto;
      }

      .ghb-nav-edit-btn:hover,
      .ghb-nav-edit-btn:focus-visible {
        opacity: 1 !important;
        background: var(--ghb-nav-btn-hover);
        color: var(--ghb-nav-accent);
      }

      .ghb-nav-edit-btn svg {
        width: 12px;
        height: 12px;
        display: block;
      }

      /* 原地紧凑单行输入框 */
      .ghb-nav-edit-input {
        flex: 1;
        min-width: 0;
        height: 23px;
        border-radius: 6px;
        border: 1px solid var(--ghb-nav-input-border);
        background: var(--ghb-nav-input-bg);
        color: var(--ghb-nav-text);
        font-family: inherit;
        font-size: 11.5px;
        padding: 0 7px;
        outline: none;
        user-select: text;
        -webkit-user-select: text;
      }

      .ghb-nav-edit-input::placeholder {
        color: var(--ghb-nav-text-muted);
      }

      /* 极简底部快捷栏 */
      .ghb-nav-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 7px 9px;
        border-top: 1px solid var(--ghb-nav-divider);
        flex-shrink: 0;
      }

      .ghb-nav-count {
        font-size: 11px;
        font-variant-numeric: tabular-nums;
        color: var(--ghb-nav-text-muted);
        padding-left: 2px;
      }

      .ghb-nav-actions {
        display: flex;
        align-items: center;
        gap: 5px;
      }

      .ghb-nav-action-btn {
        width: 26px;
        height: 24px;
        border-radius: 7px;
        border: none;
        background: var(--ghb-nav-btn-bg);
        color: var(--ghb-nav-text);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        padding: 0;
        transition: background-color 0.14s ease, color 0.14s ease, transform 0.12s ease;
        outline: none;
      }

      .ghb-nav-action-btn:hover,
      .ghb-nav-action-btn:focus-visible {
        background: var(--ghb-nav-btn-hover);
        color: var(--ghb-nav-accent);
      }

      .ghb-nav-action-btn:active {
        transform: scale(0.94);
      }

      .ghb-nav-action-btn svg {
        width: 14px;
        height: 14px;
        display: block;
      }

      @media (prefers-reduced-motion: reduce) {
        .ghb-nav-rail,
        .ghb-nav-dot,
        .ghb-nav-card,
        .ghb-nav-row,
        .ghb-nav-edit-btn,
        .ghb-nav-action-btn {
          transition: none !important;
        }
      }
    `;
  }

  /**
   * 格式化序号（01、02 ... 99、100）
   * @param {number} idx 0-based index
   * @returns {string}
   */
  function formatOrder(idx) {
    return String(idx + 1).padStart(2, '0');
  }

  /**
   * 从当前 location.pathname 提取稳定的 Gemini 对话 ID
   * 支持 /app/<id>、/u/0/app/<id>、/gem/<gemId>/<id>、/share/<id>；新建未落库对话返回 null
   * @param {string} [pathname]
   * @returns {string | null}
   */
  function extractConversationId(pathname) {
    const path = String(pathname || (global.location ? global.location.pathname : '') || '');
    const appMatch = path.match(/\/app\/([a-zA-Z0-9_-]{4,})/);
    if (appMatch) return appMatch[1];

    const gemMatch = path.match(/\/gem\/[^/]+\/([a-zA-Z0-9_-]{4,})/);
    if (gemMatch) return `gem_${gemMatch[1]}`;

    const shareMatch = path.match(/\/share\/([a-zA-Z0-9_-]{4,})/);
    if (shareMatch) return `share_${shareMatch[1]}`;

    return null;
  }

  /**
   * 读取独立的自定义命名存储（chrome.storage.local -> ghb_nav_labels）
   * @returns {Promise<Record<string, { updatedAt: number, labels: Record<string, string> }>>}
   */
  function loadAllLabelsStore() {
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        resolve({});
        return;
      }
      try {
        chrome.storage.local.get([LABELS_STORAGE_KEY], (result) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve({});
            return;
          }
          const raw = result && result[LABELS_STORAGE_KEY];
          resolve(raw && typeof raw === 'object' ? raw : {});
        });
      } catch (_err) {
        resolve({});
      }
    });
  }

  /**
   * 持久化自定义命名存储，并按 updatedAt 限制最多保留最近 100 个对话
   * @param {Record<string, { updatedAt: number, labels: Record<string, string> }>} rawStore
   * @returns {Promise<void>}
   */
  function saveAllLabelsStore(rawStore) {
    return new Promise((resolve) => {
      if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) {
        resolve();
        return;
      }

      // 清洗空记录并按 updatedAt 降序做 LRU 容量截断（最多 100 条）
      const entries = [];
      for (const [convId, record] of Object.entries(rawStore || {})) {
        if (!convId || !record || typeof record !== 'object' || !record.labels) continue;
        const cleanLabels = {};
        let hasAny = false;
        for (const [k, v] of Object.entries(record.labels)) {
          const text = typeof v === 'string' ? v.trim().slice(0, MAX_CUSTOM_LABEL_LEN) : '';
          if (text) {
            cleanLabels[String(k)] = text;
            hasAny = true;
          }
        }
        if (hasAny) {
          entries.push([
            convId,
            {
              updatedAt: Number.isFinite(Number(record.updatedAt)) ? Number(record.updatedAt) : Date.now(),
              labels: cleanLabels
            }
          ]);
        }
      }

      entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
      const trimmed = {};
      const limit = Math.min(entries.length, MAX_STORED_CONVERSATIONS);
      for (let i = 0; i < limit; i += 1) {
        trimmed[entries[i][0]] = entries[i][1];
      }

      try {
        chrome.storage.local.set({ [LABELS_STORAGE_KEY]: trimmed }, () => {
          const lastErr = chrome.runtime && chrome.runtime.lastError;
          if (lastErr) {
            const msg = String(lastErr.message || '');
            resolve({ ok: false, quota: /QUOTA|quota/i.test(msg) });
            return;
          }
          resolve({ ok: true });
        });
      } catch (_err) {
        resolve({ ok: false, quota: false });
      }
    });
  }

  /**
   * 清洗单个文本片段：移除零宽字符、合并空白、过滤原生按钮/无障碍噪音与纯图片文件名
   * @param {string} raw
   * @returns {string}
   */
  function cleanTextChunk(raw) {
    if (!raw) return '';
    const collapsed = String(raw)
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!collapsed) return '';
    if (NOISE_EXACT_RE.test(collapsed)) return '';
    if (FILENAME_ONLY_RE.test(collapsed)) return '';
    return collapsed;
  }

  /**
   * 检查文本节点是否落在当前扫描边界内的噪音元素里（绝不越界匹配外层祖先，且不误杀包裹正文的可折叠容器）
   * @param {Element | null} parent
   * @param {Element} boundary
   * @returns {boolean}
   */
  function isIgnoredWithinBoundary(parent, boundary) {
    let cur = parent;
    while (cur) {
      if (cur.matches && cur.matches(IGNORED_TEXT_SELECTOR)) {
        // 若是包裹提问正文的 [role="button"] 可折叠容器，不误杀其内部正文
        if (
          cur.getAttribute('role') === 'button' &&
          cur.tagName !== 'BUTTON' &&
          cur.querySelector('.query-text, .query-text-line, p')
        ) {
          // 放行
        } else {
          return true;
        }
      }
      if (cur === boundary) break;
      cur = cur.parentElement;
    }
    return false;
  }

  /**
   * 使用 TreeWalker 从一组容器节点提取干净正文，过滤按钮、图标与附件文件名
   * @param {Element[]} containers
   * @returns {string}
   */
  function collectTextFromContainers(containers) {
    const parts = [];
    let totalLen = 0;

    for (let i = 0; i < containers.length && totalLen < 280; i += 1) {
      const scope = containers[i];
      if (!scope) continue;

      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          if (!node.nodeValue || !node.nodeValue.trim()) {
            return NodeFilter.FILTER_REJECT;
          }
          if (isIgnoredWithinBoundary(node.parentElement, scope)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      let current = walker.nextNode();
      while (current && totalLen < 280) {
        const chunk = cleanTextChunk(current.nodeValue);
        if (chunk) {
          parts.push(chunk);
          totalLen += chunk.length;
        }
        current = walker.nextNode();
      }
    }

    return parts
      .join(' ')
      .replace(/\s+/g, ' ')
      .replace(NOISE_PREFIX_RE, '')
      .trim();
  }

  /**
   * 强力兜底文本提取：克隆节点移除交互与附件节点后按行清洗（零回流，严禁读取 innerText）
   * @param {Element} rootEl
   * @returns {string}
   */
  function extractFallbackText(rootEl) {
    // 方案 A：克隆剔除噪音节点后取 textContent
    try {
      const clone = rootEl.cloneNode(true);
      if (clone instanceof Element) {
        const noiseNodes = clone.querySelectorAll(IGNORED_TEXT_SELECTOR);
        for (let i = 0; i < noiseNodes.length; i += 1) {
          noiseNodes[i].remove();
        }
        const lines = String(clone.textContent || '')
          .split(/\r?\n+/)
          .map(cleanTextChunk)
          .filter(Boolean);
        const joined = lines.join(' ').replace(NOISE_PREFIX_RE, '').trim();
        if (joined) return joined;
      }
    } catch (_err) {
      // 忽略克隆异常，走 textContent 兜底
    }

    // 方案 B：直接读取 textContent 按行过滤噪音词（零布局回流）
    try {
      const lines = String(rootEl.textContent || '')
        .split(/\r?\n+/)
        .map(cleanTextChunk)
        .filter(Boolean);
      return lines.join(' ').replace(NOISE_PREFIX_RE, '').trim();
    } catch (_err) {
      return '';
    }
  }

  /**
   * 过滤掉被其他候选节点包含的子节点，防止重复累加同一段正文
   * @param {Element[]} nodes
   * @returns {Element[]}
   */
  function dedupeNestedElements(nodes) {
    const result = [];
    for (let i = 0; i < nodes.length; i += 1) {
      const el = nodes[i];
      if (!result.some((parent) => parent.contains(el))) {
        result.push(el);
      }
    }
    return result;
  }

  /**
   * 判断用户提问节点是否包含用户上传的真实图片（排除头像、按钮内图标等小图）
   * @param {Element} rootEl
   * @returns {boolean}
   */
  function hasRealUploadedImage(rootEl) {
    const mediaNodes = rootEl.querySelectorAll(
      'img, picture, canvas, [data-test-id*="image" i], .image-preview'
    );
    for (let i = 0; i < mediaNodes.length; i += 1) {
      const el = mediaNodes[i];
      // 跳过按钮内小图标与用户头像
      if (el.closest('button, mat-icon, .mat-icon, .avatar, [class*="avatar" i]')) {
        continue;
      }
      const cls = typeof el.className === 'string' ? el.className : '';
      const alt = el.getAttribute('alt') || '';
      if (/avatar|profile/i.test(cls) || /avatar|profile|头像/i.test(alt)) {
        continue;
      }
      if (el.tagName === 'IMG') {
        const w = el.naturalWidth || Number(el.getAttribute('width')) || 0;
        const h = el.naturalHeight || Number(el.getAttribute('height')) || 0;
        // 极小图标（<= 28px）不视为上传图片（仅读天然尺寸/HTML 属性，避免 clientWidth/clientHeight 触发强制回流）
        if (w > 0 && h > 0 && w <= 28 && h <= 28) {
          continue;
        }
      }
      return true;
    }
    return false;
  }

  /**
   * 从用户提问节点提取高质量摘要（三层提取 + 图文混排优先展示 "[图] 提问正文..."）
   * @param {Element} el
   * @returns {string}
   */
  function extractQuerySummary(el) {
    if (!el) return '[未命名提问]';

    let clean = '';

    // 第 1 层：扫描所有精准正文容器（全部合并，不因首个空元素提前中断）
    const preciseNodes = dedupeNestedElements(
      Array.from(el.querySelectorAll(QUERY_TEXT_PRECISE_SELECTOR))
    );
    if (preciseNodes.length > 0) {
      clean = collectTextFromContainers(preciseNodes);
    }

    // 第 2 层：扫描提问主体内容容器集合
    if (!clean) {
      const contentNodes = dedupeNestedElements(
        Array.from(el.querySelectorAll(QUERY_CONTENT_SCOPE_SELECTOR))
      );
      if (contentNodes.length > 0) {
        clean = collectTextFromContainers(contentNodes);
      }
    }

    // 第 3 层：整棵 user-query 节点 TreeWalker + 克隆/innerText 兜底
    if (!clean) {
      clean = collectTextFromContainers([el]) || extractFallbackText(el);
    }

    const hasImage = hasRealUploadedImage(el);

    if (clean) {
      const truncated = clean.length > 160 ? `${clean.slice(0, 160)}…` : clean;
      return hasImage ? `[图] ${truncated}` : truncated;
    }

    if (hasImage) {
      return '[图片消息]';
    }

    const hasAttachment = Boolean(
      el.querySelector(
        'uploader-file-preview, user-query-file-preview, .file-preview, [data-test-id*="file" i], video, audio'
      )
    );
    if (hasAttachment) {
      return '[附件消息]';
    }

    return '[未命名提问]';
  }

  /**
   * 定位适合添加 1.2s 淡光边框闪动提示的目标气泡/卡片元素
   * @param {Element} queryEl
   * @returns {HTMLElement}
   */
  function resolveHighlightTarget(queryEl) {
    const preferred =
      queryEl.querySelector('.user-query-bubble-with-background') ||
      queryEl.querySelector('user-query-content') ||
      queryEl.querySelector('.query-content');
    if (preferred instanceof HTMLElement) {
      return preferred;
    }
    return /** @type {HTMLElement} */ (queryEl);
  }

  /**
   * 判断元素是否为有效的可纵向滚动容器
   * @param {Element | null} el
   */
  function isVerticallyScrollable(el) {
    if (!(el instanceof HTMLElement) || !el.isConnected) return false;
    try {
      const style = global.getComputedStyle(el);
      const overflowY = style.overflowY;
      if (overflowY !== 'auto' && overflowY !== 'scroll' && overflowY !== 'overlay') {
        return false;
      }
      return el.scrollHeight > el.clientHeight + 20;
    } catch (_err) {
      return false;
    }
  }

  class ChatNav {
    constructor() {
      this._config = Config.deepClone(Config.DEFAULT_CONFIG);
      this._interactionState = 'idle';
      this._pageActive = true;
      this._initialized = false;

      this._host = null;
      this._shadow = null;
      this._els = {};

      /** @type {Array<{ element: HTMLElement, targetEl: HTMLElement, containerEl: HTMLElement | null, summary: string }>} */
      this._items = [];
      /** @type {WeakMap<HTMLElement, { sig: string, summary: string }>} */
      this._summaryCache = new WeakMap();
      /** @type {WeakSet<HTMLElement>} 记录发生过 DOM 变更（如用户原地编辑）需重读摘要的提问节点 */
      this._dirtyQueryNodes = new WeakSet();
      /** @type {Set<Element>} IntersectionObserver 实时维护的当前可见轮次容器集 */
      this._visibleTurnTargets = new Set();
      /** @type {Map<Element, number>} 被观察节点到轮次索引的 O(1) 映射 */
      this._targetToIndex = new Map();
      this._activeIndex = -1;
      this._railMap = [];
      this._expanded = false;
      this._isHovering = false;
      this._lastInternalScrollAt = 0;
      this._jumpLockUntil = 0;
      this._jumpToken = 0;
      this._jumpSession = null;
      this._jumpVerifyTimer = null;
      this._lastHref = '';

      // 自定义命名状态（按 conversationId 独立持久化；新建未落库对话走内存草稿并在生成 ID 后同步挂载）
      this._conversationId = extractConversationId();
      /** @type {Record<string, { updatedAt: number, labels: Record<string, string> }>} */
      this._labelsStore = {};
      /** @type {Record<string, string>} */
      this._draftLabels = {};
      this._editingIndex = -1;
      this._editCommitGuard = false;
      this._pendingRescanAfterEdit = false;
      this._clearArmed = false;
      this._clearConfirmTimer = null;
      this._pendingLabelSaves = 0;

      this._mutationObserver = null;
      this._themeObserver = null;
      this._intersectionObserver = null;
      this._observedScrollEl = null;
      this._globalListenersBound = false;
      this._storageListenerBound = false;
      this._labelsLoaded = false;

      this._scanDebounceTimer = null;
      this._collapseTimer = null;
      this._scrollThrottleTimer = null;
      this._scrollRafId = null;
      this._lastScrollCalcAt = 0;
      this._flashCleanupMap = new WeakMap();

      this._boundOnResize = () => this._handleResize();
      this._boundOnPopState = () => this._handleRouteCheck(true);
      this._boundOnNavigate = () => this._handleNavigate();
      this._boundOnVisibility = () => this._handleVisibilityChange();
      this._navigationTarget = null;
      this._boundOnContainerScroll = () => this._onScrollThrottled();
      this._boundOnStorageChanged = (changes, areaName) => this._handleStorageChanged(changes, areaName);
    }

    /**
     * 初始化入口（观察器、全局监听与 Shadow 宿主全部延迟到 apply(config) 确认功能启用时按需挂载）
     */
    init() {
      if (this._initialized) return;
      this._initialized = true;
      this._lastHref = global.location ? global.location.href : '';
      this._conversationId = extractConversationId();
    }

    /**
     * 按需一次性异步读取自定义命名表并监听跨标签页同步
     */
    _ensureLabelsReady() {
      if (!this._labelsLoaded) {
        this._labelsLoaded = true;
        loadAllLabelsStore().then((store) => {
          this._labelsStore = store;
          if (
            this._isFeatureEnabled() &&
            this._items.length >= MIN_TURNS_TO_SHOW &&
            this._editingIndex < 0
          ) {
            this._renderListAndRail();
            this._applyActiveIndex(Math.max(0, this._activeIndex), true);
          }
        });
      }

      if (
        !this._storageListenerBound &&
        typeof chrome !== 'undefined' &&
        chrome.storage &&
        chrome.storage.onChanged
      ) {
        chrome.storage.onChanged.addListener(this._boundOnStorageChanged);
        this._storageListenerBound = true;
      }
    }

    _unbindStorageListener() {
      if (
        this._storageListenerBound &&
        typeof chrome !== 'undefined' &&
        chrome.storage &&
        chrome.storage.onChanged
      ) {
        chrome.storage.onChanged.removeListener(this._boundOnStorageChanged);
        this._storageListenerBound = false;
      }
    }

    /**
     * 按需绑定窗口/路由/可见性全局监听（功能关闭时彻底解绑）
     */
    _bindGlobalListeners() {
      if (this._globalListenersBound) return;
      this._globalListenersBound = true;

      global.addEventListener('resize', this._boundOnResize, { passive: true });
      global.addEventListener('popstate', this._boundOnPopState, { passive: true });

      const nav = global.navigation;
      if (nav && typeof nav.addEventListener === 'function') {
        this._navigationTarget = nav;
        nav.addEventListener('currententrychange', this._boundOnNavigate);
        nav.addEventListener('navigatesuccess', this._boundOnNavigate);
      }
      document.addEventListener('visibilitychange', this._boundOnVisibility);
    }

    /**
     * 彻底解绑全部全局监听
     */
    _unbindGlobalListeners() {
      if (!this._globalListenersBound) return;
      this._globalListenersBound = false;

      global.removeEventListener('resize', this._boundOnResize);
      global.removeEventListener('popstate', this._boundOnPopState);
      document.removeEventListener('visibilitychange', this._boundOnVisibility);
      if (this._navigationTarget) {
        this._navigationTarget.removeEventListener('currententrychange', this._boundOnNavigate);
        this._navigationTarget.removeEventListener('navigatesuccess', this._boundOnNavigate);
        this._navigationTarget = null;
      }
    }

    /**
     * 彻底暂停并卸载所有观察器、定时器、全局监听与可选的宿主 DOM（用于总开关/导航开关关闭）
     * @param {boolean} unmountHost
     */
    _suspendRuntime(unmountHost) {
      clearTimeout(this._scanDebounceTimer);
      clearTimeout(this._collapseTimer);
      clearTimeout(this._clearConfirmTimer);
      clearTimeout(this._saveTipTimer);
      this._scanDebounceTimer = null;
      this._collapseTimer = null;
      this._clearConfirmTimer = null;

      this._cancelJumpCalibration(true);
      this._cancelEditing(true);
      this._setExpanded(false, true);

      if (this._mutationObserver) {
        this._mutationObserver.disconnect();
        this._mutationObserver = null;
      }
      if (this._themeObserver) {
        this._themeObserver.disconnect();
        this._themeObserver = null;
      }
      this._disconnectTracking();
      this._unbindGlobalListeners();

      this._items = [];
      this._railMap = [];
      this._activeIndex = -1;

      if (unmountHost) {
        this._unbindStorageListener();
        if (this._host) {
          this._host.remove();
          this._host = null;
          this._shadow = null;
          this._els = {};
        } else {
          const orphan = document.getElementById(HOST_ID);
          if (orphan) orphan.remove();
        }
      } else {
        this._updateVisibility();
      }
    }

    /**
     * SPA 路由切换完成：切换到另一对话或新建对话时立即清空旧目录缓存与高亮，再同步新 conversationId
     */
    _handleNavigate() {
      if (!this._initialized) return;
      const href = global.location ? global.location.href : '';
      if (href === this._lastHref) return;

      const prevId = this._conversationId;
      const idChanged = this._syncConversationIdentity();
      // null -> 正式 ID 属于同一次新建对话的 URL 落地，不清空目录
      if (idChanged && prevId) {
        this._cancelJumpCalibration(true);
        this._items = [];
        this._railMap = [];
        this._activeIndex = -1;
        this._disconnectTracking();
        this._setExpanded(false, true);
        if (this._els && this._els.list) {
          this._els.list.textContent = '';
        }
        if (this._els && this._els.rail) {
          this._els.rail.textContent = '';
        }
        this._updateVisibility();
      }
      this._handleRouteCheck(true);
    }

    /**
     * 标签页隐藏时断开 MutationObserver / ThemeObserver / IntersectionObserver 并清理定时器；恢复可见时重建并补扫一次
     */
    _handleVisibilityChange() {
      if (!this._initialized) return;
      if (document.hidden) {
        this._cancelJumpCalibration(true);
        clearTimeout(this._scanDebounceTimer);
        this._scanDebounceTimer = null;
        if (this._mutationObserver) {
          this._mutationObserver.disconnect();
          this._mutationObserver = null;
        }
        if (this._themeObserver) {
          this._themeObserver.disconnect();
          this._themeObserver = null;
        }
        this._disconnectTracking();
        return;
      }
      if (!this._isFeatureEnabled()) return;
      this._syncTheme();
      this._startThemeWatcher();
      this._startDomObserver();
      this._handleRouteCheck(true);
    }

    /**
     * 切换标准聊天页 / 非聊天子页（如图片与风格画廊）激活状态：
     * 非聊天子页自动收起并隐藏导轨、断开观察器与滚动监听，杜绝后台扫描空转；切回聊天页无感恢复。
     * @param {boolean} active
     */
    setPageActive(active) {
      const next = Boolean(active);
      if (next === this._pageActive) return;
      this._pageActive = next;

      if (!next) {
        this._cancelJumpCalibration(true);
        clearTimeout(this._scanDebounceTimer);
        this._scanDebounceTimer = null;
        this._cancelEditing(true);
        this._setExpanded(false, true);
        if (this._mutationObserver) {
          this._mutationObserver.disconnect();
          this._mutationObserver = null;
        }
        if (this._themeObserver) {
          this._themeObserver.disconnect();
          this._themeObserver = null;
        }
        this._disconnectTracking();
        this._updateVisibility();
        return;
      }

      if (this._initialized && this._isFeatureEnabled() && !document.hidden) {
        this._bindGlobalListeners();
        this._ensureMounted();
        this._syncTheme();
        this._startThemeWatcher();
        this._startDomObserver();
        this._updateVisibility();
        this._scheduleScan(true);
      }
    }

    /**
     * 应用最新全局配置（总开关或对话导航开关关闭时彻底 disconnect 全部 Observer 并卸载监听）
     * @param {ReturnType<typeof Config.normalizeConfig>} rawConfig
     */
    apply(rawConfig) {
      this._config = Config.normalizeConfig(rawConfig);

      const configEnabled = Boolean(
        this._config && this._config.enabled && this._config.chatNav && this._config.chatNav.enabled
      );
      if (!configEnabled) {
        this._suspendRuntime(true);
        return;
      }

      if (!this._pageActive) {
        this._suspendRuntime(false);
        return;
      }

      this._lastHref = global.location ? global.location.href : '';
      this._conversationId = extractConversationId();
      this._ensureLabelsReady();
      this._bindGlobalListeners();

      const bootActive = () => {
        if (!this._isFeatureEnabled()) return;
        this._ensureMounted();
        this._syncTheme();
        this._startThemeWatcher();
        this._startDomObserver();
        this._updateVisibility();
        this._scheduleScan(false);
      };

      if (document.body) {
        bootActive();
      } else {
        document.addEventListener('DOMContentLoaded', bootActive, { once: true });
      }
    }

    /**
     * 同步来自 DomLocator 的 AI 生命周期状态（流式 thinking 期间抑制高频重绘）
     * @param {'idle' | 'typing' | 'thinking' | 'delivered'} state
     */
    setInteractionState(state) {
      const prev = this._interactionState;
      this._interactionState = state || 'idle';

      // AI 流式回复结束瞬间，核对 URL 是否已生成正式 conversationId 并安排一次防抖复扫
      if (prev === 'thinking' && (this._interactionState === 'delivered' || this._interactionState === 'idle')) {
        this._syncConversationIdentity();
        this._scheduleScan(false);
      }
    }

    /**
     * 彻底销毁观察器、定时器与宿主 DOM
     */
    destroy() {
      this._initialized = false;
      this._suspendRuntime(true);
    }

    /**
     * 监听来自其他标签页对 ghb_nav_labels 的更新，实时同步当前对话的书签命名
     */
    _handleStorageChanged(changes, areaName) {
      if (areaName !== 'local' || !changes || !changes[LABELS_STORAGE_KEY]) return;
      if (this._pendingLabelSaves > 0) return;

      const nextStore = changes[LABELS_STORAGE_KEY].newValue;
      this._labelsStore = nextStore && typeof nextStore === 'object' ? nextStore : {};

      if (this._items.length >= MIN_TURNS_TO_SHOW && this._editingIndex < 0) {
        this._renderListAndRail();
        this._applyActiveIndex(Math.max(0, this._activeIndex), true);
      }
    }

    /**
     * 检查并同步当前对话 ID：
     * - 从新建对话（null）获得正式 ID 后，将内存草稿命名自动挂载并持久化到该对话；
     * - 切换到另一对话或回到新对话时，清空草稿并重置清空按钮确认态。
     * @returns {boolean} conversationId 是否发生变化
     */
    _syncConversationIdentity() {
      const nextId = extractConversationId();
      const prevId = this._conversationId;
      if (nextId === prevId) return false;

      this._conversationId = nextId;
      this._resetClearConfirm();

      // 场景 1：新建对话刚生成正式 URL ID，把用户在内存里命名的标签同步落库
      if (!prevId && nextId && Object.keys(this._draftLabels).length > 0) {
        const existing =
          this._labelsStore[nextId] && this._labelsStore[nextId].labels
            ? { ...this._labelsStore[nextId].labels }
            : {};
        this._labelsStore[nextId] = {
          updatedAt: Date.now(),
          labels: { ...existing, ...this._draftLabels }
        };
        this._draftLabels = {};
        this._persistLabelsStore();
        return true;
      }

      // 场景 2：切换到另一个对话或新开空白对话
      this._draftLabels = {};
      this._cancelEditing(true);
      return true;
    }

    /**
     * 获取当前对话的自定义命名映射表
     * @returns {Record<string, string>}
     */
    _getCurrentLabelsMap() {
      if (this._conversationId) {
        const rec = this._labelsStore[this._conversationId];
        return rec && rec.labels && typeof rec.labels === 'object' ? rec.labels : {};
      }
      return this._draftLabels;
    }

    /**
     * 获取某一轮的自定义命名（无则返回空串）
     * @param {number} idx
     * @returns {string}
     */
    _getCustomLabel(idx) {
      const map = this._getCurrentLabelsMap();
      const val = map[String(idx)];
      return typeof val === 'string' ? val.trim() : '';
    }

    /**
     * 设置或清除某一轮的自定义命名（空串即删除并恢复自动摘要）
     * @param {number} idx
     * @param {string} rawText
     */
    _setCustomLabel(idx, rawText) {
      const clean = String(rawText || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, MAX_CUSTOM_LABEL_LEN);
      const key = String(idx);

      // 同步确认最新 URL 是否已有 conversationId
      this._syncConversationIdentity();

      if (this._conversationId) {
        const prevRec = this._labelsStore[this._conversationId];
        const nextLabels = prevRec && prevRec.labels ? { ...prevRec.labels } : {};
        if (clean) {
          nextLabels[key] = clean;
          this._labelsStore[this._conversationId] = {
            updatedAt: Date.now(),
            labels: nextLabels
          };
        } else {
          delete nextLabels[key];
          if (Object.keys(nextLabels).length > 0) {
            this._labelsStore[this._conversationId] = {
              updatedAt: Date.now(),
              labels: nextLabels
            };
          } else {
            delete this._labelsStore[this._conversationId];
          }
        }
        this._persistLabelsStore();
      } else {
        if (clean) {
          this._draftLabels[key] = clean;
        } else {
          delete this._draftLabels[key];
        }
      }
    }

    /**
     * 清空当前对话的全部自定义命名
     */
    _clearCurrentConversationLabels() {
      this._resetClearConfirm();
      if (this._conversationId) {
        delete this._labelsStore[this._conversationId];
        this._persistLabelsStore();
      } else {
        this._draftLabels = {};
      }

      if (this._items.length >= MIN_TURNS_TO_SHOW) {
        this._renderListAndRail();
        this._applyActiveIndex(Math.max(0, this._activeIndex), true);
      }
    }

    /**
     * 异步写入 ghb_nav_labels（带轻量防回弹计数）
     */
    _persistLabelsStore() {
      this._pendingLabelSaves += 1;
      saveAllLabelsStore(this._labelsStore)
        .then((res) => {
          if (res && res.ok === false) {
            this._notifyLabelSaveFailed(res.quota);
          }
        })
        .finally(() => {
          setTimeout(() => {
            this._pendingLabelSaves = Math.max(0, this._pendingLabelSaves - 1);
          }, 80);
        });
    }

    /**
     * 自定义命名保存失败时的温和轻提示（临时复用目录脚注文案，3 秒后自动恢复）
     * @param {boolean} isQuota
     */
    _notifyLabelSaveFailed(isQuota) {
      const el = this._shadow && this._shadow.getElementById('ghb-nav-count');
      if (!el) return;
      const original = el.textContent;
      const tip = isQuota ? '存储空间不足，命名未保存' : '命名保存失败';
      el.textContent = tip;
      el.title = isQuota
        ? '本地存储空间不足（Chrome 10MB 上限），请删除部分壁纸或自定义角色后再试'
        : '本地存储写入失败，请稍后重试';
      clearTimeout(this._saveTipTimer);
      this._saveTipTimer = setTimeout(() => {
        if (el.textContent === tip) el.textContent = original;
        el.removeAttribute('title');
      }, 3000);
    }

    /**
     * 判断功能开关是否启用（受总开关 + 长对话导航开关 + 标准聊天页激活态共同控制）
     */
    _isFeatureEnabled() {
      const cfg = this._config;
      return Boolean(this._pageActive && cfg && cfg.enabled && cfg.chatNav && cfg.chatNav.enabled);
    }

    /**
     * 判断当前是否应处于窄屏自动隐藏态（< 900px）
     */
    _isNarrowHidden() {
      const cfg = this._config;
      if (!cfg || !cfg.chatNav || !cfg.chatNav.autoHideNarrow) {
        return false;
      }
      const vw = global.innerWidth || 1280;
      return vw < NARROW_BREAKPOINT_PX;
    }

    /**
     * 挂载 Shadow DOM 宿主与极简骨架
     */
    _ensureMounted() {
      if (this._host && document.documentElement.contains(this._host)) {
        return;
      }

      const existing = document.getElementById(HOST_ID);
      if (existing) existing.remove();

      const host = document.createElement('div');
      host.id = HOST_ID;
      document.documentElement.appendChild(host);

      const shadow = host.attachShadow({ mode: 'open' });
      const styleEl = document.createElement('style');
      styleEl.textContent = buildNavStyles();

      const root = document.createElement('div');
      root.className = 'ghb-nav-root ghb-nav-hidden';
      root.setAttribute('data-theme', 'light');
      root.innerHTML = `
        <div class="ghb-nav-rail" id="ghb-nav-rail" aria-label="长对话导航导轨" title="悬停展开对话目录"></div>
        <aside class="ghb-nav-card" id="ghb-nav-card" aria-label="长对话导航目录">
          <div class="ghb-nav-header">
            <span class="ghb-nav-title">${ICON_LIST_SVG}<span>对话目录</span></span>
            <div class="ghb-nav-header-right">
              <button
                type="button"
                class="ghb-nav-clear-btn ghb-nav-hidden-el"
                id="ghb-nav-clear-btn"
                title="清空本对话自定义命名"
                aria-label="清空本对话自定义命名"
              >${ICON_CLEAR_LABELS_SVG}</button>
              <span class="ghb-nav-pos" id="ghb-nav-pos">01 / 01</span>
            </div>
          </div>
          <div class="ghb-nav-list" id="ghb-nav-list" role="list"></div>
          <div class="ghb-nav-footer">
            <span class="ghb-nav-count" id="ghb-nav-count">共 0 轮</span>
            <div class="ghb-nav-actions">
              <button type="button" class="ghb-nav-action-btn" id="ghb-nav-top-btn" title="回到顶部" aria-label="回到顶部">
                ${ICON_TOP_SVG}
              </button>
              <button type="button" class="ghb-nav-action-btn" id="ghb-nav-bottom-btn" title="回到底部" aria-label="回到底部">
                ${ICON_BOTTOM_SVG}
              </button>
            </div>
          </div>
        </aside>
      `;

      shadow.appendChild(styleEl);
      shadow.appendChild(root);

      this._host = host;
      this._shadow = shadow;
      this._els = {
        root,
        rail: root.querySelector('#ghb-nav-rail'),
        card: root.querySelector('#ghb-nav-card'),
        clearBtn: root.querySelector('#ghb-nav-clear-btn'),
        pos: root.querySelector('#ghb-nav-pos'),
        list: root.querySelector('#ghb-nav-list'),
        count: root.querySelector('#ghb-nav-count'),
        topBtn: root.querySelector('#ghb-nav-top-btn'),
        bottomBtn: root.querySelector('#ghb-nav-bottom-btn')
      };

      this._bindUIEvents();
    }

    /**
     * 绑定展开/收起、列表点击跳转、原地重命名编辑、防滚动误收与底部快捷栏事件
     */
    _bindUIEvents() {
      const { rail, card, clearBtn, list, topBtn, bottomBtn } = this._els;

      const handleEnter = () => {
        this._isHovering = true;
        clearTimeout(this._collapseTimer);
        this._collapseTimer = null;
        this._setExpanded(true);
      };

      const handleLeave = () => {
        this._isHovering = false;
        // 只要存在条目处于编辑态，彻底锁定保持展开，忽略鼠标移出
        if (this._editingIndex >= 0) return;
        this._scheduleCollapse();
      };

      rail.addEventListener('mouseenter', handleEnter);
      card.addEventListener('mouseenter', handleEnter);
      rail.addEventListener('mouseleave', handleLeave);
      card.addEventListener('mouseleave', handleLeave);

      // 触控或键盘用户轻点导轨时亦可展开
      rail.addEventListener('click', () => {
        clearTimeout(this._collapseTimer);
        this._setExpanded(true);
      });

      // 收起态导轨无缝透传鼠标滚轮事件，避免鼠标靠近屏幕右缘滚轮失灵
      rail.addEventListener(
        'wheel',
        (event) => {
          if (!this._expanded && typeof GHB.forwardWheelToChatScroller === 'function') {
            GHB.forwardWheelToChatScroller(event);
          }
        },
        { passive: true }
      );

      // 用户在目录内部滚动时顺延保护，防止鼠标微移触发误收起
      const markInternalScroll = () => {
        this._lastInternalScrollAt = performance.now();
        clearTimeout(this._collapseTimer);
        this._collapseTimer = null;
      };
      list.addEventListener('scroll', markInternalScroll, { passive: true });
      list.addEventListener('wheel', markInternalScroll, { passive: true });

      // 事件委托：点击编辑按钮进入原地重命名，点击条目主体平滑跳转
      list.addEventListener('click', (event) => {
        const el = event.target instanceof Element ? event.target : null;
        if (!el) return;

        // 编辑输入框内的点击不触发跳转
        if (el.closest('.ghb-nav-edit-input')) return;

        const editBtn = el.closest('[data-ghb-nav-edit]');
        if (editBtn) {
          event.preventDefault();
          event.stopPropagation();
          const idx = Number(editBtn.getAttribute('data-ghb-nav-edit'));
          if (Number.isInteger(idx) && idx >= 0 && idx < this._items.length) {
            this._startEditing(idx);
          }
          return;
        }

        const itemBtn = el.closest('[data-ghb-nav-idx]');
        if (!itemBtn) return;
        const idx = Number(itemBtn.getAttribute('data-ghb-nav-idx'));
        if (Number.isInteger(idx) && idx >= 0 && idx < this._items.length) {
          this._jumpToIndex(idx);
        }
      });

      // 双击任意条目进入原地重命名
      list.addEventListener('dblclick', (event) => {
        const el = event.target instanceof Element ? event.target : null;
        if (!el || el.closest('.ghb-nav-edit-input')) return;
        const itemBtn = el.closest('[data-ghb-nav-idx]');
        if (!itemBtn) return;
        event.preventDefault();
        event.stopPropagation();
        const idx = Number(itemBtn.getAttribute('data-ghb-nav-idx'));
        if (Number.isInteger(idx) && idx >= 0 && idx < this._items.length) {
          this._startEditing(idx);
        }
      });

      // 清空本对话自定义命名（二次点击防误触）
      clearBtn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!this._clearArmed) {
          this._clearArmed = true;
          clearBtn.classList.add('ghb-nav-clear-armed');
          clearBtn.textContent = '确认清空?';
          clearBtn.title = '再次点击以清空本对话所有自定义命名';
          clearTimeout(this._clearConfirmTimer);
          this._clearConfirmTimer = setTimeout(() => {
            this._resetClearConfirm();
          }, CLEAR_CONFIRM_TTL_MS);
          return;
        }
        this._clearCurrentConversationLabels();
      });

      // 回到顶部 / 回到底部
      topBtn.addEventListener('click', () => this._scrollToEdge('top'));
      bottomBtn.addEventListener('click', () => this._scrollToEdge('bottom'));
    }

    /**
     * 复位清空命名按钮的二次确认状态
     */
    _resetClearConfirm() {
      clearTimeout(this._clearConfirmTimer);
      this._clearConfirmTimer = null;
      this._clearArmed = false;
      const btn = this._els.clearBtn;
      if (!btn) return;
      btn.classList.remove('ghb-nav-clear-armed');
      btn.innerHTML = ICON_CLEAR_LABELS_SVG;
      btn.title = '清空本对话自定义命名';
    }

    /**
     * 同步清空按钮显隐（仅在当前对话存在至少 1 条自定义命名时展示）
     */
    _syncClearButtonVisibility() {
      const btn = this._els.clearBtn;
      if (!btn) return;
      const hasAnyLabel = Object.keys(this._getCurrentLabelsMap()).length > 0;
      btn.classList.toggle('ghb-nav-hidden-el', !hasAnyLabel);
      if (!hasAnyLabel && this._clearArmed) {
        this._resetClearConfirm();
      }
    }

    /**
     * 进入指定条目的原地编辑状态（自动聚焦选中、锁定目录展开）
     * @param {number} idx
     */
    _startEditing(idx) {
      const listEl = this._els.list;
      if (!listEl || idx < 0 || idx >= this._items.length) return;

      // 若已有其他条目处于编辑态，先提交保存该条目
      if (this._editingIndex >= 0 && this._editingIndex !== idx) {
        this._commitActiveEdit();
      }

      const row = listEl.children[idx];
      if (!(row instanceof HTMLElement)) return;

      this._editingIndex = idx;
      this._editCommitGuard = false;
      clearTimeout(this._collapseTimer);
      this._collapseTimer = null;
      this._setExpanded(true);

      const item = this._items[idx];
      const existingCustom = this._getCustomLabel(idx);
      const initialVal = existingCustom || item.summary;

      row.classList.add('ghb-nav-editing');
      row.textContent = '';

      const numSpan = document.createElement('span');
      numSpan.className = 'ghb-nav-num';
      numSpan.textContent = formatOrder(idx);

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'ghb-nav-edit-input';
      input.maxLength = MAX_CUSTOM_LABEL_LEN;
      input.value = initialVal;
      input.placeholder = '输入标题，留空恢复默认';
      input.setAttribute('aria-label', `为第 ${idx + 1} 轮对话自定义命名`);

      row.appendChild(numSpan);
      row.appendChild(input);

      // 拦截冒泡，避免编辑时按键触发 Gemini 快捷键或关闭外层抽屉
      const stopKeyBubble = (e) => {
        e.stopPropagation();
      };
      input.addEventListener('keyup', stopKeyBubble);
      input.addEventListener('keypress', stopKeyBubble);

      input.addEventListener('keydown', (event) => {
        event.stopPropagation();
        if (event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          this._finishEditing(idx, input.value, true);
        } else if (event.key === 'Escape') {
          event.preventDefault();
          this._finishEditing(idx, '', false);
        }
      });

      input.addEventListener('blur', () => {
        this._finishEditing(idx, input.value, true);
      });

      requestAnimationFrame(() => {
        if (this._editingIndex === idx && input.isConnected) {
          input.focus();
          input.select();
        }
      });
    }

    /**
     * 提交当前正在编辑的输入框内容
     */
    _commitActiveEdit() {
      if (this._editingIndex < 0 || !this._els.list) return;
      const row = this._els.list.children[this._editingIndex];
      const input = row ? row.querySelector('.ghb-nav-edit-input') : null;
      const val = input instanceof HTMLInputElement ? input.value : '';
      this._finishEditing(this._editingIndex, val, true);
    }

    /**
     * 取消当前编辑态（如禁用模块或切换会话时调用）
     * @param {boolean} silent 是否跳过单行 DOM 重建
     */
    _cancelEditing(silent) {
      if (this._editingIndex < 0) return;
      const idx = this._editingIndex;
      this._editingIndex = -1;
      this._editCommitGuard = false;
      this._pendingRescanAfterEdit = false;
      if (!silent) {
        this._rebuildSingleRow(idx);
      }
    }

    /**
     * 完成原地编辑（保存或取消），释放展开锁并按需恢复悬停自动收起
     * @param {number} idx
     * @param {string} rawValue
     * @param {boolean} shouldSave
     */
    _finishEditing(idx, rawValue, shouldSave) {
      if (this._editCommitGuard || this._editingIndex !== idx) return;
      this._editCommitGuard = true;
      this._editingIndex = -1;

      if (shouldSave) {
        const trimmed = String(rawValue || '').replace(/\s+/g, ' ').trim();
        const item = this._items[idx];
        const existingCustom = this._getCustomLabel(idx);
        // 若用户未曾自定义命名且原样回车未改写摘要，保持未自定义状态，不误加书签点
        if (!existingCustom && item && trimmed === item.summary) {
          // 保持默认自动摘要
        } else {
          this._setCustomLabel(idx, trimmed);
        }
      }

      this._rebuildSingleRow(idx);
      this._syncRailLabeledDots();
      this._syncClearButtonVisibility();
      this._editCommitGuard = false;

      if (this._pendingRescanAfterEdit) {
        this._pendingRescanAfterEdit = false;
        this._scheduleScan(false);
      }

      // 若退出编辑态时鼠标已不在目录区域内，平滑恢复悬停自动收起
      if (!this._isHovering) {
        this._scheduleCollapse();
      }
    }

    /**
     * 构造单个目录行 DOM（支持自定义名称与悬停编辑按钮）
     * @param {number} idx
     * @returns {HTMLDivElement}
     */
    _createRowElement(idx) {
      const item = this._items[idx];
      const customLabel = this._getCustomLabel(idx);
      const displayLabel = customLabel || item.summary;

      const row = document.createElement('div');
      row.className = 'ghb-nav-row';
      row.setAttribute('role', 'listitem');
      if (idx === this._activeIndex) {
        row.classList.add('ghb-nav-active');
      }
      if (customLabel) {
        row.classList.add('ghb-nav-custom');
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ghb-nav-item';
      btn.setAttribute('data-ghb-nav-idx', String(idx));
      btn.title = customLabel
        ? `${formatOrder(idx)}. ${customLabel}\n原提问：${item.summary}\n（双击可重命名）`
        : `${formatOrder(idx)}. ${item.summary}\n（双击可自定义命名）`;

      const numSpan = document.createElement('span');
      numSpan.className = 'ghb-nav-num';
      numSpan.textContent = formatOrder(idx);

      const markSpan = document.createElement('span');
      markSpan.className = 'ghb-nav-mark';
      markSpan.setAttribute('aria-hidden', 'true');

      const textSpan = document.createElement('span');
      textSpan.className = 'ghb-nav-text';
      textSpan.textContent = displayLabel;

      btn.appendChild(numSpan);
      btn.appendChild(markSpan);
      btn.appendChild(textSpan);

      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'ghb-nav-edit-btn';
      editBtn.setAttribute('data-ghb-nav-edit', String(idx));
      editBtn.setAttribute('aria-label', `重命名第 ${idx + 1} 轮`);
      editBtn.title = '自定义命名（留空恢复默认）';
      editBtn.innerHTML = ICON_EDIT_SVG;

      row.appendChild(btn);
      row.appendChild(editBtn);

      // 记录轻量渲染快照，供差量更新快速跳过无变更行
      row._ghbIdx = idx;
      row._ghbSummary = item.summary;
      row._ghbCustomLabel = customLabel;
      row._ghbDisplayLabel = displayLabel;
      return row;
    }

    /**
     * 原地差量更新单个目录行（仅同步有变更的文案/序号/自定义态，不重建 DOM 节点，彻底消除重绘闪烁）
     * @param {HTMLElement} row
     * @param {number} idx
     */
    _patchRowElement(row, idx) {
      if (row.classList.contains('ghb-nav-editing')) {
        const freshRow = this._createRowElement(idx);
        if (row.parentNode) {
          row.parentNode.replaceChild(freshRow, row);
        }
        return;
      }

      const item = this._items[idx];
      const customLabel = this._getCustomLabel(idx);
      const displayLabel = customLabel || item.summary;

      const sameIdx = row._ghbIdx === idx;
      const sameSummary = row._ghbSummary === item.summary;
      const sameCustom = row._ghbCustomLabel === customLabel;
      const sameDisplay = row._ghbDisplayLabel === displayLabel;

      if (sameIdx && sameSummary && sameCustom && sameDisplay) {
        return;
      }

      row.classList.toggle('ghb-nav-custom', Boolean(customLabel));

      const btn = row.firstElementChild;
      const editBtn = btn ? btn.nextElementSibling : null;
      if (
        !(btn instanceof HTMLButtonElement) ||
        !(editBtn instanceof HTMLButtonElement)
      ) {
        const freshRow = this._createRowElement(idx);
        if (row.parentNode) {
          row.parentNode.replaceChild(freshRow, row);
        }
        return;
      }

      if (!sameIdx) {
        btn.setAttribute('data-ghb-nav-idx', String(idx));
        editBtn.setAttribute('data-ghb-nav-edit', String(idx));
        editBtn.setAttribute('aria-label', `重命名第 ${idx + 1} 轮`);
        const numSpan = btn.querySelector('.ghb-nav-num');
        if (numSpan) numSpan.textContent = formatOrder(idx);
      }

      if (!sameDisplay) {
        const textSpan = btn.querySelector('.ghb-nav-text');
        if (textSpan) textSpan.textContent = displayLabel;
      }

      if (!sameIdx || !sameSummary || !sameCustom) {
        btn.title = customLabel
          ? `${formatOrder(idx)}. ${customLabel}\n原提问：${item.summary}\n（双击可重命名）`
          : `${formatOrder(idx)}. ${item.summary}\n（双击可自定义命名）`;
      }

      row._ghbIdx = idx;
      row._ghbSummary = item.summary;
      row._ghbCustomLabel = customLabel;
      row._ghbDisplayLabel = displayLabel;
    }

    /**
     * 仅重建单个条目行（编辑保存/取消时零闪烁、不影响滚动位置）
     * @param {number} idx
     */
    _rebuildSingleRow(idx) {
      const listEl = this._els.list;
      if (!listEl || idx < 0 || idx >= this._items.length) return;
      const oldRow = listEl.children[idx];
      if (!oldRow) return;
      const freshRow = this._createRowElement(idx);
      listEl.replaceChild(freshRow, oldRow);
    }

    /**
     * 同步导轨上已自定义命名轮次的低饱和书签微高亮
     */
    _syncRailLabeledDots() {
      const dotCount = this._railMap.length;
      const total = this._items.length;
      if (dotCount === 0 || total === 0) return;

      const labeledDots = new Set();
      const map = this._getCurrentLabelsMap();
      for (const [k, v] of Object.entries(map)) {
        const idx = Number(k);
        if (Number.isInteger(idx) && idx >= 0 && idx < total && typeof v === 'string' && v.trim()) {
          const dotIdx = total <= 1 ? 0 : Math.round((idx / (total - 1)) * (dotCount - 1));
          labeledDots.add(dotIdx);
        }
      }

      for (let i = 0; i < dotCount; i += 1) {
        this._railMap[i].classList.toggle('ghb-nav-dot-labeled', labeledDots.has(i));
      }
    }

    /**
     * 延迟 260ms 自动收起目录；若处于编辑态或刚发生内部滚动则绝不误收
     */
    _scheduleCollapse() {
      if (this._editingIndex >= 0) return;

      clearTimeout(this._collapseTimer);
      this._collapseTimer = setTimeout(() => {
        this._collapseTimer = null;
        if (this._isHovering || this._editingIndex >= 0) return;

        const sinceScroll = performance.now() - this._lastInternalScrollAt;
        if (sinceScroll < SCROLL_PROTECT_MS) {
          this._scheduleCollapse();
          return;
        }
        this._setExpanded(false);
      }, HOVER_COLLAPSE_DELAY_MS);
    }

    /**
     * 切换目录展开 / 收起状态
     * @param {boolean} expanded
     * @param {boolean} [force]
     */
    _setExpanded(expanded, force = false) {
      const next = Boolean(expanded);
      if (!next && !force && this._editingIndex >= 0) {
        return;
      }
      if (this._expanded === next) return;
      this._expanded = next;

      if (this._els.root) {
        this._els.root.classList.toggle('ghb-nav-expanded', next);
      }

      if (next) {
        this._ensureActiveItemVisibleInCard();
      } else {
        this._resetClearConfirm();
      }
    }

    /**
     * 同步目录的浅色/深色护眼主题（跟随页面主题、纯色背景亮度及高清浮卡色调）
     */
    _syncTheme() {
      if (!this._els.root) return;
      const root = document.documentElement;
      let isDark = false;

      if (root) {
        const cardTone = root.getAttribute('data-ghb-card-tone');
        const pageTheme = root.getAttribute('data-ghb-page-theme');

        if (
          this._config &&
          this._config.enabled &&
          this._config.background.mode === 'floating_cards' &&
          (cardTone === 'dark' || cardTone === 'light')
        ) {
          isDark = cardTone === 'dark';
        } else if (
          this._config &&
          this._config.enabled &&
          this._config.background.mode === 'solid'
        ) {
          const hex =
            this._config.background.solidType === 'gradient'
              ? this._config.background.gradientStart
              : this._config.background.solidColor;
          isDark = Config.isDarkHex(hex);
        } else if (pageTheme === 'dark' || pageTheme === 'light') {
          isDark = pageTheme === 'dark';
        } else if (global.matchMedia) {
          isDark = global.matchMedia('(prefers-color-scheme: dark)').matches;
        }
      }

      this._els.root.setAttribute('data-theme', isDark ? 'dark' : 'light');
    }

    /**
     * 监听 html 主题属性变更，实时切换目录浅/深磨砂色调
     */
    _startThemeWatcher() {
      if (this._themeObserver || !document.documentElement) return;
      this._themeObserver = new MutationObserver(() => {
        this._syncTheme();
      });
      this._themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-ghb-page-theme', 'data-ghb-card-tone', 'class']
      });
    }

    /**
     * 检查路由是否切换并同步对话 ID
     * @param {boolean} forceScan
     */
    _handleRouteCheck(forceScan) {
      const href = global.location ? global.location.href : '';
      const idChanged = this._syncConversationIdentity();
      if (href !== this._lastHref || idChanged || forceScan) {
        this._lastHref = href;
        this._scheduleScan(true);
      }
    }

    /**
     * 启动 400ms 防抖 DOM 观察器（严禁监听 characterData；第一时间过滤扩展自身节点、输入框打字与 AI 流式回复内部变更）
     */
    _startDomObserver() {
      if (this._mutationObserver || !document.body || document.hidden || !this._pageActive) return;

      const IGNORED_OBSERVER_ANCESTOR_SELECTOR =
        '#ghb-nav-host, #ghb-ui-host, #ghb-fx-stage, #ghb-pet-stage, #ghb-bg-layer, #ghb-eyecare-layer, rich-textarea, [contenteditable="true"], textarea, input-area-v2, bard-input-area, input-container, .cdk-overlay-container, mat-ripple, .mat-ripple, bard-sidenav, side-navigation-content, model-response, message-content, code-block, model-thoughts';

      const USER_QUERY_COMBINED_SELECTOR =
        `${USER_QUERY_PRIMARY_SELECTOR}, ${USER_QUERY_FALLBACK_SELECTOR}`;

      const isIgnoredNode = (node) => {
        if (!node) return true;
        const root = typeof node.getRootNode === 'function' ? node.getRootNode() : null;
        if (root && typeof ShadowRoot !== 'undefined' && root instanceof ShadowRoot) {
          const host = root.host;
          if (host && typeof host.id === 'string' && host.id.startsWith('ghb-')) return true;
        }
        const el = node.nodeType === 1 ? /** @type {Element} */ (node) : node.parentElement;
        if (!el) return true;
        if (typeof el.id === 'string' && el.id.startsWith('ghb-')) return true;
        const cls = el.className;
        if (typeof cls === 'string' && (cls.startsWith('ghb-') || cls.includes(' ghb-'))) {
          return true;
        }
        if (el.closest && el.closest(IGNORED_OBSERVER_ANCESTOR_SELECTOR)) {
          return true;
        }
        return false;
      };

      this._mutationObserver = new MutationObserver((mutations) => {
        if (!this._isFeatureEnabled()) return;

        // 检测 SPA 路由切换与新对话 ID 生成
        const href = global.location ? global.location.href : '';
        if (href !== this._lastHref) {
          this._handleRouteCheck(true);
          return;
        }

        // 第一时间过滤扩展自身节点、输入框打字/换行变更、侧边栏悬停、浮层涟漪及 model-response 内部 AI 吐字流式变更
        let hasRelevantChildChange = false;
        for (let i = 0; i < mutations.length; i += 1) {
          const m = mutations[i];
          if (m.type !== 'childList') continue;
          if (m.addedNodes.length === 0 && m.removedNodes.length === 0) continue;
          if (isIgnoredNode(m.target)) continue;

          let hasNonOwnChild = false;
          for (let a = 0; a < m.addedNodes.length; a += 1) {
            if (!isIgnoredNode(m.addedNodes[a])) {
              hasNonOwnChild = true;
              break;
            }
          }
          if (!hasNonOwnChild) {
            for (let r = 0; r < m.removedNodes.length; r += 1) {
              if (!isIgnoredNode(m.removedNodes[r])) {
                hasNonOwnChild = true;
                break;
              }
            }
          }
          if (!hasNonOwnChild) continue;

          hasRelevantChildChange = true;

          // 若变更发生在某条历史提问节点内部（例如用户原地编辑了历史提问），标脏以触发定向重读摘要
          const targetEl =
            m.target && m.target.nodeType === 1
              ? /** @type {Element} */ (m.target)
              : m.target
                ? m.target.parentElement
                : null;
          if (targetEl && targetEl.closest) {
            const editedQuery = targetEl.closest(USER_QUERY_COMBINED_SELECTOR);
            if (editedQuery instanceof HTMLElement) {
              this._dirtyQueryNodes.add(editedQuery);
            }
          }
        }

        if (!hasRelevantChildChange) return;

        // AI 流式吐字期已在上游忽略 model-response 内部变更，此处直接走 400ms 防抖扫描，零全页查询
        this._scheduleScan(false);
      });

      this._mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: false
      });
    }

    /**
     * 400ms 防抖调度提问扫描
     * @param {boolean} forceReset
     */
    _scheduleScan(forceReset) {
      clearTimeout(this._scanDebounceTimer);
      this._scanDebounceTimer = setTimeout(() => {
        this._scanDebounceTimer = null;
        this._scanNow(forceReset);
      }, SCAN_DEBOUNCE_MS);
    }

    /**
     * 窗口尺寸变化响应（窄屏自动隐藏 + 重新计算高亮）
     */
    _handleResize() {
      if (this._isNarrowHidden()) {
        this._cancelEditing(true);
        this._setExpanded(false, true);
      }
      this._updateVisibility();
      if (this._shouldShow()) {
        this._onScrollThrottled();
      }
    }

    /**
     * 查询并去重当前对话中的所有用户提问节点（O(N) 祖先 closest 判断，消除 O(N^2) 嵌套 contains 检测）
     * @returns {HTMLElement[]}
     */
    _queryUserElements() {
      let activeSelector = USER_QUERY_PRIMARY_SELECTOR;
      let rawList = document.querySelectorAll(USER_QUERY_PRIMARY_SELECTOR);
      if (rawList.length === 0) {
        activeSelector = USER_QUERY_FALLBACK_SELECTOR;
        rawList = document.querySelectorAll(USER_QUERY_FALLBACK_SELECTOR);
      }

      const valid = [];
      for (let i = 0; i < rawList.length; i += 1) {
        const el = rawList[i];
        if (!(el instanceof HTMLElement) || !el.isConnected) continue;
        // O(1) 沿父链向上检查是否嵌套在同类用户提问节点内
        if (el.parentElement && el.parentElement.closest(activeSelector)) {
          continue;
        }
        valid.push(el);
      }
      return valid;
    }

    /**
     * 扫描对话提问并仅在列表实质变化时差量刷新目录 DOM（历史已缓存节点跳过 textContent.length 重读，仅校验末尾 1~2 轮与编辑节点）
     * @param {boolean} forceReset
     */
    _scanNow(forceReset) {
      if (!this._isFeatureEnabled()) {
        this._updateVisibility();
        return;
      }

      if (this._editingIndex >= 0) {
        this._pendingRescanAfterEdit = true;
        return;
      }

      const idChanged = this._syncConversationIdentity();
      const elements = this._queryUserElements();
      const total = elements.length;
      const nextItems = new Array(total);

      for (let i = 0; i < total; i += 1) {
        const el = elements[i];
        const cached = this._summaryCache.get(el);
        const isTail = i >= total - 2;
        const isDirty = Boolean(forceReset || idChanged || this._dirtyQueryNodes.has(el));
        let summary;

        if (!isTail && !isDirty && cached && cached.summary && cached.summary !== '[未命名提问]') {
          // 历史稳定轮次直接复用 WeakMap 缓存，完全跳过整棵子树的 textContent.length 重读
          summary = cached.summary;
        } else {
          const sig = `${el.childElementCount}:${el.textContent ? el.textContent.length : 0}`;
          if (cached && cached.sig === sig && cached.summary !== '[未命名提问]') {
            summary = cached.summary;
          } else {
            summary = extractQuerySummary(el);
            this._summaryCache.set(el, { sig, summary });
          }
          if (this._dirtyQueryNodes.has(el)) {
            this._dirtyQueryNodes.delete(el);
          }
        }

        const prevItem = this._items[i];
        const reusePrev = prevItem && prevItem.element === el && !isDirty;
        const targetEl =
          reusePrev && prevItem.targetEl && prevItem.targetEl.isConnected
            ? prevItem.targetEl
            : resolveHighlightTarget(el);
        const containerEl =
          reusePrev && prevItem.containerEl && prevItem.containerEl.isConnected
            ? prevItem.containerEl
            : /** @type {HTMLElement | null} */ (el.closest('.conversation-container'));

        nextItems[i] = {
          element: el,
          targetEl,
          containerEl,
          summary
        };
      }

      const changed = forceReset || idChanged || !this._isSameItemList(this._items, nextItems);
      if (!changed) {
        this._updateVisibility();
        return;
      }

      this._items = nextItems;

      if (this._items.length < MIN_TURNS_TO_SHOW) {
        this._cancelJumpCalibration(true);
        this._activeIndex = -1;
        this._setExpanded(false, true);
        this._disconnectTracking();
        if (this._els.list) this._els.list.textContent = '';
        if (this._els.rail) this._els.rail.textContent = '';
        this._railMap = [];
        if (this._els.count) this._els.count.textContent = `共 ${this._items.length} 轮`;
        this._syncClearButtonVisibility();
        this._updateVisibility();
        return;
      }

      this._renderListAndRail();
      this._updateVisibility();
      this._setupTracking();
      if (this._isJumpLocked() && this._activeIndex >= 0 && this._activeIndex < this._items.length) {
        this._applyActiveIndex(this._activeIndex, true, { skipCardScroll: true });
      } else {
        this._updateActiveIndex(true);
      }
    }

    /**
     * 对比前后提问快照是否完全一致（避免无变化重绘）
     */
    _isSameItemList(prev, next) {
      if (prev.length !== next.length) return false;
      for (let i = 0; i < prev.length; i += 1) {
        if (prev[i].element !== next[i].element || prev[i].summary !== next[i].summary) {
          return false;
        }
      }
      return true;
    }

    /**
     * 判断当前是否应展示右侧导轨
     */
    _shouldShow() {
      return (
        this._isFeatureEnabled() &&
        !this._isNarrowHidden() &&
        this._items.length >= MIN_TURNS_TO_SHOW
      );
    }

    /**
     * 同步宿主显隐状态
     */
    _updateVisibility() {
      if (!this._els.root) return;
      const show = this._shouldShow();
      this._els.root.classList.toggle('ghb-nav-hidden', !show);
      if (!show) {
        this._setExpanded(false, true);
      }
    }

    /**
     * 差量 / 尾部增量渲染右侧极细导轨指示点与展开态提问目录列表（避免整表清空重绘引发闪烁）
     */
    _renderListAndRail() {
      const { rail, list, count } = this._els;
      if (!rail || !list) return;

      const total = this._items.length;

      // 1. 按索引差量更新目录列表：先裁剪多余尾部行，再原地 patch 变更行，最后批量追加新增尾部行
      while (list.children.length > total) {
        if (list.lastElementChild) {
          list.lastElementChild.remove();
        } else {
          break;
        }
      }

      const existingCount = list.children.length;
      for (let i = 0; i < existingCount; i += 1) {
        if (i === this._editingIndex) continue;
        const row = list.children[i];
        if (row instanceof HTMLElement) {
          this._patchRowElement(row, i);
        }
      }

      if (total > existingCount) {
        const listFrag = document.createDocumentFragment();
        for (let i = existingCount; i < total; i += 1) {
          listFrag.appendChild(this._createRowElement(i));
        }
        list.appendChild(listFrag);
      }

      // 2. 差量同步极细导轨小短线（超过 MAX_RAIL_DOTS 时均匀映射，保证导轨永远轻盈紧凑）
      const dotCount = Math.min(total, MAX_RAIL_DOTS);
      while (this._railMap.length > dotCount) {
        const tailDot = this._railMap.pop();
        if (tailDot && tailDot.parentNode) {
          tailDot.parentNode.removeChild(tailDot);
        }
      }
      if (this._railMap.length < dotCount) {
        const railFrag = document.createDocumentFragment();
        for (let d = this._railMap.length; d < dotCount; d += 1) {
          const dot = document.createElement('span');
          dot.className = 'ghb-nav-dot';
          railFrag.appendChild(dot);
          this._railMap.push(dot);
        }
        rail.appendChild(railFrag);
      }
      this._syncRailLabeledDots();

      // 3. 更新总轮数文案与清空命名按钮显隐
      if (count) {
        const nextCountText = `共 ${total} 轮`;
        if (count.textContent !== nextCountText) {
          count.textContent = nextCountText;
        }
      }
      this._syncClearButtonVisibility();
    }

    /**
     * 探测当前对话所在的实际纵向滚动容器
     * @returns {HTMLElement | null}
     */
    _findScrollContainer() {
      const firstEl = this._items[0] && this._items[0].element;
      if (firstEl && firstEl.isConnected) {
        let node = firstEl.parentElement;
        while (node && node !== document.body && node !== document.documentElement) {
          if (isVerticallyScrollable(node)) {
            return node;
          }
          node = node.parentElement;
        }
      }

      for (const sel of SCROLLER_SELECTORS) {
        const el = document.querySelector(sel);
        if (isVerticallyScrollable(el)) {
          return /** @type {HTMLElement} */ (el);
        }
      }
      return null;
    }

    /**
     * 挂载 IntersectionObserver（维护实时可见容器集）与节流滚动监听，追踪当前阅读轮次
     */
    _setupTracking() {
      this._disconnectTracking();
      if (this._items.length < MIN_TURNS_TO_SHOW || document.hidden) return;

      const scroller = this._findScrollContainer();
      this._observedScrollEl = scroller;

      if (typeof IntersectionObserver === 'function') {
        try {
          this._intersectionObserver = new IntersectionObserver(
            (entries) => {
              for (let i = 0; i < entries.length; i += 1) {
                const entry = entries[i];
                if (entry.isIntersecting) {
                  this._visibleTurnTargets.add(entry.target);
                } else {
                  this._visibleTurnTargets.delete(entry.target);
                }
              }
              this._onScrollThrottled();
            },
            {
              root: scroller || null,
              rootMargin: '80px 0px 80px 0px',
              threshold: [0, 0.1, 0.5]
            }
          );

          for (let i = 0; i < this._items.length; i += 1) {
            const observeTarget =
              this._items[i].containerEl && this._items[i].containerEl.isConnected
                ? this._items[i].containerEl
                : this._items[i].element;
            this._targetToIndex.set(observeTarget, i);
            this._intersectionObserver.observe(observeTarget);
          }
        } catch (_err) {
          this._intersectionObserver = null;
          this._visibleTurnTargets.clear();
          this._targetToIndex.clear();
        }
      }

      const scrollTarget = scroller || global;
      scrollTarget.addEventListener('scroll', this._boundOnContainerScroll, { passive: true });
    }

    /**
     * 解绑当前阅读位置监听并清空可见容器集
     */
    _disconnectTracking() {
      if (this._intersectionObserver) {
        this._intersectionObserver.disconnect();
        this._intersectionObserver = null;
      }
      this._visibleTurnTargets.clear();
      this._targetToIndex.clear();
      if (this._observedScrollEl) {
        this._observedScrollEl.removeEventListener('scroll', this._boundOnContainerScroll);
        this._observedScrollEl = null;
      }
      global.removeEventListener('scroll', this._boundOnContainerScroll);
      clearTimeout(this._scrollThrottleTimer);
      this._scrollThrottleTimer = null;
      if (this._scrollRafId !== null) {
        cancelAnimationFrame(this._scrollRafId);
        this._scrollRafId = null;
      }
    }

    /**
     * 判断当前是否处于跳转校准或高亮锁定保护期
     */
    _isJumpLocked() {
      return Boolean(this._jumpSession) || performance.now() < this._jumpLockUntil;
    }

    /**
     * >= 160ms 节流 + requestAnimationFrame 合并调度高亮测量，确保滚动期先批量读再批量写
     */
    _onScrollThrottled() {
      if (this._isJumpLocked()) return;

      const scheduleInRaf = () => {
        if (this._scrollRafId !== null) return;
        this._scrollRafId = requestAnimationFrame(() => {
          this._scrollRafId = null;
          if (this._isJumpLocked()) return;
          this._updateActiveIndex(false);
        });
      };

      const now = performance.now();
      const elapsed = now - this._lastScrollCalcAt;
      if (elapsed >= SCROLL_THROTTLE_MS) {
        this._lastScrollCalcAt = now;
        clearTimeout(this._scrollThrottleTimer);
        this._scrollThrottleTimer = null;
        scheduleInRaf();
        return;
      }

      if (this._scrollThrottleTimer === null) {
        this._scrollThrottleTimer = setTimeout(() => {
          this._scrollThrottleTimer = null;
          this._lastScrollCalcAt = performance.now();
          scheduleInRaf();
        }, SCROLL_THROTTLE_MS - elapsed);
      }
    }

    /**
     * 读取滚动容器或窗口的统一视口与滚动边界快照
     * @param {HTMLElement | null} scroller
     */
    _getScrollViewport(scroller) {
      if (scroller && scroller.isConnected) {
        const rect = scroller.getBoundingClientRect();
        return {
          top: rect.top,
          bottom: rect.bottom,
          height: rect.height || global.innerHeight || 800,
          scrollTop: scroller.scrollTop,
          maxScrollTop: Math.max(0, scroller.scrollHeight - scroller.clientHeight),
          isWindow: false
        };
      }
      const docEl = document.scrollingElement || document.documentElement;
      const vh = global.innerHeight || 800;
      const scrollTop = docEl ? docEl.scrollTop : global.scrollY || 0;
      const maxScrollTop = docEl ? Math.max(0, docEl.scrollHeight - vh) : 0;
      return {
        top: 0,
        bottom: vh,
        height: vh,
        scrollTop,
        maxScrollTop,
        isWindow: true
      };
    }

    /**
     * 计算目标提问距离滚动视口顶部的理想视觉留白（避开顶栏同时露出紧随其后的回复正文）
     * @param {number} viewHeight
     */
    _getDesiredTopOffset(viewHeight) {
      return Math.min(88, Math.max(48, Math.round(viewHeight * 0.12)));
    }

    /**
     * 获取轮次元素的有效几何矩形：
     * 当历史轮次处于 content-visibility: auto 离屏跳过态时，内部 user-query 可能返回 0×0 退化矩形，
     * 此时自动回退读取外层 .conversation-container 的占位矩形，彻底避免 0 坐标误判。
     * @param {{ element: HTMLElement, containerEl?: HTMLElement | null }} item
     */
    _getMeasureRect(item) {
      if (!item || !item.element || !item.element.isConnected) return null;
      const qRect = item.element.getBoundingClientRect();
      if (qRect.width > 0 || qRect.height > 0) {
        return { rect: qRect, isFallbackContainer: false };
      }

      const containerEl =
        item.containerEl && item.containerEl.isConnected
          ? item.containerEl
          : /** @type {HTMLElement | null} */ (item.element.closest('.conversation-container'));
      if (containerEl) {
        item.containerEl = containerEl;
        const cRect = containerEl.getBoundingClientRect();
        if (cRect.width > 0 || cRect.height > 0) {
          return { rect: cRect, isFallbackContainer: true };
        }
      }
      return null;
    }

    /**
     * 统一设置滚动容器或窗口的纵向滚动位置
     * @param {HTMLElement | null} scroller
     * @param {number} targetTop
     * @param {'instant' | 'smooth'} behavior
     */
    _applyScrollTop(scroller, targetTop, behavior) {
      const safeTop = Math.max(0, targetTop);
      if (scroller && scroller.isConnected) {
        if (behavior === 'instant') {
          scroller.scrollTop = safeTop;
        } else {
          scroller.scrollTo({ top: safeTop, behavior: 'smooth' });
        }
        return;
      }
      if (behavior === 'instant') {
        global.scrollTo(0, safeTop);
      } else {
        global.scrollTo({ top: safeTop, behavior: 'smooth' });
      }
    }

    /**
     * 对给定候选轮次索引执行一次性批量矩形测量与锚点判定
     * @param {number[]} indices 升序去重后的候选轮次索引
     * @param {{ top: number, bottom: number, height: number }} viewRect
     * @param {number} anchorY
     */
    _evaluateTurnIndices(indices, viewRect, anchorY) {
      const len = indices.length;
      const queryRects = new Array(len);
      const containerRects = new Array(len);

      // Phase 1: 批量只读测量
      for (let k = 0; k < len; k += 1) {
        const item = this._items[indices[k]];
        const el = item && item.element;
        if (el && el.isConnected) {
          const qr = el.getBoundingClientRect();
          queryRects[k] = qr.width > 0 || qr.height > 0 ? qr : null;

          let containerEl = item.containerEl;
          if (!containerEl || !containerEl.isConnected) {
            containerEl = /** @type {HTMLElement | null} */ (el.closest('.conversation-container'));
            item.containerEl = containerEl;
          }
          if (containerEl) {
            const cr = containerEl.getBoundingClientRect();
            containerRects[k] = cr.width > 0 || cr.height > 0 ? cr : null;
          } else {
            containerRects[k] = null;
          }
        } else {
          queryRects[k] = null;
          containerRects[k] = null;
        }
      }

      // Phase 2: 纯计算判定
      let containingTurnIdx = -1;
      let bestVisibleQueryIdx = -1;
      let bestVisibleQueryDist = Infinity;
      let lastAboveIdx = -1;
      let firstValidIdx = -1;
      let hasAnyInViewport = false;
      let hasAnyBelowAnchor = false;

      for (let k = 0; k < len; k += 1) {
        const idx = indices[k];
        const qRect = queryRects[k];
        const cRect = containerRects[k];
        const effRect = cRect || qRect;
        if (!effRect) continue;

        if (firstValidIdx < 0) {
          firstValidIdx = idx;
        }

        if (effRect.bottom >= viewRect.top && effRect.top <= viewRect.bottom) {
          hasAnyInViewport = true;
        }

        // 优先匹配整轮容器（含 user-query + model-response）直接覆盖参考线的轮次（解决超长回复占满整屏）
        if (cRect && cRect.top <= anchorY && cRect.bottom >= anchorY) {
          containingTurnIdx = idx;
        }

        if (effRect.top <= anchorY) {
          lastAboveIdx = idx;
        } else {
          hasAnyBelowAnchor = true;
        }

        if (qRect) {
          const isVisible = qRect.bottom >= viewRect.top + 8 && qRect.top <= viewRect.bottom - 8;
          if (isVisible) {
            const midY = qRect.top + Math.min(qRect.height, 120) * 0.5;
            const dist = Math.abs(midY - anchorY);
            if (dist < bestVisibleQueryDist) {
              bestVisibleQueryDist = dist;
              bestVisibleQueryIdx = idx;
            }
          }
        }
      }

      return {
        containingTurnIdx,
        bestVisibleQueryIdx,
        bestVisibleQueryDist,
        lastAboveIdx,
        firstValidIdx,
        hasAnyInViewport,
        hasAnyBelowAnchor
      };
    }

    /**
     * 计算并更新当前视口所在的提问索引（优先仅测量 IntersectionObserver 可见轮次，超长回复或极速滚屏自动兜底）：
     * 1. 常规滚动仅测可见容器集（通常 1~5 项），大幅降低长对话 getBoundingClientRect() 开销；
     * 2. 超长单条回复占满整屏时，其 .conversation-container 与视口相交直接命中 containingTurnIdx；
     * 3. 若极速拖动滚动条导致 IO 尚未回传新可见集或候选未能闭合参考线，自动回退全量补测确保 100% 精准。
     * @param {boolean} forceSync
     */
    _updateActiveIndex(forceSync) {
      const total = this._items.length;
      if (total === 0) return;

      const scroller =
        this._observedScrollEl && this._observedScrollEl.isConnected
          ? this._observedScrollEl
          : null;
      const viewRect = this._getScrollViewport(scroller);
      const anchorY = viewRect.top + Math.min(viewRect.height * 0.3, 240);

      let result = null;
      let usedFullScan = false;

      if (this._intersectionObserver && this._visibleTurnTargets.size > 0 && total > 6) {
        const candSet = new Set();
        this._visibleTurnTargets.forEach((target) => {
          const idx = this._targetToIndex.get(target);
          if (typeof idx === 'number' && idx >= 0 && idx < total) {
            candSet.add(idx);
          }
        });
        if (this._activeIndex >= 0 && this._activeIndex < total) {
          candSet.add(this._activeIndex);
          if (this._activeIndex > 0) candSet.add(this._activeIndex - 1);
          if (this._activeIndex + 1 < total) candSet.add(this._activeIndex + 1);
        }

        if (candSet.size > 0) {
          const candIndices = Array.from(candSet).sort((a, b) => a - b);
          const partial = this._evaluateTurnIndices(candIndices, viewRect, anchorY);

          // 候选集高置信度命中条件：
          // 1. 某轮整容器直接覆盖参考线（含超长回复占满整屏）；
          // 2. 命中了参考线附近的可见提问；
          // 3. 候选集在视口内且完整夹住了参考线（相邻轮次 lastAboveIdx 与 lastAboveIdx + 1 均在候选集内）或已到首尾边界。
          const bracketed =
            partial.lastAboveIdx >= 0 &&
            (partial.lastAboveIdx === total - 1 || candSet.has(partial.lastAboveIdx + 1));
          const atTopBoundary =
            partial.lastAboveIdx < 0 && partial.hasAnyBelowAnchor && candSet.has(0);

          if (
            partial.containingTurnIdx >= 0 ||
            (partial.hasAnyInViewport && (partial.bestVisibleQueryIdx >= 0 || bracketed || atTopBoundary))
          ) {
            result = partial;
          }
        }
      }

      if (!result) {
        usedFullScan = true;
        const allIndices = new Array(total);
        for (let i = 0; i < total; i += 1) {
          allIndices[i] = i;
        }
        result = this._evaluateTurnIndices(allIndices, viewRect, anchorY);
      }

      let nextIdx = this._activeIndex >= 0 && this._activeIndex < total ? this._activeIndex : 0;
      if (result.containingTurnIdx >= 0) {
        nextIdx = result.containingTurnIdx;
      } else if (result.lastAboveIdx >= 0) {
        nextIdx =
          result.bestVisibleQueryIdx >= 0 && result.bestVisibleQueryDist < viewRect.height * 0.25
            ? result.bestVisibleQueryIdx
            : result.lastAboveIdx;
      } else if (result.bestVisibleQueryIdx >= 0) {
        nextIdx = result.bestVisibleQueryIdx;
      } else if (result.firstValidIdx >= 0) {
        nextIdx = result.firstValidIdx;
      } else if (!usedFullScan) {
        nextIdx = 0;
      }

      // Phase 3: 批量 DOM 写入
      this._applyActiveIndex(nextIdx, forceSync);
    }

    /**
     * 增量切换高亮 class（仅改动新旧两项，零整表重绘）
     * @param {number} nextIdx
     * @param {boolean} force
     * @param {{ skipCardScroll?: boolean }} [options]
     */
    _applyActiveIndex(nextIdx, force, options = {}) {
      const total = this._items.length;
      if (total === 0) return;
      const clamped = Math.min(total - 1, Math.max(0, nextIdx));
      if (!force && clamped === this._activeIndex) return;

      const prevIdx = this._activeIndex;
      this._activeIndex = clamped;

      const listEl = this._els.list;
      if (listEl) {
        if (prevIdx >= 0 && prevIdx !== clamped && listEl.children[prevIdx]) {
          listEl.children[prevIdx].classList.remove('ghb-nav-active');
        }
        if (listEl.children[clamped]) {
          listEl.children[clamped].classList.add('ghb-nav-active');
        }
      }

      const dotCount = this._railMap.length;
      if (dotCount > 0) {
        const activeDotIdx =
          total <= 1 ? 0 : Math.round((clamped / (total - 1)) * (dotCount - 1));
        for (let i = 0; i < dotCount; i += 1) {
          this._railMap[i].classList.toggle('ghb-nav-active', i === activeDotIdx);
        }
      }

      if (this._els.pos) {
        const posText = `${formatOrder(clamped)} / ${formatOrder(total - 1)}`;
        if (this._els.pos.textContent !== posText) {
          this._els.pos.textContent = posText;
        }
      }

      if (!options.skipCardScroll && this._expanded && this._editingIndex < 0) {
        this._ensureActiveItemVisibleInCard();
      }
    }

    /**
     * 展开态下，若当前高亮条目完整落在目录列表可视区内则不作任何滚动；仅当越界时才轻柔滚入
     */
    _ensureActiveItemVisibleInCard() {
      const listEl = this._els.list;
      if (!listEl || this._activeIndex < 0) return;
      const activeItem = listEl.children[this._activeIndex];
      if (!(activeItem instanceof HTMLElement)) return;

      const listRect = listEl.getBoundingClientRect();
      const itemRect = activeItem.getBoundingClientRect();
      if (listRect.height <= 0 || itemRect.height <= 0) return;

      // 已完整处于目录可视区内（允许 1px 亚像素容差），禁止触发目录自身滚动，彻底消除旁栏微抖
      if (itemRect.top >= listRect.top - 1 && itemRect.bottom <= listRect.bottom + 1) {
        return;
      }

      if (itemRect.top < listRect.top) {
        listEl.scrollTop = Math.max(0, listEl.scrollTop - (listRect.top - itemRect.top) - 6);
      } else if (itemRect.bottom > listRect.bottom) {
        listEl.scrollTop = Math.max(0, listEl.scrollTop + (itemRect.bottom - listRect.bottom) + 6);
      }
    }

    /**
     * 取消正在进行的跳转校准会话、恢复滚动容器 overflow-anchor 并解绑用户滚动中断监听
     * @param {boolean} [releaseLock]
     */
    _cancelJumpCalibration(releaseLock = false) {
      this._jumpToken += 1;
      const session = this._jumpSession;
      if (session) {
        if (session.rafId !== null) {
          cancelAnimationFrame(session.rafId);
        }
        if (session.timerId !== null) {
          clearTimeout(session.timerId);
        }
        if (typeof session.unbindInterrupt === 'function') {
          session.unbindInterrupt();
        }
        if (typeof session.restoreOverflowAnchor === 'function') {
          session.restoreOverflowAnchor();
        }
        this._jumpSession = null;
      }
      if (this._jumpVerifyTimer !== null) {
        clearTimeout(this._jumpVerifyTimer);
        this._jumpVerifyTimer = null;
      }
      if (releaseLock) {
        this._jumpLockUntil = 0;
      }
    }

    /**
     * 收敛式两段校准跳转（完美兼容历史轮次 content-visibility: auto 展开后的真实高度变化）：
     * 1. 校准会话期间给滚动容器临时设置 overflow-anchor: none（结束/中止/卸载时恢复原值），防止滚动锚定与脚本补齐互相拉扯；
     * 2. 立即锁定高亮至目标索引并施加跳转锁，点击目录项若已在可视区内不触发目录列表自身滚动；
     * 3. 跨距大于 2 屏或目标尚处折叠态时直接 instant 滚入视口触发周边真实高度展开（短跨距保持 smooth）；
     * 4. 通过 rAF + 短定时最多 5 次、总时长上限 450ms 持续核对目标相对滚动容器顶部偏移，
     *    偏差 > 24px 立即 instant 补齐，连续 2 帧偏差 <= 24px 稳定后才触发 _triggerJumpFlash；
     * 5. 校准期间若检测到用户手动滚轮/触摸/键盘滚动，立即中止校准释放锁与锚定覆盖，绝不抢滚动条。
     * @param {number} idx
     */
    _jumpToIndex(idx) {
      const item = this._items[idx];
      if (!item || !item.element || !item.element.isConnected) {
        this._scanNow(true);
        return;
      }

      this._cancelJumpCalibration(true);

      const startTime = performance.now();
      this._jumpLockUntil = startTime + JUMP_LOCK_MS;
      // 点击目录项时，仅在目标索引不同于当前高亮索引时更新高亮；且跳过目录自身强制滚动以防旁栏微抖
      if (this._activeIndex !== idx) {
        this._applyActiveIndex(idx, false, { skipCardScroll: true });
      }

      const scroller =
        this._observedScrollEl && this._observedScrollEl.isConnected
          ? this._observedScrollEl
          : this._findScrollContainer();
      if (scroller && scroller !== this._observedScrollEl) {
        this._observedScrollEl = scroller;
      }

      // 校准会话期间临时禁用浏览器滚动锚定，消除 content-visibility: auto 展开时的来回拉扯微抖
      const anchorTarget =
        scroller && scroller.isConnected
          ? scroller
          : /** @type {HTMLElement | null} */ (document.scrollingElement || document.documentElement);
      let anchorRestored = false;
      const prevOverflowAnchorVal =
        anchorTarget && anchorTarget.style
          ? anchorTarget.style.getPropertyValue('overflow-anchor')
          : '';
      const prevOverflowAnchorPriority =
        anchorTarget && anchorTarget.style
          ? anchorTarget.style.getPropertyPriority('overflow-anchor')
          : '';

      const restoreOverflowAnchor = () => {
        if (anchorRestored) return;
        anchorRestored = true;
        global.removeEventListener('pagehide', restoreOverflowAnchor);
        global.removeEventListener('beforeunload', restoreOverflowAnchor);
        if (anchorTarget && anchorTarget.style) {
          if (prevOverflowAnchorVal) {
            anchorTarget.style.setProperty(
              'overflow-anchor',
              prevOverflowAnchorVal,
              prevOverflowAnchorPriority
            );
          } else {
            anchorTarget.style.removeProperty('overflow-anchor');
          }
        }
      };

      if (anchorTarget && anchorTarget.style) {
        anchorTarget.style.setProperty('overflow-anchor', 'none');
        global.addEventListener('pagehide', restoreOverflowAnchor, { once: true });
        global.addEventListener('beforeunload', restoreOverflowAnchor, { once: true });
      } else {
        anchorRestored = true;
      }

      const initVp = this._getScrollViewport(scroller);
      const initDesiredTop = initVp.top + this._getDesiredTopOffset(initVp.height);
      const initMeasured = this._getMeasureRect(item);

      let useInstantFirst = true;
      if (initMeasured) {
        const initialDelta = initMeasured.rect.top - initDesiredTop;
        const clampedTop = Math.min(
          initVp.maxScrollTop,
          Math.max(0, initVp.scrollTop + initialDelta)
        );
        useInstantFirst =
          initMeasured.isFallbackContainer ||
          Math.abs(initialDelta) > initVp.height * JUMP_INSTANT_SPAN_SCREENS;
        this._applyScrollTop(scroller, clampedTop, useInstantFirst ? 'instant' : 'smooth');
      } else {
        try {
          item.element.scrollIntoView({ behavior: 'instant', block: 'start' });
        } catch (_err) {
          item.element.scrollIntoView();
        }
      }

      const token = ++this._jumpToken;
      const session = {
        token,
        targetIdx: idx,
        rafId: null,
        timerId: null,
        retries: 0,
        stableFrames: 0,
        waitingSmooth: !useInstantFirst,
        prevScrollTop: initVp.scrollTop,
        unbindInterrupt: null,
        restoreOverflowAnchor
      };

      const onUserScrollInterrupt = (event) => {
        if (token !== this._jumpToken) return;
        // 放行用户在目录卡片列表内部自身滚动，仅主页面手动滚动才中止校准
        if (this._host && event && event.target === this._host) return;
        this._cancelJumpCalibration(true);
      };

      const onUserKeyInterrupt = (event) => {
        if (token !== this._jumpToken) return;
        if (!event || !SCROLL_INTERRUPT_KEYS.has(event.key)) return;
        if (this._host && event.target === this._host) return;
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          (target.isContentEditable ||
            target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA')
        ) {
          return;
        }
        this._cancelJumpCalibration(true);
      };

      document.addEventListener('wheel', onUserScrollInterrupt, { passive: true, capture: true });
      document.addEventListener('touchstart', onUserScrollInterrupt, { passive: true, capture: true });
      document.addEventListener('touchmove', onUserScrollInterrupt, { passive: true, capture: true });
      document.addEventListener('keydown', onUserKeyInterrupt, { passive: true, capture: true });

      session.unbindInterrupt = () => {
        document.removeEventListener('wheel', onUserScrollInterrupt, { capture: true });
        document.removeEventListener('touchstart', onUserScrollInterrupt, { capture: true });
        document.removeEventListener('touchmove', onUserScrollInterrupt, { capture: true });
        document.removeEventListener('keydown', onUserKeyInterrupt, { capture: true });
      };

      this._jumpSession = session;

      const finishCalibration = () => {
        if (token !== this._jumpToken) return;

        if (session.rafId !== null) {
          cancelAnimationFrame(session.rafId);
          session.rafId = null;
        }
        if (session.timerId !== null) {
          clearTimeout(session.timerId);
          session.timerId = null;
        }
        if (typeof session.unbindInterrupt === 'function') {
          session.unbindInterrupt();
          session.unbindInterrupt = null;
        }
        if (typeof session.restoreOverflowAnchor === 'function') {
          session.restoreOverflowAnchor();
          session.restoreOverflowAnchor = null;
        }
        this._jumpSession = null;

        const liveItem = this._items[idx];
        const flashEl =
          liveItem && liveItem.targetEl && liveItem.targetEl.isConnected
            ? liveItem.targetEl
            : liveItem && liveItem.element && liveItem.element.isConnected
              ? liveItem.element
              : null;
        if (flashEl) {
          this._triggerJumpFlash(flashEl);
        }

        // 保留短暂尾帧锁防滞后 scroll 抖动，随后核对一次：若 _activeIndex 已等于目标索引则跳过重复 DOM 更新与目录滚动
        const lockUntil = Math.max(startTime + JUMP_LOCK_MS, performance.now() + 100);
        this._jumpLockUntil = lockUntil;
        const verifyDelay = Math.max(60, Math.round(lockUntil - performance.now()) + 16);

        clearTimeout(this._jumpVerifyTimer);
        this._jumpVerifyTimer = setTimeout(() => {
          this._jumpVerifyTimer = null;
          if (token !== this._jumpToken) return;
          this._jumpLockUntil = 0;
          const checkItem = this._items[idx];
          if (!checkItem || !checkItem.element || !checkItem.element.isConnected) {
            this._updateActiveIndex(false);
            return;
          }
          const vp = this._getScrollViewport(scroller);
          const checkMeasured = this._getMeasureRect(checkItem);
          const isTargetInView =
            checkMeasured &&
            checkMeasured.rect.bottom >= vp.top + 8 &&
            checkMeasured.rect.top <= vp.bottom - 8;
          if (isTargetInView) {
            if (this._activeIndex !== idx) {
              this._applyActiveIndex(idx, false);
            }
          } else {
            this._updateActiveIndex(false);
          }
        }, verifyDelay);
      };

      const scheduleNextCheck = (delayMs) => {
        if (token !== this._jumpToken) return;
        if (delayMs > 0) {
          session.timerId = setTimeout(() => {
            session.timerId = null;
            if (token !== this._jumpToken) return;
            session.rafId = requestAnimationFrame(step);
          }, delayMs);
        } else {
          session.rafId = requestAnimationFrame(step);
        }
      };

      const step = () => {
        session.rafId = null;
        if (token !== this._jumpToken) return;
        if (document.hidden || !item.element || !item.element.isConnected) {
          this._cancelJumpCalibration(true);
          return;
        }

        const now = performance.now();
        const elapsed = now - startTime;
        const curVp = this._getScrollViewport(scroller);
        const curDesiredTop = curVp.top + this._getDesiredTopOffset(curVp.height);
        const curMeasured = this._getMeasureRect(item);

        // 短跨距平滑滚动阶段：等待原生 smooth 动画自然停稳（最长 260ms），不提前打断
        if (session.waitingSmooth) {
          const moved = Math.abs(curVp.scrollTop - session.prevScrollTop);
          session.prevScrollTop = curVp.scrollTop;
          if (moved > 0.5 && elapsed < JUMP_SMOOTH_SETTLE_MAX_MS) {
            scheduleNextCheck(0);
            return;
          }
          session.waitingSmooth = false;
        }

        if (!curMeasured) {
          finishCalibration();
          return;
        }

        const rawDelta = curMeasured.rect.top - curDesiredTop;
        const clampedNextTop = Math.min(
          curVp.maxScrollTop,
          Math.max(0, curVp.scrollTop + rawDelta)
        );
        const effectiveDelta = clampedNextTop - curVp.scrollTop;

        const needsCorrection =
          curMeasured.isFallbackContainer ||
          Math.abs(effectiveDelta) > JUMP_ALIGN_TOLERANCE_PX;

        if (!needsCorrection) {
          session.stableFrames += 1;
          if (session.stableFrames >= JUMP_STABLE_FRAMES_REQUIRED) {
            finishCalibration();
            return;
          }
          scheduleNextCheck(0);
          return;
        }

        // 仍有偏差或目标尚在折叠占位态：在次数与时长上限内用 instant 补齐差值
        if (session.retries < JUMP_CALIBRATE_MAX_RETRIES && elapsed < JUMP_CALIBRATE_MAX_MS) {
          session.retries += 1;
          session.stableFrames = 0;
          if (Math.abs(effectiveDelta) > 0.5) {
            this._applyScrollTop(scroller, clampedNextTop, 'instant');
          }
          this._jumpLockUntil = Math.max(this._jumpLockUntil, now + 180);
          scheduleNextCheck(24);
          return;
        }

        // 达到最大重试次数或 450ms 上限：做最后一次瞬时补齐后收尾
        if (Math.abs(effectiveDelta) > JUMP_ALIGN_TOLERANCE_PX) {
          this._applyScrollTop(scroller, clampedNextTop, 'instant');
        }
        finishCalibration();
      };

      // 大跨距首次 instant 滚动后留 1 帧让浏览器触发展开并立即进入校准
      scheduleNextCheck(0);
    }

    /**
     * 给目标提问卡片叠加一次柔和的 1.2s 淡光边框闪动提示（零强制回流：移除类 -> 下一帧 rAF 添类触发）
     * @param {HTMLElement} targetEl
     */
    _triggerJumpFlash(targetEl) {
      if (!(targetEl instanceof HTMLElement) || !targetEl.isConnected) return;

      const prev = this._flashCleanupMap.get(targetEl);
      if (prev) {
        if (prev.rafId !== null) {
          cancelAnimationFrame(prev.rafId);
        }
        if (prev.timer !== null) {
          clearTimeout(prev.timer);
        }
      }

      targetEl.classList.remove('ghb-nav-jump-flash');

      const record = { rafId: null, timer: null };
      record.rafId = requestAnimationFrame(() => {
        record.rafId = null;
        if (!targetEl.isConnected) {
          this._flashCleanupMap.delete(targetEl);
          return;
        }
        targetEl.classList.add('ghb-nav-jump-flash');
        record.timer = setTimeout(() => {
          targetEl.classList.remove('ghb-nav-jump-flash');
          this._flashCleanupMap.delete(targetEl);
        }, JUMP_FLASH_MS + 80);
      });

      this._flashCleanupMap.set(targetEl, record);
    }

    /**
     * 底部快捷栏：回到顶部 / 回到底部（长对话大跨距使用 instant + 一次末帧补齐防止展开偏移）
     * @param {'top' | 'bottom'} edge
     */
    _scrollToEdge(edge) {
      this._cancelJumpCalibration(true);
      const scroller = this._findScrollContainer();
      const vp = this._getScrollViewport(scroller);

      if (edge === 'top') {
        const useInstant = vp.scrollTop > vp.height * JUMP_INSTANT_SPAN_SCREENS;
        this._jumpLockUntil = performance.now() + JUMP_LOCK_MS;
        this._applyActiveIndex(0, true);
        this._applyScrollTop(scroller, 0, useInstant ? 'instant' : 'smooth');
        if (useInstant) {
          requestAnimationFrame(() => {
            this._applyScrollTop(scroller, 0, 'instant');
            this._applyActiveIndex(0, true);
          });
        }
        return;
      }

      const lastIdx = Math.max(0, this._items.length - 1);
      const useInstant = vp.maxScrollTop - vp.scrollTop > vp.height * JUMP_INSTANT_SPAN_SCREENS;
      this._jumpLockUntil = performance.now() + JUMP_LOCK_MS;
      this._applyActiveIndex(lastIdx, true);

      if (scroller) {
        this._applyScrollTop(scroller, scroller.scrollHeight, useInstant ? 'instant' : 'smooth');
        if (useInstant) {
          requestAnimationFrame(() => {
            if (scroller.isConnected) {
              scroller.scrollTop = scroller.scrollHeight;
            }
            this._applyActiveIndex(lastIdx, true);
          });
        }
      } else {
        const responses = document.querySelectorAll('model-response, [data-message-author-role="model"]');
        const lastResponse = responses.length > 0 ? responses[responses.length - 1] : null;
        const tailEl = lastResponse || (this._items[lastIdx] && this._items[lastIdx].element);
        if (tailEl && tailEl.isConnected) {
          tailEl.scrollIntoView({ behavior: useInstant ? 'instant' : 'smooth', block: 'end' });
        } else {
          this._applyScrollTop(null, document.documentElement.scrollHeight, useInstant ? 'instant' : 'smooth');
        }
      }
    }
  }

  GHB.ChatNav = ChatNav;
})(typeof globalThis !== 'undefined' ? globalThis : window);
