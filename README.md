# 世界书与预设工具箱

适用于 TauriTavern 2.3.0 的第三方前端扩展。整合世界书界面精简和排序、柏宝箱格式的聊天补全预设管理，以及 Preset Transfer 的双栏转移工具。

## 安装

1. 打开酒馆的 **扩展 → 安装扩展**。
2. 粘贴 `https://github.com/1842a-droid/TauriTavern-World-Preset-Toolkit`，安装并刷新或重开酒馆。
3. 点顶部的 **扩展**，展开 **世界书与预设工具箱**。面板和鸡尾酒位于同一栏。

世界书相关功能在酒馆原来的世界书编辑器里生效。预设管理面向 **聊天补全（OpenAI）**，先选中聊天补全预设并打开原生预设面板。

更新后可以从扩展管理停用鸡尾酒、柏宝箱和 Preset Transfer，再刷新酒馆。以前用柏宝箱分组并随预设保存的条目会自动识别，包括折叠、整组开关和收藏。分组行显示启用数量和条目总数。点组名或箭头折叠，点右侧图标控制整组开关、重命名或解散。

## 功能

- **世界书**支持按字段精简编辑界面，以及在自定义排序下使用指示线拖拽或轻量跟随拖拽。精简仅改变页面显示，关闭后恢复字段。
- **预设**沿用柏宝箱的预设优化设置顺序和命名，支持搜索标题及正文。点击条目右侧的「⋯」会在当前行展开收藏、入库、移除或删除、复制、移动分组等操作。编辑图标可直接显示在行内或收进「⋯」。编辑已有条目时可以使用 CodeMirror，并按设置自动保存预设。
- **备份**支持预设保存成功后自动备份、手动备份、查看 JSON、导出、恢复为新预设，以及按数量清理无备注备份。备份和跨预设条目库保存在当前设备的 IndexedDB 中，清理网页数据前可先导出需要保留的备份。
- **转移**打开 Preset Transfer 的原双栏界面，包含条目转移、拖放、批量编辑、比较、搜索、状态、正则绑定及导入导出。打开 **按分组转移**，选方向和分组，然后点 **复制整组** 或 **移动整组**。目标预设保留分组、条目顺序和启用状态，重名分组自动加后缀，酒馆内置条目留在源预设。

预设条目的分组以预设文件中的 `extensions.baibaiToolkit.presetPromptGroups` 为准。插件使用 TauriTavern 自带的 Token 统计和本机备份。

## 来源与构建

世界书与预设优化参考 [鸡尾酒](https://github.com/Lianues/cocktail) 与 [柏宝箱](https://github.com/baibai-git/ST-BaiBai-Tools)，在此仓库独立实现。转移界面及功能基于 [Preset Transfer 1.6.7](https://github.com/Lorenzzz-Elio/preset-transfer/tree/6e96e02)，保留其 [MIT 许可](src/transfer/LICENSE)。CodeMirror 及其依赖的许可见 [THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt)。

仓库包含可直接安装的浏览器脚本。开发时用 `npm ci` 和 `npm run build` 生成编辑器及转移工具的脚本和样式。可用 `node --test` 检查分组兼容与整组转移。
