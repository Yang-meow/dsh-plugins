# notes — DeepSeek Harness 笔记插件

一个本地 Markdown 笔记工具，作为 [DeepSeek Harness](https://www.deepseek.com/) (DSH) 插件运行。

## 功能

- **右侧栏「笔记」面板**：笔记本（文件夹）选择 → 笔记列表 → Markdown 渲染（代码块 / 表格 / 图片 / 列表）
- **维护笔记**：新建笔记、编辑、删除（软删除到 `_trash`）、新建笔记本
- **8 个 Agent 工具**，可直接对话操作：
  - 读：`note_list_notebooks` / `note_list_notes` / `note_read` / `note_search`
  - 写：`note_create_notebook` / `note_create` / `note_update` / `note_delete`

## 安装

```bash
git clone <本 monorepo 地址> dsh-plugins
```

然后：

- DSH 界面：**Plugins（插件）→ Add plugin（添加插件）→ 选择本目录**（`dsh-plugins/plugins/notes`）
- 或命令行：`plugin_manager install_bundle <dsh-plugins/plugins/notes 的绝对路径>`

安装后刷新页面，在右侧栏点「+」→ 选「笔记」。

## 配置 notesDir（笔记目录）

笔记目录默认是 `~/Documents/Notes`。要改成你自己的位置（例如云盘同步目录），编辑 `cordis.patch.yml`：

```yaml
- insert:
    - id: notes
      name: '@local/notes'
      config:
        notesDir: '/你的/笔记目录'
```

改完重新安装一次。换电脑时：笔记目录随云盘同步，插件 `git clone` 后重新安装、把 `notesDir` 指到同步目录即可。

## 笔记格式

- 笔记本 = 文件夹
- 笔记 = `.md` 文件 + YAML front-matter（`title` / `tags` / `created` / `updated` / ...）

数据是纯文本，任何编辑器/系统都能打开，不会被本插件锁死。

## 安全

- 不发起任何网络请求，不读取或存储任何密钥/凭据
- 所有读写都限定在 `notesDir` 目录内（已做路径穿越防护）
- Markdown 渲染前对 HTML 做转义，笔记内容无法注入脚本
- ⚠️ 笔记工具有权读写/删除 `notesDir` 里的文件，请把它指向你自己的笔记目录，不要指向敏感目录

## License

[MIT](../../LICENSE)
