# Gemini Hakimi Beautifier

> 专为 **Gemini 网页版 (`gemini.google.com`)** 打造的纯本地视觉增强与护眼美化浏览器扩展（Manifest V3）。  
> 集护眼暖光、四模式背景与高对比侧边栏、代码块护眼高亮、输入框四层氛围特效、多源桌宠引擎与长对话导航目录于一体。

![Version](https://img.shields.io/badge/version-1.1.0-blue)
![Manifest](https://img.shields.io/badge/Manifest-V3-green)
![License](https://img.shields.io/badge/license-MIT-orange)
![Privacy](https://img.shields.io/badge/privacy-100%25%20Local-brightgreen)

---

## 核心特性

- **护眼暖光与 4 种背景模式**
  - 内置可调色温/强度的低蓝光护眼暖光层（纯 alpha 叠加并区分明暗主题强度），长时间阅读与对话更舒适。
  - 支持 **原生 / 纯色 / 柔光壁纸 / 高清浮卡** 4 种背景模式，自由切换沉浸感与清晰度，支持导入本地自定义壁纸。
- **纯色高对比侧边栏与窄屏顶栏**
  - 为左侧历史对话栏与窄屏模式下的顶部工具栏提供独立高对比纯色配色，解决开启壁纸或暖光后文字发灰、对比度不足的问题。
- **代码块护眼高亮**
  - 柔化代码块底色与语法对比度，优化长代码段在护眼模式及自定义背景下的可读性。
- **输入框四层美学 6 套氛围特效**
  - 内置 6 套精选氛围特效主题与冰霜/流光边框风格，提供四层美学光效与交互反馈，兼顾美观与输入区聚焦感。
- **多源桌宠引擎（WebM / 精灵图 / PNG·GIF）**
  - **A/B 双缓冲透明 WebM 引擎**：支持 VP9-Alpha 透明视频动作无缝切换、高频动作内存热缓存、倍速调节与 AI 思考/回复状态实时联动，附带轻萌交互音效。
  - **`codexpet.top` 精灵图渲染器**：兼容 `awesome-codex-pet` / `codexpet.top` 精灵图标准，可在面板中直接导入社区角色。
  - **本地 PNG / GIF 支持**：未放置 `.webm` 素材时自动优雅回退至内置静态立绘，也支持导入自定义本地 PNG / GIF 形象。
- **右侧可自定义命名的长对话导航目录**
  - 自动提取当前长对话中的每轮提问生成右侧悬浮目录，支持两段校准平滑跳转定位、任意节点自定义重命名与快速检索。

---

## 默认配置与使用范围

- **毛玻璃模糊度默认策略**
  - **卡片毛玻璃模糊度**：默认值已调整为 **`0px`**（默认关闭以保障长对话滚动流畅度）；手动调高至 `> 0px` 时，**仅对底部最新 2 轮卡片生效**，上方历史卡片始终保持纯净半透明底色与 `1px` 细边。
  - **输入框毛玻璃模糊度**：默认 **`10px`**，独立作用于单实例输入框，不受卡片毛玻璃开关影响。
- **作用范围与静默退让**
  - 美化效果**仅作用于 Gemini 对话聊天页**（首页 `/`、`/app`、历史对话 `/app/<id>`、Gem 对话 `/gem/<id>` 与分享页 `/share/<id>`）。
  - 访问**图片/风格画廊、Gems 管理、我的内容、记忆、扩展、设置**等非聊天专页时，自动静默退让为 Gemini 原生外观，零样式侵入与多余渲染。

---

## 性能与稳定性亮点

- **`document_start` 首屏抢先注入**：在浏览器首帧绘制前同步读取 `localStorage` 轻量视觉快照（`ghb_early_boot_v1`），提前挂载主题类名、CSS 变量与固定层，消除冷启动原生白底/黑底闪烁。
- **切对话 / 新开对话零掉皮肤**：本地壁纸采用内存 `Blob URL` 缓存极速复用；若页面环境 CSP 拦截 `blob:` 或解码失败，自动无缝回退至内存 DataURL 渲染，确保切换对话不闪白、不丢壁纸。
- **长对话 `content-visibility: auto` 离屏虚拟化**：历史对话轮次容器自动跳过视口外布局与绘制开销，搭配卡片轻量 `contain: layout style`（保留代码块顶栏吸顶）。
- **护眼层去 `mix-blend-mode`**：改用纯 alpha 暖色叠加层并自动区分明暗主题强度，降低整屏合成负载且避免深色界面发灰浑浊。
- **移除定时器轮询与打字期边框重绘**：`MutationObserver` 过滤扩展自身节点、编辑器内部与流式正文，打字事件与几何测量完全解耦，零高频 `getBoundingClientRect()` 轮询，仅由 `ResizeObserver` 与布局过渡驱动同步。
- **目录大跨度跳转两段校准与零抖动增量更新**：适配 `content-visibility: auto` 离屏轮次展开后的真实高度变化，二次校准确保落点精准；导轨圆点、列表与高亮状态均采用差量/增量更新，避免整表重绘闪烁。
- **桌宠与特效离屏缓存闭环回收**：卸载氛围特效舞台时主动释放离屏 Canvas 柔光贴图缓存；桌宠在切后台、关闭或切换动作时及时暂停视频、清理槽位监听与定时器，并按需回收 Blob 资源。

---

## 效果预览

### 高清浮卡对话与首页居中态
<p align="center">
  <img src="docs/screenshots/hero-chat.png" width="49%" alt="高清浮卡对话与 Gemini 娘庆祝动作" />
  <img src="docs/screenshots/hero-home.png" width="49%" alt="首页居中态与浅夜星雾输入框" />
</p>

### 背景设置、6 套氛围特效与多源换宠面板
<p align="center">
  <img src="docs/screenshots/panel-bizhi.png" width="32%" alt="护眼与背景设置面板" />
  <img src="docs/screenshots/panel-fx.png" width="32%" alt="输入框四层美学氛围特效面板" />
  <img src="docs/screenshots/panel-pets.png" width="32%" alt="我的宠物栏与多源切换面板" />
</p>

---

## 安装教程（Chrome / Edge）

本扩展为纯静态原生 JavaScript 项目，**无需安装 Node.js 或执行构建命令**，下载源码后即可直接加载：

1. **获取代码**
   - 前往 [Releases](../../releases/latest) 下载最新版本安装包（如 `v1.1.0`），或使用 Git 克隆本仓库 / 点击页面右上角 `Code -> Download ZIP` 并解压到本地目录（例如 `E:\gemini-hakimi-beautifier`）。
   - **已有旧版本升级**：解压新版本覆盖原文件夹后，在扩展管理页点击刷新图标即可保留原有配置平滑升级。
2. **打开浏览器扩展管理页**
   - **Chrome**：地址栏访问 `chrome://extensions/`
   - **Edge**：地址栏访问 `edge://extensions/`
3. **开启开发者模式**
   - 打开页面右上角（或左侧边栏）的 **「开发者模式」** 开关。
4. **加载已解压的扩展程序**
   - 点击 **「加载已解压的扩展程序」**，选择本项目根目录（包含 `manifest.json` 的文件夹）。
5. **开始使用**
   - 打开或刷新 [https://gemini.google.com/](https://gemini.google.com/)，即可在页面中看到右下角控制入口与各项增强功能。

---

## 可选素材安装指引

为保持 Git 仓库轻量并遵守第三方社区素材许可协议，本仓库**不包含**体积较大的 `.webm` 透明视频动画及社区同人精灵图（开箱即自带轻量默认静态立绘 `assets/pet/sprites/idle.png` 与轻萌音效 `assets/pet/sounds/*.wav`）。你可以按需自行安装以下素材：

### 方案 A：安装默认 Gemini 娘 `.webm` 透明动画（来自 `antigravity-gemini-pet`）

本扩展内置的 WebM 引擎对应 18 个动作文件，需放置在 **`assets/pet/webm/`** 目录下。

#### 方式 1：PowerShell 一键拉取脚本（推荐）

在项目根目录打开 PowerShell，运行以下命令自动从 [Chenxuan-Xie/antigravity-gemini-pet](https://github.com/Chenxuan-Xie/antigravity-gemini-pet) 拉取所需的 `.webm` 动画并清理临时目录：

```powershell
# 在项目根目录运行（需要已安装 git）
$targetDir = Join-Path (Get-Location) "assets\pet\webm"
$tmpDir = Join-Path (Get-Location) "_tmp_gemini_pet"
$actions = @(
  "click_happy.webm", "click_shy.webm", "click_tickle.webm", "click_tsundere.webm", "click_wave.webm",
  "drag.webm", "eat_token.webm", "idle.webm", "move_crab.webm", "move_run.webm", "move_step.webm",
  "turn.webm", "work_error.webm", "work_result.webm", "work_success.webm", "work_think.webm",
  "work_tool.webm", "work_wait.webm"
)

New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
git clone --depth 1 https://github.com/Chenxuan-Xie/antigravity-gemini-pet.git $tmpDir

foreach ($file in $actions) {
  $found = Get-ChildItem -Path $tmpDir -Recurse -Filter $file -File | Select-Object -First 1
  if ($found) { Copy-Item -Path $found.FullName -Destination (Join-Path $targetDir $file) -Force }
}

Remove-Item -Recurse -Force $tmpDir
Write-Host "完成！已导入 $((Get-ChildItem $targetDir -Filter '*.webm').Count) 个 WebM 动画文件。" -ForegroundColor Green
```

#### 方式 2：手动放置

1. 前往 [Chenxuan-Xie/antigravity-gemini-pet](https://github.com/Chenxuan-Xie/antigravity-gemini-pet) 下载仓库压缩包。
2. 将上述 18 个 `.webm` 文件复制到本项目的 `assets/pet/webm/` 目录中。
3. 在扩展管理页点击刷新扩展，并刷新 Gemini 页面即可生效。

---

### 方案 B：导入 `codexpet.top` 社区精灵图角色

如果你想使用其他二次元/像素风桌宠角色：

1. 前往 [codexpet.top](https://codexpet.top/)（开源仓库：[legeling/awesome-codex-pet](https://github.com/legeling/awesome-codex-pet)）挑选并下载喜欢的角色精灵图（Sprite Sheet）文件或角色包。
2. 打开 Gemini 网页版并唤出本扩展的设置面板，切换到 **桌宠** 设置页。
3. 点击 **「`+ 导入新角色`」**，选择刚下载的精灵图文件（或本地 PNG / GIF），按提示确认行列/帧参数并保存。
4. 导入的角色将保存在本地浏览器存储中，随时可一键切换。

---

## 隐私与权限说明

- **最小权限原则**：本扩展在 `manifest.json` 中**仅申请 `storage` 权限**，仅用于持久化保存你的外观主题、面板配置、自定义角色及本地对话目录命名。
- **100% 纯本地运行**：所有渲染、样式注入、动效播放与目录提取均在你的浏览器本地完成，**无任何后端服务器**。
- **零数据收集与零请求拦截**：
  - 不拦截、不劫持、不篡改任何 Google 私有网络请求；
  - 不读取、不收集、不上传任何聊天记录、账号信息或浏览历史；
  - 全部源码未混淆、未压缩，欢迎随时审查。

---

## 开源致谢与版权声明

- **本项目许可**：**MIT 许可仅适用于本项目源码**（详见 [LICENSE](LICENSE)）。
- **鸣谢项目**：
  - [Chenxuan-Xie/antigravity-gemini-pet](https://github.com/Chenxuan-Xie/antigravity-gemini-pet)（MIT License）：提供了优秀的 Gemini 娘透明 WebM 动作状态设计灵感与兼容动画素材标准。
  - [legeling/awesome-codex-pet](https://github.com/legeling/awesome-codex-pet) / [codexpet.top](https://codexpet.top/)（代码采用 MIT License，社区创作素材遵循 CC BY-NC 4.0 协议）：提供了开放的精灵图桌宠生态与标准规范。
- **素材与截图版权声明**：**本仓库不分发演示背景图及第三方同人精灵图原文件**，也不打包分发大容量 WebM 视频包；演示截图中的背景图与第三方角色仅作本地导入功能演示。用户通过指引自行获取或导入的第三方素材，请遵守原作者及对应社区的开源/创作共享许可协议（如 CC BY-NC 4.0 非商业用途要求）。
