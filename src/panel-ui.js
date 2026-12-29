/**
 * Gemini Hakimi Beautifier - Shadow DOM 磨砂玻璃设置面板与星光猫爪悬浮球（阶段 2.6 懒加载优化版）
 * 优化重点：
 * 1. 页面打开时仅挂载轻量的「星光猫爪」悬浮球（最小 CSS + 单按钮 DOM + 拖拽事件）。
 * 2. 设置抽屉所有控件 HTML、样式与事件监听器均延迟到用户第一次点击悬浮球（或从 Popup 打开）时再构建初始化。
 * 3. 悬浮球改用 GPU 合成友好的 translate3d 定位与 contain 隔离，抽屉关闭后置为 visibility: hidden 避免后台毛玻璃重绘。
 */
(function initGHBPanelUI(global) {
  'use strict';

  const GHB = (global.GHB = global.GHB || {});
  const Config = GHB.Config;
  const Storage = GHB.Storage;

  const HOST_ID = 'ghb-ui-host';
  const FAB_SIZE = 46;
  const VIEWPORT_MARGIN = 8;
  const DRAG_THRESHOLD_PX = 5;

  /** 星光猫爪极简矢量图标 */
  const PAW_STAR_SVG = `
    <svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <ellipse cx="19" cy="29" rx="4.6" ry="6.2" transform="rotate(-18 19 29)" fill="currentColor"/>
      <ellipse cx="27.5" cy="22" rx="4.8" ry="6.6" transform="rotate(-6 27.5 22)" fill="currentColor"/>
      <ellipse cx="37.5" cy="22.5" rx="4.8" ry="6.6" transform="rotate(8 37.5 22.5)" fill="currentColor"/>
      <ellipse cx="45.5" cy="29.5" rx="4.6" ry="6.2" transform="rotate(20 45.5 29.5)" fill="currentColor"/>
      <path d="M32 31C24.8 31 19.6 36.5 20.6 43C21.3 47.8 25.8 49.5 32 49.5C38.2 49.5 42.7 47.8 43.4 43C44.4 36.5 39.2 31 32 31Z" fill="currentColor"/>
      <path class="ghb-star" d="M49 9L50.6 13.8L55.4 15.4L50.6 17L49 21.8L47.4 17L42.6 15.4L47.4 13.8L49 9Z" fill="#F5C76B"/>
    </svg>
  `;

  /**
   * 仅悬浮球所需的极简隔离样式（首屏注入，极低解析开销）
   */
  function buildFabStyles() {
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
        color-scheme: dark;
      }

      *, *::before, *::after {
        box-sizing: border-box;
      }

      .ghb-root {
        position: fixed;
        top: 0;
        left: 0;
        width: 0;
        height: 0;
        overflow: visible;
        pointer-events: none !important;
        font-size: 13px;
        line-height: 1.45;
        color: #f3f5f4;
        -webkit-font-smoothing: antialiased;
      }

      /* 星光猫爪悬浮球：GPU translate3d 定位，contain 隔离重绘，默认避开右下角发送按钮 */
      .ghb-fab {
        position: fixed;
        top: 0;
        left: 0;
        width: ${FAB_SIZE}px;
        height: ${FAB_SIZE}px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.24);
        background: rgba(34, 44, 42, 0.66);
        backdrop-filter: blur(12px) saturate(135%);
        -webkit-backdrop-filter: blur(12px) saturate(135%);
        color: #eef5f0;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: grab;
        pointer-events: auto;
        opacity: 0.76;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
        contain: layout style;
        transform: translate3d(var(--ghb-fab-x, 0px), var(--ghb-fab-y, 0px), 0) scale(1);
        box-shadow: 0 8px 22px rgba(10, 16, 18, 0.24), inset 0 1px 0 rgba(255, 255, 255, 0.2);
        transition: opacity 0.18s ease, background-color 0.18s ease, transform 0.18s ease;
        padding: 0;
        outline: none;
        z-index: 2;
      }

      .ghb-fab:hover,
      .ghb-fab:focus-visible,
      .ghb-fab.ghb-fab-open {
        opacity: 1;
        transform: translate3d(var(--ghb-fab-x, 0px), var(--ghb-fab-y, 0px), 0) scale(1.04);
        background: rgba(44, 62, 56, 0.86);
        box-shadow: 0 10px 26px rgba(10, 16, 18, 0.32), 0 0 0 3px rgba(164, 206, 182, 0.2);
      }

      .ghb-fab.ghb-fab-dragging {
        cursor: grabbing;
        opacity: 0.96;
        transform: translate3d(var(--ghb-fab-x, 0px), var(--ghb-fab-y, 0px), 0) scale(1.06);
        transition: none;
        will-change: transform;
        box-shadow: 0 14px 30px rgba(10, 16, 18, 0.38), 0 0 0 3px rgba(245, 199, 107, 0.28);
      }

      .ghb-fab.ghb-fab-disabled {
        opacity: 0.48;
        color: #9ba5a2;
        background: rgba(32, 35, 42, 0.78);
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.22);
      }

      .ghb-fab svg {
        width: 26px;
        height: 26px;
        display: block;
        pointer-events: none;
      }

      .ghb-fab-dot {
        position: absolute;
        top: 5px;
        right: 5px;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #f5c76b;
        box-shadow: 0 0 8px rgba(245, 199, 107, 0.85);
        opacity: 0;
        transform: scale(0.5);
        transition: opacity 0.2s ease, transform 0.2s ease;
        pointer-events: none;
      }

      .ghb-fab.ghb-eyecare-on .ghb-fab-dot {
        opacity: 1;
        transform: scale(1);
      }
    `;
  }

  /**
   * 抽屉内部隔离样式（延迟到用户首次打开设置面板时再注入）
   */
  function buildDrawerStyles() {
    return `
      /* 磨砂玻璃设置抽屉（收起后 visibility: hidden 彻底停止后台毛玻璃重绘） */
      .ghb-drawer {
        position: fixed;
        right: 16px;
        bottom: 18px;
        width: 368px;
        max-width: calc(100vw - 24px);
        max-height: min(700px, calc(100vh - 36px));
        border-radius: 18px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(24, 29, 34, 0.84);
        backdrop-filter: blur(20px) saturate(145%);
        -webkit-backdrop-filter: blur(20px) saturate(145%);
        box-shadow: 0 22px 54px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.14);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        pointer-events: none !important;
        visibility: hidden;
        opacity: 0;
        transform: translate3d(0, 14px, 0) scale(0.97);
        transform-origin: bottom right;
        contain: layout style;
        transition: opacity 0.2s ease, transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1), visibility 0s linear 0.22s;
        z-index: 3;
      }

      .ghb-drawer.ghb-open {
        pointer-events: auto !important;
        visibility: visible;
        opacity: 1;
        transform: translate3d(0, 0, 0) scale(1);
        transition: opacity 0.2s ease, transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1), visibility 0s linear 0s;
      }

      /* 顶部栏 */
      .ghb-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 14px 16px 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.09);
        gap: 10px;
      }

      .ghb-brand {
        display: flex;
        align-items: center;
        gap: 9px;
        min-width: 0;
      }

      .ghb-brand-icon {
        width: 28px;
        height: 28px;
        border-radius: 9px;
        background: linear-gradient(135deg, #6f8f7d, #354c4d);
        display: flex;
        align-items: center;
        justify-content: center;
        color: #f6fbf7;
        flex-shrink: 0;
      }

      .ghb-brand-icon svg {
        width: 20px;
        height: 20px;
      }

      .ghb-brand-text {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }

      .ghb-title {
        font-size: 13.5px;
        font-weight: 600;
        color: #f6f9f7;
        letter-spacing: 0.2px;
      }

      .ghb-subtitle {
        font-size: 11px;
        color: rgba(230, 238, 234, 0.6);
      }

      .ghb-header-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }

      .ghb-close-btn {
        width: 28px;
        height: 28px;
        border-radius: 8px;
        border: 1px solid transparent;
        background: rgba(255, 255, 255, 0.06);
        color: rgba(240, 245, 243, 0.78);
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 16px;
        line-height: 1;
        transition: background-color 0.16s ease, color 0.16s ease;
      }

      .ghb-close-btn:hover {
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
      }

      /* 分模块导航 Tabs（阶段 1~2.5 已激活，预留阶段 3/4 扩展槽位） */
      .ghb-tabs {
        display: flex;
        gap: 5px;
        padding: 10px 14px 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.07);
      }

      .ghb-tab-btn {
        flex: 1;
        border: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(255, 255, 255, 0.04);
        color: rgba(235, 242, 239, 0.72);
        border-radius: 9px;
        padding: 6px 4px;
        font-size: 11.5px;
        font-weight: 500;
        white-space: nowrap;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 3px;
        transition: all 0.16s ease;
      }

      .ghb-tab-btn:hover {
        background: rgba(255, 255, 255, 0.09);
        color: #ffffff;
      }

      .ghb-tab-btn.ghb-active {
        background: rgba(132, 179, 152, 0.24);
        border-color: rgba(154, 206, 176, 0.45);
        color: #eef9f2;
      }

      .ghb-tab-badge {
        font-size: 9.5px;
        padding: 1px 4px;
        border-radius: 4px;
        background: rgba(255, 255, 255, 0.1);
        color: rgba(235, 242, 239, 0.6);
      }

      /* 抽屉内容滚动区 */
      .ghb-body {
        flex: 1;
        overflow-y: auto;
        padding: 14px 16px;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }

      .ghb-body::-webkit-scrollbar {
        width: 5px;
      }

      .ghb-body::-webkit-scrollbar-thumb {
        background: rgba(255, 255, 255, 0.18);
        border-radius: 99px;
      }

      .ghb-body.ghb-muted {
        opacity: 0.56;
      }

      /* 功能卡片 */
      .ghb-card {
        background: rgba(255, 255, 255, 0.055);
        border: 1px solid rgba(255, 255, 255, 0.09);
        border-radius: 13px;
        padding: 12px 13px;
        display: flex;
        flex-direction: column;
        gap: 11px;
      }

      .ghb-card-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }

      .ghb-card-title {
        font-size: 13px;
        font-weight: 600;
        color: #f3f7f5;
      }

      .ghb-card-desc {
        font-size: 11px;
        color: rgba(226, 235, 231, 0.6);
        margin-top: 2px;
      }

      /* 通用开关 Toggle */
      .ghb-switch {
        position: relative;
        width: 38px;
        height: 22px;
        display: inline-block;
        flex-shrink: 0;
        cursor: pointer;
      }

      .ghb-switch input {
        opacity: 0;
        width: 0;
        height: 0;
        position: absolute;
      }

      .ghb-switch-track {
        position: absolute;
        inset: 0;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.16);
        border: 1px solid rgba(255, 255, 255, 0.14);
        transition: background-color 0.2s ease, border-color 0.2s ease;
      }

      .ghb-switch-track::after {
        content: "";
        position: absolute;
        top: 2px;
        left: 2px;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: #ffffff;
        box-shadow: 0 2px 5px rgba(0, 0, 0, 0.28);
        transition: transform 0.2s ease;
      }

      .ghb-switch input:checked + .ghb-switch-track {
        background: #6da186;
        border-color: rgba(164, 218, 188, 0.6);
      }

      .ghb-switch input:checked + .ghb-switch-track::after {
        transform: translateX(16px);
      }

      .ghb-switch.ghb-switch-warm input:checked + .ghb-switch-track {
        background: #d99b4e;
        border-color: rgba(248, 206, 134, 0.65);
      }

      /* 滑块控件 */
      .ghb-field {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .ghb-field-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }

      .ghb-label {
        font-size: 12px;
        color: rgba(235, 242, 239, 0.85);
      }

      .ghb-value {
        font-size: 11.5px;
        font-variant-numeric: tabular-nums;
        color: #b7dcc6;
        background: rgba(132, 179, 152, 0.14);
        padding: 1px 7px;
        border-radius: 6px;
      }

      .ghb-value.ghb-value-warm {
        color: #f8d493;
        background: rgba(245, 189, 102, 0.16);
      }

      .ghb-range {
        -webkit-appearance: none;
        appearance: none;
        width: 100%;
        height: 5px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.14);
        outline: none;
        cursor: pointer;
      }

      .ghb-range::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 15px;
        height: 15px;
        border-radius: 50%;
        background: #e9f5ee;
        border: 2px solid #5f9478;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
        cursor: pointer;
        transition: transform 0.14s ease;
      }

      .ghb-range::-webkit-slider-thumb:hover {
        transform: scale(1.12);
      }

      .ghb-range.ghb-range-warm {
        background: linear-gradient(90deg, rgba(255, 255, 255, 0.18), rgba(245, 186, 102, 0.72));
      }

      .ghb-range.ghb-range-warm::-webkit-slider-thumb {
        background: #fff4de;
        border-color: #d89643;
      }

      .ghb-field-disabled {
        opacity: 0.45;
        pointer-events: none;
      }

      .ghb-divider {
        height: 1px;
        background: rgba(255, 255, 255, 0.08);
        margin: 1px 0;
      }

      .ghb-range-ticks {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 10.5px;
        color: rgba(226, 235, 231, 0.56);
        padding: 0 2px;
      }

      .ghb-preset-span-2 {
        grid-column: span 2;
      }

      /* 分段切换器 */
      .ghb-segmented {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 5px;
        padding: 4px;
        border-radius: 10px;
        background: rgba(0, 0, 0, 0.24);
        border: 1px solid rgba(255, 255, 255, 0.06);
      }

      .ghb-segmented.ghb-segmented-2 {
        grid-template-columns: repeat(2, 1fr);
      }

      .ghb-segmented.ghb-segmented-4 {
        grid-template-columns: repeat(4, 1fr);
        gap: 4px;
      }

      .ghb-segmented.ghb-segmented-4 .ghb-seg-btn {
        font-size: 11.5px;
        padding: 6px 2px;
        white-space: nowrap;
      }

      .ghb-seg-btn {
        border: none;
        border-radius: 7px;
        padding: 6px 6px;
        font-size: 12px;
        font-weight: 500;
        background: transparent;
        color: rgba(235, 242, 239, 0.7);
        cursor: pointer;
        transition: all 0.16s ease;
      }

      .ghb-seg-btn:hover {
        color: #ffffff;
        background: rgba(255, 255, 255, 0.07);
      }

      .ghb-seg-btn.ghb-active {
        background: rgba(124, 173, 145, 0.32);
        color: #f4fbf6;
        box-shadow: inset 0 0 0 1px rgba(158, 212, 180, 0.38);
      }

      /* 预设网格（纯色 & 渐变共用） */
      .ghb-presets {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 8px;
      }

      .ghb-preset-btn {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 9px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.04);
        color: #eef4f1;
        cursor: pointer;
        text-align: left;
        transition: all 0.16s ease;
      }

      .ghb-preset-btn:hover {
        background: rgba(255, 255, 255, 0.09);
        border-color: rgba(255, 255, 255, 0.22);
      }

      .ghb-preset-btn.ghb-active {
        background: rgba(124, 173, 145, 0.2);
        border-color: rgba(158, 212, 180, 0.65);
      }

      .ghb-swatch {
        width: 24px;
        height: 24px;
        border-radius: 7px;
        border: 1px solid rgba(255, 255, 255, 0.32);
        flex-shrink: 0;
        box-shadow: inset 0 1px 2px rgba(0, 0, 0, 0.18);
      }

      .ghb-preset-info {
        display: flex;
        flex-direction: column;
        min-width: 0;
      }

      .ghb-preset-name {
        font-size: 12px;
        font-weight: 500;
        color: #f3f7f5;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .ghb-preset-hex {
        font-size: 10px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        color: rgba(226, 235, 231, 0.56);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      /* 自由取色 + Hex 输入 */
      .ghb-color-picker-row {
        display: flex;
        align-items: center;
        gap: 8px;
      }

      .ghb-color-grid-2 {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 8px;
      }

      .ghb-color-input {
        width: 34px;
        height: 32px;
        padding: 2px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.2);
        background: rgba(0, 0, 0, 0.25);
        cursor: pointer;
        flex-shrink: 0;
      }

      .ghb-color-input::-webkit-color-swatch-wrapper {
        padding: 0;
      }

      .ghb-color-input::-webkit-color-swatch {
        border: none;
        border-radius: 5px;
      }

      .ghb-hex-input {
        flex: 1;
        min-width: 0;
        height: 32px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(0, 0, 0, 0.26);
        color: #f3f7f5;
        padding: 0 9px;
        font-size: 12px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        outline: none;
        transition: border-color 0.16s ease;
      }

      .ghb-hex-input:focus {
        border-color: rgba(158, 212, 180, 0.72);
      }

      .ghb-hex-input.ghb-invalid {
        border-color: #eb7a7a;
      }

      /* 极简深色下拉选择框（动作点播预览） */
      .ghb-select {
        width: 100%;
        height: 32px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(18, 22, 27, 0.88);
        color: #f3f7f5;
        padding: 0 10px;
        font-size: 12px;
        outline: none;
        cursor: pointer;
        transition: border-color 0.16s ease, background-color 0.16s ease;
      }

      .ghb-select:hover,
      .ghb-select:focus {
        border-color: rgba(158, 212, 180, 0.72);
        background: rgba(24, 30, 36, 0.96);
      }

      .ghb-select option {
        background: #1b2028;
        color: #f3f7f5;
      }

      /* 壁纸上传与预览 */
      .ghb-upload-box {
        border: 1px dashed rgba(255, 255, 255, 0.22);
        border-radius: 11px;
        padding: 10px;
        background: rgba(0, 0, 0, 0.18);
        display: flex;
        flex-direction: column;
        gap: 9px;
      }

      .ghb-preview-wrap {
        position: relative;
        width: 100%;
        height: 92px;
        border-radius: 8px;
        overflow: hidden;
        background: rgba(255, 255, 255, 0.05);
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .ghb-preview-img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }

      .ghb-preview-empty {
        font-size: 11.5px;
        color: rgba(226, 235, 231, 0.6);
        text-align: center;
        padding: 0 12px;
      }

      .ghb-meta-text {
        font-size: 11px;
        color: rgba(226, 235, 231, 0.66);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .ghb-btn-row {
        display: flex;
        gap: 8px;
      }

      .ghb-btn {
        flex: 1;
        height: 32px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.08);
        color: #f3f7f5;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        transition: all 0.16s ease;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }

      .ghb-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.15);
      }

      .ghb-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }

      .ghb-btn-primary {
        background: rgba(109, 161, 134, 0.34);
        border-color: rgba(154, 210, 178, 0.48);
        color: #effaf3;
      }

      .ghb-btn-primary:hover:not(:disabled) {
        background: rgba(109, 161, 134, 0.5);
      }

      .ghb-btn-danger {
        background: rgba(214, 96, 96, 0.18);
        border-color: rgba(235, 122, 122, 0.34);
        color: #ffd4d4;
      }

      .ghb-btn-danger:hover:not(:disabled) {
        background: rgba(214, 96, 96, 0.3);
      }

      .ghb-notice {
        font-size: 11.5px;
        padding: 8px 10px;
        border-radius: 9px;
        background: rgba(255, 255, 255, 0.05);
        color: rgba(226, 235, 231, 0.72);
        line-height: 1.5;
      }

      .ghb-notice.ghb-notice-error {
        background: rgba(214, 96, 96, 0.18);
        color: #ffd3d3;
        border: 1px solid rgba(235, 122, 122, 0.32);
      }

      .ghb-notice.ghb-notice-ok {
        background: rgba(109, 161, 134, 0.18);
        color: #c8f0d8;
        border: 1px solid rgba(154, 210, 178, 0.3);
      }

      /* 预留模块占位卡片 */
      .ghb-placeholder-card {
        padding: 26px 16px;
        text-align: center;
        border-radius: 13px;
        border: 1px dashed rgba(255, 255, 255, 0.16);
        background: rgba(255, 255, 255, 0.03);
        color: rgba(226, 235, 231, 0.68);
        display: flex;
        flex-direction: column;
        gap: 6px;
      }

      .ghb-placeholder-title {
        font-size: 13px;
        font-weight: 600;
        color: #e9f2ee;
      }

      /* 底部状态栏 */
      .ghb-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 14px 12px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        gap: 8px;
        flex-wrap: wrap;
      }

      .ghb-status {
        font-size: 11px;
        color: rgba(226, 235, 231, 0.62);
      }

      .ghb-footer-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-left: auto;
      }

      .ghb-link-btn {
        border: none;
        background: rgba(255, 255, 255, 0.06);
        color: rgba(212, 232, 220, 0.88);
        font-size: 11px;
        cursor: pointer;
        padding: 4px 8px;
        border-radius: 6px;
        transition: background-color 0.15s ease, color 0.15s ease;
      }

      .ghb-link-btn:hover {
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
      }

      .ghb-reset-link {
        border: none;
        background: transparent;
        color: rgba(235, 176, 176, 0.85);
        font-size: 11px;
        cursor: pointer;
        padding: 4px 7px;
        border-radius: 6px;
        transition: background-color 0.15s ease, color 0.15s ease;
      }

      .ghb-reset-link:hover {
        background: rgba(214, 96, 96, 0.18);
        color: #ffd4d4;
      }

      /* 阶段 4：我的宠物栏与折叠式多源导入面板 */
      .ghb-pet-roster {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 7px;
      }

      .ghb-pet-slot {
        position: relative;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.1);
        background: rgba(255, 255, 255, 0.045);
        padding: 7px 6px 6px;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 5px;
        cursor: pointer;
        color: #eef4f1;
        transition: all 0.16s ease;
        text-align: center;
        min-width: 0;
      }

      .ghb-pet-slot:hover {
        background: rgba(255, 255, 255, 0.095);
        border-color: rgba(255, 255, 255, 0.22);
      }

      .ghb-pet-slot.ghb-active {
        background: rgba(124, 173, 145, 0.22);
        border-color: rgba(158, 212, 180, 0.72);
        box-shadow: inset 0 0 0 1px rgba(158, 212, 180, 0.24);
      }

      .ghb-pet-thumb-box {
        width: 48px;
        height: 48px;
        border-radius: 9px;
        background: rgba(0, 0, 0, 0.22);
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        flex-shrink: 0;
      }

      .ghb-pet-thumb {
        width: 100%;
        height: 100%;
        object-fit: contain;
        display: block;
      }

      .ghb-pet-thumb.ghb-pixelated {
        image-rendering: pixelated;
        image-rendering: crisp-edges;
      }

      .ghb-pet-slot-name {
        width: 100%;
        font-size: 11px;
        font-weight: 500;
        color: #f3f7f5;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }

      .ghb-pet-slot-tag {
        font-size: 9.5px;
        color: rgba(226, 235, 231, 0.58);
        white-space: nowrap;
      }

      .ghb-pet-del-btn {
        position: absolute;
        top: 3px;
        right: 3px;
        width: 18px;
        height: 18px;
        border-radius: 50%;
        border: none;
        background: rgba(24, 29, 34, 0.82);
        color: rgba(255, 206, 206, 0.88);
        font-size: 12px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.14s ease, background-color 0.14s ease;
        padding: 0;
      }

      .ghb-pet-slot:hover .ghb-pet-del-btn,
      .ghb-pet-slot:focus-within .ghb-pet-del-btn,
      .ghb-pet-del-btn.ghb-del-armed {
        opacity: 1;
        pointer-events: auto;
      }

      .ghb-pet-del-btn:hover,
      .ghb-pet-del-btn.ghb-del-armed {
        background: rgba(214, 78, 78, 0.88);
        color: #ffffff;
      }

      .ghb-pet-custom-bar {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 8px 10px;
        border-radius: 10px;
        background: rgba(0, 0, 0, 0.2);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }

      .ghb-pet-grid-row {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }

      .ghb-num-input {
        width: 52px;
        height: 28px;
        border-radius: 7px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(0, 0, 0, 0.28);
        color: #f3f7f5;
        padding: 0 7px;
        font-size: 12px;
        font-variant-numeric: tabular-nums;
        text-align: center;
        outline: none;
      }

      .ghb-num-input:focus {
        border-color: rgba(158, 212, 180, 0.72);
      }

      .ghb-text-input {
        width: 100%;
        height: 32px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(0, 0, 0, 0.26);
        color: #f3f7f5;
        padding: 0 10px;
        font-size: 12px;
        outline: none;
      }

      .ghb-text-input:focus {
        border-color: rgba(158, 212, 180, 0.72);
      }

      .ghb-dropzone {
        border: 1px dashed rgba(255, 255, 255, 0.24);
        border-radius: 10px;
        padding: 10px;
        background: rgba(0, 0, 0, 0.18);
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 6px;
        text-align: center;
        cursor: pointer;
        transition: border-color 0.16s ease, background-color 0.16s ease;
      }

      .ghb-dropzone:hover,
      .ghb-dropzone.ghb-dragover {
        border-color: rgba(158, 212, 180, 0.76);
        background: rgba(109, 161, 134, 0.14);
      }

      .ghb-import-preview-row {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 8px;
        border-radius: 9px;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }

      .ghb-import-panel {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 10px;
        border-radius: 11px;
        background: rgba(0, 0, 0, 0.22);
        border: 1px solid rgba(255, 255, 255, 0.09);
      }

      .ghb-optional-slots {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 7px;
      }

      .ghb-mini-upload-btn {
        height: 28px;
        border-radius: 7px;
        border: 1px dashed rgba(255, 255, 255, 0.22);
        background: rgba(255, 255, 255, 0.05);
        color: rgba(235, 242, 239, 0.85);
        font-size: 11px;
        cursor: pointer;
        padding: 0 7px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        transition: all 0.14s ease;
      }

      .ghb-mini-upload-btn:hover {
        background: rgba(255, 255, 255, 0.11);
        border-color: rgba(158, 212, 180, 0.56);
      }

      .ghb-mini-upload-btn.ghb-has-file {
        border-style: solid;
        border-color: rgba(154, 210, 178, 0.52);
        background: rgba(109, 161, 134, 0.2);
        color: #effaf3;
      }

      .ghb-hidden {
        display: none !important;
      }
    `;
  }

  /**
   * 钳制数值到指定区间
   */
  function clamp(val, min, max) {
    return Math.min(Math.max(val, min), Math.max(min, max));
  }

  class PanelUI {
    /**
     * @param {{
     *   initialConfig: ReturnType<typeof Config.normalizeConfig>,
     *   onConfigChange: (nextConfig: any, options?: { persistImmediate?: boolean }) => void,
     *   onWallpaperChange?: (payload: { dataUrl: string, meta: { name: string, width: number, height: number, sizeBytes: number } }) => Promise<void> | void,
     *   onNeedWallpaper?: () => Promise<void> | void,
     *   onReset: () => Promise<void>
     * }} options
     */
    constructor(options) {
      this._config = Config.normalizeConfig(options.initialConfig);
      this._customPets = Array.isArray(options.initialCustomPets) ? options.initialCustomPets : [];
      this._onConfigChange = options.onConfigChange;
      this._onWallpaperChange = typeof options.onWallpaperChange === 'function' ? options.onWallpaperChange : null;
      this._onNeedWallpaper = typeof options.onNeedWallpaper === 'function' ? options.onNeedWallpaper : null;
      this._onNeedCustomPets = typeof options.onNeedCustomPets === 'function' ? options.onNeedCustomPets : null;
      this._onSaveCustomPet = typeof options.onSaveCustomPet === 'function' ? options.onSaveCustomPet : null;
      this._onUpdateCustomPet = typeof options.onUpdateCustomPet === 'function' ? options.onUpdateCustomPet : null;
      this._onDeleteCustomPet = typeof options.onDeleteCustomPet === 'function' ? options.onDeleteCustomPet : null;
      this._onPreviewPetAction = typeof options.onPreviewPetAction === 'function' ? options.onPreviewPetAction : null;
      this._onNeedBuiltinProbe = typeof options.onNeedBuiltinProbe === 'function' ? options.onNeedBuiltinProbe : null;
      // 内置 WebM 素材是否存在（null=未探测，true=可用，false=未安装）
      this._builtinWebmAvailable = null;
      this._onReset = options.onReset;

      this._petImporterOpen = false;
      this._petImportTab = 'codex_sprite';
      this._petImportBusy = false;
      this._petDeleteArmedId = '';
      this._petDeleteTimer = null;
      this._petDraft = this._createEmptyPetDraft();

      this._host = null;
      this._shadow = null;
      this._rootEl = null;
      this._drawerMounted = false;
      this._isOpen = false;
      this._activeSection = 'background';
      this._resetArmed = false;
      this._resetTimer = null;
      this._statusTimer = null;
      this._isCompressing = false;
      this._els = {};

      // 悬浮球拖拽运行态
      this._dragState = null;
      this._boundResizeHandler = () => this._applyFabPosition();

      // 阶段 2 输入框定位与 AI 状态诊断快照（仅用于面板状态展示）
      this._locatorInfo = { located: false, rect: null, state: 'idle' };

      /** 预留模块渲染器注册表，方便阶段 3/4 增量挂载新分区 */
      this._sectionRenderers = new Map();
    }

    /**
     * 首屏轻量挂载：仅创建 Shadow DOM 宿主与「星光猫爪」悬浮球，抽屉延迟到首次点击再构建
     */
    mount() {
      if (this._host && document.documentElement.contains(this._host)) {
        return;
      }

      const existing = document.getElementById(HOST_ID);
      if (existing) existing.remove();

      const host = document.createElement('div');
      host.id = HOST_ID;
      document.documentElement.appendChild(host);

      const shadow = host.attachShadow({ mode: 'open' });
      this._host = host;
      this._shadow = shadow;
      this._drawerMounted = false;
      this._els = {};

      this._renderFabSkeleton();
      this._bindFabEvents();
      this._syncFabUI();
      this._applyFabPosition();

      global.removeEventListener('resize', this._boundResizeHandler);
      global.addEventListener('resize', this._boundResizeHandler, { passive: true });
    }

    /**
     * 仅渲染轻量悬浮球骨架（不构建任何抽屉控件 DOM）
     */
    _renderFabSkeleton() {
      const styleEl = document.createElement('style');
      styleEl.textContent = buildFabStyles();

      const wrapper = document.createElement('div');
      wrapper.className = 'ghb-root';
      wrapper.innerHTML = `
        <!-- 星光猫爪悬浮球（支持自由拖拽，首次点击时懒加载设置抽屉） -->
        <button
          type="button"
          class="ghb-fab"
          id="ghb-fab"
          title="点击打开设置，拖动可移动位置"
          aria-label="打开 Gemini Hakimi Beautifier 设置面板"
          aria-expanded="false"
        >
          ${PAW_STAR_SVG}
          <span class="ghb-fab-dot" aria-hidden="true"></span>
        </button>
      `;

      this._shadow.appendChild(styleEl);
      this._shadow.appendChild(wrapper);
      this._rootEl = wrapper;
      this._els.fab = wrapper.querySelector('#ghb-fab');
    }

    /**
     * 懒加载构建设置抽屉（仅在用户第一次点击悬浮球或从 Popup 打开时执行一次）
     * @returns {boolean} 本次调用是否刚刚完成首次构建
     */
    _ensureDrawerMounted() {
      if (this._drawerMounted || !this._shadow || !this._rootEl) {
        return false;
      }

      const drawerStyleEl = document.createElement('style');
      drawerStyleEl.textContent = buildDrawerStyles();
      this._shadow.appendChild(drawerStyleEl);

      this._renderDrawerSkeleton();
      this._bindDrawerEvents();
      this._drawerMounted = true;
      this._syncDrawerUI();

      // 若已保存自定义壁纸但尚未异步加载到内存，首次打开抽屉时按需拉取以显示预览图
      if (
        this._config.background.hasWallpaper &&
        !this._config.background.imageDataUrl &&
        this._onNeedWallpaper
      ) {
        Promise.resolve(this._onNeedWallpaper()).catch(() => {});
      }

      return true;
    }

    /**
     * 构建设置抽屉骨架（仅首次打开面板时执行一次，后续增量同步状态）
     */
    _renderDrawerSkeleton() {
      const tabsHtml = Config.PANEL_SECTIONS.map((sec) => {
        const badge = sec.enabled ? '' : `<span class="ghb-tab-badge">S${sec.stage}</span>`;
        return `
          <button
            type="button"
            class="ghb-tab-btn"
            data-ghb-tab="${sec.id}"
          >${sec.title}${badge}</button>
        `;
      }).join('');

      const presetsHtml = Config.EYE_CARE_PRESETS.map(
        (preset) => `
          <button
            type="button"
            class="ghb-preset-btn"
            data-ghb-preset="${preset.hex}"
            title="${preset.desc}"
          >
            <span class="ghb-swatch" style="background:${preset.hex};"></span>
            <span class="ghb-preset-info">
              <span class="ghb-preset-name">${preset.name}</span>
              <span class="ghb-preset-hex">${preset.hex}</span>
            </span>
          </button>
        `
      ).join('');

      const gradientsHtml = Config.EYE_CARE_GRADIENTS.map(
        (grad) => `
          <button
            type="button"
            class="ghb-preset-btn"
            data-ghb-grad-id="${grad.id}"
            data-ghb-grad-start="${grad.start}"
            data-ghb-grad-end="${grad.end}"
            data-ghb-grad-angle="${grad.angle}"
            title="${grad.desc}"
          >
            <span class="ghb-swatch" style="background:linear-gradient(${grad.angle}deg, ${grad.start}, ${grad.end});"></span>
            <span class="ghb-preset-info">
              <span class="ghb-preset-name">${grad.name}</span>
              <span class="ghb-preset-hex">${grad.start} → ${grad.end}</span>
            </span>
          </button>
        `
      ).join('');

      const floatingCardPresetsHtml = Config.FLOATING_CARD_PRESETS.map(
        (preset) => `
          <button
            type="button"
            class="ghb-preset-btn"
            data-ghb-card-preset="${preset.hex}"
            title="${preset.desc}"
          >
            <span class="ghb-swatch" style="background:${preset.hex};"></span>
            <span class="ghb-preset-info">
              <span class="ghb-preset-name">${preset.name}</span>
              <span class="ghb-preset-hex">${preset.hex}</span>
            </span>
          </button>
        `
      ).join('');

      const cardBorderStylesHtml = Config.CARD_BORDER_STYLES.map(
        (item) => `
          <button
            type="button"
            class="ghb-preset-btn"
            data-ghb-card-border="${item.id}"
            title="${item.desc}"
          >
            <span class="ghb-swatch" style="background:${item.preview};"></span>
            <span class="ghb-preset-info">
              <span class="ghb-preset-name">${item.name}</span>
              <span class="ghb-preset-hex">${item.id === 'starlight_corner' ? '默认 · ✦' : item.id}</span>
            </span>
          </button>
        `
      ).join('');

      const sidebarPresetsHtml = Config.SIDEBAR_PRESETS.map(
        (preset) => `
          <button
            type="button"
            class="ghb-preset-btn"
            data-ghb-sidebar-preset="${preset.hex}"
            title="${preset.desc}"
          >
            <span class="ghb-swatch" style="background:${preset.hex};"></span>
            <span class="ghb-preset-info">
              <span class="ghb-preset-name">${preset.name}</span>
              <span class="ghb-preset-hex">${preset.hex}</span>
            </span>
          </button>
        `
      ).join('');

      const inputStylesHtml = Config.INPUT_BOX_STYLES.map(
        (item) => `
          <button
            type="button"
            class="ghb-preset-btn${item.id === 'none' ? ' ghb-preset-span-2' : ''}"
            data-ghb-input-style="${item.id}"
            title="${item.desc}"
          >
            <span class="ghb-swatch" style="background:${item.preview};"></span>
            <span class="ghb-preset-info">
              <span class="ghb-preset-name">${item.name}</span>
              <span class="ghb-preset-hex">${item.id}</span>
            </span>
          </button>
        `
      ).join('');

      const borderColorPresetsHtml = Config.BORDER_COLOR_PRESETS.map(
        (preset) => `
          <button
            type="button"
            class="ghb-preset-btn"
            data-ghb-border-preset="${preset.id}"
            data-ghb-border-c1="${preset.color1}"
            data-ghb-border-c2="${preset.color2}"
            title="${preset.desc}"
          >
            <span class="ghb-swatch" style="background:linear-gradient(135deg, ${preset.color1}, ${preset.color2});"></span>
            <span class="ghb-preset-info">
              <span class="ghb-preset-name">${preset.name}</span>
              <span class="ghb-preset-hex">${preset.color1} · ${preset.color2}</span>
            </span>
          </button>
        `
      ).join('');

      const inputFxThemes = Config.INPUT_FX_THEMES || Config.EFFECT_TYPES || [];
      const effectTypesHtml = inputFxThemes.map(
        (item) => `
          <button
            type="button"
            class="ghb-preset-btn"
            data-ghb-effect-type="${item.id}"
            title="${item.desc}"
          >
            <span class="ghb-swatch" style="background:${item.swatch || item.preview};"></span>
            <span class="ghb-preset-info">
              <span class="ghb-preset-name">${item.name}</span>
              <span class="ghb-preset-hex">${item.tag || item.id}</span>
            </span>
          </button>
        `
      ).join('');

      const petAnimOptionsHtml = (Config.PET_ANIMATIONS || [])
        .map((anim) => `<option value="${anim.id}">${anim.label}</option>`)
        .join('');

      const drawerHost = document.createElement('div');
      drawerHost.innerHTML = `
        <!-- 磨砂玻璃设置抽屉 -->
        <aside class="ghb-drawer" id="ghb-drawer" role="dialog" aria-label="Gemini Hakimi Beautifier 设置面板" aria-hidden="true">
          <div class="ghb-header">
            <div class="ghb-brand">
              <div class="ghb-brand-icon">${PAW_STAR_SVG}</div>
              <div class="ghb-brand-text">
                <span class="ghb-title">Hakimi Beautifier</span>
                <span class="ghb-subtitle">纯前端视觉美化 · 轻量优化版</span>
              </div>
            </div>
            <div class="ghb-header-actions">
              <label class="ghb-switch" title="总开关：开启或暂停所有视觉增强">
                <input type="checkbox" id="ghb-master-toggle" />
                <span class="ghb-switch-track"></span>
              </label>
              <button type="button" class="ghb-close-btn" id="ghb-close-btn" title="收起面板" aria-label="收起面板">×</button>
            </div>
          </div>

          <nav class="ghb-tabs" aria-label="设置模块切换">
            ${tabsHtml}
          </nav>

          <div class="ghb-body" id="ghb-body">
            <!-- 分区 1：护眼与背景 -->
            <section id="ghb-section-background" data-ghb-section="background" style="display:flex;flex-direction:column;gap:12px;">
              <!-- 独立护眼低蓝光卡片 -->
              <div class="ghb-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">护眼模式（低蓝光暖色滤镜）</div>
                    <div class="ghb-card-desc">在原生、纯色/渐变或壁纸模式下均可独立叠加</div>
                  </div>
                  <label class="ghb-switch ghb-switch-warm" title="开启或关闭低蓝光暖色护眼层">
                    <input type="checkbox" id="ghb-eyecare-toggle" />
                    <span class="ghb-switch-track"></span>
                  </label>
                </div>

                <div class="ghb-field" id="ghb-eyecare-warmth-wrap">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-eyecare-warmth">暖色滤镜暖度</label>
                    <span class="ghb-value ghb-value-warm" id="ghb-eyecare-warmth-val">18%</span>
                  </div>
                  <input
                    class="ghb-range ghb-range-warm"
                    id="ghb-eyecare-warmth"
                    type="range"
                    min="${Config.LIMITS.eyeCareWarmth.min}"
                    max="${Config.LIMITS.eyeCareWarmth.max}"
                    step="1"
                  />
                </div>

                <div class="ghb-divider"></div>

                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">代码块护眼柔化</div>
                    <div class="ghb-card-desc">将刺眼纯黑代码块柔和为深柔炭灰与细边框，浅色护眼背景下更协调</div>
                  </div>
                  <label class="ghb-switch" title="开启或关闭代码块护眼柔化">
                    <input type="checkbox" id="ghb-soft-code-toggle" />
                    <span class="ghb-switch-track"></span>
                  </label>
                </div>
              </div>

              <!-- 背景四模式卡片 -->
              <div class="ghb-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">页面背景系统</div>
                    <div class="ghb-card-desc">支持原生、护眼纯色/渐变、柔光壁纸与高清浮卡</div>
                  </div>
                </div>

                <div class="ghb-segmented ghb-segmented-4" role="tablist" aria-label="背景模式">
                  <button type="button" class="ghb-seg-btn" data-ghb-bg-mode="native">原生</button>
                  <button type="button" class="ghb-seg-btn" data-ghb-bg-mode="solid">纯色</button>
                  <button type="button" class="ghb-seg-btn" data-ghb-bg-mode="image">柔光壁纸</button>
                  <button type="button" class="ghb-seg-btn" data-ghb-bg-mode="floating_cards">高清浮卡</button>
                </div>

                <!-- 模式 A：原生 -->
                <div id="ghb-panel-native" class="ghb-notice">
                  当前保持 Gemini 原生背景与对比度；顶部的「护眼模式」仍可独立开启叠加。
                </div>

                <!-- 模式 B：自定义纯色（纯纯色 / 渐变色自由切换） -->
                <div id="ghb-panel-solid" style="display:flex;flex-direction:column;gap:11px;">
                  <div class="ghb-segmented ghb-segmented-2" role="tablist" aria-label="纯色子模式">
                    <button type="button" class="ghb-seg-btn" data-ghb-solid-type="pure">纯纯色</button>
                    <button type="button" class="ghb-seg-btn" data-ghb-solid-type="gradient">渐变色</button>
                  </div>

                  <!-- B1：纯纯色 -->
                  <div id="ghb-solid-pure-panel" style="display:flex;flex-direction:column;gap:11px;">
                    <div class="ghb-field">
                      <span class="ghb-label">护眼纯色预设</span>
                      <div class="ghb-presets">${presetsHtml}</div>
                    </div>

                    <div class="ghb-field">
                      <span class="ghb-label">自由取色 / Hex 色值</span>
                      <div class="ghb-color-picker-row">
                        <input type="color" class="ghb-color-input" id="ghb-solid-color" aria-label="自由取色器" />
                        <input
                          type="text"
                          class="ghb-hex-input"
                          id="ghb-solid-hex"
                          maxlength="7"
                          placeholder="#DCE8DF"
                          spellcheck="false"
                          aria-label="Hex 颜色输入"
                        />
                      </div>
                    </div>
                  </div>

                  <!-- B2：渐变色 -->
                  <div id="ghb-solid-gradient-panel" style="display:flex;flex-direction:column;gap:11px;">
                    <div class="ghb-field">
                      <span class="ghb-label">低饱和护眼渐变预设</span>
                      <div class="ghb-presets">${gradientsHtml}</div>
                    </div>

                    <div class="ghb-color-grid-2">
                      <div class="ghb-field">
                        <span class="ghb-label">起始色</span>
                        <div class="ghb-color-picker-row">
                          <input type="color" class="ghb-color-input" id="ghb-grad-start-color" aria-label="渐变起始色取色器" />
                          <input
                            type="text"
                            class="ghb-hex-input"
                            id="ghb-grad-start-hex"
                            maxlength="7"
                            placeholder="#DCE8DF"
                            spellcheck="false"
                            aria-label="渐变起始色 Hex 输入"
                          />
                        </div>
                      </div>

                      <div class="ghb-field">
                        <span class="ghb-label">结束色</span>
                        <div class="ghb-color-picker-row">
                          <input type="color" class="ghb-color-input" id="ghb-grad-end-color" aria-label="渐变结束色取色器" />
                          <input
                            type="text"
                            class="ghb-hex-input"
                            id="ghb-grad-end-hex"
                            maxlength="7"
                            placeholder="#EBF2EE"
                            spellcheck="false"
                            aria-label="渐变结束色 Hex 输入"
                          />
                        </div>
                      </div>
                    </div>

                    <div class="ghb-field">
                      <div class="ghb-field-row">
                        <label class="ghb-label" for="ghb-grad-angle">渐变角度</label>
                        <span class="ghb-value" id="ghb-grad-angle-val">135°</span>
                      </div>
                      <input
                        class="ghb-range"
                        id="ghb-grad-angle"
                        type="range"
                        min="${Config.LIMITS.gradientAngle.min}"
                        max="${Config.LIMITS.gradientAngle.max}"
                        step="1"
                      />
                    </div>
                  </div>
                </div>

                <!-- 柔光壁纸与高清浮卡共用本地壁纸上传区 -->
                <div id="ghb-panel-wallpaper-shared" class="ghb-upload-box">
                  <div class="ghb-preview-wrap">
                    <img id="ghb-wallpaper-preview" class="ghb-preview-img ghb-hidden" alt="当前壁纸预览" />
                    <div id="ghb-wallpaper-empty" class="ghb-preview-empty">
                      尚未选择本地背景图<br/>自动缩放至 ≤1920px 并压为高清 WebP（约 350KB），柔光壁纸与高清浮卡共用
                    </div>
                  </div>

                  <div id="ghb-wallpaper-meta" class="ghb-meta-text ghb-hidden"></div>
                  <div id="ghb-upload-status" class="ghb-notice ghb-hidden"></div>

                  <input type="file" id="ghb-wallpaper-file" accept="image/*" class="ghb-hidden" />
                  <div class="ghb-btn-row">
                    <button type="button" class="ghb-btn ghb-btn-primary" id="ghb-upload-btn">上传背景图</button>
                    <button type="button" class="ghb-btn ghb-btn-danger" id="ghb-clear-wallpaper-btn">清除</button>
                  </div>
                </div>

                <!-- 模式 C：柔光壁纸 -->
                <div id="ghb-panel-image" style="display:flex;flex-direction:column;gap:11px;">
                  <div class="ghb-field">
                    <div class="ghb-field-row">
                      <label class="ghb-label" for="ghb-bg-blur">背景模糊度</label>
                      <span class="ghb-value" id="ghb-bg-blur-val">4px</span>
                    </div>
                    <input
                      class="ghb-range"
                      id="ghb-bg-blur"
                      type="range"
                      min="${Config.LIMITS.blurPx.min}"
                      max="${Config.LIMITS.blurPx.max}"
                      step="1"
                    />
                  </div>

                  <div class="ghb-field">
                    <div class="ghb-field-row">
                      <span class="ghb-label">遮罩类型</span>
                    </div>
                    <div class="ghb-segmented ghb-segmented-2">
                      <button type="button" class="ghb-seg-btn" data-ghb-overlay-tone="dark">护眼压暗</button>
                      <button type="button" class="ghb-seg-btn" data-ghb-overlay-tone="soft">柔光遮罩</button>
                    </div>
                  </div>

                  <div class="ghb-field">
                    <div class="ghb-field-row">
                      <label class="ghb-label" for="ghb-bg-overlay">护眼压暗 / 柔光遮罩</label>
                      <span class="ghb-value" id="ghb-bg-overlay-val">24%</span>
                    </div>
                    <input
                      class="ghb-range"
                      id="ghb-bg-overlay"
                      type="range"
                      min="${Config.LIMITS.overlayOpacity.min}"
                      max="${Config.LIMITS.overlayOpacity.max}"
                      step="1"
                    />
                  </div>

                  <div class="ghb-field" id="ghb-content-transparency-wrap">
                    <div class="ghb-field-row">
                      <label class="ghb-label" for="ghb-content-transparency">主内容区背景通透度</label>
                      <span class="ghb-value" id="ghb-content-transparency-val">48%</span>
                    </div>
                    <input
                      class="ghb-range"
                      id="ghb-content-transparency"
                      type="range"
                      min="${Config.LIMITS.contentTransparency.min}"
                      max="${Config.LIMITS.contentTransparency.max}"
                      step="1"
                    />
                    <div class="ghb-card-desc">全视口柔光过渡，保护顶栏、文字、弹窗与代码块可读性</div>
                  </div>
                </div>

                <!-- 模式 D：高清浮卡（清晰原图背景 + 悬浮护眼对话卡片） -->
                <div id="ghb-panel-floating" style="display:flex;flex-direction:column;gap:11px;">
                  <div class="ghb-field">
                    <div class="ghb-field-row">
                      <label class="ghb-label" for="ghb-floating-bg-blur">背景清晰模糊度</label>
                      <span class="ghb-value" id="ghb-floating-bg-blur-val">0px</span>
                    </div>
                    <input
                      class="ghb-range"
                      id="ghb-floating-bg-blur"
                      type="range"
                      min="${Config.LIMITS.floatingBgBlurPx.min}"
                      max="${Config.LIMITS.floatingBgBlurPx.max}"
                      step="1"
                    />
                  </div>

                  <div class="ghb-field">
                    <div class="ghb-field-row">
                      <label class="ghb-label" for="ghb-floating-bg-dim">轻柔防眩压暗</label>
                      <span class="ghb-value" id="ghb-floating-bg-dim-val">8%</span>
                    </div>
                    <input
                      class="ghb-range"
                      id="ghb-floating-bg-dim"
                      type="range"
                      min="${Config.LIMITS.floatingBgDim.min}"
                      max="${Config.LIMITS.floatingBgDim.max}"
                      step="1"
                    />
                  </div>

                  <div class="ghb-divider"></div>

                  <div class="ghb-field">
                    <span class="ghb-label">对话卡片护眼底色</span>
                    <div class="ghb-presets">${floatingCardPresetsHtml}</div>
                  </div>

                  <div class="ghb-field">
                    <div class="ghb-field-row">
                      <span class="ghb-label">卡片宽度</span>
                      <span class="ghb-value" id="ghb-card-width-val">760px</span>
                    </div>
                    <div class="ghb-segmented" role="tablist" aria-label="对话卡片宽度">
                      <button type="button" class="ghb-seg-btn" data-ghb-card-width="compact">紧凑 660</button>
                      <button type="button" class="ghb-seg-btn" data-ghb-card-width="medium">适中 760</button>
                      <button type="button" class="ghb-seg-btn" data-ghb-card-width="wide">宽松 880</button>
                    </div>
                  </div>

                  <div class="ghb-field">
                    <div class="ghb-field-row">
                      <label class="ghb-label" for="ghb-card-opacity">卡片不透明度</label>
                      <span class="ghb-value" id="ghb-card-opacity-val">88%</span>
                    </div>
                    <input
                      class="ghb-range"
                      id="ghb-card-opacity"
                      type="range"
                      min="${Config.LIMITS.cardOpacity.min}"
                      max="${Config.LIMITS.cardOpacity.max}"
                      step="1"
                    />
                  </div>

                  <div class="ghb-field">
                    <div class="ghb-field-row">
                      <label class="ghb-label" for="ghb-card-blur">卡片毛玻璃模糊度</label>
                      <span class="ghb-value" id="ghb-card-blur-val">12px</span>
                    </div>
                    <input
                      class="ghb-range"
                      id="ghb-card-blur"
                      type="range"
                      min="${Config.LIMITS.cardBlurPx.min}"
                      max="${Config.LIMITS.cardBlurPx.max}"
                      step="1"
                    />
                  </div>

                  <div class="ghb-divider"></div>

                  <div class="ghb-field">
                    <span class="ghb-label">对话卡片边框小设计</span>
                    <div class="ghb-presets">${cardBorderStylesHtml}</div>
                  </div>
                  <div class="ghb-notice" id="ghb-card-border-desc">
                    柔和淡紫蓝 1px 细描边，右上角与左下角点缀极小半透明四角星（✦）微光
                  </div>
                </div>
              </div>

              <!-- 侧边栏外观卡片（100% 不透明独立纯色，自动高对比适配收起态与展开态，窄屏顶栏同色联动） -->
              <div class="ghb-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">侧边栏外观</div>
                    <div class="ghb-card-desc">独立不透明纯色遮挡壁纸，自动反转文字图标对比度</div>
                  </div>
                </div>

                <div class="ghb-segmented ghb-segmented-2" role="tablist" aria-label="侧边栏外观模式">
                  <button type="button" class="ghb-seg-btn" data-ghb-sidebar-mode="solid">独立纯色</button>
                  <button type="button" class="ghb-seg-btn" data-ghb-sidebar-mode="native">原生默认</button>
                </div>

                <div id="ghb-sidebar-native-tip" class="ghb-notice">
                  当前保持 Gemini 原生侧边栏底色与分隔样式。
                </div>

                <div id="ghb-sidebar-custom-panel" style="display:flex;flex-direction:column;gap:11px;">
                  <div class="ghb-field">
                    <span class="ghb-label">护眼纯色预设（自动浅/深反色）</span>
                    <div class="ghb-presets">${sidebarPresetsHtml}</div>
                  </div>

                  <div class="ghb-field">
                    <span class="ghb-label">自定义取色 / Hex 色值</span>
                    <div class="ghb-color-picker-row">
                      <input type="color" class="ghb-color-input" id="ghb-sidebar-color" aria-label="侧边栏取色器" />
                      <input
                        type="text"
                        class="ghb-hex-input"
                        id="ghb-sidebar-hex"
                        maxlength="7"
                        placeholder="#F6F2EA"
                        spellcheck="false"
                        aria-label="侧边栏 Hex 颜色输入"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <!-- 右侧极简长对话导航开关卡片 -->
              <div class="ghb-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">长对话右侧导航</div>
                    <div class="ghb-card-desc">对话达 2 轮及以上时在右侧显示极细导轨，悬停展开提问目录并一键跳转</div>
                  </div>
                  <label class="ghb-switch" title="开启或关闭长对话右侧导航">
                    <input type="checkbox" id="ghb-chatnav-toggle" />
                    <span class="ghb-switch-track"></span>
                  </label>
                </div>

                <div class="ghb-divider"></div>

                <div class="ghb-card-head" id="ghb-chatnav-narrow-wrap">
                  <div>
                    <div class="ghb-card-title" style="font-size:12.5px;">窄屏时自动隐藏</div>
                    <div class="ghb-card-desc">窗口宽度小于 900px 时自动隐身，不挤占正文阅读区</div>
                  </div>
                  <label class="ghb-switch" title="窄屏时自动隐藏右侧导航">
                    <input type="checkbox" id="ghb-chatnav-narrow-toggle" />
                    <span class="ghb-switch-track"></span>
                  </label>
                </div>
              </div>
            </section>

            <!-- 分区 2：输入框美化（阶段 2 & 2.5） -->
            <section id="ghb-section-inputBox" data-ghb-section="inputBox" class="ghb-hidden" style="display:flex;flex-direction:column;gap:12px;">
              <div class="ghb-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">输入框美学边框</div>
                    <div class="ghb-card-desc">镂空描边零裁切，自适应居中态、吸底态与多行贴图展开</div>
                  </div>
                </div>

                <div class="ghb-presets">${inputStylesHtml}</div>
                <div class="ghb-notice" id="ghb-input-style-desc">
                  双色流光柔和环绕流动，聚焦打字时光效微增强
                </div>
              </div>

              <!-- 边框配色卡片（作用于 starlight / morandi / frost） -->
              <div class="ghb-card" id="ghb-border-color-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">边框配色</div>
                    <div class="ghb-card-desc" id="ghb-border-color-desc">作用于星光流光、莫兰迪呼吸与冬日冰霜的高光色</div>
                  </div>
                </div>

                <div class="ghb-field">
                  <span class="ghb-label">一键配色预设</span>
                  <div class="ghb-presets">${borderColorPresetsHtml}</div>
                </div>

                <div class="ghb-color-grid-2">
                  <div class="ghb-field">
                    <span class="ghb-label">自定义颜色 1</span>
                    <div class="ghb-color-picker-row">
                      <input type="color" class="ghb-color-input" id="ghb-border-c1-color" aria-label="边框颜色 1 取色器" />
                      <input
                        type="text"
                        class="ghb-hex-input"
                        id="ghb-border-c1-hex"
                        maxlength="7"
                        placeholder="#7C83FD"
                        spellcheck="false"
                        aria-label="边框颜色 1 Hex 输入"
                      />
                    </div>
                  </div>

                  <div class="ghb-field">
                    <span class="ghb-label">自定义颜色 2</span>
                    <div class="ghb-color-picker-row">
                      <input type="color" class="ghb-color-input" id="ghb-border-c2-color" aria-label="边框颜色 2 取色器" />
                      <input
                        type="text"
                        class="ghb-hex-input"
                        id="ghb-border-c2-hex"
                        maxlength="7"
                        placeholder="#F4A7D6"
                        spellcheck="false"
                        aria-label="边框颜色 2 Hex 输入"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div class="ghb-card" id="ghb-input-params-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">质感与光效参数</div>
                    <div class="ghb-card-desc">调节背景通透度、毛玻璃模糊、圆角与外发光强度</div>
                  </div>
                </div>

                <div class="ghb-field">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-input-bg-opacity">输入框背景不透明度</label>
                    <span class="ghb-value" id="ghb-input-bg-opacity-val">78%</span>
                  </div>
                  <input
                    class="ghb-range"
                    id="ghb-input-bg-opacity"
                    type="range"
                    min="${Config.LIMITS.inputBgOpacity.min}"
                    max="${Config.LIMITS.inputBgOpacity.max}"
                    step="1"
                  />
                </div>

                <div class="ghb-field">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-input-blur">输入框毛玻璃模糊度</label>
                    <span class="ghb-value" id="ghb-input-blur-val">14px</span>
                  </div>
                  <input
                    class="ghb-range"
                    id="ghb-input-blur"
                    type="range"
                    min="${Config.LIMITS.inputBlurPx.min}"
                    max="${Config.LIMITS.inputBlurPx.max}"
                    step="1"
                  />
                </div>

                <div class="ghb-field">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-input-radius">输入框圆角弧度</label>
                    <span class="ghb-value" id="ghb-input-radius-val">24px</span>
                  </div>
                  <input
                    class="ghb-range"
                    id="ghb-input-radius"
                    type="range"
                    min="${Config.LIMITS.inputBorderRadius.min}"
                    max="${Config.LIMITS.inputBorderRadius.max}"
                    step="1"
                  />
                </div>

                <div class="ghb-field">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-input-glow">边框发光强度</label>
                    <span class="ghb-value" id="ghb-input-glow-val">55%</span>
                  </div>
                  <input
                    class="ghb-range"
                    id="ghb-input-glow"
                    type="range"
                    min="${Config.LIMITS.inputGlowIntensity.min}"
                    max="${Config.LIMITS.inputGlowIntensity.max}"
                    step="1"
                  />
                </div>
              </div>

              <div class="ghb-notice" id="ghb-locator-status">
                定位监测：等待页面输入框就绪 · 状态 idle
              </div>
            </section>

            <!-- 分区 3：输入框四层美学氛围主题（阶段 2.7 数据驱动架构） -->
            <section id="ghb-section-effects" data-ghb-section="effects" class="ghb-hidden" style="display:flex;flex-direction:column;gap:12px;">
              <div class="ghb-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">输入框四层美学氛围主题</div>
                    <div class="ghb-card-desc">顶边装饰、边缘内角、协调细边框与上沿 72px 局部微动协同渲染，深浅底色自动适配且绝不遮挡打字区</div>
                  </div>
                </div>

                <div class="ghb-presets">${effectTypesHtml}</div>
                <div class="ghb-notice" id="ghb-effect-type-desc">
                  两头收尖的薄积雪顶带、左右四角细腻树枝状窗霜冰晶与上沿轻缓细雪尘，深浅底色自动适配
                </div>
              </div>

              <div class="ghb-card" id="ghb-effect-params-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">微效参数与轻互动</div>
                    <div class="ghb-card-desc">内置 30fps 节流与 DPR ≤ 1.5 限制，后台切页自动休眠，关闭主题即彻底卸载画布零开销</div>
                  </div>
                </div>

                <div class="ghb-field">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-effect-density">粒子密度</label>
                    <span class="ghb-value" id="ghb-effect-density-val">低</span>
                  </div>
                  <input
                    class="ghb-range"
                    id="ghb-effect-density"
                    type="range"
                    min="${Config.LIMITS.effectDensity.min}"
                    max="${Config.LIMITS.effectDensity.max}"
                    step="1"
                  />
                  <div class="ghb-range-ticks">
                    <span>低（护眼）</span>
                    <span>中</span>
                    <span>高</span>
                  </div>
                </div>

                <div class="ghb-field">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-effect-speed">微动速度</label>
                    <span class="ghb-value" id="ghb-effect-speed-val">1.0x</span>
                  </div>
                  <input
                    class="ghb-range"
                    id="ghb-effect-speed"
                    type="range"
                    min="${Config.LIMITS.effectSpeed.min}"
                    max="${Config.LIMITS.effectSpeed.max}"
                    step="10"
                  />
                </div>

                <div class="ghb-card-head" style="margin-top:6px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.08);">
                  <div>
                    <div class="ghb-card-title" style="font-size:12.5px;">随对话微积累</div>
                    <div class="ghb-card-desc">随当前对话条数温和递增 1～3px 顶雪、1～2 颗凝露或星尘微亮，切换新对话自动清零</div>
                  </div>
                  <label class="ghb-switch" title="开启或关闭随对话微积累彩蛋">
                    <input type="checkbox" id="ghb-effect-accum-toggle" />
                    <span class="ghb-switch-track"></span>
                  </label>
                </div>
              </div>

              <div class="ghb-notice">
                轻互动彩蛋：发送消息切入 AI 思考（thinking）瞬间，输入框上沿将短暂抖落少量对应主题微粒子（雪帽细雪 / 雨檐微珠 / 星尘轻散）。
              </div>
            </section>

            <!-- 分区 4：小桌宠（阶段 4 多源自定义换宠引擎：默认 Gemini 娘 + codexpet 精灵图 + 本地 PNG/GIF） -->
            <section id="ghb-section-pet" data-ghb-section="pet" class="ghb-hidden" style="display:flex;flex-direction:column;gap:12px;">
              <div class="ghb-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">显示桌宠</div>
                    <div class="ghb-card-desc">联动 AI 思考/完成状态，左键点击互动、左右慢拖微调位置</div>
                  </div>
                  <label class="ghb-switch" title="开启或关闭桌宠">
                    <input type="checkbox" id="ghb-pet-toggle" />
                    <span class="ghb-switch-track"></span>
                  </label>
                </div>
              </div>

              <!-- 我的宠物栏（默认 Gemini 娘 + 多角色收藏切换 + 折叠式多源导入） -->
              <div class="ghb-card" id="ghb-pet-roster-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">我的宠物栏</div>
                    <div class="ghb-card-desc">一键切换默认 Gemini 娘、社区精灵图或本地 PNG/GIF 角色</div>
                  </div>
                  <span class="ghb-value" id="ghb-pet-roster-count">1 个角色</span>
                </div>

                <div class="ghb-pet-roster" id="ghb-pet-roster" role="listbox" aria-label="已收藏的桌宠角色"></div>
                <div class="ghb-card-desc ghb-hidden" id="ghb-pet-builtin-missing" style="margin-top:8px;">未检测到内置 WebM 动画素材，可参考 README 下载放入 assets/pet/webm/，或直接在下方导入自定义角色。</div>

                <!-- 当前选中自定义角色的快捷微调条（像素锐化 + 精灵图行列兜底） -->
                <div class="ghb-pet-custom-bar ghb-hidden" id="ghb-pet-custom-quick">
                  <div class="ghb-card-head">
                    <div>
                      <div class="ghb-card-title" style="font-size:12px;">像素锐化（pixelated）</div>
                      <div class="ghb-card-desc">像素风精灵图建议开启，边缘更清晰不模糊</div>
                    </div>
                    <label class="ghb-switch" title="开启或关闭当前角色的像素锐化">
                      <input type="checkbox" id="ghb-pet-active-pixelated" />
                      <span class="ghb-switch-track"></span>
                    </label>
                  </div>

                  <div class="ghb-pet-grid-row ghb-hidden" id="ghb-pet-active-grid-wrap">
                    <span class="ghb-label" style="font-size:11.5px;">网格兜底（列 × 行）</span>
                    <input type="number" class="ghb-num-input" id="ghb-pet-active-cols" min="1" max="24" value="8" aria-label="精灵图列数" />
                    <span class="ghb-label">×</span>
                    <input type="number" class="ghb-num-input" id="ghb-pet-active-rows" min="1" max="24" value="9" aria-label="精灵图行数" />
                    <button type="button" class="ghb-btn" id="ghb-pet-active-grid-apply" style="flex:0 0 auto;padding:0 10px;height:28px;font-size:11.5px;">应用网格</button>
                  </div>
                </div>

                <button type="button" class="ghb-btn ghb-btn-primary" id="ghb-pet-import-toggle">+ 导入新角色</button>

                <!-- 折叠式导入面板 -->
                <div class="ghb-import-panel ghb-hidden" id="ghb-pet-import-panel">
                  <div class="ghb-segmented ghb-segmented-2" role="tablist" aria-label="导入宠物来源">
                    <button type="button" class="ghb-seg-btn" data-ghb-pet-import-tab="codex_sprite">社区精灵图 (codexpet.top)</button>
                    <button type="button" class="ghb-seg-btn" data-ghb-pet-import-tab="custom_media">本地 PNG·GIF 动图</button>
                  </div>

                  <!-- Tab 1：codex_sprite 精灵图 -->
                  <div id="ghb-pet-import-sprite-pane" style="display:flex;flex-direction:column;gap:9px;">
                    <div class="ghb-dropzone" id="ghb-pet-sprite-dropzone" tabindex="0" role="button" aria-label="点击或拖入 spritesheet.webp 与可选 pet.json">
                      <span style="font-size:12px;font-weight:500;color:#eef7f1;">点击或直接拖入 spritesheet.webp / .png</span>
                      <span class="ghb-card-desc" style="margin-top:0;">兼容 codexpet.top v1 (8×9) / v2 (8×11)，可同时多选 pet.json 自动填名</span>
                    </div>
                    <input type="file" id="ghb-pet-sprite-files" accept="image/webp,image/png,image/*,.json,application/json" multiple class="ghb-hidden" />

                    <div class="ghb-import-preview-row ghb-hidden" id="ghb-pet-sprite-preview-row">
                      <div class="ghb-pet-thumb-box">
                        <img id="ghb-pet-sprite-thumb" class="ghb-pet-thumb ghb-pixelated" alt="精灵图首帧预览" />
                      </div>
                      <div style="display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;">
                        <span class="ghb-meta-text" id="ghb-pet-sprite-info" style="color:#eef7f1;font-weight:500;"></span>
                        <span class="ghb-meta-text" id="ghb-pet-sprite-frames"></span>
                      </div>
                    </div>

                    <div class="ghb-pet-grid-row">
                      <span class="ghb-label" style="font-size:11.5px;">网格（自动识别，可手改）</span>
                      <input type="number" class="ghb-num-input" id="ghb-pet-import-cols" min="1" max="24" value="8" aria-label="导入精灵图列数" />
                      <span class="ghb-label">×</span>
                      <input type="number" class="ghb-num-input" id="ghb-pet-import-rows" min="1" max="24" value="9" aria-label="导入精灵图行数" />
                    </div>
                  </div>

                  <!-- Tab 2：本地 PNG / WebP / GIF -->
                  <div id="ghb-pet-import-media-pane" class="ghb-hidden" style="display:flex;flex-direction:column;gap:9px;">
                    <div class="ghb-dropzone" id="ghb-pet-media-dropzone" tabindex="0" role="button" aria-label="点击或拖入透明 PNG、WebP 或 GIF 动图">
                      <span style="font-size:12px;font-weight:500;color:#eef7f1;">点击或拖入透明 PNG / WebP / GIF 主形象图</span>
                      <span class="ghb-card-desc" style="margin-top:0;">单图 ≤ 3MB，原样保留 GIF 动图帧，静态图自动叠加轻呼吸与点击 Q 弹</span>
                    </div>
                    <input type="file" id="ghb-pet-media-main-file" accept="image/png,image/webp,image/gif,image/*" class="ghb-hidden" />
                    <input type="file" id="ghb-pet-media-think-file" accept="image/png,image/webp,image/gif,image/*" class="ghb-hidden" />
                    <input type="file" id="ghb-pet-media-click-file" accept="image/png,image/webp,image/gif,image/*" class="ghb-hidden" />

                    <div class="ghb-import-preview-row ghb-hidden" id="ghb-pet-media-preview-row">
                      <div class="ghb-pet-thumb-box">
                        <img id="ghb-pet-media-thumb" class="ghb-pet-thumb" alt="自定义主图预览" />
                      </div>
                      <div style="display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;">
                        <span class="ghb-meta-text" id="ghb-pet-media-info" style="color:#eef7f1;font-weight:500;"></span>
                        <span class="ghb-meta-text" id="ghb-pet-media-extra">可选：补充思考图与点击开心图</span>
                      </div>
                    </div>

                    <div class="ghb-optional-slots">
                      <button type="button" class="ghb-mini-upload-btn" id="ghb-pet-media-think-btn">+ 思考中替换图(可选)</button>
                      <button type="button" class="ghb-mini-upload-btn" id="ghb-pet-media-click-btn">+ 点击开心图(可选)</button>
                    </div>
                  </div>

                  <!-- 公共属性：名称 + 像素锐化 + 保存按钮 -->
                  <div class="ghb-field">
                    <label class="ghb-label" for="ghb-pet-import-name">角色名称</label>
                    <input type="text" class="ghb-text-input" id="ghb-pet-import-name" maxlength="24" placeholder="如：芙莉莲 / 乌萨奇 / 我的小猫" />
                  </div>

                  <div class="ghb-card-head">
                    <span class="ghb-label">像素锐化（pixelated）</span>
                    <label class="ghb-switch" title="像素角色建议开启，保持清晰像素点">
                      <input type="checkbox" id="ghb-pet-import-pixelated" checked />
                      <span class="ghb-switch-track"></span>
                    </label>
                  </div>

                  <div class="ghb-notice ghb-hidden" id="ghb-pet-import-status"></div>

                  <div class="ghb-btn-row">
                    <button type="button" class="ghb-btn ghb-btn-primary" id="ghb-pet-import-save" disabled>保存并切换</button>
                    <button type="button" class="ghb-btn" id="ghb-pet-import-cancel">收起</button>
                  </div>
                </div>
              </div>

              <div class="ghb-card" id="ghb-pet-params-card">
                <div class="ghb-field">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-pet-size">尺寸大小（16:9 高度）</label>
                    <span class="ghb-value" id="ghb-pet-size-val">175px</span>
                  </div>
                  <input
                    class="ghb-range"
                    id="ghb-pet-size"
                    type="range"
                    min="${Config.LIMITS.petSizePx.min}"
                    max="${Config.LIMITS.petSizePx.max}"
                    step="1"
                  />
                  <div class="ghb-segmented" role="group" aria-label="快捷尺寸档位">
                    <button type="button" class="ghb-seg-btn" data-ghb-pet-size="130">迷你 130</button>
                    <button type="button" class="ghb-seg-btn" data-ghb-pet-size="180">标准 180</button>
                    <button type="button" class="ghb-seg-btn" data-ghb-pet-size="240">大号 240</button>
                  </div>
                </div>

                <div class="ghb-divider"></div>

                <div class="ghb-field">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-pet-speed">动作速度</label>
                    <span class="ghb-value" id="ghb-pet-speed-val">1.30x</span>
                  </div>
                  <input
                    class="ghb-range"
                    id="ghb-pet-speed"
                    type="range"
                    min="${Config.LIMITS.petPlaybackRate.min}"
                    max="${Config.LIMITS.petPlaybackRate.max}"
                    step="0.05"
                  />
                  <div class="ghb-segmented" role="group" aria-label="快捷动作速度">
                    <button type="button" class="ghb-seg-btn" data-ghb-pet-speed="1">1.0x 原速</button>
                    <button type="button" class="ghb-seg-btn" data-ghb-pet-speed="1.3">1.3x 灵动</button>
                    <button type="button" class="ghb-seg-btn" data-ghb-pet-speed="1.6">1.6x 活泼</button>
                  </div>
                </div>

                <div class="ghb-divider"></div>

                <div class="ghb-field">
                  <span class="ghb-label">水平停靠位置</span>
                  <div class="ghb-segmented" role="tablist" aria-label="桌宠水平停靠位置">
                    <button type="button" class="ghb-seg-btn" data-ghb-pet-pos="left">靠左</button>
                    <button type="button" class="ghb-seg-btn" data-ghb-pet-pos="center">居中</button>
                    <button type="button" class="ghb-seg-btn" data-ghb-pet-pos="right">靠右</button>
                  </div>
                </div>

                <div class="ghb-field">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-pet-offset-x">水平微调（支持直接拖拽角色）</label>
                    <span class="ghb-value" id="ghb-pet-offset-x-val">0px</span>
                  </div>
                  <input
                    class="ghb-range"
                    id="ghb-pet-offset-x"
                    type="range"
                    min="${Config.LIMITS.petOffsetX.min}"
                    max="${Config.LIMITS.petOffsetX.max}"
                    step="1"
                  />
                </div>

                <div class="ghb-field">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-pet-offset-y">垂直贴合微调</label>
                    <span class="ghb-value" id="ghb-pet-offset-y-val">-16px</span>
                  </div>
                  <input
                    class="ghb-range"
                    id="ghb-pet-offset-y"
                    type="range"
                    min="${Config.LIMITS.petOffsetY.min}"
                    max="${Config.LIMITS.petOffsetY.max}"
                    step="1"
                  />
                  <div class="ghb-range-ticks">
                    <span>-60px（下沉贴边）</span>
                    <span>0px</span>
                    <span>+40px（上抬）</span>
                  </div>
                </div>

                <div class="ghb-divider"></div>

                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title" style="font-size:12.5px;">水平镜像翻转</div>
                    <div class="ghb-card-desc">切换角色朝向，适配停靠在左侧或右侧时的自然观感</div>
                  </div>
                  <label class="ghb-switch" title="开启或关闭水平镜像翻转">
                    <input type="checkbox" id="ghb-pet-flip-toggle" />
                    <span class="ghb-switch-track"></span>
                  </label>
                </div>

                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title" style="font-size:12.5px;">勿扰模式</div>
                    <div class="ghb-card-desc">开启后暂停自主随机闲逛动作，仅响应 AI 思考/完成与主动点击</div>
                  </div>
                  <label class="ghb-switch" title="开启或关闭勿扰模式">
                    <input type="checkbox" id="ghb-pet-dnd-toggle" />
                    <span class="ghb-switch-track"></span>
                  </label>
                </div>

                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title" style="font-size:12.5px;">互动音效</div>
                    <div class="ghb-card-desc">默认关闭；开启后点击互动将伴随温和轻萌音效</div>
                  </div>
                  <label class="ghb-switch" title="开启或关闭互动音效">
                    <input type="checkbox" id="ghb-pet-sound-toggle" />
                    <span class="ghb-switch-track"></span>
                  </label>
                </div>

                <div id="ghb-pet-preview-wrap">
                  <div class="ghb-divider" style="margin-bottom:10px;"></div>

                  <div class="ghb-field">
                    <div class="ghb-field-row">
                      <label class="ghb-label" for="ghb-pet-preview-select">动作点播预览</label>
                      <span class="ghb-value" id="ghb-pet-preview-hint">共 ${(Config.PET_ANIMATIONS || []).length} 个动作</span>
                    </div>
                    <select class="ghb-select" id="ghb-pet-preview-select" aria-label="动作点播预览">
                      <option value="">选择动作立即试看一遍（播完回待机）…</option>
                      ${petAnimOptionsHtml}
                    </select>
                  </div>
                </div>
              </div>
            </section>

            <!-- 预留分区占位容器（后续扩展用） -->
            <section id="ghb-section-placeholder" class="ghb-hidden"></section>
          </div>

          <div class="ghb-footer">
            <span class="ghb-status" id="ghb-save-status">已自动保存</span>
            <div class="ghb-footer-actions">
              <button type="button" class="ghb-link-btn" id="ghb-reset-fab-btn" title="将悬浮猫爪球复位到默认右侧偏上位置">重置悬浮球位置</button>
              <button type="button" class="ghb-reset-link" id="ghb-reset-btn">恢复默认</button>
            </div>
          </div>
        </aside>
      `;

      const drawerEl = drawerHost.firstElementChild;
      this._rootEl.insertBefore(drawerEl, this._els.fab);

      const q = (sel) => drawerEl.querySelector(sel);
      Object.assign(this._els, {
        drawer: drawerEl,
        body: q('#ghb-body'),
        closeBtn: q('#ghb-close-btn'),
        masterToggle: q('#ghb-master-toggle'),
        tabBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-tab]')),
        bgSection: q('#ghb-section-background'),
        inputBoxSection: q('#ghb-section-inputBox'),
        effectsSection: q('#ghb-section-effects'),
        petSection: q('#ghb-section-pet'),
        placeholderSection: q('#ghb-section-placeholder'),
        eyeCareToggle: q('#ghb-eyecare-toggle'),
        eyeCareWarmthWrap: q('#ghb-eyecare-warmth-wrap'),
        eyeCareWarmth: q('#ghb-eyecare-warmth'),
        eyeCareWarmthVal: q('#ghb-eyecare-warmth-val'),
        softCodeToggle: q('#ghb-soft-code-toggle'),
        bgModeBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-bg-mode]')),
        panelNative: q('#ghb-panel-native'),
        panelSolid: q('#ghb-panel-solid'),
        panelWallpaperShared: q('#ghb-panel-wallpaper-shared'),
        panelImage: q('#ghb-panel-image'),
        panelFloating: q('#ghb-panel-floating'),
        floatingBgBlur: q('#ghb-floating-bg-blur'),
        floatingBgBlurVal: q('#ghb-floating-bg-blur-val'),
        floatingBgDim: q('#ghb-floating-bg-dim'),
        floatingBgDimVal: q('#ghb-floating-bg-dim-val'),
        cardPresetBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-card-preset]')),
        cardWidthBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-card-width]')),
        cardWidthVal: q('#ghb-card-width-val'),
        cardOpacity: q('#ghb-card-opacity'),
        cardOpacityVal: q('#ghb-card-opacity-val'),
        cardBlur: q('#ghb-card-blur'),
        cardBlurVal: q('#ghb-card-blur-val'),
        cardBorderBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-card-border]')),
        cardBorderDesc: q('#ghb-card-border-desc'),
        solidTypeBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-solid-type]')),
        solidPurePanel: q('#ghb-solid-pure-panel'),
        solidGradientPanel: q('#ghb-solid-gradient-panel'),
        presetBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-preset]')),
        solidColor: q('#ghb-solid-color'),
        solidHex: q('#ghb-solid-hex'),
        gradPresetBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-grad-id]')),
        gradStartColor: q('#ghb-grad-start-color'),
        gradStartHex: q('#ghb-grad-start-hex'),
        gradEndColor: q('#ghb-grad-end-color'),
        gradEndHex: q('#ghb-grad-end-hex'),
        gradAngle: q('#ghb-grad-angle'),
        gradAngleVal: q('#ghb-grad-angle-val'),
        wallpaperPreview: q('#ghb-wallpaper-preview'),
        wallpaperEmpty: q('#ghb-wallpaper-empty'),
        wallpaperMeta: q('#ghb-wallpaper-meta'),
        uploadStatus: q('#ghb-upload-status'),
        wallpaperFile: q('#ghb-wallpaper-file'),
        uploadBtn: q('#ghb-upload-btn'),
        clearWallpaperBtn: q('#ghb-clear-wallpaper-btn'),
        bgBlur: q('#ghb-bg-blur'),
        bgBlurVal: q('#ghb-bg-blur-val'),
        overlayToneBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-overlay-tone]')),
        bgOverlay: q('#ghb-bg-overlay'),
        bgOverlayVal: q('#ghb-bg-overlay-val'),
        contentTransparencyWrap: q('#ghb-content-transparency-wrap'),
        contentTransparency: q('#ghb-content-transparency'),
        contentTransparencyVal: q('#ghb-content-transparency-val'),
        sidebarModeBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-sidebar-mode]')),
        sidebarNativeTip: q('#ghb-sidebar-native-tip'),
        sidebarCustomPanel: q('#ghb-sidebar-custom-panel'),
        sidebarPresetBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-sidebar-preset]')),
        sidebarColor: q('#ghb-sidebar-color'),
        sidebarHex: q('#ghb-sidebar-hex'),
        chatNavToggle: q('#ghb-chatnav-toggle'),
        chatNavNarrowWrap: q('#ghb-chatnav-narrow-wrap'),
        chatNavNarrowToggle: q('#ghb-chatnav-narrow-toggle'),
        inputStyleBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-input-style]')),
        inputStyleDesc: q('#ghb-input-style-desc'),
        borderColorCard: q('#ghb-border-color-card'),
        borderColorDesc: q('#ghb-border-color-desc'),
        borderPresetBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-border-preset]')),
        borderC1Color: q('#ghb-border-c1-color'),
        borderC1Hex: q('#ghb-border-c1-hex'),
        borderC2Color: q('#ghb-border-c2-color'),
        borderC2Hex: q('#ghb-border-c2-hex'),
        inputParamsCard: q('#ghb-input-params-card'),
        inputBgOpacity: q('#ghb-input-bg-opacity'),
        inputBgOpacityVal: q('#ghb-input-bg-opacity-val'),
        inputBlur: q('#ghb-input-blur'),
        inputBlurVal: q('#ghb-input-blur-val'),
        inputRadius: q('#ghb-input-radius'),
        inputRadiusVal: q('#ghb-input-radius-val'),
        inputGlow: q('#ghb-input-glow'),
        inputGlowVal: q('#ghb-input-glow-val'),
        locatorStatus: q('#ghb-locator-status'),
        effectTypeBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-effect-type]')),
        effectTypeDesc: q('#ghb-effect-type-desc'),
        effectParamsCard: q('#ghb-effect-params-card'),
        effectDensity: q('#ghb-effect-density'),
        effectDensityVal: q('#ghb-effect-density-val'),
        effectSpeed: q('#ghb-effect-speed'),
        effectSpeedVal: q('#ghb-effect-speed-val'),
        effectAccumToggle: q('#ghb-effect-accum-toggle'),
        petToggle: q('#ghb-pet-toggle'),
        petRosterCard: q('#ghb-pet-roster-card'),
        petRosterCount: q('#ghb-pet-roster-count'),
        petRoster: q('#ghb-pet-roster'),
          petBuiltinMissing: q('#ghb-pet-builtin-missing'),
        petCustomQuick: q('#ghb-pet-custom-quick'),
        petActivePixelated: q('#ghb-pet-active-pixelated'),
        petActiveGridWrap: q('#ghb-pet-active-grid-wrap'),
        petActiveCols: q('#ghb-pet-active-cols'),
        petActiveRows: q('#ghb-pet-active-rows'),
        petActiveGridApply: q('#ghb-pet-active-grid-apply'),
        petImportToggle: q('#ghb-pet-import-toggle'),
        petImportPanel: q('#ghb-pet-import-panel'),
        petImportTabBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-pet-import-tab]')),
        petImportSpritePane: q('#ghb-pet-import-sprite-pane'),
        petSpriteDropzone: q('#ghb-pet-sprite-dropzone'),
        petSpriteFiles: q('#ghb-pet-sprite-files'),
        petSpritePreviewRow: q('#ghb-pet-sprite-preview-row'),
        petSpriteThumb: q('#ghb-pet-sprite-thumb'),
        petSpriteInfo: q('#ghb-pet-sprite-info'),
        petSpriteFrames: q('#ghb-pet-sprite-frames'),
        petImportCols: q('#ghb-pet-import-cols'),
        petImportRows: q('#ghb-pet-import-rows'),
        petImportMediaPane: q('#ghb-pet-import-media-pane'),
        petMediaDropzone: q('#ghb-pet-media-dropzone'),
        petMediaMainFile: q('#ghb-pet-media-main-file'),
        petMediaThinkFile: q('#ghb-pet-media-think-file'),
        petMediaClickFile: q('#ghb-pet-media-click-file'),
        petMediaPreviewRow: q('#ghb-pet-media-preview-row'),
        petMediaThumb: q('#ghb-pet-media-thumb'),
        petMediaInfo: q('#ghb-pet-media-info'),
        petMediaExtra: q('#ghb-pet-media-extra'),
        petMediaThinkBtn: q('#ghb-pet-media-think-btn'),
        petMediaClickBtn: q('#ghb-pet-media-click-btn'),
        petImportName: q('#ghb-pet-import-name'),
        petImportPixelated: q('#ghb-pet-import-pixelated'),
        petImportStatus: q('#ghb-pet-import-status'),
        petImportSave: q('#ghb-pet-import-save'),
        petImportCancel: q('#ghb-pet-import-cancel'),
        petParamsCard: q('#ghb-pet-params-card'),
        petPreviewWrap: q('#ghb-pet-preview-wrap'),
        petSize: q('#ghb-pet-size'),
        petSizeVal: q('#ghb-pet-size-val'),
        petSizeBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-pet-size]')),
        petSpeed: q('#ghb-pet-speed'),
        petSpeedVal: q('#ghb-pet-speed-val'),
        petSpeedBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-pet-speed]')),
        petPosBtns: Array.from(drawerEl.querySelectorAll('[data-ghb-pet-pos]')),
        petOffsetX: q('#ghb-pet-offset-x'),
        petOffsetXVal: q('#ghb-pet-offset-x-val'),
        petOffsetY: q('#ghb-pet-offset-y'),
        petOffsetYVal: q('#ghb-pet-offset-y-val'),
        petFlipToggle: q('#ghb-pet-flip-toggle'),
        petDndToggle: q('#ghb-pet-dnd-toggle'),
        petSoundToggle: q('#ghb-pet-sound-toggle'),
        petPreviewSelect: q('#ghb-pet-preview-select'),
        petPreviewHint: q('#ghb-pet-preview-hint'),
        saveStatus: q('#ghb-save-status'),
        resetFabBtn: q('#ghb-reset-fab-btn'),
        resetBtn: q('#ghb-reset-btn')
      });
    }

    /**
     * 仅绑定悬浮球事件（首屏挂载）
     */
    _bindFabEvents() {
      const fab = this._els.fab;
      if (!fab) return;

      // 悬浮球 Pointer 拖拽（<= 5px 视为点击，> 5px 视为拖拽且不触发面板开关）
      this._bindFabDragEvents();

      // 键盘无障碍支持（Enter / Space 打开抽屉）
      fab.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          this.toggle();
        }
      });
    }

    /**
     * 绑定设置抽屉内部所有控件事件（延迟到首次打开面板时执行）
     */
    _bindDrawerEvents() {
      const els = this._els;

      els.closeBtn.addEventListener('click', () => this.close());

      // 分区 Tab 切换
      els.tabBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          this._activeSection = btn.getAttribute('data-ghb-tab') || 'background';
          this._syncTabs();
        });
      });

      // 总开关
      els.masterToggle.addEventListener('change', () => {
        this._commitUpdate((draft) => {
          draft.enabled = els.masterToggle.checked;
        }, true);
      });

      // 独立护眼模式开关
      els.eyeCareToggle.addEventListener('change', () => {
        this._commitUpdate((draft) => {
          draft.eyeCare.enabled = els.eyeCareToggle.checked;
        }, true);
      });

      // 护眼暖度滑块
      els.eyeCareWarmth.addEventListener('input', () => {
        const val = Number(els.eyeCareWarmth.value);
        this._commitUpdate((draft) => {
          draft.eyeCare.warmth = val;
        }, false);
      });

      // 代码块护眼柔化开关
      els.softCodeToggle.addEventListener('change', () => {
        this._commitUpdate((draft) => {
          draft.eyeCare.softenCodeBlock = els.softCodeToggle.checked;
        }, true);
      });

      // 背景四模式切换（native / solid / image / floating_cards）
      els.bgModeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.getAttribute('data-ghb-bg-mode');
          this._commitUpdate((draft) => {
            draft.background.mode = mode;
          }, true);
          if (
            (mode === 'image' || mode === 'floating_cards') &&
            this._config.background.hasWallpaper &&
            !this._config.background.imageDataUrl &&
            this._onNeedWallpaper
          ) {
            Promise.resolve(this._onNeedWallpaper()).catch(() => {});
          }
        });
      });

      // 纯色子模式切换（纯纯色 pure / 渐变色 gradient）
      els.solidTypeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const solidType = btn.getAttribute('data-ghb-solid-type');
          this._commitUpdate((draft) => {
            draft.background.mode = 'solid';
            draft.background.solidType = solidType;
          }, true);
        });
      });

      // 4 套护眼纯色预设
      els.presetBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const hex = btn.getAttribute('data-ghb-preset');
          this._commitUpdate((draft) => {
            draft.background.mode = 'solid';
            draft.background.solidType = 'pure';
            draft.background.solidColor = hex;
          }, true);
        });
      });

      // 纯纯色取色器 + Hex 输入
      this._bindColorPair(els.solidColor, els.solidHex, () => this._config.background.solidColor, (draft, hex) => {
        draft.background.mode = 'solid';
        draft.background.solidType = 'pure';
        draft.background.solidColor = hex;
      });

      // 4 套低饱和护眼渐变预设
      els.gradPresetBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const start = btn.getAttribute('data-ghb-grad-start');
          const end = btn.getAttribute('data-ghb-grad-end');
          const angle = Number(btn.getAttribute('data-ghb-grad-angle') || 135);
          this._commitUpdate((draft) => {
            draft.background.mode = 'solid';
            draft.background.solidType = 'gradient';
            draft.background.gradientStart = start;
            draft.background.gradientEnd = end;
            draft.background.gradientAngle = angle;
          }, true);
        });
      });

      // 渐变起始色 + Hex 输入
      this._bindColorPair(
        els.gradStartColor,
        els.gradStartHex,
        () => this._config.background.gradientStart,
        (draft, hex) => {
          draft.background.mode = 'solid';
          draft.background.solidType = 'gradient';
          draft.background.gradientStart = hex;
        }
      );

      // 渐变结束色 + Hex 输入
      this._bindColorPair(
        els.gradEndColor,
        els.gradEndHex,
        () => this._config.background.gradientEnd,
        (draft, hex) => {
          draft.background.mode = 'solid';
          draft.background.solidType = 'gradient';
          draft.background.gradientEnd = hex;
        }
      );

      // 渐变角度滑块（0° ~ 360°）
      els.gradAngle.addEventListener('input', () => {
        const angle = Number(els.gradAngle.value);
        this._commitUpdate((draft) => {
          draft.background.mode = 'solid';
          draft.background.solidType = 'gradient';
          draft.background.gradientAngle = angle;
        }, false);
      });

      // 上传本地壁纸
      els.uploadBtn.addEventListener('click', () => {
        if (this._isCompressing) return;
        els.wallpaperFile.value = '';
        els.wallpaperFile.click();
      });

      els.wallpaperFile.addEventListener('change', async () => {
        const file = els.wallpaperFile.files && els.wallpaperFile.files[0];
        if (!file) return;
        await this._handleWallpaperUpload(file);
      });

      // 一键清除壁纸（同步清空独立 ghb_wallpaper）
      els.clearWallpaperBtn.addEventListener('click', async () => {
        if (!this._config.background.hasWallpaper && !this._config.background.imageDataUrl) return;
        const emptyMeta = { name: '', width: 0, height: 0, sizeBytes: 0 };
        if (this._onWallpaperChange) {
          try {
            await this._onWallpaperChange({ dataUrl: '', meta: emptyMeta });
          } catch (err) {
            console.warn('[GHB] 清除壁纸失败:', err);
          }
        }
        this._setUploadMessage('ok', '已清除本地壁纸');
        this._commitUpdate((draft) => {
          draft.background.imageDataUrl = '';
          draft.background.hasWallpaper = false;
          draft.background.imageMeta = emptyMeta;
        }, true);
      });

      // 模糊度滑块（0~24px）
      els.bgBlur.addEventListener('input', () => {
        const val = Number(els.bgBlur.value);
        this._commitUpdate((draft) => {
          draft.background.blurPx = val;
        }, false);
      });

      // 遮罩类型（护眼压暗 / 柔光遮罩）
      els.overlayToneBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const tone = btn.getAttribute('data-ghb-overlay-tone');
          this._commitUpdate((draft) => {
            draft.background.overlayTone = tone;
          }, true);
        });
      });

      // 遮罩浓度滑块（0~85%）
      els.bgOverlay.addEventListener('input', () => {
        const val = Number(els.bgOverlay.value);
        this._commitUpdate((draft) => {
          draft.background.overlayOpacity = val;
        }, false);
      });

      // 主内容区背景通透度（0~100%）
      els.contentTransparency.addEventListener('input', () => {
        const val = Number(els.contentTransparency.value);
        this._commitUpdate((draft) => {
          draft.background.contentTransparency = val;
        }, false);
      });

      // 高清浮卡：背景清晰模糊度（0~12px）
      els.floatingBgBlur.addEventListener('input', () => {
        const val = Number(els.floatingBgBlur.value);
        this._commitUpdate((draft) => {
          draft.background.floatingBgBlurPx = val;
        }, false);
      });

      // 高清浮卡：轻柔防眩压暗（0~45%）
      els.floatingBgDim.addEventListener('input', () => {
        const val = Number(els.floatingBgDim.value);
        this._commitUpdate((draft) => {
          draft.background.floatingBgDim = val;
        }, false);
      });

      // 高清浮卡：4 套卡片护眼底色预设
      els.cardPresetBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const hex = btn.getAttribute('data-ghb-card-preset');
          this._commitUpdate((draft) => {
            draft.background.cardBgColor = hex;
          }, true);
        });
      });

      // 高清浮卡：卡片宽度三档切换（compact / medium / wide）
      els.cardWidthBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const widthId = btn.getAttribute('data-ghb-card-width');
          this._commitUpdate((draft) => {
            draft.background.cardWidth = widthId;
          }, true);
        });
      });

      // 高清浮卡：卡片不透明度（70~98%）
      els.cardOpacity.addEventListener('input', () => {
        const val = Number(els.cardOpacity.value);
        this._commitUpdate((draft) => {
          draft.background.cardOpacity = val;
        }, false);
      });

      // 高清浮卡：卡片毛玻璃模糊度（0~20px）
      els.cardBlur.addEventListener('input', () => {
        const val = Number(els.cardBlur.value);
        this._commitUpdate((draft) => {
          draft.background.cardBlurPx = val;
        }, false);
      });

      // 高清浮卡：4 种对话卡片边框小设计
      els.cardBorderBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const borderStyle = btn.getAttribute('data-ghb-card-border');
          this._commitUpdate((draft) => {
            draft.background.cardBorderStyle = borderStyle;
          }, true);
        });
      });

      // 侧边栏外观两模式切换（solid 独立纯色 / native 原生默认）
      els.sidebarModeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.getAttribute('data-ghb-sidebar-mode');
          this._commitUpdate((draft) => {
            draft.sidebar.mode = mode;
          }, true);
        });
      });

      // 侧边栏 6 套护眼纯色预设
      els.sidebarPresetBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const hex = btn.getAttribute('data-ghb-sidebar-preset');
          this._commitUpdate((draft) => {
            draft.sidebar.mode = 'solid';
            draft.sidebar.customColor = hex;
          }, true);
        });
      });

      // 侧边栏自定义取色器 + Hex 输入
      this._bindColorPair(
        els.sidebarColor,
        els.sidebarHex,
        () => this._config.sidebar.customColor,
        (draft, hex) => {
          draft.sidebar.mode = 'solid';
          draft.sidebar.customColor = hex;
        }
      );

      // 长对话右侧导航总开关与窄屏自动隐藏开关
      els.chatNavToggle.addEventListener('change', () => {
        const checked = Boolean(els.chatNavToggle.checked);
        this._commitUpdate((draft) => {
          draft.chatNav.enabled = checked;
        }, true);
      });

      els.chatNavNarrowToggle.addEventListener('change', () => {
        const checked = Boolean(els.chatNavNarrowToggle.checked);
        this._commitUpdate((draft) => {
          draft.chatNav.autoHideNarrow = checked;
        }, true);
      });

      // 输入框美化：5 种边框风格切换
      els.inputStyleBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const styleId = btn.getAttribute('data-ghb-input-style');
          this._commitUpdate((draft) => {
            draft.inputBox.style = styleId;
          }, true);
        });
      });

      // 输入框边框配色：6 套一键预设
      els.borderPresetBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const presetId = btn.getAttribute('data-ghb-border-preset');
          const c1 = btn.getAttribute('data-ghb-border-c1');
          const c2 = btn.getAttribute('data-ghb-border-c2');
          this._commitUpdate((draft) => {
            draft.inputBox.borderColorPreset = presetId;
            draft.inputBox.borderColor1 = c1;
            draft.inputBox.borderColor2 = c2;
          }, true);
        });
      });

      // 输入框自定义边框配色 1 & 2
      this._bindColorPair(
        els.borderC1Color,
        els.borderC1Hex,
        () => this._config.inputBox.borderColor1,
        (draft, hex) => {
          draft.inputBox.borderColorPreset = 'custom';
          draft.inputBox.borderColor1 = hex;
        }
      );

      this._bindColorPair(
        els.borderC2Color,
        els.borderC2Hex,
        () => this._config.inputBox.borderColor2,
        (draft, hex) => {
          draft.inputBox.borderColorPreset = 'custom';
          draft.inputBox.borderColor2 = hex;
        }
      );

      // 氛围特效：5 种模式切换
      els.effectTypeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const effectId = btn.getAttribute('data-ghb-effect-type');
          this._commitUpdate((draft) => {
            draft.effects.type = effectId;
          }, true);
        });
      });

      // 氛围粒子密度（1=低 / 2=中 / 3=高）
      els.effectDensity.addEventListener('input', () => {
        const val = Number(els.effectDensity.value);
        this._commitUpdate((draft) => {
          draft.effects.density = val;
        }, false);
      });

      // 氛围粒子飘落速度（30% ~ 200%）
      els.effectSpeed.addEventListener('input', () => {
        const val = Number(els.effectSpeed.value);
        this._commitUpdate((draft) => {
          draft.effects.speed = val;
        }, false);
      });

      // 随对话微积累独立开关（默认开启）
      if (els.effectAccumToggle) {
        els.effectAccumToggle.addEventListener('change', () => {
          const checked = Boolean(els.effectAccumToggle.checked);
          this._commitUpdate((draft) => {
            draft.effects.conversationAccumulation = checked;
          }, true);
        });
      }

      // 小桌宠：总开关
      els.petToggle.addEventListener('change', () => {
        const checked = Boolean(els.petToggle.checked);
        this._commitUpdate((draft) => {
          draft.pet.enabled = checked;
        }, true);
      });

      // 小桌宠：多源角色切换、删除与导入面板事件（阶段 4）
      this._bindPetManagerEvents();

      // 小桌宠：尺寸滑块（100px ~ 280px 高度基准）
      els.petSize.addEventListener('input', () => {
        const val = Number(els.petSize.value);
        this._commitUpdate((draft) => {
          draft.pet.sizePx = val;
        }, false);
      });

      // 小桌宠：快捷尺寸档位（迷你 130 / 标准 180 / 大号 240）
      els.petSizeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = Number(btn.getAttribute('data-ghb-pet-size') || 180);
          this._commitUpdate((draft) => {
            draft.pet.sizePx = val;
          }, true);
        });
      });

      // 小桌宠：动作速度滑块（0.8x ~ 2.0x，步长 0.05）
      els.petSpeed.addEventListener('input', () => {
        const val = Number(els.petSpeed.value);
        this._commitUpdate((draft) => {
          draft.pet.playbackRate = val;
        }, false);
      });

      // 小桌宠：快捷动作速度（1.0x 原速 / 1.3x 灵动 / 1.6x 活泼）
      els.petSpeedBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const rate = Number(btn.getAttribute('data-ghb-pet-speed') || 1.3);
          this._commitUpdate((draft) => {
            draft.pet.playbackRate = rate;
          }, true);
        });
      });

      // 小桌宠：水平停靠位置（靠左 / 居中 / 靠右，切换基准位时自动归零水平微调）
      els.petPosBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const pos = btn.getAttribute('data-ghb-pet-pos');
          this._commitUpdate((draft) => {
            draft.pet.position = pos;
            draft.pet.offsetX = 0;
          }, true);
        });
      });

      // 小桌宠：水平微调滑块（-260px ~ +260px）
      els.petOffsetX.addEventListener('input', () => {
        const val = Number(els.petOffsetX.value);
        this._commitUpdate((draft) => {
          draft.pet.offsetX = val;
        }, false);
      });

      // 小桌宠：垂直贴合微调滑块（-30px ~ +30px）
      els.petOffsetY.addEventListener('input', () => {
        const val = Number(els.petOffsetY.value);
        this._commitUpdate((draft) => {
          draft.pet.offsetY = val;
        }, false);
      });

      // 小桌宠：水平镜像翻转开关
      els.petFlipToggle.addEventListener('change', () => {
        const checked = Boolean(els.petFlipToggle.checked);
        this._commitUpdate((draft) => {
          draft.pet.flipX = checked;
        }, true);
      });

      // 小桌宠：勿扰模式开关
      els.petDndToggle.addEventListener('change', () => {
        const checked = Boolean(els.petDndToggle.checked);
        this._commitUpdate((draft) => {
          draft.pet.doNotDisturb = checked;
        }, true);
      });

      // 小桌宠：互动音效开关
      els.petSoundToggle.addEventListener('change', () => {
        const checked = Boolean(els.petSoundToggle.checked);
        this._commitUpdate((draft) => {
          draft.pet.soundEnabled = checked;
        }, true);
      });

      // 小桌宠：动作点播预览下拉框（选中即试看一遍，随即复位置空以便随时重播）
      els.petPreviewSelect.addEventListener('change', () => {
        const actionId = els.petPreviewSelect.value;
        if (!actionId) return;
        const animMeta = (Config.PET_ANIMATIONS || []).find((a) => a.id === actionId);
        if (this._onPreviewPetAction) {
          this._onPreviewPetAction(actionId);
        }
        if (els.petPreviewHint && animMeta) {
          els.petPreviewHint.textContent = `预览：${animMeta.id}`;
        }
        els.petPreviewSelect.value = '';
      });

      // 输入框背景不透明度（30% ~ 100%）
      els.inputBgOpacity.addEventListener('input', () => {
        const val = Number(els.inputBgOpacity.value);
        this._commitUpdate((draft) => {
          draft.inputBox.bgOpacity = val;
        }, false);
      });

      // 输入框毛玻璃模糊度（0 ~ 24px）
      els.inputBlur.addEventListener('input', () => {
        const val = Number(els.inputBlur.value);
        this._commitUpdate((draft) => {
          draft.inputBox.blurPx = val;
        }, false);
      });

      // 输入框圆角弧度（16 ~ 36px）
      els.inputRadius.addEventListener('input', () => {
        const val = Number(els.inputRadius.value);
        this._commitUpdate((draft) => {
          draft.inputBox.borderRadius = val;
        }, false);
      });

      // 边框发光强度（0% ~ 100%）
      els.inputGlow.addEventListener('input', () => {
        const val = Number(els.inputGlow.value);
        this._commitUpdate((draft) => {
          draft.inputBox.glowIntensity = val;
        }, false);
      });

      // 快捷重置悬浮球位置
      els.resetFabBtn.addEventListener('click', () => {
        this._commitUpdate((draft) => {
          draft.fabPosition = Config.deepClone(Config.DEFAULT_FAB_POSITION);
        }, true);
        this._applyFabPosition();
        this.showStatus('悬浮球已恢复默认位置');
      });

      // 重置全部配置（两步点击防误触）
      els.resetBtn.addEventListener('click', async () => {
        if (!this._resetArmed) {
          this._resetArmed = true;
          els.resetBtn.textContent = '再次点击确认重置';
          clearTimeout(this._resetTimer);
          this._resetTimer = setTimeout(() => {
            this._resetArmed = false;
            els.resetBtn.textContent = '恢复默认';
          }, 3200);
          return;
        }

        clearTimeout(this._resetTimer);
        this._resetArmed = false;
        els.resetBtn.textContent = '恢复默认';
        this._setUploadMessage('', '');
        await this._onReset();
        this._applyFabPosition();
        this.showStatus('已恢复默认配置');
      });
    }

    /**
     * 绑定一组「取色器 + Hex 输入框」双向联动
     */
    _bindColorPair(colorInput, hexInput, getFallbackHex, applyToDraft) {
      colorInput.addEventListener('input', () => {
        const hex = Config.normalizeHex(colorInput.value, getFallbackHex());
        hexInput.value = hex;
        hexInput.classList.remove('ghb-invalid');
        this._commitUpdate((draft) => applyToDraft(draft, hex), false);
      });

      hexInput.addEventListener('input', () => {
        const raw = hexInput.value.trim();
        const candidate = raw.startsWith('#') ? raw : `#${raw}`;
        if (/^#([0-9A-Fa-f]{3}|[0-9A-Fa-f]{6})$/.test(candidate)) {
          const normalized = Config.normalizeHex(candidate, getFallbackHex());
          hexInput.classList.remove('ghb-invalid');
          this._commitUpdate((draft) => applyToDraft(draft, normalized), false);
        } else {
          hexInput.classList.add('ghb-invalid');
        }
      });

      hexInput.addEventListener('blur', () => {
        hexInput.classList.remove('ghb-invalid');
        hexInput.value = getFallbackHex();
      });
    }

    /**
     * 悬浮球 Pointer 拖拽逻辑（Shadow DOM 内实现，区分点击 <= 5px 与拖拽 > 5px）
     */
    _bindFabDragEvents() {
      const fab = this._els.fab;

      // 鼠标停在悬浮球上滚动滚轮时无缝转发给聊天主滚动容器
      fab.addEventListener(
        'wheel',
        (event) => {
          if (!this._isOpen && typeof GHB.forwardWheelToChatScroller === 'function') {
            GHB.forwardWheelToChatScroller(event);
          }
        },
        { passive: true }
      );

      fab.addEventListener('pointerdown', (event) => {
        if (event.pointerType === 'mouse' && event.button !== 0) return;

        const rect = fab.getBoundingClientRect();
        this._dragState = {
          pointerId: event.pointerId,
          startClientX: event.clientX,
          startClientY: event.clientY,
          startLeft: rect.left,
          startTop: rect.top,
          currentLeft: rect.left,
          currentTop: rect.top,
          moved: false
        };

        try {
          fab.setPointerCapture(event.pointerId);
        } catch (_err) {
          // 忽略个别环境下 capture 异常
        }
      });

      fab.addEventListener('pointermove', (event) => {
        const state = this._dragState;
        if (!state || state.pointerId !== event.pointerId) return;

        const dx = event.clientX - state.startClientX;
        const dy = event.clientY - state.startClientY;

        if (!state.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
          state.moved = true;
          fab.classList.add('ghb-fab-dragging');
        }

        if (!state.moved) return;

        const maxLeft = Math.max(VIEWPORT_MARGIN, global.innerWidth - FAB_SIZE - VIEWPORT_MARGIN);
        const maxTop = Math.max(VIEWPORT_MARGIN, global.innerHeight - FAB_SIZE - VIEWPORT_MARGIN);
        const nextLeft = clamp(state.startLeft + dx, VIEWPORT_MARGIN, maxLeft);
        const nextTop = clamp(state.startTop + dy, VIEWPORT_MARGIN, maxTop);

        state.currentLeft = nextLeft;
        state.currentTop = nextTop;

        fab.style.setProperty('--ghb-fab-x', `${Math.round(nextLeft)}px`);
        fab.style.setProperty('--ghb-fab-y', `${Math.round(nextTop)}px`);
      });

      const finishPointer = (event, cancelled) => {
        const state = this._dragState;
        if (!state || state.pointerId !== event.pointerId) return;

        this._dragState = null;
        fab.classList.remove('ghb-fab-dragging');

        try {
          if (fab.hasPointerCapture && fab.hasPointerCapture(event.pointerId)) {
            fab.releasePointerCapture(event.pointerId);
          }
        } catch (_err) {
          // 忽略释放异常
        }

        if (cancelled) {
          this._applyFabPosition();
          return;
        }

        // 移动距离 <= 5px 视为点击，展开/收起设置面板
        if (!state.moved) {
          this.toggle();
          return;
        }

        // 移动距离 > 5px 视为拖拽：保存相对最近视口边缘的偏移量，不触发面板开关
        const vw = global.innerWidth;
        const vh = global.innerHeight;
        const centerX = state.currentLeft + FAB_SIZE / 2;
        const centerY = state.currentTop + FAB_SIZE / 2;

        const anchorX = centerX <= vw / 2 ? 'left' : 'right';
        const offsetX = Math.round(
          anchorX === 'left'
            ? Math.max(VIEWPORT_MARGIN, state.currentLeft)
            : Math.max(VIEWPORT_MARGIN, vw - (state.currentLeft + FAB_SIZE))
        );

        const anchorY = centerY <= vh / 2 ? 'top' : 'bottom';
        const offsetY = Math.round(
          anchorY === 'top'
            ? Math.max(VIEWPORT_MARGIN, state.currentTop)
            : Math.max(VIEWPORT_MARGIN, vh - (state.currentTop + FAB_SIZE))
        );

        this._commitUpdate((draft) => {
          draft.fabPosition = {
            custom: true,
            anchorX,
            offsetX,
            anchorY,
            offsetY
          };
        }, true);
        this._applyFabPosition();
      };

      fab.addEventListener('pointerup', (event) => finishPointer(event, false));
      fab.addEventListener('pointercancel', (event) => finishPointer(event, true));
    }

    /**
     * 根据当前配置与视口尺寸计算悬浮球坐标，并严格钳制在可视区（四周留 8px 边距）内
     */
    _applyFabPosition() {
      const fab = this._els.fab;
      if (!fab) return;

      const pos = this._config.fabPosition || Config.DEFAULT_FAB_POSITION;
      const vw = global.innerWidth || 1024;
      const vh = global.innerHeight || 768;
      const maxLeft = Math.max(VIEWPORT_MARGIN, vw - FAB_SIZE - VIEWPORT_MARGIN);
      const maxTop = Math.max(VIEWPORT_MARGIN, vh - FAB_SIZE - VIEWPORT_MARGIN);

      const rawLeft =
        pos.anchorX === 'left' ? pos.offsetX : vw - FAB_SIZE - pos.offsetX;
      const rawTop =
        pos.anchorY === 'top' ? pos.offsetY : vh - FAB_SIZE - pos.offsetY;

      const clampedLeft = Math.round(clamp(rawLeft, VIEWPORT_MARGIN, maxLeft));
      const clampedTop = Math.round(clamp(rawTop, VIEWPORT_MARGIN, maxTop));

      fab.style.setProperty('--ghb-fab-x', `${clampedLeft}px`);
      fab.style.setProperty('--ghb-fab-y', `${clampedTop}px`);
    }

    /**
     * 处理本地壁纸上传与前端 Canvas WebP 压缩（≤1920px，质量 0.82，约 350KB，独立写入 ghb_wallpaper）
     * @param {File} file
     */
    async _handleWallpaperUpload(file) {
      this._isCompressing = true;
      this._els.uploadBtn.disabled = true;
      this._els.uploadBtn.textContent = '压缩处理中…';
      this._setUploadMessage('', '正在压缩为高清 WebP（≤1920px，约 350KB）…');

      try {
        const compressed = await Storage.compressImageToWebP(file);
        const meta = {
          name: compressed.name,
          width: compressed.width,
          height: compressed.height,
          sizeBytes: compressed.sizeBytes
        };

        if (this._onWallpaperChange) {
          await this._onWallpaperChange({ dataUrl: compressed.dataUrl, meta });
        }

        this._commitUpdate((draft) => {
          // 若当前已在「高清浮卡」模式，上传后保持高清浮卡；否则切至柔光壁纸模式
          if (draft.background.mode !== 'floating_cards') {
            draft.background.mode = 'image';
          }
          draft.background.imageDataUrl = compressed.dataUrl;
          draft.background.hasWallpaper = true;
          draft.background.imageMeta = meta;
        }, true);
        this._setUploadMessage(
          'ok',
          `背景图已保存（${compressed.width}×${compressed.height} · WebP ${Config.formatBytes(compressed.sizeBytes)}）`
        );
      } catch (err) {
        const message = err && err.message ? err.message : '壁纸处理失败，请重试';
        this._setUploadMessage('error', message);
      } finally {
        this._isCompressing = false;
        if (this._els.uploadBtn) {
          this._els.uploadBtn.disabled = false;
          const hasWp = Boolean(this._config.background.hasWallpaper || this._config.background.imageDataUrl);
          this._els.uploadBtn.textContent = hasWp ? '更换背景图' : '上传背景图';
        }
      }
    }

    /**
     * 设置壁纸上传提示信息
     * @param {'ok' | 'error' | ''} type
     * @param {string} text
     */
    _setUploadMessage(type, text) {
      const el = this._els.uploadStatus;
      if (!el) return;

      if (!text) {
        el.className = 'ghb-notice ghb-hidden';
        el.textContent = '';
        return;
      }

      const typeClass =
        type === 'error' ? 'ghb-notice-error' : type === 'ok' ? 'ghb-notice-ok' : '';
      el.className = `ghb-notice ${typeClass}`.trim();
      el.textContent = text;
    }

    /**
     * 触发配置变更回调并更新界面
     * @param {(draft: ReturnType<typeof Config.normalizeConfig>) => void} mutator
     * @param {boolean} persistImmediate
     */
    _commitUpdate(mutator, persistImmediate) {
      const draft = Config.deepClone(this._config);
      mutator(draft);
      const next = Config.normalizeConfig(draft);
      this._config = next;
      this._syncUI();
      this.showStatus('已自动保存');
      this._onConfigChange(next, { persistImmediate });
    }

    /**
     * 外部配置同步（例如 Popup 切换开关、重置悬浮球位置或其他标签页修改配置）
     * @param {ReturnType<typeof Config.normalizeConfig>} nextConfig
     */
    setConfig(nextConfig) {
      this._config = Config.normalizeConfig(nextConfig);
      this._syncUI();
      if (!this._dragState) {
        this._applyFabPosition();
      }
    }

    /**
     * 更新底部轻量状态提示
     * @param {string} text
     */
    showStatus(text) {
      if (!this._els.saveStatus) return;
      this._els.saveStatus.textContent = text;
      clearTimeout(this._statusTimer);
      this._statusTimer = setTimeout(() => {
        if (this._els.saveStatus) {
          this._els.saveStatus.textContent = '更改实时生效并自动保存';
        }
      }, 2400);
    }

    /**
     * 仅同步悬浮球状态（首屏及抽屉未展开时零抽屉 DOM 操作）
     */
    _syncFabUI() {
      const fab = this._els.fab;
      if (!fab) return;
      const cfg = this._config;
      fab.classList.toggle('ghb-fab-disabled', !cfg.enabled);
      fab.classList.toggle('ghb-eyecare-on', cfg.enabled && cfg.eyeCare.enabled);
      fab.classList.toggle('ghb-fab-open', this._isOpen);
      fab.setAttribute('aria-expanded', String(this._isOpen));
    }

    /**
     * 将当前配置状态同步到悬浮球与已挂载的抽屉控件
     */
    _syncUI() {
      if (!this._shadow) return;
      this._syncFabUI();
      if (this._drawerMounted) {
        this._syncDrawerUI();
      }
    }

    /**
     * 仅在抽屉已懒加载构建后同步抽屉内部所有控件状态
     */
    _syncDrawerUI() {
      if (!this._drawerMounted || !this._shadow) return;
      const els = this._els;
      const cfg = this._config;
      const bg = cfg.background;
      const eye = cfg.eyeCare;

      // 总开关与整体灰态
      els.masterToggle.checked = cfg.enabled;
      els.body.classList.toggle('ghb-muted', !cfg.enabled);

      // 护眼模块与代码块柔化
      els.eyeCareToggle.checked = eye.enabled;
      els.eyeCareWarmth.value = String(eye.warmth);
      els.eyeCareWarmthVal.textContent = `${eye.warmth}%`;
      els.eyeCareWarmthWrap.classList.toggle('ghb-field-disabled', !eye.enabled);
      els.softCodeToggle.checked = Boolean(eye.softenCodeBlock);

      // 背景四模式
      els.bgModeBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-bg-mode') === bg.mode);
      });

      const usesWallpaper = bg.mode === 'image' || bg.mode === 'floating_cards';
      els.panelNative.classList.toggle('ghb-hidden', bg.mode !== 'native');
      els.panelSolid.classList.toggle('ghb-hidden', bg.mode !== 'solid');
      els.panelWallpaperShared.classList.toggle('ghb-hidden', !usesWallpaper);
      els.panelImage.classList.toggle('ghb-hidden', bg.mode !== 'image');
      els.panelFloating.classList.toggle('ghb-hidden', bg.mode !== 'floating_cards');

      // 纯色子模式（纯纯色 / 渐变色）
      els.solidTypeBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-solid-type') === bg.solidType);
      });
      els.solidPurePanel.classList.toggle('ghb-hidden', bg.solidType !== 'pure');
      els.solidGradientPanel.classList.toggle('ghb-hidden', bg.solidType !== 'gradient');

      // 纯纯色预设与取色器
      els.presetBtns.forEach((btn) => {
        const hex = btn.getAttribute('data-ghb-preset');
        btn.classList.toggle('ghb-active', hex.toUpperCase() === bg.solidColor.toUpperCase());
      });
      els.solidColor.value = bg.solidColor;
      if (this._shadow.activeElement !== els.solidHex) {
        els.solidHex.value = bg.solidColor;
        els.solidHex.classList.remove('ghb-invalid');
      }

      // 渐变预设、双色取色器与角度滑块
      els.gradPresetBtns.forEach((btn) => {
        const start = (btn.getAttribute('data-ghb-grad-start') || '').toUpperCase();
        const end = (btn.getAttribute('data-ghb-grad-end') || '').toUpperCase();
        const isMatched =
          start === bg.gradientStart.toUpperCase() && end === bg.gradientEnd.toUpperCase();
        btn.classList.toggle('ghb-active', isMatched);
      });

      els.gradStartColor.value = bg.gradientStart;
      if (this._shadow.activeElement !== els.gradStartHex) {
        els.gradStartHex.value = bg.gradientStart;
        els.gradStartHex.classList.remove('ghb-invalid');
      }

      els.gradEndColor.value = bg.gradientEnd;
      if (this._shadow.activeElement !== els.gradEndHex) {
        els.gradEndHex.value = bg.gradientEnd;
        els.gradEndHex.classList.remove('ghb-invalid');
      }

      els.gradAngle.value = String(bg.gradientAngle);
      els.gradAngleVal.textContent = `${bg.gradientAngle}°`;

      // 本地壁纸预览与元信息（兼容异步壁纸按需加载态）
      const hasImage = Boolean(bg.imageDataUrl);
      const hasSavedWp = Boolean(bg.hasWallpaper || hasImage);
      if (hasImage) {
        if (els.wallpaperPreview.src !== bg.imageDataUrl) {
          els.wallpaperPreview.src = bg.imageDataUrl;
        }
        els.wallpaperPreview.classList.remove('ghb-hidden');
        els.wallpaperEmpty.classList.add('ghb-hidden');

        const meta = bg.imageMeta || {};
        const dims = meta.width && meta.height ? `${meta.width}×${meta.height}` : 'WebP';
        const sizeLabel = meta.sizeBytes ? Config.formatBytes(meta.sizeBytes) : '';
        const nameLabel = meta.name || '本地壁纸';
        els.wallpaperMeta.textContent = [nameLabel, dims, sizeLabel].filter(Boolean).join(' · ');
        els.wallpaperMeta.classList.remove('ghb-hidden');
      } else {
        els.wallpaperPreview.removeAttribute('src');
        els.wallpaperPreview.classList.add('ghb-hidden');
        els.wallpaperEmpty.innerHTML = hasSavedWp
          ? '正在异步读取已保存的本地背景图…'
          : '尚未选择本地背景图<br/>自动缩放至 ≤1920px 并压为高清 WebP（约 350KB），柔光壁纸与高清浮卡共用';
        els.wallpaperEmpty.classList.remove('ghb-hidden');
        els.wallpaperMeta.classList.add('ghb-hidden');
      }

      if (!this._isCompressing) {
        els.uploadBtn.textContent = hasSavedWp ? '更换背景图' : '上传背景图';
      }
      els.clearWallpaperBtn.disabled = !hasSavedWp || this._isCompressing;

      // 模糊度、遮罩与主内容区背景通透度（柔光壁纸模式）
      els.bgBlur.value = String(bg.blurPx);
      els.bgBlurVal.textContent = `${bg.blurPx}px`;

      els.overlayToneBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-overlay-tone') === bg.overlayTone);
      });

      els.bgOverlay.value = String(bg.overlayOpacity);
      els.bgOverlayVal.textContent = `${bg.overlayOpacity}%`;

      els.contentTransparency.value = String(bg.contentTransparency);
      els.contentTransparencyVal.textContent = `${bg.contentTransparency}%`;

      // 高清浮卡模式参数同步
      els.floatingBgBlur.value = String(bg.floatingBgBlurPx);
      els.floatingBgBlurVal.textContent = `${bg.floatingBgBlurPx}px`;

      els.floatingBgDim.value = String(bg.floatingBgDim);
      els.floatingBgDimVal.textContent = `${bg.floatingBgDim}%`;

      els.cardPresetBtns.forEach((btn) => {
        const hex = btn.getAttribute('data-ghb-card-preset');
        btn.classList.toggle('ghb-active', hex.toUpperCase() === bg.cardBgColor.toUpperCase());
      });

      els.cardWidthBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-card-width') === bg.cardWidth);
      });
      const widthMeta = (Config.FLOATING_CARD_WIDTHS || []).find((item) => item.id === bg.cardWidth);
      if (els.cardWidthVal) {
        els.cardWidthVal.textContent = `${widthMeta ? widthMeta.maxWidthPx : 760}px`;
      }

      els.cardOpacity.value = String(bg.cardOpacity);
      els.cardOpacityVal.textContent = `${bg.cardOpacity}%`;

      els.cardBlur.value = String(bg.cardBlurPx);
      els.cardBlurVal.textContent = `${bg.cardBlurPx}px`;

      els.cardBorderBtns.forEach((btn) => {
        btn.classList.toggle(
          'ghb-active',
          btn.getAttribute('data-ghb-card-border') === bg.cardBorderStyle
        );
      });
      const borderMeta = Config.CARD_BORDER_STYLES.find((item) => item.id === bg.cardBorderStyle);
      if (els.cardBorderDesc && borderMeta) {
        els.cardBorderDesc.textContent = borderMeta.desc;
      }

      // 侧边栏外观同步（独立纯色 solid / 原生默认 native）
      const sb = cfg.sidebar;
      els.sidebarModeBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-sidebar-mode') === sb.mode);
      });
      els.sidebarNativeTip.classList.toggle('ghb-hidden', sb.mode !== 'native');
      els.sidebarCustomPanel.classList.toggle('ghb-hidden', sb.mode !== 'solid');

      els.sidebarPresetBtns.forEach((btn) => {
        const hex = btn.getAttribute('data-ghb-sidebar-preset');
        btn.classList.toggle('ghb-active', hex.toUpperCase() === sb.customColor.toUpperCase());
      });
      els.sidebarColor.value = sb.customColor;
      if (this._shadow.activeElement !== els.sidebarHex) {
        els.sidebarHex.value = sb.customColor;
        els.sidebarHex.classList.remove('ghb-invalid');
      }

      // 长对话右侧导航开关同步
      const navCfg = cfg.chatNav || Config.DEFAULT_CONFIG.chatNav;
      if (els.chatNavToggle) {
        els.chatNavToggle.checked = Boolean(navCfg.enabled);
      }
      if (els.chatNavNarrowToggle) {
        els.chatNavNarrowToggle.checked = Boolean(navCfg.autoHideNarrow);
      }
      if (els.chatNavNarrowWrap) {
        els.chatNavNarrowWrap.classList.toggle('ghb-field-disabled', !navCfg.enabled);
      }

      // 输入框美化参数同步（阶段 2 & 2.5）
      const ib = cfg.inputBox;
      els.inputStyleBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-input-style') === ib.style);
      });
      const styleMeta = Config.INPUT_BOX_STYLES.find((item) => item.id === ib.style);
      if (els.inputStyleDesc && styleMeta) {
        els.inputStyleDesc.textContent = styleMeta.desc;
      }

      const usesColorScheme = Boolean(styleMeta && styleMeta.usesColorScheme);
      els.borderColorCard.classList.toggle('ghb-field-disabled', !usesColorScheme);
      if (els.borderColorDesc) {
        els.borderColorDesc.textContent = usesColorScheme
          ? '作用于星光流光、莫兰迪呼吸与冬日冰霜的高光色'
          : '当前边框风格不使用双色配色（切换至星光、莫兰迪或冬日冰霜即可生效）';
      }

      els.borderPresetBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-border-preset') === ib.borderColorPreset);
      });
      els.borderC1Color.value = ib.borderColor1;
      if (this._shadow.activeElement !== els.borderC1Hex) {
        els.borderC1Hex.value = ib.borderColor1;
        els.borderC1Hex.classList.remove('ghb-invalid');
      }
      els.borderC2Color.value = ib.borderColor2;
      if (this._shadow.activeElement !== els.borderC2Hex) {
        els.borderC2Hex.value = ib.borderColor2;
        els.borderC2Hex.classList.remove('ghb-invalid');
      }

      els.inputParamsCard.classList.toggle('ghb-field-disabled', ib.style === 'none');

      els.inputBgOpacity.value = String(ib.bgOpacity);
      els.inputBgOpacityVal.textContent = `${ib.bgOpacity}%`;

      els.inputBlur.value = String(ib.blurPx);
      els.inputBlurVal.textContent = `${ib.blurPx}px`;

      els.inputRadius.value = String(ib.borderRadius);
      els.inputRadiusVal.textContent = `${ib.borderRadius}px`;

      els.inputGlow.value = String(ib.glowIntensity);
      els.inputGlowVal.textContent = `${ib.glowIntensity}%`;

      // 氛围特效参数同步（阶段 2.7 四层美学主题）
      const fx = cfg.effects;
      els.effectTypeBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-effect-type') === fx.type);
      });
      const fxThemeList = Config.INPUT_FX_THEMES || Config.EFFECT_TYPES || [];
      const effectMeta = fxThemeList.find((item) => item.id === fx.type);
      if (els.effectTypeDesc && effectMeta) {
        els.effectTypeDesc.textContent = effectMeta.desc;
      }
      els.effectParamsCard.classList.toggle('ghb-field-disabled', fx.type === 'none');

      els.effectDensity.value = String(fx.density);
      els.effectDensityVal.textContent = Config.EFFECT_DENSITY_LABELS[fx.density] || '低';

      els.effectSpeed.value = String(fx.speed);
      els.effectSpeedVal.textContent = `${(fx.speed / 100).toFixed(1)}x`;

      if (els.effectAccumToggle) {
        els.effectAccumToggle.checked = Boolean(fx.conversationAccumulation);
      }

      // 小桌宠参数同步（阶段 4 多源换宠引擎）
      const pet = cfg.pet;
      els.petToggle.checked = Boolean(pet.enabled);
      if (els.petRosterCard) {
        els.petRosterCard.classList.toggle('ghb-field-disabled', !pet.enabled);
      }
      els.petParamsCard.classList.toggle('ghb-field-disabled', !pet.enabled);
      if (els.petPreviewWrap) {
        els.petPreviewWrap.classList.toggle('ghb-hidden', pet.activePetId !== Config.BUILTIN_PET_ID);
      }
      this._syncPetRosterUI();
      els.petSize.value = String(pet.sizePx);
      els.petSizeVal.textContent = `${pet.sizePx}px`;
      els.petSizeBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', Number(btn.getAttribute('data-ghb-pet-size')) === pet.sizePx);
      });
      const rate = Number.isFinite(Number(pet.playbackRate)) ? Number(pet.playbackRate) : 1.3;
      els.petSpeed.value = String(rate);
      els.petSpeedVal.textContent = `${rate.toFixed(2)}x`;
      els.petSpeedBtns.forEach((btn) => {
        btn.classList.toggle(
          'ghb-active',
          Math.abs(Number(btn.getAttribute('data-ghb-pet-speed')) - rate) < 0.01
        );
      });
      els.petPosBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-pet-pos') === pet.position);
      });
      els.petOffsetX.value = String(pet.offsetX);
      els.petOffsetXVal.textContent = `${pet.offsetX > 0 ? '+' : ''}${pet.offsetX}px`;
      els.petOffsetY.value = String(pet.offsetY);
      els.petOffsetYVal.textContent = `${pet.offsetY > 0 ? '+' : ''}${pet.offsetY}px`;
      els.petFlipToggle.checked = Boolean(pet.flipX);
      els.petDndToggle.checked = Boolean(pet.doNotDisturb);
      els.petSoundToggle.checked = Boolean(pet.soundEnabled);

      this._syncLocatorStatusUI();
      this._syncTabs();
    }

    /**
     * 更新输入框定位与 AI 状态诊断显示
     * @param {{ located?: boolean, rect?: { width: number, height: number } | null, state?: string }} patch
     */
    setLocatorStatus(patch) {
      if (!patch || typeof patch !== 'object') return;
      if (typeof patch.located === 'boolean') {
        this._locatorInfo.located = patch.located;
      }
      if ('rect' in patch) {
        this._locatorInfo.rect = patch.rect;
      }
      if (typeof patch.state === 'string') {
        this._locatorInfo.state = patch.state;
      }
      this._syncLocatorStatusUI();
    }

    _syncLocatorStatusUI() {
      if (!this._isOpen) return;
      const el = this._els.locatorStatus;
      if (!el) return;
      const { located, rect, state } = this._locatorInfo;
      const locText =
        located && rect
          ? `已定位输入框（${Math.round(rect.width)}×${Math.round(rect.height)}px）`
          : '等待页面输入框就绪';
      el.textContent = `${locText} · 状态 ${state || 'idle'}`;
    }

    /**
     * 同步模块分区标签页显示（阶段 1 护眼与背景 + 阶段 2 输入框美化 + 阶段 2.5 氛围特效 + 阶段 3/4 预留入口）
     */
    _syncTabs() {
      const els = this._els;
      els.tabBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-tab') === this._activeSection);
      });

      els.bgSection.classList.toggle('ghb-hidden', this._activeSection !== 'background');
      els.inputBoxSection.classList.toggle('ghb-hidden', this._activeSection !== 'inputBox');
      els.effectsSection.classList.toggle('ghb-hidden', this._activeSection !== 'effects');
      els.petSection.classList.toggle('ghb-hidden', this._activeSection !== 'pet');

      // 首次进入“小桌宠”页时按需异步加载自定义宠物栏，避免平时产生多余存储读取
      if (this._activeSection === 'pet' && this._onNeedCustomPets) {
        Promise.resolve(this._onNeedCustomPets()).catch(() => {});
      }
      if (this._activeSection === 'pet' && this._onNeedBuiltinProbe && this._builtinWebmAvailable === null) {
        Promise.resolve(this._onNeedBuiltinProbe())
          .then((ok) => this.setBuiltinWebmAvailable(ok))
          .catch(() => {});
      }

      if (
        this._activeSection === 'background' ||
        this._activeSection === 'inputBox' ||
        this._activeSection === 'effects' ||
        this._activeSection === 'pet'
      ) {
        els.placeholderSection.classList.add('ghb-hidden');
        return;
      }

      els.placeholderSection.classList.remove('ghb-hidden');

      const sectionInfo = Config.PANEL_SECTIONS.find((s) => s.id === this._activeSection);
      const customRenderer = this._sectionRenderers.get(this._activeSection);
      if (customRenderer) {
        customRenderer(els.placeholderSection, this._config);
        return;
      }

      els.placeholderSection.innerHTML = `
        <div class="ghb-placeholder-card">
          <div class="ghb-placeholder-title">${sectionInfo ? sectionInfo.title : '扩展模块'}（规划中）</div>
          <div>${sectionInfo && sectionInfo.placeholder ? sectionInfo.placeholder : '将在后续开发阶段开放'}</div>
        </div>
      `;
    }

    /**
     * 预留扩展点：后续阶段可通过该方法向面板注入新的模块视图
     * @param {string} sectionId
     * @param {(container: HTMLElement, config: any) => void} renderer
     */
    registerSectionRenderer(sectionId, renderer) {
      this._sectionRenderers.set(sectionId, renderer);
    }

    open() {
      if (!this._shadow) return;
      const justMounted = this._ensureDrawerMounted();
      this._isOpen = true;
      this._syncFabUI();
      this._syncLocatorStatusUI();

      if (!this._boundEscKeyHandler) {
        this._boundEscKeyHandler = (event) => {
          if (event.key === 'Escape' && this._isOpen) {
            this.close();
          }
        };
      }
      document.removeEventListener('keydown', this._boundEscKeyHandler);
      document.addEventListener('keydown', this._boundEscKeyHandler);

      if (!this._els.drawer) return;
      this._els.drawer.setAttribute('aria-hidden', 'false');
      if (justMounted) {
        // 首次懒加载构建完成后延迟一帧触发入场过渡，确保动画丝滑不跳变
        requestAnimationFrame(() => {
          if (this._isOpen && this._els.drawer) {
            this._els.drawer.classList.add('ghb-open');
          }
        });
      } else {
        this._els.drawer.classList.add('ghb-open');
      }
    }

    close() {
      if (!this._shadow) return;
      this._isOpen = false;
      if (this._boundEscKeyHandler) {
        document.removeEventListener('keydown', this._boundEscKeyHandler);
      }
      this._syncFabUI();
      if (!this._drawerMounted || !this._els.drawer) return;
      this._els.drawer.classList.remove('ghb-open');
      this._els.drawer.setAttribute('aria-hidden', 'true');
    }

    toggle() {
      if (this._isOpen) {
        this.close();
      } else {
        this.open();
      }
    }

    isOpen() {
      return this._isOpen;
    }

    /**
     * 销毁设置面板、解绑 window.resize / Esc 全局监听并清理定时器与 Shadow 宿主
     */
    destroy() {
      global.removeEventListener('resize', this._boundResizeHandler);
      if (this._boundEscKeyHandler) {
        document.removeEventListener('keydown', this._boundEscKeyHandler);
        this._boundEscKeyHandler = null;
      }
      clearTimeout(this._resetTimer);
      clearTimeout(this._statusTimer);
      this._resetTimer = null;
      this._statusTimer = null;
      this._isOpen = false;
      this._drawerMounted = false;
      this._dragState = null;

      if (this._host && this._host.parentNode) {
        this._host.parentNode.removeChild(this._host);
      } else {
        const orphan = document.getElementById(HOST_ID);
        if (orphan && orphan.parentNode) {
          orphan.parentNode.removeChild(orphan);
        }
      }
      this._host = null;
      this._shadow = null;
      this._rootEl = null;
      this._els = {};
    }

    /**
     * 同步外部加载/更新后的自定义宠物列表，刷新“我的宠物栏”
     * @param {Array<any>} pets
     */
    setCustomPets(pets) {
      this._customPets = Array.isArray(pets) ? pets : [];
      if (this._drawerMounted) {
        this._syncPetRosterUI();
      }
    }

    /**
     * 接收内置 WebM 素材探测结果，缺失时在默认角色下方显示温和提示
     * @param {boolean} available
     */
    setBuiltinWebmAvailable(available) {
      this._builtinWebmAvailable = Boolean(available);
      if (this._drawerMounted) {
        this._syncPetRosterUI();
      }
    }

    /**
     * 创建导入表单空白草稿态
     */
    _createEmptyPetDraft() {
      return {
        sprite: null,
        spriteThumb: '',
        spriteGridLabel: '',
        mediaMain: null,
        mediaThink: null,
        mediaClick: null,
        name: '',
        pixelated: true,
        cols: 8,
        rows: 9
      };
    }

    /**
     * 解析内置 Gemini 娘缩略图 URL
     */
    _getBuiltinPetThumbUrl() {
      if (
        typeof chrome !== 'undefined' &&
        chrome.runtime &&
        typeof chrome.runtime.getURL === 'function'
      ) {
        return chrome.runtime.getURL('assets/pet/sprites/idle.png');
      }
      return 'assets/pet/sprites/idle.png';
    }

    /**
     * 绑定“我的宠物栏”角色切换、删除、当前角色微调与折叠导入面板事件
     */
    _bindPetManagerEvents() {
      const els = this._els;
      const Parser = GHB.PetAssetParser;
      if (!els.petRoster) return;

      // 1. 宠物栏点击切换角色 / 悬停删除按钮（二次点击防误删）
      els.petRoster.addEventListener('click', async (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;

        const delBtn = target.closest('[data-ghb-pet-del]');
        if (delBtn) {
          event.preventDefault();
          event.stopPropagation();
          const delId = delBtn.getAttribute('data-ghb-pet-del');
          if (!delId) return;

          if (this._petDeleteArmedId !== delId) {
            this._petDeleteArmedId = delId;
            clearTimeout(this._petDeleteTimer);
            this._petDeleteTimer = setTimeout(() => {
              this._petDeleteArmedId = '';
              this._syncPetRosterUI();
            }, 3000);
            this._syncPetRosterUI();
            this.showStatus('再次点击 × 确认删除该角色');
            return;
          }

          clearTimeout(this._petDeleteTimer);
          this._petDeleteArmedId = '';
          if (this._onDeleteCustomPet) {
            try {
              await this._onDeleteCustomPet(delId);
              this.showStatus('已删除自定义角色');
            } catch (err) {
              this.showStatus(err && err.message ? err.message : '删除失败');
            }
          }
          return;
        }

        const slot = target.closest('[data-ghb-pet-id]');
        if (!slot) return;
        const petId = slot.getAttribute('data-ghb-pet-id');
        if (!petId) return;

        const isBuiltin = petId === Config.BUILTIN_PET_ID;
        const found = isBuiltin ? null : this._customPets.find((p) => p.id === petId);
        if (!isBuiltin && !found) return;

        this._commitUpdate((draft) => {
          draft.pet.activePetId = petId;
          draft.pet.activePetSource = isBuiltin ? 'builtin_webm' : found.source;
        }, true);
      });

      // 2. 当前自定义角色快捷：像素锐化开关
      if (els.petActivePixelated) {
        els.petActivePixelated.addEventListener('change', async () => {
          const activeId = this._config.pet.activePetId;
          if (!activeId || activeId === Config.BUILTIN_PET_ID || !this._onUpdateCustomPet) return;
          const pixelated = Boolean(els.petActivePixelated.checked);
          try {
            await this._onUpdateCustomPet(activeId, (item) => {
              item.pixelated = pixelated;
              return item;
            });
            this.showStatus(pixelated ? '已开启像素锐化' : '已关闭像素锐化');
          } catch (err) {
            this.showStatus(err && err.message ? err.message : '像素锐化保存失败');
          }
        });
      }

      // 3. 当前精灵图角色快捷：手动修改网格行列兜底
      if (els.petActiveGridApply) {
        els.petActiveGridApply.addEventListener('click', async () => {
          const activeId = this._config.pet.activePetId;
          const activePet = this._customPets.find((p) => p.id === activeId);
          if (!activePet || activePet.source !== 'codex_sprite' || !Parser || !this._onUpdateCustomPet) {
            return;
          }
          const cols = Config.clampNumber(els.petActiveCols.value, 1, 24, activePet.sprite.cols);
          const rows = Config.clampNumber(els.petActiveRows.value, 1, 24, activePet.sprite.rows);
          els.petActiveGridApply.disabled = true;
          try {
            const recomputed = await Parser.recomputeSpritesheetGrid(
              activePet.sprite.dataUrl,
              cols,
              rows,
              activePet.pixelated
            );
            await this._onUpdateCustomPet(activeId, (item) => {
              item.sprite.cols = recomputed.grid.cols;
              item.sprite.rows = recomputed.grid.rows;
              item.sprite.version = recomputed.grid.version;
              item.sprite.rowFrameCounts = recomputed.rowFrameCounts;
              if (recomputed.thumbnailDataUrl) {
                item.thumbnailDataUrl = recomputed.thumbnailDataUrl;
              }
              return item;
            });
            this.showStatus(`已更新网格为 ${cols}×${rows}`);
          } catch (err) {
            this.showStatus(err && err.message ? err.message : '网格更新失败');
          } finally {
            els.petActiveGridApply.disabled = false;
          }
        });
      }

      // 4. 展开 / 收起导入面板
      const toggleImporter = (open) => {
        this._petImporterOpen = typeof open === 'boolean' ? open : !this._petImporterOpen;
        if (!this._petImporterOpen) {
          this._petDraft = this._createEmptyPetDraft();
          this._setPetImportNotice('', '');
        }
        this._syncPetImporterUI();
      };
      els.petImportToggle.addEventListener('click', () => toggleImporter());
      els.petImportCancel.addEventListener('click', () => toggleImporter(false));

      // 5. 导入来源 Tab 切换（codex_sprite / custom_media）
      els.petImportTabBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const tab = btn.getAttribute('data-ghb-pet-import-tab') || 'codex_sprite';
          this._petImportTab = tab;
          // 精灵图默认开启像素锐化，普通 PNG/GIF 默认关闭
          this._petDraft.pixelated = tab === 'codex_sprite';
          this._setPetImportNotice('', '');
          this._syncPetImporterUI();
        });
      });

      // 6. 精灵图拖拽与点击选择（支持同时选 spritesheet.webp + pet.json）
      const bindDropzone = (zoneEl, onFiles) => {
        zoneEl.addEventListener('click', () => {
          if (this._petImportBusy) return;
          if (zoneEl === els.petSpriteDropzone) {
            els.petSpriteFiles.value = '';
            els.petSpriteFiles.click();
          } else {
            els.petMediaMainFile.value = '';
            els.petMediaMainFile.click();
          }
        });
        zoneEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            zoneEl.click();
          }
        });
        zoneEl.addEventListener('dragover', (e) => {
          e.preventDefault();
          zoneEl.classList.add('ghb-dragover');
        });
        zoneEl.addEventListener('dragleave', () => {
          zoneEl.classList.remove('ghb-dragover');
        });
        zoneEl.addEventListener('drop', (e) => {
          e.preventDefault();
          zoneEl.classList.remove('ghb-dragover');
          if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            onFiles(Array.from(e.dataTransfer.files));
          }
        });
      };

      bindDropzone(els.petSpriteDropzone, (files) => this._handleSpriteFilesSelected(files));
      els.petSpriteFiles.addEventListener('change', () => {
        const files = els.petSpriteFiles.files ? Array.from(els.petSpriteFiles.files) : [];
        if (files.length > 0) this._handleSpriteFilesSelected(files);
      });

      // 导入表单中手动修改列数/行数时实时重算有效帧与首帧预览
      const onImportGridEdit = async () => {
        if (!this._petDraft.sprite || !Parser) return;
        const cols = Config.clampNumber(els.petImportCols.value, 1, 24, 8);
        const rows = Config.clampNumber(els.petImportRows.value, 1, 24, 9);
        this._petDraft.cols = cols;
        this._petDraft.rows = rows;
        try {
          const recomputed = await Parser.recomputeSpritesheetGrid(
            this._petDraft.sprite.dataUrl,
            cols,
            rows,
            this._petDraft.pixelated
          );
          this._petDraft.sprite.cols = recomputed.grid.cols;
          this._petDraft.sprite.rows = recomputed.grid.rows;
          this._petDraft.sprite.version = recomputed.grid.version;
          this._petDraft.sprite.rowFrameCounts = recomputed.rowFrameCounts;
          this._petDraft.spriteGridLabel = recomputed.grid.label;
          if (recomputed.thumbnailDataUrl) {
            this._petDraft.spriteThumb = recomputed.thumbnailDataUrl;
          }
          this._syncPetImporterUI();
        } catch (_err) {
          // 忽略输入过程中的临时无效值
        }
      };
      els.petImportCols.addEventListener('change', onImportGridEdit);
      els.petImportRows.addEventListener('change', onImportGridEdit);

      // 7. 本地 PNG / WebP / GIF 上传（主图 + 可选思考图/点击图）
      bindDropzone(els.petMediaDropzone, (files) => {
        if (files[0]) this._handleMediaFileSelected('main', files[0]);
      });
      els.petMediaMainFile.addEventListener('change', () => {
        const file = els.petMediaMainFile.files && els.petMediaMainFile.files[0];
        if (file) this._handleMediaFileSelected('main', file);
      });
      els.petMediaThinkBtn.addEventListener('click', () => {
        if (this._petImportBusy) return;
        els.petMediaThinkFile.value = '';
        els.petMediaThinkFile.click();
      });
      els.petMediaThinkFile.addEventListener('change', () => {
        const file = els.petMediaThinkFile.files && els.petMediaThinkFile.files[0];
        if (file) this._handleMediaFileSelected('think', file);
      });
      els.petMediaClickBtn.addEventListener('click', () => {
        if (this._petImportBusy) return;
        els.petMediaClickFile.value = '';
        els.petMediaClickFile.click();
      });
      els.petMediaClickFile.addEventListener('change', () => {
        const file = els.petMediaClickFile.files && els.petMediaClickFile.files[0];
        if (file) this._handleMediaFileSelected('click', file);
      });

      // 8. 角色名称与像素锐化同步到草稿
      els.petImportName.addEventListener('input', () => {
        this._petDraft.name = els.petImportName.value;
      });
      els.petImportPixelated.addEventListener('change', () => {
        this._petDraft.pixelated = Boolean(els.petImportPixelated.checked);
        this._syncPetImporterUI();
      });

      // 9. 保存并立即切换至新导入角色
      els.petImportSave.addEventListener('click', async () => {
        await this._handleSaveImportedPet();
      });
    }

    /**
     * 处理选择的精灵图（及可选同时拖入的 pet.json）
     * @param {File[]} files
     */
    async _handleSpriteFilesSelected(files) {
      const Parser = GHB.PetAssetParser;
      if (!Parser || this._petImportBusy) return;

      const jsonFile = files.find((f) => /\.json$/i.test(f.name) || f.type === 'application/json');
      const imgFile = files.find((f) => (f.type && f.type.startsWith('image/')) || /\.(webp|png|jpe?g)$/i.test(f.name));

      this._petImportBusy = true;
      this._setPetImportNotice('', '正在解析精灵图网格并检测有效帧…');
      this._syncPetImporterUI();

      try {
        let jsonMeta = null;
        if (jsonFile) {
          try {
            jsonMeta = await Parser.parsePetJsonFile(jsonFile);
          } catch (_err) {
            // pet.json 解析失败不影响主精灵图导入
          }
        }

        if (imgFile) {
          const parsed = await Parser.parseCodexSpritesheet(imgFile, {
            cols: jsonMeta && jsonMeta.cols,
            rows: jsonMeta && jsonMeta.rows,
            pixelated:
              jsonMeta && typeof jsonMeta.pixelated === 'boolean'
                ? jsonMeta.pixelated
                : this._petDraft.pixelated
          });
          this._petDraft.sprite = parsed.sprite;
          this._petDraft.spriteThumb = parsed.thumbnailDataUrl;
          this._petDraft.spriteGridLabel = parsed.grid.label;
          this._petDraft.cols = parsed.grid.cols;
          this._petDraft.rows = parsed.grid.rows;
          if (jsonMeta && typeof jsonMeta.pixelated === 'boolean') {
            this._petDraft.pixelated = jsonMeta.pixelated;
          }
          if (jsonMeta && jsonMeta.name) {
            this._petDraft.name = jsonMeta.name;
          } else if (!this._petDraft.name.trim()) {
            this._petDraft.name = parsed.suggestedName;
          }
          this._setPetImportNotice(
            'ok',
            `已识别 ${parsed.grid.label} · ${Config.formatBytes(parsed.sprite.sizeBytes)}${jsonMeta && jsonMeta.name ? '（已从 pet.json 读取名称）' : ''}`
          );
        } else if (jsonMeta && jsonMeta.name) {
          this._petDraft.name = jsonMeta.name;
          this._setPetImportNotice('ok', `已从 pet.json 读取角色名：${jsonMeta.name}，请继续拖入 spritesheet.webp`);
        } else {
          this._setPetImportNotice('error', '请拖入 spritesheet.webp 或透明 PNG 精灵图文件');
        }
      } catch (err) {
        this._setPetImportNotice('error', err && err.message ? err.message : '精灵图解析失败');
      } finally {
        this._petImportBusy = false;
        this._syncPetImporterUI();
      }
    }

    /**
     * 处理本地 PNG / WebP / GIF 上传（保留 GIF 动图帧）
     * @param {'main' | 'think' | 'click'} slot
     * @param {File} file
     */
    async _handleMediaFileSelected(slot, file) {
      const Parser = GHB.PetAssetParser;
      if (!Parser || this._petImportBusy) return;

      this._petImportBusy = true;
      this._setPetImportNotice('', '正在读取图片并校验体积…');
      this._syncPetImporterUI();

      try {
        const parsed = await Parser.parseCustomMediaFile(file, {
          pixelated: this._petDraft.pixelated,
          generateThumb: slot === 'main'
        });

        if (slot === 'main') {
          this._petDraft.mediaMain = parsed;
          if (!this._petDraft.name.trim()) {
            this._petDraft.name = parsed.suggestedName;
          }
          const isGif = /gif/i.test(parsed.mimeType);
          this._setPetImportNotice(
            'ok',
            `已加载${isGif ? ' GIF 动图（原帧保留）' : '透明图片'}：${parsed.width}×${parsed.height} · ${Config.formatBytes(parsed.sizeBytes)}`
          );
        } else if (slot === 'think') {
          this._petDraft.mediaThink = parsed;
          this._setPetImportNotice('ok', `已设置「思考中替换图」(${Config.formatBytes(parsed.sizeBytes)})`);
        } else {
          this._petDraft.mediaClick = parsed;
          this._setPetImportNotice('ok', `已设置「点击开心替换图」(${Config.formatBytes(parsed.sizeBytes)})`);
        }
      } catch (err) {
        this._setPetImportNotice('error', err && err.message ? err.message : '图片读取失败');
      } finally {
        this._petImportBusy = false;
        this._syncPetImporterUI();
      }
    }

    /**
     * 持久化保存新导入角色到 ghb_custom_pets 并立即切换启用
     */
    async _handleSaveImportedPet() {
      if (this._petImportBusy || !this._onSaveCustomPet) return;
      const draft = this._petDraft;
      const isSprite = this._petImportTab === 'codex_sprite';

      if (isSprite && !draft.sprite) {
        this._setPetImportNotice('error', '请先选择 spritesheet.webp / .png 文件');
        return;
      }
      if (!isSprite && !draft.mediaMain) {
        this._setPetImportNotice('error', '请先选择本地 PNG / WebP / GIF 主形象图');
        return;
      }

      const petId = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const fallbackName = isSprite ? '精灵桌宠' : '自定义桌宠';
      const finalName = String(draft.name || '').trim().slice(0, 24) || fallbackName;

      const record = isSprite
        ? {
            id: petId,
            name: finalName,
            source: 'codex_sprite',
            createdAt: Date.now(),
            pixelated: Boolean(draft.pixelated),
            thumbnailDataUrl: draft.spriteThumb || '',
            sprite: draft.sprite
          }
        : {
            id: petId,
            name: finalName,
            source: 'custom_media',
            createdAt: Date.now(),
            pixelated: Boolean(draft.pixelated),
            thumbnailDataUrl: draft.mediaMain.thumbnailDataUrl || draft.mediaMain.dataUrl,
            media: {
              mainDataUrl: draft.mediaMain.dataUrl,
              thinkingDataUrl: draft.mediaThink ? draft.mediaThink.dataUrl : '',
              clickDataUrl: draft.mediaClick ? draft.mediaClick.dataUrl : '',
              width: draft.mediaMain.width,
              height: draft.mediaMain.height,
              mimeType: draft.mediaMain.mimeType,
              sizeBytes: draft.mediaMain.sizeBytes
            }
          };

      this._petImportBusy = true;
      this._setPetImportNotice('', '正在保存到本地独立宠物库…');
      this._syncPetImporterUI();

      try {
        await this._onSaveCustomPet(record);
        this._petImporterOpen = false;
        this._petDraft = this._createEmptyPetDraft();
        this._setPetImportNotice('', '');

        this._commitUpdate((cfgDraft) => {
          cfgDraft.pet.enabled = true;
          cfgDraft.pet.activePetId = petId;
          cfgDraft.pet.activePetSource = record.source;
        }, true);
        this.showStatus(`已切换至「${finalName}」`);
      } catch (err) {
        this._setPetImportNotice('error', err && err.message ? err.message : '保存失败（请检查存储空间）');
      } finally {
        this._petImportBusy = false;
        this._syncPetImporterUI();
      }
    }

    _setPetImportNotice(type, text) {
      const el = this._els.petImportStatus;
      if (!el) return;
      if (!text) {
        el.className = 'ghb-notice ghb-hidden';
        el.textContent = '';
        return;
      }
      const cls = type === 'error' ? 'ghb-notice-error' : type === 'ok' ? 'ghb-notice-ok' : '';
      el.className = `ghb-notice ${cls}`.trim();
      el.textContent = text;
    }

    /**
     * 渲染并同步“我的宠物栏”卡片列表及当前自定义角色快捷控制
     */
    _syncPetRosterUI() {
      const els = this._els;
      if (!els.petRoster) return;

      const activeId = (this._config.pet && this._config.pet.activePetId) || Config.BUILTIN_PET_ID;
      const totalCount = 1 + this._customPets.length;
      if (els.petRosterCount) {
        els.petRosterCount.textContent = `共 ${totalCount} 个角色`;
      }

      const frag = document.createDocumentFragment();

      // 1 号位固定：默认 Gemini 娘（builtin_webm）
      const builtinSlot = document.createElement('div');
      builtinSlot.className = `ghb-pet-slot${activeId === Config.BUILTIN_PET_ID ? ' ghb-active' : ''}`;
      builtinSlot.setAttribute('role', 'option');
      builtinSlot.setAttribute('tabindex', '0');
      builtinSlot.setAttribute('data-ghb-pet-id', Config.BUILTIN_PET_ID);
      builtinSlot.title = '默认内置 Gemini 娘（透明 WebM 真动画）';
      builtinSlot.innerHTML = `
        <div class="ghb-pet-thumb-box">
          <img class="ghb-pet-thumb" src="${this._getBuiltinPetThumbUrl()}" alt="Gemini 娘" />
        </div>
        <span class="ghb-pet-slot-name">Gemini 娘</span>
        <span class="ghb-pet-slot-tag">默认动画</span>
      `;
      frag.appendChild(builtinSlot);
      const builtinThumb = builtinSlot.querySelector('.ghb-pet-thumb');
      if (builtinThumb) {
        // 缩略图缺失时占位兜底，避免破图图标
        builtinThumb.addEventListener(
          'error',
          () => {
            builtinThumb.style.visibility = 'hidden';
          },
          { once: true }
        );
      }
      if (els.petBuiltinMissing) {
        els.petBuiltinMissing.classList.toggle('ghb-hidden', this._builtinWebmAvailable !== false);
      }

      // 动态追加全部已收藏的自定义角色卡片
      for (let i = 0; i < this._customPets.length; i += 1) {
        const item = this._customPets[i];
        const isSelected = activeId === item.id;
        const isArmed = this._petDeleteArmedId === item.id;
        const slot = document.createElement('div');
        slot.className = `ghb-pet-slot${isSelected ? ' ghb-active' : ''}`;
        slot.setAttribute('role', 'option');
        slot.setAttribute('tabindex', '0');
        slot.setAttribute('data-ghb-pet-id', item.id);

        const tagText =
          item.source === 'codex_sprite' && item.sprite
            ? `精灵 ${item.sprite.cols}×${item.sprite.rows}`
            : item.media && /gif/i.test(item.media.mimeType || '')
              ? 'GIF 动图'
              : 'PNG 贴图';
        slot.title = `${item.name}（${tagText}）`;

        const thumbBox = document.createElement('div');
        thumbBox.className = 'ghb-pet-thumb-box';
        const img = document.createElement('img');
        img.className = `ghb-pet-thumb${item.pixelated ? ' ghb-pixelated' : ''}`;
        img.src =
          item.thumbnailDataUrl ||
          (item.media ? item.media.mainDataUrl : '') ||
          (item.sprite ? item.sprite.dataUrl : '');
        img.alt = item.name;
        thumbBox.appendChild(img);

        const nameSpan = document.createElement('span');
        nameSpan.className = 'ghb-pet-slot-name';
        nameSpan.textContent = item.name;

        const tagSpan = document.createElement('span');
        tagSpan.className = 'ghb-pet-slot-tag';
        tagSpan.textContent = tagText;

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = `ghb-pet-del-btn${isArmed ? ' ghb-del-armed' : ''}`;
        delBtn.setAttribute('data-ghb-pet-del', item.id);
        delBtn.setAttribute('aria-label', `删除 ${item.name}`);
        delBtn.title = isArmed ? '再次点击确认删除' : '删除此角色';
        delBtn.textContent = isArmed ? '✓' : '×';

        slot.appendChild(thumbBox);
        slot.appendChild(nameSpan);
        slot.appendChild(tagSpan);
        slot.appendChild(delBtn);
        frag.appendChild(slot);
      }

      els.petRoster.textContent = '';
      els.petRoster.appendChild(frag);

      // 同步当前选中自定义角色的快捷微调条
      const activeCustom = this._customPets.find((p) => p.id === activeId) || null;
      if (els.petCustomQuick) {
        els.petCustomQuick.classList.toggle('ghb-hidden', !activeCustom);
      }
      if (activeCustom) {
        if (els.petActivePixelated) {
          els.petActivePixelated.checked = Boolean(activeCustom.pixelated);
        }
        const isSprite = activeCustom.source === 'codex_sprite' && activeCustom.sprite;
        if (els.petActiveGridWrap) {
          els.petActiveGridWrap.classList.toggle('ghb-hidden', !isSprite);
        }
        if (isSprite && els.petActiveCols && els.petActiveRows) {
          if (this._shadow.activeElement !== els.petActiveCols) {
            els.petActiveCols.value = String(activeCustom.sprite.cols);
          }
          if (this._shadow.activeElement !== els.petActiveRows) {
            els.petActiveRows.value = String(activeCustom.sprite.rows);
          }
        }
      }

      this._syncPetImporterUI();
    }

    /**
     * 同步折叠式导入面板状态与预览
     */
    _syncPetImporterUI() {
      const els = this._els;
      if (!els.petImportPanel) return;

      els.petImportPanel.classList.toggle('ghb-hidden', !this._petImporterOpen);
      els.petImportToggle.textContent = this._petImporterOpen ? '收起导入面板' : '+ 导入新角色';
      if (!this._petImporterOpen) return;

      const isSprite = this._petImportTab === 'codex_sprite';
      els.petImportTabBtns.forEach((btn) => {
        btn.classList.toggle(
          'ghb-active',
          btn.getAttribute('data-ghb-pet-import-tab') === this._petImportTab
        );
      });
      els.petImportSpritePane.classList.toggle('ghb-hidden', !isSprite);
      els.petImportMediaPane.classList.toggle('ghb-hidden', isSprite);

      const d = this._petDraft;
      if (this._shadow.activeElement !== els.petImportName) {
        els.petImportName.value = d.name || '';
      }
      els.petImportPixelated.checked = Boolean(d.pixelated);

      // 精灵图预览同步
      if (d.sprite) {
        els.petSpritePreviewRow.classList.remove('ghb-hidden');
        if (d.spriteThumb) {
          els.petSpriteThumb.src = d.spriteThumb;
        }
        els.petSpriteThumb.classList.toggle('ghb-pixelated', Boolean(d.pixelated));
        els.petSpriteInfo.textContent = `${d.sprite.width}×${d.sprite.height} · ${d.spriteGridLabel || `${d.sprite.cols}×${d.sprite.rows}`}`;
        const activeRows = (d.sprite.rowFrameCounts || []).filter((n) => n > 0).length;
        els.petSpriteFrames.textContent = `有效动作行 ${activeRows}/${d.sprite.rows} · 已自动跳空帧`;
      } else {
        els.petSpritePreviewRow.classList.add('ghb-hidden');
      }
      if (this._shadow.activeElement !== els.petImportCols) {
        els.petImportCols.value = String(d.cols);
      }
      if (this._shadow.activeElement !== els.petImportRows) {
        els.petImportRows.value = String(d.rows);
      }

      // 本地 PNG/GIF 预览同步
      if (d.mediaMain) {
        els.petMediaPreviewRow.classList.remove('ghb-hidden');
        els.petMediaThumb.src = d.mediaMain.dataUrl;
        els.petMediaThumb.classList.toggle('ghb-pixelated', Boolean(d.pixelated));
        els.petMediaInfo.textContent = `${d.mediaMain.width}×${d.mediaMain.height} · ${Config.formatBytes(d.mediaMain.sizeBytes)}`;
        const extras = [];
        if (d.mediaThink) extras.push('思考图✓');
        if (d.mediaClick) extras.push('开心图✓');
        els.petMediaExtra.textContent = extras.length > 0 ? extras.join(' · ') : '静态图自动附带轻呼吸与点击 Q 弹';
      } else {
        els.petMediaPreviewRow.classList.add('ghb-hidden');
      }

      els.petMediaThinkBtn.classList.toggle('ghb-has-file', Boolean(d.mediaThink));
      els.petMediaThinkBtn.textContent = d.mediaThink ? '思考替换图 ✓ (重选)' : '+ 思考中替换图(可选)';
      els.petMediaClickBtn.classList.toggle('ghb-has-file', Boolean(d.mediaClick));
      els.petMediaClickBtn.textContent = d.mediaClick ? '点击开心图 ✓ (重选)' : '+ 点击开心图(可选)';

      const ready = isSprite ? Boolean(d.sprite) : Boolean(d.mediaMain);
      els.petImportSave.disabled = this._petImportBusy || !ready;
      els.petImportSave.textContent = this._petImportBusy ? '处理中…' : '保存并切换';
    }
  }

  GHB.PanelUI = PanelUI;
})(typeof globalThis !== 'undefined' ? globalThis : window);
