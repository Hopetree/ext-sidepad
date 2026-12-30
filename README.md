# ext-sidepad

**SidePad** 是常驻浏览器侧边栏的文档编辑工具（Manifest V3）：把需要对照的网页内容、临时文本和常用片段统一写成 Markdown 文本文档，支持自动保存、自定义分类、预览渲染、代码块校验/格式化/高亮、中文搜索与 JSON 备份；默认完全本地，可选接入 DataRoost 服务做本地优先的双向同步。

> **名称约定**：插件显示名称为 **SidePad**（侧边栏文档编辑工具），仅用于 `manifest.json` 的 `name` / `short_name`、浏览器扩展管理页、工具栏提示、命令说明、右键菜单与侧边栏/设置页界面文案；项目与打包标识仍按目录名保持 `ext-sidepad`（仓库目录、README 标题、`package.json` 名称、构建目录 `dist/ext-sidepad/`、发布包 `ext-sidepad-<version>.zip`、CI artifact `ext-sidepad-extension`、Release 标题 `ext-sidepad v<version>`），备份内 `app: "ext-sidepad"`、备份文件名 `ext-sidepad-backup-*.json`、`chrome.storage` 键、SDK 适配器前缀与日志前缀 `[ext-sidepad]` 也保持不变。
>
> 默认不发起任何网络请求；只有你在设置页主动配置 DataRoost 后，扩展才会访问你填写的服务地址。

## 界面截图

以下截图使用示例数据，均为 360px 宽侧边栏、浅色主题（界面同时支持深色主题）：

| 编辑模式（行号 / 自动换行 / 复制） | 预览模式（Markdown 渲染 / 代码块格式化） |
| --- | --- |
| <img src="docs/screenshots/sidepanel-edit.png" alt="SidePad 编辑模式截图：行号、自动换行与复制按钮" width="330"> | <img src="docs/screenshots/sidepanel-preview.png" alt="SidePad 预览模式截图：Markdown 渲染与 JSON 代码块格式化" width="330"> |

## 功能

- **侧边栏**：点击工具栏图标打开/收起；快捷键 `Alt+Shift+S` 唤起（可在 `chrome://extensions/shortcuts` 自定义）；窄侧边栏布局，浅色/深色跟随系统。
- **统一文本文档**：所有内容都是 Markdown 文本文档；**新建文档默认进入编辑模式，打开已有文档默认进入预览模式**，顶部可随时在「编辑 / 预览」间切换；输入停止 2 秒后自动保存；`Tab` 键缩进 4 个空格（支持多行选中整体缩进与 `Shift+Tab` 反缩进）；编辑区「编辑 / 预览」同一行右侧提供「自动换行」「显示行号」自定义勾选框（均默认开启，行号仅在编辑状态显示）与「复制」按钮（复制完整 Markdown 原文）。
- **分类管理**：可创建、重命名、删除分类；每篇文档归属一个分类（或未分类）。在「管理分类」对话框中可拖动分类调整显示顺序（左侧拖动手柄或分类行空白处，拖动时显示插入位置指示线），新顺序会立即应用到分类栏、筛选与编辑器分类下拉，并保存在分类记录的 `order` 字段中参与备份和同步。文档列表支持按分类筛选、置顶、搜索标题/正文/分类名；删除分类时其中的文档自动变为未分类，不会删除文档。
- **Markdown 预览**：标题、列表、引用、链接（新标签打开）、表格、加粗、行内代码等（marked + DOMPurify 本地渲染，不执行不可信 HTML；预览中的远程图片会被替换为占位符，避免隐式联网）。
- **代码块处理**：
  - `json` / `yaml` / `xml` / `toml`：预览时自动校验并格式化缩进，等宽 + 语法高亮，右上角复制按钮复制**格式化后的内容**；解析失败时给出明确错误并回退显示原文（复制原文）。
  - 其它语言（`shell` / `sql` / `ini` 等）：等宽 + 基础高亮 + 复制按钮。
  - 未标注语言：原样等宽显示 + 复制按钮。
  - 格式化只影响预览与复制结果，不改动 Markdown 源文本。
- **网页右键保存**：选中网页文本 → 右键 →「将所选文本存入 SidePad」，自动生成新文档（标题取选中文本首行，否则取时间，可在编辑器中修改）。
- **本地优先与软删除**：数据保存在 `chrome.storage.local`；每条记录有稳定唯一 `id`（固定为 `<类型前缀>-<唯一后缀>`，文档 `document-…`、分类 `category-…`，见下文「资源 ID 前缀约定」）、`createdAt`、`updatedAt`、`deleted`（及 `deletedAt`）。删除文档先进入回收站，可恢复或彻底删除。
- **JSON 备份**：设置页可导出/导入 JSON 备份（包含文档、分类及回收站记录，不包含 DataRoost 配置与 Token）。导入按 ID 合并，同 ID 以 `updatedAt` 较新者为准。
- **可选 DataRoost 同步**：在 Service Worker 中通过官方 DataRoost 同步 SDK 使用 `doc` 集合同步整个资料库；支持首次接入策略选择、离线 outbox、冲突副本、Token 失效提示与定时/手动/变更触发同步。详见下文。

## 安装（加载已解压）

要求 Chromium 系浏览器（Chrome / Edge 等）**116 或更高版本**（`chrome.sidePanel.open` 所需）。

日常开发与联调的插件源目录**固定为 `dist/ext-sidepad/`**（以目录名命名、不带版本号；每次构建覆盖为最新运行文件）：

1. 在项目根目录运行 `npm run build`（或 `npm run package`），生成 `dist/ext-sidepad/`（其中 `manifest.json` 位于目录根）。
2. 打开 `edge://extensions` 或 `chrome://extensions`，开启「开发人员模式」。
3. 点击「加载解压缩的扩展 / 加载已解压的扩展程序」，选择 `dist/ext-sidepad/`。
4. 每次改动后先递增 `manifest.json` 的 `version`，再运行 `npm run build`，并在扩展管理页点击「重新加载」。
5. 首次安装会自动打开 SidePad 设置页；点击工具栏上的 SidePad 图标即可打开/收起侧边栏。

发布包可从 GitHub Release 下载 `ext-sidepad-<version>.zip`，或用 `npm run package` 本地生成；解压后加载解压目录即可（`manifest.json` 位于根目录）。

```bash
npm run build     # 生成/刷新 dist/ext-sidepad/（目录名，不带版本号，可直接作为插件源加载）
npm run package   # 先构建 dist/ext-sidepad/，再生成 dist/ext-sidepad-<manifest version>.zip
npm run icons     # 从 icons/icon.svg 与分尺寸矢量模板重新渲染 16/32/48/128 图标（需要本地 Chrome/Edge，可用 CHROME_PATH 指定）
```

## 使用说明

### 文档与分类

- 点击「＋ 新建」创建空白文档并直接进入**编辑**模式；在列表中点击已有文档（包括刚才创建、返回列表后再次打开的文档）默认进入**预览**模式，需要修改时点击顶部的「编辑」切换，再次返回列表并打开仍会从预览开始。返回列表后可看到标题、摘要、分类标签、置顶标记与更新时间。
- 编辑区为纯文本等宽字体；标题与正文采用 **2 秒防抖自动保存**——停止输入满 2 秒才写入本地，编辑过程中不会频繁保存，输入框失焦也不会提前保存。切换预览、返回列表、删除、分类/置顶操作、隐藏或关闭页面时会先保存待保存内容，避免丢失修改。
- **Tab 缩进**：在正文编辑区按 `Tab` 插入 **4 个空格**（不再切换焦点）；选中多行时按 `Tab` 为每个选中行缩进 4 个空格；`Shift+Tab` 反缩进（每行移除最多 4 个行首空格或一个制表符）。插入/缩进会触发现有自动保存防抖。
- **自动换行**：在「编辑 / 预览」同一行、位于「复制」按钮左侧提供「自动换行」自定义勾选框，**默认开启**；取消勾选后正文不自动换行、长行横向滚动。该偏好保存在本机 `chrome.storage.local` 的 `sidepad:editor-prefs`（不参与 DataRoost 同步），重新打开/重载后保持。
- **显示行号**：在「编辑 / 预览」同一行、位于「复制」按钮左侧提供「显示行号」自定义勾选框，**默认开启**；开启时**仅在编辑状态显示行号**（预览模式不显示），关闭后编辑状态也不显示。行号按逻辑行编号，随自动换行折行高度、正文行数与竖向滚动同步（侧栏宽度变化时自动重算），与「自动换行」偏好一起保存在本机 `sidepad:editor-prefs` 的 `lineNumbers` 字段（不参与 DataRoost 同步）。
- **复制与窄宽度布局**：「复制」按钮复制完整 Markdown 原文（点击后短暂显示「已复制」/「复制失败」再恢复「复制」）。左侧「编辑 / 预览」分段按钮与右侧控件整体保持单行不换行；侧栏较窄时自动压缩按钮内边距、字号与间距，在最小侧栏宽度下仍保持同一行显示。
- 分类栏包含「全部」「未分类」、各分类及「管理分类」入口；在某个分类筛选下新建文档会自动归入该分类。
- **调整分类顺序**：点击「管理分类」，按住分类行左侧的点状拖动手柄或行内非输入框区域上下拖动，拖到目标分类上半部/下半部会出现插入指示线；松开即保存新顺序并同步刷新分类栏、分类筛选与编辑器中的分类下拉。分类顺序保存在分类记录的 `order` 字段（非负整数），刷新/重载后保持；历史分类未设置 `order` 时按名称排序，设置过顺序后新建的分类默认排在已排序分类之后。顺序变更只写本地资料库与 SDK 本地 outbox（不触发联网同步），会随备份导出/导入与下一次 DataRoost 同步保留。
- 回收站中可恢复文档或彻底删除（彻底删除会同步删除 DataRoost 中的对应记录，无法恢复）。

### 快捷键与右键菜单

- 侧边栏唤起：默认 `Alt+Shift+S`，可在 `chrome://extensions/shortcuts` 修改；点击工具栏图标同样打开/收起。
- 网页中选中文本后右键：「将所选文本存入 SidePad」会保存为新文档并把侧边栏切到前台（若浏览器限制自动打开，图标会显示「新」角标提示已保存）。

### 备份格式

导出文件名为 `ext-sidepad-backup-YYYYMMDD-HHmmss.json`：

```json
{
  "app": "ext-sidepad",
  "schemaVersion": 1,
  "exportedAt": "2026-12-26T13:37:02.000Z",
  "records": [
    {
      "id": "document-19a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6",
      "kind": "document",
      "title": "标题",
      "body": "Markdown 源文本",
      "categoryId": "category-19a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6",
      "pinned": false,
      "createdAt": "2026-12-26T13:00:00.000Z",
      "updatedAt": "2026-12-26T13:30:00.000Z",
      "deleted": false,
      "deletedAt": null
    }
  ]
}
```

分类记录的 `kind` 为 `category`，使用 `name` 字段与可选的 `order`（非负整数，越小越靠前；缺省时排在已排序分类之后并按名称排序），ID 同样为 `category-<唯一后缀>`；`categoryId` 指向 `category-…` 记录或为 `null`。软删除记录（`deleted: true`）会保留在备份中；DataRoost 配置与 Token 永远不会写入备份。

### 资源 ID 前缀约定（doc 集合）

文档与分类都以记录形式保存在 DataRoost 的 `doc` 集合中。每个资源 ID 固定为 **`<类型前缀>-<唯一后缀>`**：前缀是小写英文业务类型名（与代码中的 `kind` 及 `lib/constants.js` 的 `DOCUMENT_KIND` / `CATEGORY_KIND` 一致，定义在 `lib/records.js` 的 `RESOURCE_ID_PREFIXES`），前缀与后缀之间固定使用一个 `-`。仅凭前缀即可判断资源类型；需要从 ID 反推类型的代码只解析**第一个 `-` 之前**的部分（`resourceTypeFromId(id)`）。

| 资源类型（代码 `kind`） | 前缀 | ID 形式 | 示例 |
| --- | --- | --- | --- |
| 文档（`document`） | `document` | `document-<唯一后缀>` | `document-19a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6` |
| 分类（`category`） | `category` | `category-<唯一后缀>` | `category-19a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6` |

- 不同资源类型使用互不相同的前缀；**不允许**用无前缀的纯随机串、纯自增序号或 UUID 裸值作为资源 ID（显式传入无前缀、裸 UUID 或类型不匹配的 ID 会被 `createDocument` / `createCategory` 以 `invalid_record` 拒绝）。
- 新建记录时由 `createResourceId()` 生成：后缀为「十六进制毫秒时间戳 + `crypto.randomUUID()` 随机段（十六进制）」，同一类型内保证唯一，并避免与已有记录冲突；生成后随记录持久化，渲染、同步重试或冲突处理不会重新生成，ID 稳定可复现。
- 冲突副本沿用原记录的前缀（如 `document-<原后缀>~conflict~<stamp>-<rand>`），仍只解析第一个 `-` 之前的前缀判断类型；SDK 追加的 `~conflict~…` 位于后缀内。
- 读取旧版本数据（`chrome.storage.local` 资料库、JSON 备份或 DataRoost 拉取记录）时，历史无前缀 ID / 裸 UUID / 错误前缀 ID 会确定性迁移为 `<kind>-<oldId>`（超过 200 字节时使用 `<kind>-h<hash>`），并同步迁移 `categoryId` 与 `conflictOf` 引用；同一旧记录在重复读取/重试/多端迁移时得到相同的新 ID。
- 前缀只出现在 ID 开头的前缀位置，不作为后缀内容或其它用途使用；`scripts/validate.mjs` 与 `tests/records.test.js` 会校验前缀映射、类型推断与拒绝裸 ID 的约定。

## DataRoost 同步（可选）

未配置 DataRoost 时，扩展不会发起任何网络请求，所有本地功能可用；同步是可选的。

### 服务端准备

1. 启动 DataRoost（默认 `http://127.0.0.1:8654`），确认 `GET /api/v1/health` 返回 `{"status":"ok",...}`。
2. 在 DataRoost 管理台 `http://127.0.0.1:8654/admin/` 的「客户端」中新建客户端：
   - 类型选「浏览器扩展」；集合权限建议勾选本扩展使用的集合（默认 `ext.sidepad.data`）；提交后一次性显示的 `dr_...` Token 请立即保存。
   - 集合可预先在「集合管理」以 `doc` 模式创建，也可由 SDK 首次 `initialize()` 自动创建（集合模式创建后不可修改）。
   - 也可用命令行创建 Token（`--collection` 可重复）：

     ```bash
     python3.12 -B -m dataroost create-token \
       --name "SidePad" --kind extension --collection ext.sidepad.data
     ```

### 扩展内配置

打开设置页（侧边栏右上角齿轮或扩展管理页的「扩展程序选项」）。设置页按「同步 / 数据备份 / 快捷键 / 关于」四个标签页组织，支持点击与 `←` / `→` / `Home` / `End` 键盘切换，当前标签记录在 URL hash（如 `#backup`）中、刷新后保持；切换标签仅控制面板可见性，不重置表单、不影响后台同步、权限请求、备份导入导出与弹窗流程：

| 配置项 | 默认值 | 说明 |
| --- | --- | --- |
| 服务地址（`baseUrl`） | `http://127.0.0.1:8654` | 支持任意 `http://` / `https://` 地址（域名、IP、端口、HTTPS、反向代理）；默认地址已在 `host_permissions` 预授权，其它地址保存时按实际来源请求可选站点权限 |
| 客户端 Token | 无 | `dr_` 开头；仅保存在 `chrome.storage.local` 的 `sidepad:dataroost-config`，不回显、不写日志、不导出 |
| 集合名 | `ext.sidepad.data` | 必须匹配 `^[a-z0-9][a-z0-9._-]{0,63}$`；固定 `doc` 模式，创建后不可修改 |
| 定时同步间隔 | 5 分钟 | 自定义下拉选择：1 / 5 / 15 / 30 / 60 分钟。旧配置中的其它合法值（0.5–60，例如 2.5）会作为额外选项保留显示；Chrome/Edge 120+ 最小周期 0.5 分钟，旧内核自动按 1 分钟执行 |

点击「保存并连接」后立即尝试连接并同步；「立即同步」可手动触发；「断开并清除配置」会移除 Token、同步配置与本地 SDK 缓存（不影响本地文档与分类）。

**任意服务地址（无需改 manifest）**：`manifest.json` 的 `host_permissions` 仅预置默认地址 `http://127.0.0.1:8654/*`（开箱即用、无需弹窗），同时声明 `optional_host_permissions: ["http://*/*", "https://*/*"]`。填写其它地址（HTTPS、局域网 IP、其它端口或反向代理）并点击「保存并连接」时，浏览器会弹出确认框，请求**该地址 origin** 的站点访问权限；拒绝则不保存配置，允许后立即保存并同步。切换地址成功后会移除旧的可选来源权限（默认地址权限保留）。也可随时在扩展管理页的站点访问权限中撤销；权限缺失时扩展进入 `permission_denied` 并提示重新保存地址并允许访问，本地编辑仍可用。设置页会实时显示当前地址是否已授权。

### 数据同步机制

SidePad 采用「**本地优先、延迟联网**」的同步机制：**编辑等本地操作只写本地（含 SDK 本地 outbox），不会随每次数据变动触发网络同步**；联网同步只由下表中的明确事件触发。即使在两次同步之间关闭浏览器或 Service Worker 被回收，未推送修改也会保存在 `chrome.storage.local` 的 outbox 中，下一次同步自动补齐。

#### 本地写入（不触发联网同步）

以下操作只更新本地资料库 `sidepad:library`，并把变动写入 SDK 本地状态/outbox（`dataroost:sidepad-<hash>-<collection>:state`；若当前 Service Worker 尚未创建 SDK client，则留待下次同步的本地补推步骤处理），同时把状态摘要标记为 `localChangesPending: true`（侧边栏状态胶囊与设置页显示「待同步」）：

- 编辑器自动保存（标题、正文、分类、置顶；标题/正文仅在停止输入满 2 秒后写本地——2 秒防抖、无失焦提前保存，与是否联网无关）
- 新建/删除/恢复文档、彻底删除、清空回收站
- 新建/重命名/删除分类
- 导入 JSON 备份、右键「将所选文本存入 SidePad」

以上操作**不会**发起网络请求，也不会创建同步定时器；下一次触发联网同步时统一推送这些待同步修改。

#### 同步方式一览（共 7 种）

| # | 同步方式 | 触发方式 | `trigger` | 行为说明 |
| --- | --- | --- | --- | --- |
| 1 | 定时同步 | `chrome.alarms` 到达设定间隔（设置页自定义下拉选择，预设 1 / 5 / 15 / 30 / 60 分钟，默认 5） | `timer` | Service Worker 被 alarm 唤醒后执行一轮同步，累计 `timerSyncCount` 与 `lastTimerAt`。Chrome/Edge 120+ 最小周期 0.5 分钟（30 秒），旧内核自动按 1 分钟执行；旧配置的非预设值会作为额外选项显示 |
| 2 | 手动同步 | 设置页「立即同步」按钮；侧边栏离线提示中的「重试同步」 | `manual` | 立即排队执行一轮同步，成功后清除 `localChangesPending`；未配置或需重新配置 Token 时不会使用失效 client |
| 3 | 保存配置同步 | 设置页「保存并连接」 | `config` | 校验并保存 `baseUrl/token/collection/intervalMinutes`，重置 SDK client 与 alarm 后立即执行一轮同步（创建/拉取集合、推送本地数据） |
| 4 | 安装同步 | 扩展安装/更新（`runtime.onInstalled`） | `install` | 已配置且不处于待初始化/待重配 Token 时执行一轮同步并确保 alarm 已创建；首次安装会自动打开设置页 |
| 5 | 浏览器启动同步 | 浏览器启动（`runtime.onStartup`） | `startup` | 已配置且不处于待初始化/待重配 Token 时执行一轮同步，补推关闭浏览器期间未同步的 outbox |
| 6 | 首次接入初始化 | `needs_init` 时在设置页选择「合并（推荐）」或「以服务器为准…」 | `manual`（附带初始化策略） | 调用 SDK `initialize({ strategy })` 并再同步一轮；`merge` 保留两侧数据（冲突生成冲突副本），`server-wins` 二次确认后以服务器快照替换本地 |
| 7 | 重试失败项 | 设置页「重试失败项」 | `manual` | 清除 SDK outbox/记录上的失败标记后立即执行一轮同步（用于修复 `payload_too_large` 等失败记录后重试） |

补充规则：

- 同步失败不会进入紧循环重试：`network_error`/`timeout` 时状态变为 `offline`（SDK 单轮同步内部最多重试 `maxRetries = 1` 次，指数退避），之后等待下一次定时 alarm、手动同步或安装/启动事件再尝试。
- `needs_init`（两侧都有数据待选择策略）与 `needs_reauth`（Token 无效/过期/被吊销/已轮换）状态下，定时/安装/启动同步会跳过，直到用户在设置页处理；手动同步也只会提示重新配置，不会重复请求服务端。
- 打开/关闭/重载侧边栏或设置页不会触发同步；它们只负责界面展示与通过消息读取后台结果。
- 「待同步」只表示本地 outbox 有未推送修改；「已同步」表示上一轮同步成功且 `pendingCount = 0`。

#### 一轮同步的执行流程

1. 读取配置与状态；未配置直接返回「本地」；`needs_reauth` 直接提示重新配置 Token。
2. 通过 `chrome.permissions.contains` 检查该服务地址 origin 的运行期站点权限（默认地址由 `host_permissions` 自动覆盖，其它地址来自可选权限授权）；缺失时进入 `permission_denied` 并提示在设置页重新保存地址并允许访问（本地功能不受影响）。
3. 复用或创建 SDK client（`createClient` + `adapters.chromeStorage`）；所有同步与本地写入在 Service Worker 的串行队列中执行，避免并发覆盖。
4. 若集合尚未初始化：先把本地资料库写入 SDK 本地状态，再调用不带策略的 `initialize()`——只有一侧有数据时自动按 `merge` 完成；两侧都有存活数据时抛出 `strategy_required`，状态置为「待初始化」且不修改两侧数据。
5. 若已初始化：先处理待彻底删除队列，并把本地资料库中尚未进入 SDK outbox 或更新的记录写入 SDK。
6. 调用 SDK `handle.sync()` 完成「拉取 → 批量推送（带幂等 `mutation_id`）→ 再拉取」；期间由 SDK 处理传输重试（`maxRetries = 1`）、冲突事件、`resync_required` 自动全量重同步与失败标记。
7. 把 SDK 本地记录应用回 `sidepad:library`（冲突副本入库、服务端墓碑移除、软删除记录保留在回收站）。
8. 写入状态摘要：`state`、`trigger`、`lastSyncAt`、`lastSummary`、`pendingCount`、`failedCount`、`recordCount`、`conflicts`、`localChangesPending` 与错误提示。

#### 首次接入、冲突与错误处理

- **首次接入**：未初始化时先把本地资料库写入 SDK 本地状态，再调用不传策略的 `initialize()`：
  - 只有一侧有数据：SDK 自动按 `merge` 处理并完成初始化。
  - 本地与服务器都有存活数据：SDK 抛出 `strategy_required`，扩展停在「待初始化」且不修改两侧数据；设置页要求用户显式选择：
    - **合并（推荐）**：保留两侧数据；同一 `doc` 记录两侧都有不同修改时生成冲突副本（ID 含 `~conflict~`），原记录采用服务器版本。
    - **以服务器为准**：二次确认（复选框 + 确认按钮）后丢弃本地该集合的数据与待推送修改，完全采用服务器快照；服务器为空时本地资料库会被清空，建议先导出备份。
- **冲突副本**：监听 SDK `conflict` 事件并记录在状态摘要中；冲突副本作为带「冲突副本」标记的新文档进入资料库并上传服务器，侧边栏与设置页都会提示；可手动清除提示（副本记录保留）。
- **重同步与失败项**：`resync_required` 由 SDK 自动全量重同步（本地未推送修改按协议保留或生成冲突副本）；`invalid_payload` / `payload_too_large`（单条默认 512 KiB）等不可重试错误会标记失败并在设置页展示，修改或删除对应记录后会在下一次同步时重试，也可点击「重试失败项」立即重试。
- **Token 失效**：遇到 401 `auth_error`（无效、过期、被吊销或轮换）时立即清空缓存的 SDK client，状态变为「需重新配置 Token」，设置页与侧边栏提示重新填写；重新保存有效 Token 后恢复同步（期间本地编辑保留并在恢复后推送）。
- **常见错误提示**：`forbidden`（集合不在 Token 白名单）、`collection_mode_mismatch`（同名集合模式不是 `doc`）、`network_error`/`timeout`（服务不可用，进入离线状态，等待下一次定时/手动/启动同步重试）、`host_permission_missing`（地址未在 manifest 授权）、`protocol_mismatch`（SDK 与服务端协议不兼容）。

#### 同步状态与数据模型

- **唯一同步入口**：同步 SDK 客户端、`chrome.alarms` 监听与同步状态全部在 Background Service Worker（`background.js`，ES module）中；侧边栏与设置页只通过 `chrome.runtime.sendMessage` 通信。监听器在脚本顶层同步注册，不依赖常驻内存，不使用 `setInterval`。
- **数据模型**：文档与分类都作为 `doc` 集合中的记录同步（`kind: 'document' | 'category'`），记录 ID 固定为 `<类型前缀>-<唯一后缀>`（`document-…` / `category-…`，见「资源 ID 前缀约定」），每条记录包含稳定 `id`、`createdAt`、`updatedAt`、`deleted`、`deletedAt`；分类记录还可包含可选 `order`（非负整数，用于自定义显示顺序；无 `order` 的旧分类按名称排序排在已排序分类之后）；删除采用可恢复软删除（`deleted: true`，保留在数据中参与同步）；彻底删除才调用 SDK `delete` 生成服务端墓碑。
- **本地存储**：
  - 业务资料库：`sidepad:library`（`chrome.storage.local`，本地优先，DataRoost 未配置/不可用时照常读写）。
  - DataRoost 配置：`sidepad:dataroost-config`（含 Token，仅本机）。
  - 状态摘要：`sidepad:dataroost-status`（不含 Token）：`state` 取值为 `unconfigured / idle / syncing / synced / offline / needs_init / needs_reauth / permission_denied / error / synced_with_errors`，并包含 `localChangesPending`、`pendingCount`、`failedCount`、`timerSyncCount`、`lastTimerAt`、`conflicts` 等字段。
  - SDK 状态/outbox/游标：由 `adapters.chromeStorage({ name })` 保存在 `dataroost:sidepad-<hash>-<collection>:state`；适配器名称按「服务地址 + 集合名」哈希生成，Token 轮换保留同步状态，切换地址或集合时清理旧的 SDK 缓存。
  - 编辑器偏好：`sidepad:editor-prefs`（`{ wrap: true | false, lineNumbers: true | false }`，默认 `{ wrap: true, lineNumbers: true }`，仅本机保存，不参与同步；`lineNumbers` 仅在编辑状态生效，预览模式不显示行号）。

### 验证清单（手动）

1. `edge://extensions` / `chrome://extensions` 开启开发者模式，加载 `dist/ext-sidepad/`（或解压后的发布包目录）。
2. 设置页填写服务地址、Token、集合名、间隔并保存；确认拉取到服务器已有数据或成功创建集合。
3. 新建/修改文档：确认本地立即保存、侧边栏状态胶囊与设置页显示「待同步」，且等待数秒后服务端**仍未被写入**（数据变化不触发联网同步）；点击设置页「立即同步」后服务端出现对应记录或版本更新，状态恢复「已同步」。
4. 断开服务（或 DevTools Offline）后修改文档：本地可读写并保持「待同步」/「离线」；恢复连接后点击「立即同步」或等待一个定时周期，outbox 自动补齐。
5. 再修改一次文档并等待一个同步周期（不点击任何按钮）：确认状态摘要中的定时同步次数/上次定时触发时间更新，修改被推送到服务端，「待同步」恢复为「已同步」。
6. 用另一个客户端或管理台修改同一记录，点击「立即同步」或等待定时周期，确认扩展拉取变更；同一文档并发修改时生成并展示冲突副本。
7. 在管理台轮换/吊销 Token，确认扩展在下次同步时提示重新配置 Token；重新填写后恢复同步。
8. 在扩展管理页检查 Service Worker 控制台无异常；检查 `chrome.storage.local` 中 Token 仅存在于配置键且未写入日志。
9. 新建文档并创建分类后，检查 `chrome.storage.local` 的 `sidepad:library` 与 DataRoost 服务端记录：文档 ID 以 `document-` 开头、分类 ID 以 `category-` 开头，同类型内唯一，后续编辑或重复同步不会改变 ID；冲突副本保留原前缀。
10. 打开「管理分类」，拖动分类调整顺序：确认出现插入指示线、松开后分类栏/分类下拉顺序立即更新；刷新或重载后顺序保持，导出 JSON 备份包含分类 `order` 字段，分类记录变更标记为待同步而不立即联网。

## 权限与隐私

| 权限 | 用途 |
| --- | --- |
| `storage` | 保存文档/分类、配置、状态与 SDK 同步状态于 `chrome.storage.local` |
| `alarms` | 周期同步（`chrome.alarms`，最小 0.5 分钟，旧内核 1 分钟） |
| `contextMenus` | 网页选中文本右键保存为文档 |
| `sidePanel` | 侧边栏界面与 `sidePanel.open()` |
| `host_permissions: http://127.0.0.1:8654/*` | 仅预授权默认 DataRoost 服务地址（开箱即用，不弹权限请求） |
| `optional_host_permissions: http://*/*, https://*/*` | 不默认授予；仅在设置页保存非默认 DataRoost 地址时，按该地址的精确 origin（如 `http://192.168.1.50:8654/*`）请求用户授权；切换地址后释放旧的可选来源 |

- 不申请 `tabs`、`scripting`、`downloads`、`clipboardWrite` 等额外权限：打开/收起侧边栏与读取当前窗口使用 `sidePanel` / `commands` 及无敏感字段的标签页信息；复制使用用户手势下的 `navigator.clipboard.writeText`（失败时回退 `execCommand('copy')`）；导出备份通过 Blob + `<a download>`。
- 无远程代码、无 `eval` / `new Function`、无内联脚本；CSP 为 `script-src 'self'; object-src 'self'`。第三方库全部本地打包并有许可证文本（`THIRD_PARTY_NOTICES.md`）。
- 无遥测、无统计、无广告；预览中的 Markdown 远程图片会被替换为占位符，不静默发起请求。
- Token 仅保存在本机 `chrome.storage.local`；不会写入日志、状态摘要、导出备份或页面回显。请勿把真实 Token 提交到仓库或 issue。

## 技术选型与工程结构

按功能规模选择**原生实现、零运行时依赖**：没有框架、打包器或运行时 npm 依赖，仓库根目录直接是可加载扩展，便于审计与离线加载。

- 界面：原生 HTML/CSS/ES Modules；`sidepanel.html` + `js/sidepanel.js`，`options.html` + `js/options.js`；所有下拉选择统一使用共享的可访问自定义组件 `js/dropdown.js`（支持鼠标、键盘方向键/Enter/Escape/首字匹配与 ARIA 状态），图标使用内联 SVG，浅色/深色样式一致。
- 图标：`icons/icon.svg` 为 128px 矢量母版；`npm run icons`（`scripts/render-icons.mjs`）使用本地 Chromium 按 16 / 32 / 48 / 128 每个尺寸分别直接栅格化（16px 为像素对齐的三行简化版），每个尺寸独立对齐像素网格、带平滑抗锯齿透明边缘，不使用同一张图缩放。
- 后台：`background.js`（MV3 module Service Worker），负责本地资料库、DataRoost SDK、alarms 同步、右键菜单与消息处理。
- 纯逻辑模块：`lib/records.js`（记录/分类/软删除/备份、资源 ID 前缀与迁移）、`lib/query.js`（筛选/搜索/排序/摘要）、`lib/config.js`（配置校验、origin 权限模式、适配器命名）、`lib/editor.js`（Tab/Shift+Tab 4 空格缩进与反缩进）、`lib/constants.js`。
- 预览：`js/markdown.js` + `js/code-format.js` + `js/clipboard.js`；本地打包 marked、DOMPurify、js-yaml、highlight.js、smol-toml。
- 同步：本地打包 DataRoost Sync SDK 0.2.0（`vendor/dataroost-sync.esm.js`，来源与许可证见 `vendor/README.md`）。
- 测试：Node 内置 `node:test`，无测试框架依赖；`scripts/validate.mjs` 做 manifest/权限/CSP/禁 eval/本地资源/Token 泄漏/文档与工作流静态校验；`scripts/package.mjs` 打包并校验 zip 布局。
- CI：GitHub Actions（`ubuntu-latest` + Node 22），无第三方发布 Action，使用官方 `gh` CLI 创建 Release。

```text
ext-sidepad/
├── manifest.json              # MV3 清单（version 唯一来源）
├── background.js              # Service Worker：本地库、DataRoost SDK、alarms、右键、消息
├── sidepanel.html/.css        # 侧边栏页面与样式
├── options.html/.css          # 设置页（同步配置/状态/备份/快捷键）
├── css/base.css               # 共享设计变量与控件样式
├── js/
│   ├── sidepanel.js           # 侧边栏应用逻辑
│   ├── options.js             # 设置页逻辑
│   ├── markdown.js            # Markdown 预览渲染与代码块增强
│   ├── code-format.js         # JSON/YAML/XML/TOML 校验格式化与高亮
│   ├── dropdown.js            # 共享自定义下拉控件（替代原生 select）
│   └── clipboard.js           # 剪贴板复制
├── lib/                       # 纯逻辑模块（可在 Node 中测试）
│   ├── constants.js
│   ├── config.js
│   ├── editor.js              # Tab/Shift+Tab 4 空格缩进逻辑
│   ├── records.js
│   └── query.js
├── vendor/                    # 本地打包的第三方库、许可证与来源说明
├── icons/                     # 16/32/48/128 PNG 图标 + icon.svg 矢量母版
├── tests/                     # node:test 单元测试
├── scripts/
│   ├── validate.mjs           # 静态校验
│   ├── build.mjs              # 生成 dist/ext-sidepad/（目录名，无版本号）
│   └── package.mjs            # 刷新 dist/ext-sidepad/ 并生成、验证发布 zip
├── .github/workflows/ci.yml   # 校验、测试、打包、artifact、tag Release
├── README.md / CONTRIBUTING.md / SECURITY.md / CODE_OF_CONDUCT.md
├── CHANGELOG.md / LICENSE / THIRD_PARTY_NOTICES.md
└── package.json               # 仅脚本（无依赖、无 version）
```

## 开发与测试

需要 Node.js 20+（CI 使用 Node 22），无需 `npm install`：

```bash
npm test             # node --test tests/*.test.js
npm run validate     # manifest/权限/CSP/代码安全/文档/工作流静态校验
npm run check        # validate + test
npm run build        # 生成/刷新 dist/ext-sidepad/（插件名目录，不带版本号，直接作为插件源加载）
npm run package      # 先刷新 dist/ext-sidepad/，再生成 dist/ext-sidepad-<version>.zip 并校验
```

**版本与构建约定（必须遵守）**：

- 每次改动都必须递增 `manifest.json` 的 `version`（语义化版本：小改动/细节调整用 patch，较大的向后兼容功能用 minor，破坏性变更用 major），同步更新 `CHANGELOG.md` 对应版本条目；`package.json` 不写 `version`，`manifest.json` 是唯一版本来源。
- 每次构建（`npm run build` 或 `npm run package`）都会清理并重新生成 `dist/ext-sidepad/`：目录名固定为 `ext-sidepad`、不带版本号，内容是可直接「加载已解压」的运行时文件。请始终把 `dist/ext-sidepad/` 作为浏览器里的插件源目录。
- 构建会清理 `dist/` 中旧版本的发布 zip，避免误加载旧包；`dist/` 整体被 `.gitignore` 忽略，不提交到版本库。

修改代码后请重新运行 `npm run build`，在浏览器扩展管理页点击「重新加载」并手动验证侧边栏与设置页。贡献流程见 [CONTRIBUTING.md](CONTRIBUTING.md)，安全问题见 [SECURITY.md](SECURITY.md)，版本记录见 [CHANGELOG.md](CHANGELOG.md)。

## 流水线与发布

`.github/workflows/ci.yml`：

- `push`（任意分支）与 `pull_request`：运行 `validate`、单元测试与打包（先生成 `dist/ext-sidepad/`，再生成 `dist/ext-sidepad-<version>.zip`），并上传 artifact `ext-sidepad-extension`（内容为 `dist/ext-sidepad-<version>.zip`）。
- 推送 `v*` tag：额外校验 tag 与 `manifest.json` 版本一致（例如 `v1.12.2` ↔ `1.12.2`），执行校验/测试/打包后，用 `gh release create` 创建 GitHub Release 并上传 `ext-sidepad-<version>.zip` 作为附件。

发布新版本：

1. 递增 `manifest.json` 的 `version`（唯一版本来源）并更新 `CHANGELOG.md`，运行 `npm run check && npm run package`。
2. 提交后打 tag 并推送：`git tag v1.12.2 && git push origin v1.12.2`。
3. 等待 `CI` 工作流的 `release` 任务完成，在 Releases 下载 `ext-sidepad-1.12.2.zip`，解压后在扩展管理页加载解压目录即可。

## 设计假设与限制

- 按最终简化需求，不区分「速查资料 / 草稿 / 命令库」模块；所有内容统一为 Markdown 文本文档，用分类（单篇文档最多一个分类）管理。
- 分类删除为软删除并保留删除标记参与同步，但界面不提供分类回收站；删除分类会把其下文档改为未分类。
- 右键菜单只保留一个保存入口（「将所选文本存入 SidePad」）；新文档默认未分类，可在编辑器内选择分类。
- 预览不加载远程图片（避免扩展在未主动联网时发请求），也不支持 HTML 原样渲染；链接仅允许 `http`、`https`、`mailto`。
- 代码块格式化使用本地库：JSON 原生解析/序列化；YAML 使用 js-yaml（`lineWidth: -1`，键顺序保持）；XML 使用 DOMParser 校验并做 2 空格缩进（保留 `<?xml ...?>` 声明）；TOML 使用 smol-toml 的 parse/stringify。格式化不保证保留注释（YAML/TOML 解析后重排会丢失注释），这是格式化预览的预期行为，源文本不会被修改。
- 同步集合固定为 `doc` 模式；连接配置（地址/Token/集合名/间隔）只保存在本机，不参与同步（避免 Token 进入同步数据）。
- 支持任意 DataRoost 地址：默认地址由 `host_permissions` 预授权；其它地址使用 `optional_host_permissions` 在保存时按实际 origin 请求运行期授权，不需要改 manifest 或重载扩展；拒绝或撤销授权时给出明确提示并保持本地可用。
- 仅面向 Chromium 系桌面浏览器（Chrome / Edge）；未针对 Firefox / Safari 做适配与验证。

## 许可证

[MIT](LICENSE) © 2026 ext-sidepad contributors。第三方组件许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
