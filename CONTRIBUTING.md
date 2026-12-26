# 贡献指南

感谢你考虑改进 ext-sidepad 插件（显示名称：**SidePad**，侧边栏文档编辑工具）。项目规模不大，目标是保持实现直接、可审计、可离线加载。

## 开发环境

- Node.js 20+（CI 使用 Node 22）用于静态校验、单元测试与构建；项目**没有运行时 npm 依赖**，无需 `npm install`。
- 浏览器：Chromium 系（Chrome / Edge）116+。运行 `npm run build` 后，在 `edge://extensions` 或 `chrome://extensions` 开启开发人员模式，点击「加载已解压的扩展程序」选择 **`dist/ext-sidepad/`**（固定目录名、不带版本号，每次构建刷新）。
- 修改后请重新运行 `npm run build`，在扩展管理页点击「重新加载」，并手动检查侧边栏、设置页与 Service Worker 控制台。

```bash
npm run validate   # manifest/权限/CSP/安全/资源/文档/工作流静态校验
npm test           # node:test 单元测试
npm run check      # validate + test
npm run build      # 生成/刷新 dist/ext-sidepad/（插件源目录，不带版本号）
npm run package    # 先刷新 dist/ext-sidepad/，再生成 dist/ext-sidepad-<manifest version>.zip 并验证 zip 布局
```

## 提交规范

- 一个提交只做一件逻辑相关的事；提交信息使用祈使句简述目的（例如 `fix: handle empty category name`）。
- **每次改动都必须递增 `manifest.json` 的 `version`**（语义化版本：小改动/修复用 patch，较大的兼容功能用 minor，破坏性变更用 major），并同步更新 `CHANGELOG.md` 对应版本条目，不要把未发布改动留在 `Unreleased` 等待发布。
- 修改行为时同步更新测试、`README.md` 与 `CHANGELOG.md`（当前版本条目）。
- 每次运行 `npm run build` 或 `npm run package` 都会清理并重新生成 `dist/ext-sidepad/`（目录名固定为插件名 SidePad、不带版本号），这是浏览器中加载的插件源目录；`npm run package` 另外生成 `dist/ext-sidepad-<version>.zip` 并清理旧版本 zip。
- 不在提交中包含 `dist/`、`node_modules/`、个人浏览器配置、真实 DataRoost Token 或任何密钥。
- 版本号唯一来源是 `manifest.json` 的 `version`；不要在其他文件重复版本号。
- **插件显示名称**固定为 **SidePad**（侧边栏文档编辑工具）：`manifest.json` 的 `name` / `short_name`、浏览器扩展管理页、工具栏提示、命令说明、右键菜单、侧边栏/设置页标题与文案使用 SidePad。
- **项目与打包标识**仍按目录名保持 `ext-sidepad`：README 标题、`package.json` 名称、构建目录 `dist/ext-sidepad/`、发布包 `ext-sidepad-<version>.zip`、CI artifact `ext-sidepad-extension`、Release 标题 `ext-sidepad v<version>`，以及备份 `app` 字段/文件名、`chrome.storage` 键、SDK 适配器前缀、控制台日志前缀与许可证署名。不要把目录名用作显示名称，也不要用显示名称替换打包标识。`npm run validate` 会检查这些约定。

## 代码约定

- 界面使用原生 HTML/CSS/ES Modules，不引入框架或编译步骤（`npm run build` 仅按运行时白名单复制文件到 `dist/ext-sidepad/` 并校验）；需要新第三方库时优先选择 MIT 兼容许可证，将构建产物放入 `vendor/`，补充许可证文本、`vendor/README.md` 与 `THIRD_PARTY_NOTICES.md`，并且不得从远程 URL 加载代码。
- 纯逻辑放在 `lib/` 并保持可在 Node 中直接测试（不依赖 DOM/chrome）；`background.js` 独占资料库写入、DataRoost SDK 状态与 `chrome.alarms`；页面只通过 `chrome.runtime.sendMessage` 与后台通信。
- 禁止 `eval`、`new Function`、内联脚本、远程脚本、遥测或与功能无关的网络请求；`background.js` 不使用 `setInterval`（定时同步只用 `chrome.alarms`）。
- 同步触发遵循「本地优先、延迟联网」：本地编辑/分类/删除/导入等只写本地资料库和 SDK 本地 outbox，并标记 `localChangesPending`，**不得**因数据变化直接触发网络同步；联网同步只允许由定时 alarm、手动同步、安装/启动、保存配置、首次接入初始化和重试失败项触发（详见 README「数据同步机制」）。
- 权限保持最小集合：`permissions` 仅 `storage`、`alarms`、`contextMenus`、`sidePanel`；`host_permissions` 仅默认 DataRoost 地址 `http://127.0.0.1:8654/*`，任意其它地址通过 `optional_host_permissions: ["http://*/*", "https://*/*"]` 在设置页保存时按实际 origin 运行期请求（`chrome.permissions.request`），切换地址后释放旧的可选权限；不要预授权宽泛 host 权限，也不要写死其它地址。新增权限需在 PR 中说明必要性并更新 README。
- Token 不得写入日志、状态摘要、导出备份或页面回显；仅保存在 `chrome.storage.local` 的配置键中。
- 资源 ID 前缀约定：`doc` 集合中的每个资源 ID 固定为 `<类型前缀>-<唯一后缀>`，前缀必须等于代码里的业务类型名（当前为 `document-…`、`category-…`，见 `lib/records.js` 的 `RESOURCE_ID_PREFIXES`），不同资源类型不得共用前缀；禁止使用无前缀的纯随机串、纯自增序号或 UUID 裸值作为资源 ID。类型反推只解析第一个 `-` 之前的部分；新 ID 由 `createDocument` / `createCategory` / `createResourceId` 生成并随记录持久化，不得在渲染或同步重试时重新生成；冲突副本必须保留原前缀；旧 ID 迁移须确定性。新增资源类型或修改前缀时同步更新 `README.md`「资源 ID 前缀约定」对照表、`lib/records.js` 注释与测试。
- 用户可见文案使用简体中文；用户数据一律用 `textContent`/安全 DOM API 渲染，Markdown 预览必须经过 DOMPurify。
- 下拉控件统一使用 `js/dropdown.js` 的自定义组件，不使用原生 `<select>`（`npm run validate` 会检查）；图标使用内联 SVG，保持浅色/深色主题与禁用态样式一致。

## 拉取请求检查清单

- [ ] `npm run check` 通过；如改动打包相关文件，`npm run package` 通过。
- [ ] 在 Chromium 浏览器重新加载扩展并验证相关界面与 Service Worker 无报错/警告。
- [ ] 如改动 DataRoost 同步逻辑，按 README「验证清单」核对相关项目（离线/冲突/Token 失效等）。
- [ ] 未提交真实 Token、密钥或个人数据；未修改无关文件。
- [ ] 已更新文档与 `CHANGELOG.md`。
