# Safari Paper Reader

[English](README.md) | **简体中文**

[![Obsidian 社区插件](https://img.shields.io/badge/Obsidian-官方社区插件-7C3AED?logo=obsidian&logoColor=white)](https://community.obsidian.md/plugins/safari-paper-reader)
[![最新版本](https://img.shields.io/github/v/release/jqlong17/obsidian-safari-paper-reader?color=0066CC)](https://github.com/jqlong17/obsidian-safari-paper-reader/releases/latest)
[![开源协议: MIT](https://img.shields.io/badge/License-MIT-22C55E)](LICENSE)
[![Ko-fi 赞助](https://img.shields.io/badge/Ko--fi-请作者喝杯咖啡-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/pobbot)

将 Obsidian Markdown 笔记变成 **macOS Safari 阅读器风格的悬浮白纸**：哑光桌板 + 独立直角纸张分页（**100% 保留原生实时编辑**）、双排连续阅读与原位编辑、悬停边缘直接拖拽调宽、内置零原文污染的表格列宽拖拽、结构化目录树代码卡片、白纸/暖纸/深色三套纸面主题、可选悬浮目录卡片，以及 1x / 2x / 3x Retina 高清长图一键导出。

![Safari Paper Reader — 悬浮白纸分页、边缘拖拽调宽与结构化树形代码卡片](https://raw.githubusercontent.com/jqlong17/obsidian-safari-paper-reader/main/docs/assets/hero-single-paper.png)

**为什么做成「独立插件」而不是「主题」？**
- **不绑定主题，随时一键开关**：直接叠加在 Obsidian 默认主题或其他社区主题之上，不用放弃你原来的主题配置。
- **分页也能 100% 原生实时编辑**：基于 CodeMirror 6 确定性排版引擎实现单列独立分页，原生光标、中文输入法（IME）、选区、撤销、粘贴零干扰，滚动全程零闪烁。
- **零 Markdown 原文污染**：纸张宽度、拖拽调整后的表格列宽全部静默保存在插件 `data.json` 中，绝不往你的 `.md` 笔记里塞任何自定义标记或 HTML。

## 效果展示

### 双排连续垂直阅读 & 原位直编
左右两页独立纸张并排摊开、保持原生上下连续滚动，自动适配笔记本到 4K 外接大屏的纸张高度；支持孤立标题保护、长表格跨页自动重复表头、点击正文/表格单元格直接原位编辑（`Tab` / `Shift+Tab` 跨页跳格）与对称外边缘拖拽调宽（`800px–2200px`）。

![双排连续垂直阅读模式](https://raw.githubusercontent.com/jqlong17/obsidian-safari-paper-reader/main/docs/assets/two-page-continuous.png)

### 暖纸（Sepia）、深色模式与结构化树形代码卡片
内置 Safari 纯白、护眼暖纸与深色三套纸张质感。自动识别目录与架构树代码块（`├──` / `└──`），非破坏式渲染为带连续 `1px` 圆角引导线与中英对齐注释的出版级卡片，并保留悬停 `Raw`/`Edit` 与一键 `Copy`，实时预览、阅读视图、双排视图与 PNG 导出四端一致。

![暖纸与深色模式及结构化树形代码块](https://raw.githubusercontent.com/jqlong17/obsidian-safari-paper-reader/main/docs/assets/themes-and-tree-card.png)

### 容器自适应宽表、原生列宽拖拽 & 2x/3x 高清长图导出
自动根据内容视觉宽度保护短数值/标签列不被劈断，多列宽表提供极细 macOS 横向滚动条；**内置原生列分隔线拖拽调宽**（双击分隔线一键重置，零 Markdown 污染），并支持直接导出带桌板阴影的 1x / 2x Retina / 3x 整篇高清长图。

![自适应多列表格与 2x Retina PNG 长图导出](https://raw.githubusercontent.com/jqlong17/obsidian-safari-paper-reader/main/docs/assets/table-and-png-export.png)

## 核心功能

- **还原 macOS Safari 阅读器悬浮白纸**：哑光桌板背景、利落 `0px` 直角独立纸张、柔和多层阴影，提供纯白 / 暖纸（Sepia）/ 深色三种纸面，同时覆盖**实时预览**与**阅读视图**。
- **单列分页 ↔ 无限高度一键切换**：默认以独立单列纸张分页展示并带优雅页码；点击笔记标题栏双栏按钮左侧的 `[📄 / 📜]` 图标，可随时在「按页分割」与「无限高度」间切换。
- **双排连续阅读与原位直编**：点击标题栏双栏图标（`columns-2`）即可进入双排连续纸张模式；支持点击任意段落/标题/列表无框原位编辑（失焦或 `Cmd/Ctrl+Enter` 自动保存、`Esc` 取消）、表格单元格级编辑、原位点击标题重命名及复选框直接勾选。
- **外边缘 1:1 对称拖拽调宽**：鼠标悬停在白纸左/右外边缘即出现苹果蓝细线，拖拽实时调宽（单页 `560px–1800px`，双排 `800px–2200px`），**双击边缘一键重置默认宽度**。
- **结构化目录树代码卡片**：自动将无语言 / `text` / `tree` 的 `├──` / `└──` 树形代码块美化为出版级卡片，保留原始源码可随时切回 `Raw` 或编辑，设置里可自由开关。
- **自适应表格 + 内置原生列宽拖拽**：清晰竖向分割线、按容器宽度自动切换密度；鼠标悬停任意列分隔线即可拖拽调整单列宽度（`48px–960px`），双击分隔线恢复自动列宽，随笔记重命名/删除自动同步清理，在实时预览 / 阅读视图 / 双排（含跨页表）/ PNG 导出四端统一生效。
- **智能隐藏重复文件名标题**：当前笔记已有 `# 一级标题` 时自动隐藏顶部重复的文件名 `.inline-title`，无一级标题时自动保留。
- **1:1 高清长图导出（`Export to PNG...`）**：在笔记右上角 `···` 菜单（紧挨「导出为 PDF」下方）及命令面板提供导出入口；离屏完整渲染整篇笔记（不被虚拟滚动截断），自动内联本地图片，支持 `1x / 2x / 3x` 分辨率及自由开关外圈哑光桌板与纸张阴影。
- **可选悬浮目录卡片**：默认关闭（不与 Obsidian 原生右侧大纲重复）；开启后与白纸顶部齐平对齐，支持视口实时滚动高亮（Scroll Spy）。

## 常用命令（Command Palette）

| 命令 | 说明 |
| --- | --- |
| `Toggle paper reader mode` | 一键开启或关闭 Safari Paper Reader |
| `Toggle single-column paginated / infinite view` | 在单列按页分割与无限高度之间切换 |
| `Toggle two-page continuous view` | 开启或退出双排连续可编辑阅读视图 |
| `Export current note to PNG` | 将当前笔记导出为高清 PNG 长图 |
| `Toggle outline popover` | 开关可选的悬浮目录卡片 |
| `Reset paper width` | 重置纸张宽度（单页 `1040 px` / 双排 `1480 px`） |

## 安装方式

### 方式一：Obsidian 官方社区插件市场（推荐）
1. 打开 Obsidian **设置 → 第三方插件 → 浏览**（或直接访问 [官方社区插件页](https://community.obsidian.md/plugins/safari-paper-reader)）。
2. 搜索 **`Safari Paper Reader`**。
3. 点击 **安装** 并 **启用** 即可，开箱即用。

### 方式二：手动安装
1. 前往最新 [GitHub Release](https://github.com/jqlong17/obsidian-safari-paper-reader/releases/latest) 下载 `main.js`、`manifest.json` 和 `styles.css`。
2. 放入 `<你的知识库>/.obsidian/plugins/safari-paper-reader/` 目录。
3. 重载 Obsidian，在 **设置 → 第三方插件** 中启用 `Safari Paper Reader`。

## 本地开发

```bash
npm install
npm run lint
npm test
npm run build
```

> 提示：开发时如需在 `npm run dev` 或 `npm run build` 后自动将产物同步到本地知识库，可在仓库根目录新建（已被 `.gitignore` 忽略的）`.env.local` 文件并写入：`OBSIDIAN_PLUGIN_DIR="/你的知识库路径/.obsidian/plugins/safari-paper-reader"`。

## 支持项目

如果 **Safari Paper Reader** 让你的 Obsidian 阅读与写作体验更安静顺手，欢迎给仓库点个 **Star**，也可以在 Ko-fi 请我喝杯咖啡：

[![在 Ko-fi 支持作者](https://img.shields.io/badge/Ko--fi-请作者喝杯咖啡-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/pobbot)

## 开源协议

MIT © Ruska R
