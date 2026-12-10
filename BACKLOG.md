# Backlog

未来增强 / 待办（按插件分组）。

## notes 插件

- [ ] **通用化导入**：现在只做了一次性 Leanote 迁移脚本（`leanote-export/export.mjs`）。后续支持多来源导入，统一输出 Markdown + YAML front-matter：
  - Evernote（`.enex`）
  - 印象笔记（`.enex`）
  - Notion（Markdown/CSV 导出）
  - Obsidian / Bear / Apple Notes
  - 其它 Markdown 库（直接指 `notesDir` 即可，无需导入）
- [ ] **notesDir 配置 UI**：目前靠编辑 `cordis.patch.yml`；做成 DSH 设置里可改的配置项（需引入 schemastery 或等效方案，解决用户 bundle 不能裸 import 内置包的问题）。
- [ ] **改标题同步重命名文件**：目前标题存在 front-matter、文件名不变。
- [ ] **编辑器增强**：当前是纯文本 textarea；考虑 Markdown 预览 / 语法高亮 / 图片上传。
- [ ] **回收站恢复入口**：软删除进 `_trash`，目前无 UI 恢复。

## monorepo

- [ ] 推送 `dsh-plugins` 到 GitHub（`Yang-meow/dsh-plugins`）。
- [ ] 迁移本地目录到稳定位置（`~/Documents/dsh-plugins` 或云盘）。
