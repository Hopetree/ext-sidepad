# 更新日志

本文件格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)（以 `manifest.json` 的 `version` 为准）。

## [Unreleased]

## [1.12.2] - 2026-12-30

### 调整

- 设置页改为四个标签页（Tab）：
  - 「同步」：DataRoost 配置表单、首次接入/失败/冲突面板与同步状态（原 DataRoost 同步卡片）；
  - 「数据备份」：导出/导入 JSON 备份；
  - 「快捷键」：快捷键与入口说明；
  - 「关于」：关于与隐私。
  - 所有卡片及内部原有元素 ID/事件绑定保持不变并常驻 DOM，仅通过 `hidden` 切换面板可见性：后台状态更新、表单保留、权限申请、备份导入导出、初始化/冲突弹窗与快捷键读取均不受影响。
  - 新增 `tablist` / `tab` / `tabpanel` ARIA 语义、`←` / `→` / `Home` / `End` 键盘切换、URL hash 记录当前标签（如 `#backup`）；「同步」标签显示同步状态圆点；「先导出本地备份」成功后自动切到「数据备份」展示导出结果。
  - 标签栏粘性置顶并适配窄屏；更新 README 设置说明、静态校验与版本号至 `1.12.2`。

## [1.12.1] - 2026-12-28

### 修复

- 重绘应用图标，解决旧 PNG 硬边缘锯齿明显、缩小/放大后发虚的问题：
  - 新增 128px 矢量母版 `icons/icon.svg`；`scripts/render-icons.mjs`（`npm run icons`，可用 `CHROME_PATH` 指定本地 Chromium）按 16 / 32 / 48 / 128 每个尺寸独立直接栅格化，不再用同一张图缩放；16px 采用像素对齐的 3 行/3 点光学简化版，32/48/128 使用对齐像素网格的圆角几何。
  - 新 PNG 为 8-bit RGBA、带平滑抗锯齿透明边缘，沿用 `#0d6e64` / `#99f6e4` / `#ffffff` 配色；`sidepanel.html`、`options.html`、`manifest.json` 继续引用对应尺寸文件。
  - `scripts/validate.mjs` 增加图标 PNG 尺寸/色彩模式、矢量母版与重建脚本校验；README 补充图标来源与重建命令，并刷新 README 界面截图以显示新图标；版本号升至 `1.12.1`。

## [1.12.0] - 2026-12-27

### 新增

- 「管理分类」对话框支持拖动分类调整顺序：
  - 每个分类行新增拖动手柄并支持拖放排序；拖动时显示插入位置指示线（`drop-before` / `drop-after`），松开后立即保存并刷新分类栏、分类筛选与编辑器分类下拉。
  - 分类记录新增可选 `order` 字段（非负整数）：`cleanCategoryOrder` 校验/归一化，`createCategory` / `normalizeStoredRecord` / `updateRecord` / JSON 备份导出导入均保留；`visibleCategories` 按 `order` 升序排序，缺少 `order` 的旧分类按原名称排序并排在已排序分类之后，新建分类默认追加在已排序分类后。
  - 新增后台消息 `library:reorder-categories`（`reorderCategoriesInternal`）：校验提交的分类列表与当前活跃分类完全一致，按新顺序写入 `order`（`0..n-1`），更新本地资料库、镜像到 SDK 本地 outbox 并标记待同步（不直接触发联网同步）。
- 更新 README 分类管理、备份字段、数据模型与验证清单；`scripts/validate.mjs` 增加分类排序与拖拽检查；`tests/records.test.js` / `tests/query.test.js` 增加 `order` 校验与排序测试。版本号升至 `1.12.0`。

## [1.11.3] - 2026-12-27

### 文档

- README 新增「界面截图」区域，加入 `docs/screenshots/sidepanel-edit.png`（编辑模式：行号、自动换行、复制）与 `docs/screenshots/sidepanel-preview.png`（预览模式：Markdown 渲染、JSON 代码块格式化）示例截图。
- `scripts/validate.mjs` 增加 README 截图引用与图片文件存在性检查；同步更新 README 发布示例与 `SECURITY.md` 版本号至 `1.11.3`。

## [1.11.2] - 2026-12-27

### 调整

- 编辑区操作栏重排：将「自动换行」「显示行号」从元信息行移到「编辑 / 预览」同一行右侧、「复制」按钮左边；「复制全文」按钮文案缩短为「复制」（仍复制完整 Markdown 原文，复制成功/失败反馈后恢复为「复制」）。
- 略微收窄左侧「编辑 / 预览」分段按钮宽度与右侧控件间距；`mode-row` 保持不换行，并在 `≤320px`、`≤280px` 增加紧凑字号/内边距与编辑区左右内边距调整，保证最小侧栏宽度下整行仍单行显示。
- 更新 README 操作栏说明与发布示例，`scripts/validate.mjs` 增加操作栏顺序、按钮文案与不换行校验；版本号升至 `1.11.2`。

## [1.11.1] - 2026-12-27

### 新增

- 编辑区新增「显示行号」配置项（默认开启）：
  - 配置为开启（默认）时仅在编辑状态显示行号，预览模式不显示；关闭后编辑状态也不显示。
  - 行号按逻辑行编号，随正文行数、自动换行折行高度与竖向滚动实时对齐，并在侧栏宽度变化时重算；`lib/editor.js` 新增纯函数 `splitEditorLines()`。
  - 偏好与「自动换行」一起保存在本机 `chrome.storage.local` 的 `sidepad:editor-prefs`（`lineNumbers` 字段，默认 `true`），不参与 DataRoost 同步；无该字段的旧配置默认显示行号。
- 更新 README 功能/使用说明与编辑器偏好存储说明；静态校验增加「显示行号」勾选框与行号 DOM 检查；`tests/editor.test.js` 增加行拆分测试。版本号升至 `1.11.1`。

## [1.11.0] - 2026-12-27

### 变更

- `doc` 集合资源 ID 统一为 `<类型前缀>-<唯一后缀>`（`document-…` / `category-…`）：
  - `lib/records.js` 新增 `RESOURCE_ID_PREFIXES`、`resourcePrefixForType`、`resourceTypeFromId`（只解析第一个 `-` 之前的前缀）、`isResourceIdForType`、`migrateLegacyResourceId` 与 `createResourceId`；新建文档/分类生成「十六进制毫秒时间戳 + `crypto.randomUUID()` 随机段」后缀，同一类型内唯一并避免已有 ID。
  - 显式 ID 必须匹配 `kind` 前缀；拒绝无前缀随机串、纯自增序号与裸 UUID；前缀只用于 ID 开头位置；SDK 冲突副本保留原记录前缀，仅在第一个 `-` 之后追加 `~conflict~…` 后缀。
  - 本地资料库、JSON 备份导入/导出与 DataRoost 拉取记录中的历史无前缀 ID / UUID 按 `<kind>-<oldId>`（超长时用 `<kind>-h<hash>`）确定性迁移，并同步迁移 `categoryId` / `conflictOf`；重复读取、渲染与同步重试保持同一 ID。
  - `background.js` 创建记录时传入已有记录集合，拉取 SDK 记录与墓碑时迁移历史 ID。
- 更新 README「资源 ID 前缀约定」（类型 → 前缀对照表）、备份示例与 CONTRIBUTING；`scripts/validate.mjs` 增加前缀约定静态检查；新增并更新 `tests/records.test.js` / `tests/query.test.js`。版本号升至 `1.11.0`。

## [1.10.0] - 2026-12-27

### 变更

- 支持任意 DataRoost 地址（无需修改 manifest 或重载扩展）：
  - `host_permissions` 仅保留默认地址 `http://127.0.0.1:8654/*`（默认地址开箱即用、无权限弹窗）。
  - 新增 `optional_host_permissions: ["http://*/*", "https://*/*"]`；设置页保存非默认地址时通过 `chrome.permissions.request` 按该地址的精确 origin 请求浏览器授权，拒绝则不保存配置。
  - 后台通过 `chrome.permissions.contains` 做运行期检查，缺少站点权限时进入 `permission_denied` 并提示重新保存地址并允许访问，本地功能不受影响；设置页监听 `chrome.permissions.onAdded/onRemoved` 实时更新权限提示与状态。
  - 切换地址成功后自动释放旧的可选来源权限（默认 `host_permissions` 保留）；`hostPermissionCovers` 用于判断默认预授权地址。
  - 状态摘要新增 `hostPermission`（运行期真实授权）与 `optionalHostPermissions`；设置页事项与提示同步更新。
- 静态校验更新为要求 `host_permissions` 仅默认地址、`optional_host_permissions` 支持任意 http/https 来源，并检查 options 运行期申请/释放权限与后台运行期检查。
- 更新 README、SECURITY、CONTRIBUTING 的权限说明与“任意地址”配置方式；版本号升至 `1.10.0`。

## [1.9.0] - 2026-12-27


### 变更

- 打开模式区分：**新建文档默认进入编辑模式**（点击「＋ 新建」/空状态「新建第一篇文档」后直接显示等宽编辑区并聚焦标题）；**从列表打开已有文档默认进入预览模式**（包括新建后返回列表再次打开的文档、右键保存的文档）。
- 已有文档在预览模式下仍可随时点击顶部「编辑」切换为编辑，返回列表后再次打开仍默认预览；预览模式可查看 Markdown 渲染、复制代码块与「复制全文」。`openDoc(id, { initialMode })` 支持指定初始模式，默认 `preview`，新建流程传 `edit`。
- 更新 README 功能/使用说明与发布示例，版本号升至 `1.9.0`。

## [1.8.1] - 2026-12-27

### 修复

- 修正 1.8.0 的命名变更范围：**仅插件显示名称改为 SidePad**（`manifest.json` 的 `name` / `short_name`、扩展管理页与界面文案）；项目与打包标识恢复按目录名 `ext-sidepad` 命名。
- 构建目录恢复为 `dist/ext-sidepad/`（无版本号）；发布包恢复为 `ext-sidepad-<version>.zip`；CI artifact 恢复为 `ext-sidepad-extension`；Release 标题恢复为 `ext-sidepad v<version>`；`package.json` 名称恢复为 `ext-sidepad`；README 标题恢复为 `# ext-sidepad`；LICENSE 与第三方声明署名恢复为 `ext-sidepad`。
- 构建脚本构建 `dist/ext-sidepad/` 时会清理此前误生成的 `dist/SidePad/` 与 `SidePad-*.zip`；静态校验同步检查“显示名称 SidePad + 打包/项目标识 ext-sidepad”的约定。

## [1.8.0] - 2026-12-27

### 变更

- 插件显示名称改为 **SidePad**（1.8.0 曾同时改动打包标识，已在 1.8.1 中恢复；最终约定为仅显示名称使用 SidePad，项目/打包标识保持 `ext-sidepad`）。

## [1.7.1] - 2026-12-27


### 修复

- 修复回收站「彻底删除」按钮与「恢复」按钮图标/文字不对齐：将 `.danger-ghost-btn` 纳入统一按钮基础样式（`inline-flex`、`align-items: center`、`justify-content: center`、`gap`、统一行高/过渡），使带图标的危险操作按钮与普通按钮对齐一致。

## [1.7.0] - 2026-12-26

### 新增

- 编辑区 `Tab` 键改为缩进键：在正文中插入 4 个空格，不再切换焦点；多行选中时为每个选中行缩进 4 个空格；`Shift+Tab` 反缩进（每行移除最多 4 个行首空格或一个制表符）。插入逻辑由纯函数 `lib/editor.js` 实现并配套单元测试。
- 编辑区新增「自动换行」自定义勾选框，默认开启；取消勾选后正文不自动换行、长行横向滚动。偏好保存在 `chrome.storage.local` 的 `sidepad:editor-prefs`（默认 `{ wrap: true }`），不参与 DataRoost 同步。
- 编辑区底部「Markdown · 2 秒后自动保存」等提示继续生效；Tab 缩进/换行切换均通过输入事件接入 2 秒防抖自动保存。
- 静态校验新增对 Tab 缩进实现、4 空格常量、自动换行勾选框与偏好存储键的约束；README 更新使用说明、本地存储与技术结构。

## [1.6.0] - 2026-12-26

### 变更

- 编辑自动保存防抖由 450ms 提高到 **2000ms**：标题/正文停止输入满 2 秒后才写入本地，连续输入会重置计时，减少高频保存与状态刷新。
- 移除输入框失焦立即保存：失焦不会提前落盘，仍由 2 秒防抖计时保存；切换预览、返回列表、删除、分类/置顶操作、隐藏页面或关闭页面时仍会先保存待保存内容，避免丢失修改。
- 编辑区底部提示改为动态文案「Markdown · 2 秒后自动保存」；保存状态文案在输入时显示「编辑中…」，并避免重复写入相同状态文本。
- 静态校验新增约束：`SAVE_DEBOUNCE_MS` 不得低于 2000ms，且禁止输入框 blur 直接调用 `flushSave`。

## [1.5.0] - 2026-12-26

### 变更

- 定时同步间隔改回统一的自定义下拉控件（`js/dropdown.js`，不使用原生选择控件），预设选项为 1 / 5 / 15 / 30 / 60 分钟，默认 5 分钟；支持鼠标与键盘操作，菜单与触发器等宽。
- 兼容旧配置：已保存的合法非预设间隔（如 0.5、2.5 分钟）会作为额外选项继续显示，不会在打开设置页时被静默改值；选择预设值后即恢复标准选项。
- 保留 1.4.0 的本地优先同步机制（数据修改只写本地与 outbox，不触发联网同步；仍仅由 7 种明确事件触发同步）。
- 移除上一版仅用于手动输入的 `parseIntervalInput` 及其单元测试；静态校验要求设置页间隔使用共享自定义下拉控件。

## [1.4.0] - 2026-12-26

### 变更

- 调整同步机制（方案 A）：本地编辑、分类/置顶/删除/恢复/彻底删除、备份导入与右键保存只写本地资料库与 SDK 本地 outbox，不再因数据变化触发网络同步（移除 1.2 秒防抖同步路径与 `DEBOUNCE_MS`）。
- 联网同步仅在以下时机发生：定时同步（`chrome.alarms`）、手动同步（立即同步/离线重试）、安装、浏览器启动、保存配置、首次接入初始化（合并/以服务器为准）与重试失败项。
- 状态摘要新增 `localChangesPending`：本地修改后侧边栏状态胶囊与设置页状态显示「待同步」，同步成功后恢复「已同步」；设置页新增「本地待同步修改」状态行；保存配置时若本地已有记录也会标记待同步，避免离线配置时误报。
- 文档补充「数据同步机制」章节：逐项列出 7 种同步方式、触发时机、本地写入与 outbox 保证、一轮同步流程及状态说明；设置页间隔提示同步更新。
- 静态校验禁止在 `background.js` 中恢复数据变化触发的防抖同步，并要求本地修改标记待同步状态。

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
