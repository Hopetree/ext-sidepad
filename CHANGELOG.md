# 更新日志

本文件格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)（以 `manifest.json` 的 `version` 为准）。

## [Unreleased]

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
