# 安全策略

## 支持的版本

只有 `main` 分支上的最新版本（以及最新 GitHub Release）接收安全修复。当前版本为 `1.11.2`。

## 报告漏洞

请**不要**通过公开 issue 报告安全问题，也不要在 issue、日志或截图中粘贴真实 DataRoost Token、管理员密码或其他凭据。

请使用 GitHub 仓库的私密漏洞报告功能（仓库页面 → Security → Advisories → Report a vulnerability）。如果该功能尚未开启，请通过仓库维护者公开资料中的私下联系方式联系，并尽量包含：

- 受影响的版本 / 提交与浏览器版本；
- 复现步骤或最小概念验证；
- 影响范围（例如权限绕过、Token 泄漏、XSS、CSRF、数据丢失）；
- 你是否愿意公开致谢。

我们会在收到报告后尽快确认并评估修复；在修复发布前请勿公开细节。

## 安全边界与已知设计

- 扩展默认完全本地，仅在用户配置 DataRoost 后才访问所填写的服务地址；`host_permissions` 仅预授权默认地址 `http://127.0.0.1:8654/*`，其它任意地址通过 `optional_host_permissions` 在用户保存配置时由浏览器弹窗按实际 origin 授权，用户可拒绝或随时在扩展管理页撤销；切换地址后旧的可选来源权限会被释放。
- DataRoost 客户端 Token 保存在 `chrome.storage.local` 的 `sidepad:dataroost-config` 中（这是运行所需），不会写入日志、状态摘要、导出备份或页面回显。请注意：能够读取该浏览器配置文件或同一浏览器用户下扩展存储的本地攻击者可以获取 Token，这是浏览器扩展本地存储模型的固有限制。
- 文档内容属于用户本地数据；Markdown 预览通过 DOMPurify 清洗且不使用 `eval` / `new Function`，预览中的远程图片不会加载，链接仅允许 `http`、`https`、`mailto`。
- 扩展不向任何第三方发送遥测或数据；导入/导出完全在本地完成。
- 发布包不包含密钥；CI 使用 GitHub 自动提供的 `GITHUB_TOKEN` 创建 Release，不需要额外 secrets。

## 依赖安全

第三方库以固定版本打包在 `vendor/` 中（见 `vendor/README.md` 与 `THIRD_PARTY_NOTICES.md`），升级时请核对许可证与上游安全公告，并在 Chromium 中重新加载验证。
