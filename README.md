# dsh-plugins

我的 DeepSeek Harness (DSH) 插件集合（monorepo）。

## 插件列表

| 插件 | 说明 |
|---|---|
| [notes](./plugins/notes) | 本地 Markdown 笔记工具：侧栏面板 + 8 个 Agent 工具（浏览 / 搜索 / 新建 / 编辑 / 删除） |

## 目录结构

```
dsh-plugins/
  plugins/
    notes/          # 一个插件 = 一个文件夹
    <future-plugin>/
  LICENSE
  README.md
```

## 安装某个插件

每个插件都能单独安装：在 DSH 的 **Plugins（插件）→ Add plugin（添加插件）** 里选择对应插件的文件夹即可（或 `plugin_manager install_bundle <插件目录>`）。

## 新插件

新建 `plugins/<名字>/`，包含 `package.json` + `cordis.patch.yml` + 源码 + `locale/` + `icon.svg`，即可作为一个独立插件安装。

## License

[MIT](./LICENSE)
