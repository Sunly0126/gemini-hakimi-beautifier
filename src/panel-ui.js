/**
 * Gemini Hakimi Beautifier - Shadow DOM 磨砂玻璃设置面板与星光猫爪悬浮球
 * 阶段 1/4：实现“护眼与背景”分区（支持纯纯色/渐变色与壁纸）、可拖拽悬浮球及后续阶段模块预留插槽。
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
   * 生成 Shadow DOM 内部隔离样式（全部使用 ghb- 前缀）
   */
  function buildStyles() {
    return `
      :host {
        all: initial;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
        color-scheme: dark;
      }

      *, *::before, *::after {
        box-sizing: border-box;
      }

      .ghb-root {
        position: fixed;
        inset: 0;
        pointer-events: none;
        font-size: 13px;
        line-height: 1.45;
        color: #f3f5f4;
        -webkit-font-smoothing: antialiased;
      }

      /* 星光猫爪悬浮球：默认靠右侧偏上避开发送按钮，支持自由拖拽 */
      .ghb-fab {
        position: fixed;
        width: ${FAB_SIZE}px;
        height: ${FAB_SIZE}px;
        border-radius: 50%;
        border: 1px solid rgba(255, 255, 255, 0.24);
        background: rgba(34, 44, 42, 0.66);
        backdrop-filter: blur(14px) saturate(140%);
        -webkit-backdrop-filter: blur(14px) saturate(140%);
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
        box-shadow: 0 8px 24px rgba(10, 16, 18, 0.26), inset 0 1px 0 rgba(255, 255, 255, 0.2);
        transition: opacity 0.2s ease, background-color 0.2s ease, box-shadow 0.2s ease, transform 0.18s ease;
        padding: 0;
        outline: none;
        z-index: 2;
      }

      .ghb-fab:hover,
      .ghb-fab:focus-visible,
      .ghb-fab.ghb-fab-open {
        opacity: 1;
        transform: scale(1.04);
        background: rgba(44, 62, 56, 0.86);
        box-shadow: 0 12px 28px rgba(10, 16, 18, 0.34), 0 0 0 3px rgba(164, 206, 182, 0.2);
      }

      .ghb-fab.ghb-fab-dragging {
        cursor: grabbing;
        opacity: 0.96;
        transform: scale(1.06);
        transition: none;
        box-shadow: 0 16px 34px rgba(10, 16, 18, 0.42), 0 0 0 3px rgba(245, 199, 107, 0.28);
      }

      .ghb-fab.ghb-fab-disabled {
        opacity: 0.48;
        color: #9ba5a2;
        background: rgba(32, 35, 42, 0.56);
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

      /* 磨砂玻璃设置抽屉 */
      .ghb-drawer {
        position: fixed;
        right: 16px;
        bottom: 18px;
        width: 368px;
        max-width: calc(100vw - 24px);
        max-height: min(700px, calc(100vh - 36px));
        border-radius: 18px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(24, 29, 34, 0.82);
        backdrop-filter: blur(22px) saturate(150%);
        -webkit-backdrop-filter: blur(22px) saturate(150%);
        box-shadow: 0 22px 54px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.14);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        pointer-events: none;
        opacity: 0;
        transform: translateY(14px) scale(0.97);
        transform-origin: bottom right;
        transition: opacity 0.22s ease, transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1);
        z-index: 3;
      }

      .ghb-drawer.ghb-open {
        pointer-events: auto;
        opacity: 1;
        transform: translateY(0) scale(1);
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

      /* 分模块导航 Tabs（预留阶段 2~4 扩展槽位） */
      .ghb-tabs {
        display: flex;
        gap: 6px;
        padding: 10px 16px 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.07);
      }

      .ghb-tab-btn {
        flex: 1;
        border: 1px solid rgba(255, 255, 255, 0.08);
        background: rgba(255, 255, 255, 0.04);
        color: rgba(235, 242, 239, 0.72);
        border-radius: 9px;
        padding: 6px 8px;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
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
     *   onReset: () => Promise<void>
     * }} options
     */
    constructor(options) {
      this._config = Config.normalizeConfig(options.initialConfig);
      this._onConfigChange = options.onConfigChange;
      this._onReset = options.onReset;

      this._host = null;
      this._shadow = null;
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
     * 挂载 Shadow DOM 宿主并渲染悬浮球与设置抽屉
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

      this._renderSkeleton();
      this._bindEvents();
      this._syncUI();
      this._applyFabPosition();

      global.removeEventListener('resize', this._boundResizeHandler);
      global.addEventListener('resize', this._boundResizeHandler, { passive: true });
    }

    /**
     * 构建基础骨架（只渲染一次，后续增量同步状态，避免拖动滑块时丢失焦点）
     */
    _renderSkeleton() {
      const styleEl = document.createElement('style');
      styleEl.textContent = buildStyles();

      const wrapper = document.createElement('div');
      wrapper.className = 'ghb-root';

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
            class="ghb-preset-btn"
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

      wrapper.innerHTML = `
        <!-- 磨砂玻璃设置抽屉 -->
        <aside class="ghb-drawer" id="ghb-drawer" role="dialog" aria-label="Gemini Hakimi Beautifier 设置面板" aria-hidden="true">
          <div class="ghb-header">
            <div class="ghb-brand">
              <div class="ghb-brand-icon">${PAW_STAR_SVG}</div>
              <div class="ghb-brand-text">
                <span class="ghb-title">Hakimi Beautifier</span>
                <span class="ghb-subtitle">纯前端视觉美化 · 阶段 2/4</span>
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
              </div>

              <!-- 背景三模式卡片 -->
              <div class="ghb-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">页面背景系统</div>
                    <div class="ghb-card-desc">支持原生、护眼纯色/渐变与本地压缩壁纸</div>
                  </div>
                </div>

                <div class="ghb-segmented" role="tablist" aria-label="背景模式">
                  <button type="button" class="ghb-seg-btn" data-ghb-bg-mode="native">原生</button>
                  <button type="button" class="ghb-seg-btn" data-ghb-bg-mode="solid">自定义纯色</button>
                  <button type="button" class="ghb-seg-btn" data-ghb-bg-mode="image">本地壁纸</button>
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

                <!-- 模式 C：本地壁纸 -->
                <div id="ghb-panel-image" style="display:flex;flex-direction:column;gap:11px;">
                  <div class="ghb-upload-box">
                    <div class="ghb-preview-wrap">
                      <img id="ghb-wallpaper-preview" class="ghb-preview-img ghb-hidden" alt="当前壁纸预览" />
                      <div id="ghb-wallpaper-empty" class="ghb-preview-empty">
                        尚未选择本地壁纸<br/>上传后自动经 Canvas 压缩为 WebP（≤1.5MB）
                      </div>
                    </div>

                    <div id="ghb-wallpaper-meta" class="ghb-meta-text ghb-hidden"></div>
                    <div id="ghb-upload-status" class="ghb-notice ghb-hidden"></div>

                    <input type="file" id="ghb-wallpaper-file" accept="image/*" class="ghb-hidden" />
                    <div class="ghb-btn-row">
                      <button type="button" class="ghb-btn ghb-btn-primary" id="ghb-upload-btn">上传本地壁纸</button>
                      <button type="button" class="ghb-btn ghb-btn-danger" id="ghb-clear-wallpaper-btn">一键清除</button>
                    </div>
                  </div>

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
              </div>

              <!-- 侧边栏外观卡片（同时适配收起态与展开态） -->
              <div class="ghb-card">
                <div class="ghb-card-head">
                  <div>
                    <div class="ghb-card-title">侧边栏外观</div>
                    <div class="ghb-card-desc">同时适配左侧收起图标条与展开导航抽屉</div>
                  </div>
                </div>

                <div class="ghb-segmented" role="tablist" aria-label="侧边栏外观模式">
                  <button type="button" class="ghb-seg-btn" data-ghb-sidebar-mode="glass">半透明毛玻璃</button>
                  <button type="button" class="ghb-seg-btn" data-ghb-sidebar-mode="custom">自定义颜色</button>
                  <button type="button" class="ghb-seg-btn" data-ghb-sidebar-mode="native">原生默认</button>
                </div>

                <div id="ghb-sidebar-native-tip" class="ghb-notice">
                  当前保持 Gemini 原生侧边栏底色与分隔样式。
                </div>

                <div id="ghb-sidebar-custom-panel" style="display:flex;flex-direction:column;gap:11px;">
                  <div class="ghb-field">
                    <span class="ghb-label">侧边栏护眼快捷色块</span>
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
                        placeholder="#E4EFE7"
                        spellcheck="false"
                        aria-label="侧边栏 Hex 颜色输入"
                      />
                    </div>
                  </div>
                </div>

                <div class="ghb-field" id="ghb-sidebar-opacity-wrap">
                  <div class="ghb-field-row">
                    <label class="ghb-label" for="ghb-sidebar-opacity">侧边栏不透明度</label>
                    <span class="ghb-value" id="ghb-sidebar-opacity-val">68%</span>
                  </div>
                  <input
                    class="ghb-range"
                    id="ghb-sidebar-opacity"
                    type="range"
                    min="${Config.LIMITS.sidebarOpacity.min}"
                    max="${Config.LIMITS.sidebarOpacity.max}"
                    step="1"
                  />
                </div>
              </div>
            </section>

            <!-- 分区 2：输入框美化（阶段 2） -->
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
                  蓝紫→薰衣草→星粉柔和环绕流动，聚焦打字时光效微增强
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

            <!-- 预留分区占位容器（阶段 3~4：小桌宠） -->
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

        <!-- 星光猫爪悬浮球（支持自由拖拽，点击展开设置抽屉） -->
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

      const q = (sel) => this._shadow.querySelector(sel);
      this._els = {
        fab: q('#ghb-fab'),
        drawer: q('#ghb-drawer'),
        body: q('#ghb-body'),
        closeBtn: q('#ghb-close-btn'),
        masterToggle: q('#ghb-master-toggle'),
        tabBtns: Array.from(this._shadow.querySelectorAll('[data-ghb-tab]')),
        bgSection: q('#ghb-section-background'),
        inputBoxSection: q('#ghb-section-inputBox'),
        placeholderSection: q('#ghb-section-placeholder'),
        eyeCareToggle: q('#ghb-eyecare-toggle'),
        eyeCareWarmthWrap: q('#ghb-eyecare-warmth-wrap'),
        eyeCareWarmth: q('#ghb-eyecare-warmth'),
        eyeCareWarmthVal: q('#ghb-eyecare-warmth-val'),
        bgModeBtns: Array.from(this._shadow.querySelectorAll('[data-ghb-bg-mode]')),
        panelNative: q('#ghb-panel-native'),
        panelSolid: q('#ghb-panel-solid'),
        panelImage: q('#ghb-panel-image'),
        solidTypeBtns: Array.from(this._shadow.querySelectorAll('[data-ghb-solid-type]')),
        solidPurePanel: q('#ghb-solid-pure-panel'),
        solidGradientPanel: q('#ghb-solid-gradient-panel'),
        presetBtns: Array.from(this._shadow.querySelectorAll('[data-ghb-preset]')),
        solidColor: q('#ghb-solid-color'),
        solidHex: q('#ghb-solid-hex'),
        gradPresetBtns: Array.from(this._shadow.querySelectorAll('[data-ghb-grad-id]')),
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
        overlayToneBtns: Array.from(this._shadow.querySelectorAll('[data-ghb-overlay-tone]')),
        bgOverlay: q('#ghb-bg-overlay'),
        bgOverlayVal: q('#ghb-bg-overlay-val'),
        contentTransparencyWrap: q('#ghb-content-transparency-wrap'),
        contentTransparency: q('#ghb-content-transparency'),
        contentTransparencyVal: q('#ghb-content-transparency-val'),
        sidebarModeBtns: Array.from(this._shadow.querySelectorAll('[data-ghb-sidebar-mode]')),
        sidebarNativeTip: q('#ghb-sidebar-native-tip'),
        sidebarCustomPanel: q('#ghb-sidebar-custom-panel'),
        sidebarPresetBtns: Array.from(this._shadow.querySelectorAll('[data-ghb-sidebar-preset]')),
        sidebarColor: q('#ghb-sidebar-color'),
        sidebarHex: q('#ghb-sidebar-hex'),
        sidebarOpacityWrap: q('#ghb-sidebar-opacity-wrap'),
        sidebarOpacity: q('#ghb-sidebar-opacity'),
        sidebarOpacityVal: q('#ghb-sidebar-opacity-val'),
        inputStyleBtns: Array.from(this._shadow.querySelectorAll('[data-ghb-input-style]')),
        inputStyleDesc: q('#ghb-input-style-desc'),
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
        saveStatus: q('#ghb-save-status'),
        resetFabBtn: q('#ghb-reset-fab-btn'),
        resetBtn: q('#ghb-reset-btn')
      };
    }

    /**
     * 绑定面板交互与悬浮球 Pointer 拖拽事件
     */
    _bindEvents() {
      const els = this._els;

      // 悬浮球 Pointer 拖拽（<= 5px 视为点击，> 5px 视为拖拽且不触发面板开关）
      this._bindFabDragEvents();

      // 键盘无障碍支持（Enter / Space 打开抽屉）
      els.fab.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          this.toggle();
        }
      });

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

      // 背景三模式切换
      els.bgModeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.getAttribute('data-ghb-bg-mode');
          this._commitUpdate((draft) => {
            draft.background.mode = mode;
          }, true);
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

      // 一键清除壁纸
      els.clearWallpaperBtn.addEventListener('click', () => {
        if (!this._config.background.imageDataUrl) return;
        this._setUploadMessage('ok', '已清除本地壁纸');
        this._commitUpdate((draft) => {
          draft.background.imageDataUrl = '';
          draft.background.imageMeta = { name: '', width: 0, height: 0, sizeBytes: 0 };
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

      // 侧边栏外观三模式切换（glass / custom / native）
      els.sidebarModeBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const mode = btn.getAttribute('data-ghb-sidebar-mode');
          this._commitUpdate((draft) => {
            draft.sidebar.mode = mode;
          }, true);
        });
      });

      // 侧边栏 4 套护眼快捷色块
      els.sidebarPresetBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const hex = btn.getAttribute('data-ghb-sidebar-preset');
          this._commitUpdate((draft) => {
            draft.sidebar.mode = 'custom';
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
          draft.sidebar.mode = 'custom';
          draft.sidebar.customColor = hex;
        }
      );

      // 侧边栏不透明度滑块（10% ~ 100%）
      els.sidebarOpacity.addEventListener('input', () => {
        const val = Number(els.sidebarOpacity.value);
        this._commitUpdate((draft) => {
          draft.sidebar.opacity = val;
        }, false);
      });

      // 输入框美化：4 种边框风格切换
      els.inputStyleBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const styleId = btn.getAttribute('data-ghb-input-style');
          this._commitUpdate((draft) => {
            draft.inputBox.style = styleId;
          }, true);
        });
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

        fab.style.left = `${Math.round(nextLeft)}px`;
        fab.style.top = `${Math.round(nextTop)}px`;
        fab.style.right = 'auto';
        fab.style.bottom = 'auto';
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

      fab.style.left = `${clampedLeft}px`;
      fab.style.top = `${clampedTop}px`;
      fab.style.right = 'auto';
      fab.style.bottom = 'auto';
    }

    /**
     * 处理本地壁纸上传与前端 Canvas WebP 压缩
     * @param {File} file
     */
    async _handleWallpaperUpload(file) {
      this._isCompressing = true;
      this._els.uploadBtn.disabled = true;
      this._els.uploadBtn.textContent = '压缩处理中…';
      this._setUploadMessage('', '正在通过 Canvas 压缩为 WebP（≤1.5MB）…');

      try {
        const compressed = await Storage.compressImageToWebP(file);
        this._commitUpdate((draft) => {
          draft.background.mode = 'image';
          draft.background.imageDataUrl = compressed.dataUrl;
          draft.background.imageMeta = {
            name: compressed.name,
            width: compressed.width,
            height: compressed.height,
            sizeBytes: compressed.sizeBytes
          };
        }, true);
        this._setUploadMessage(
          'ok',
          `壁纸已保存（WebP ${Config.formatBytes(compressed.sizeBytes)}）`
        );
      } catch (err) {
        const message = err && err.message ? err.message : '壁纸处理失败，请重试';
        this._setUploadMessage('error', message);
      } finally {
        this._isCompressing = false;
        this._els.uploadBtn.disabled = false;
        this._els.uploadBtn.textContent = this._config.background.imageDataUrl ? '更换本地壁纸' : '上传本地壁纸';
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
     * 将当前配置状态同步到所有控件
     */
    _syncUI() {
      if (!this._shadow) return;
      const els = this._els;
      const cfg = this._config;
      const bg = cfg.background;
      const eye = cfg.eyeCare;

      // 悬浮球状态
      els.fab.classList.toggle('ghb-fab-disabled', !cfg.enabled);
      els.fab.classList.toggle('ghb-eyecare-on', cfg.enabled && eye.enabled);
      els.fab.classList.toggle('ghb-fab-open', this._isOpen);
      els.fab.setAttribute('aria-expanded', String(this._isOpen));

      // 总开关与整体灰态
      els.masterToggle.checked = cfg.enabled;
      els.body.classList.toggle('ghb-muted', !cfg.enabled);

      // 护眼模块
      els.eyeCareToggle.checked = eye.enabled;
      els.eyeCareWarmth.value = String(eye.warmth);
      els.eyeCareWarmthVal.textContent = `${eye.warmth}%`;
      els.eyeCareWarmthWrap.classList.toggle('ghb-field-disabled', !eye.enabled);

      // 背景三模式
      els.bgModeBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-bg-mode') === bg.mode);
      });

      els.panelNative.classList.toggle('ghb-hidden', bg.mode !== 'native');
      els.panelSolid.classList.toggle('ghb-hidden', bg.mode !== 'solid');
      els.panelImage.classList.toggle('ghb-hidden', bg.mode !== 'image');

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

      // 本地壁纸预览与元信息
      const hasImage = Boolean(bg.imageDataUrl);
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
        els.wallpaperEmpty.classList.remove('ghb-hidden');
        els.wallpaperMeta.classList.add('ghb-hidden');
      }

      if (!this._isCompressing) {
        els.uploadBtn.textContent = hasImage ? '更换本地壁纸' : '上传本地壁纸';
      }
      els.clearWallpaperBtn.disabled = !hasImage || this._isCompressing;

      // 模糊度、遮罩与主内容区背景通透度（壁纸模式）
      els.bgBlur.value = String(bg.blurPx);
      els.bgBlurVal.textContent = `${bg.blurPx}px`;

      els.overlayToneBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-overlay-tone') === bg.overlayTone);
      });

      els.bgOverlay.value = String(bg.overlayOpacity);
      els.bgOverlayVal.textContent = `${bg.overlayOpacity}%`;

      els.contentTransparency.value = String(bg.contentTransparency);
      els.contentTransparencyVal.textContent = `${bg.contentTransparency}%`;

      // 侧边栏外观同步
      const sb = cfg.sidebar;
      els.sidebarModeBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-sidebar-mode') === sb.mode);
      });
      els.sidebarNativeTip.classList.toggle('ghb-hidden', sb.mode !== 'native');
      els.sidebarCustomPanel.classList.toggle('ghb-hidden', sb.mode !== 'custom');
      els.sidebarOpacityWrap.classList.toggle('ghb-hidden', sb.mode === 'native');

      els.sidebarPresetBtns.forEach((btn) => {
        const hex = btn.getAttribute('data-ghb-sidebar-preset');
        btn.classList.toggle('ghb-active', hex.toUpperCase() === sb.customColor.toUpperCase());
      });
      els.sidebarColor.value = sb.customColor;
      if (this._shadow.activeElement !== els.sidebarHex) {
        els.sidebarHex.value = sb.customColor;
        els.sidebarHex.classList.remove('ghb-invalid');
      }
      els.sidebarOpacity.value = String(sb.opacity);
      els.sidebarOpacityVal.textContent = `${sb.opacity}%`;

      // 输入框美化参数同步（阶段 2）
      const ib = cfg.inputBox;
      els.inputStyleBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-input-style') === ib.style);
      });
      const styleMeta = Config.INPUT_BOX_STYLES.find((item) => item.id === ib.style);
      if (els.inputStyleDesc && styleMeta) {
        els.inputStyleDesc.textContent = styleMeta.desc;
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
     * 同步模块分区标签页显示（阶段 1 护眼与背景 + 阶段 2 输入框美化 + 阶段 3/4 预留入口）
     */
    _syncTabs() {
      const els = this._els;
      els.tabBtns.forEach((btn) => {
        btn.classList.toggle('ghb-active', btn.getAttribute('data-ghb-tab') === this._activeSection);
      });

      els.bgSection.classList.toggle('ghb-hidden', this._activeSection !== 'background');
      els.inputBoxSection.classList.toggle('ghb-hidden', this._activeSection !== 'inputBox');

      if (this._activeSection === 'background' || this._activeSection === 'inputBox') {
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
      this._isOpen = true;
      this._els.drawer.classList.add('ghb-open');
      this._els.drawer.setAttribute('aria-hidden', 'false');
      this._els.fab.classList.add('ghb-fab-open');
      this._els.fab.setAttribute('aria-expanded', 'true');
    }

    close() {
      if (!this._shadow) return;
      this._isOpen = false;
      this._els.drawer.classList.remove('ghb-open');
      this._els.drawer.setAttribute('aria-hidden', 'true');
      this._els.fab.classList.remove('ghb-fab-open');
      this._els.fab.setAttribute('aria-expanded', 'false');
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
  }

  GHB.PanelUI = PanelUI;
})(typeof globalThis !== 'undefined' ? globalThis : window);
