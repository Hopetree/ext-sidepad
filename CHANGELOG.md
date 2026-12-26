# 更新日志

本文件格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)（以 `manifest.json` 的 `version` 为准）。

## [Unreleased]

## [1.3.0] - 2026-12-26

### 变更

- 定时同步间隔改为手动输入分钟数（`0.5–60`，支持小数，后缀提示「分钟」），不再使用下拉选择；保存前与后台均校验范围，浏览器最小周期限制（Chrome/Edge 120+ 为 0.5 分钟，旧内核 1 分钟）保持不变。
- 新增纯函数 `parseIntervalInput` 及对应单元测试；静态校验确保设置页使用手动输入框而不是下拉控件。

## [1.2.0] - 2026-12-26

### 变更

- 统一用户界面与浏览器展示名称为 **SidePad**（侧边栏文档编辑工具）：新增 `manifest.short_name = "SidePad"`，更新 `description`、`action.default_title`、快捷键命令描述、右键菜单标题、侧边栏页面标题与品牌、设置页标题/副标题/快捷键说明/关于文案以及空状态引导文案。
- 项目与插件技术标识保持 `ext-sidepad` 不变（目录名、`manifest.name`、构建目录 `dist/ext-sidepad/`、发布包 `ext-sidepad-<version>.zip`、备份标识与存储键）；`npm run validate` 新增 SidePad 展示名称约束。

## [1.1.0] - 2026-12-26

### 变更

- 界面优化：新增共享可访问自定义下拉组件 `js/dropdown.js`，统一替换分类选择与同步间隔的原生下拉（支持鼠标、键盘方向键/Enter/Escape/首字匹配、ARIA 状态，浅色/深色主题一致）。
- 各控件显示效果排查与修复：新建/返回/置顶/删除/恢复/搜索清除/关闭等按钮统一改用内联 SVG 图标；Token 输入增加显示/隐藏切换；`server-wins` 确认框改用自定义复选框；补充按钮禁用态、输入框悬停/聚焦态、统一细滚动条与对话框动效；修复 Toast 提示在窄侧边栏换行以及分类较多时「管理分类」按钮被挤出的问题；零计数分类不再显示「0」。
- 构建与版本约定：每次改动递增 `manifest.json` 版本；新增 `npm run build`，每次构建/打包在 `dist/ext-sidepad/` 生成以项目名命名、不带版本号的解压扩展目录作为插件源；`npm run package` 同时生成 `dist/ext-sidepad-<version>.zip` 并清理旧版本 zip。

## [1.0.0] - 2026-12-26

### 新增

- 浏览器侧边栏 Markdown 文本文档资料库：自动保存、等宽编辑、编辑/预览切换、「复制全文」。
- Markdown 预览：标题、列表、引用、表格、行内代码、链接、任务列表等；DOMPurify 清洗与远程图片占位。
- 代码块处理：JSON / YAML / XML / TOML 校验并格式化缩进、语法高亮与复制格式化内容；解析失败给出明确提示并回退原文；其它语言基础高亮；未标注语言原样显示。
- 分类管理：创建、重命名、删除分类；文档归入单个分类；按分类筛选与未分类视图。
- 文档列表：置顶、搜索标题/正文/分类名、更新时间、分类与冲突副本标记。
- 回收站（软删除）：删除标记 `deleted`/`deletedAt`，支持恢复、彻底删除与清空回收站。
- 网页选中文本右键保存为文档；`Alt+Shift+S` 快捷键唤起侧边栏；工具栏图标打开/收起侧边栏。
- JSON 备份导出/导入（按 `updatedAt` 合并、包含软删除记录、不含 Token）。
- 可选 DataRoost 同步：Service Worker 独占 SDK 状态，`doc` 集合同步文档与分类，`chrome.alarms` 周期/启动/业务变更防抖/手动同步，首次接入 `merge` / `server-wins`（二次确认），冲突副本，离线 outbox，Token 吊销/轮换后的重新配置提示与缓存清理。
- 设置页：连接配置、状态摘要、待初始化策略选择、失败重试、冲突提示、备份、快捷键说明、host 权限提示。
- 开源配套：MIT 许可证、第三方声明、贡献/安全/行为准则文档、Node 内置测试与静态校验脚本、GitHub Actions 校验/打包/Release 流水线。
