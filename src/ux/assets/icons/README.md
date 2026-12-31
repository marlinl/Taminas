# Taminas 图标物料索引

根目录保存当前七枚 160 单位的细节版图标，[previous](previous/) 保存上一版 64 单位原稿。在 Vite 预览地址后加 `/#icons` 可切换对比，刷新后恢复新版。

项目自绘的 Dock 图标和标志各自保存为可单独打开的 SVG。下表直接引用原文件。[index.js](index.js) 负责将应用标识映射到图标，[main.js](../../main.js) 负责显示位置和顺序。

| 上一版 | 当前版 | 源文件 | 使用位置 | 标识 |
| --- | --- | --- | --- | --- |
| ![存储](previous/storage.svg) | <img src="storage.svg" width="64" alt="存储"> | [storage.svg](storage.svg) | 存储管理 | HardDrive |
| ![共享](previous/shares.svg) | <img src="shares.svg" width="64" alt="共享"> | [shares.svg](shares.svg) | 文件共享 | FolderOpen |
| ![应用](previous/apps.svg) | <img src="apps.svg" width="64" alt="应用"> | [apps.svg](apps.svg) | 应用管理 | Box |
| ![网络](previous/network.svg) | <img src="network.svg" width="64" alt="网络"> | [network.svg](network.svg) | 网络管理 | Network |
| ![任务](previous/tasks.svg) | <img src="tasks.svg" width="64" alt="任务"> | [tasks.svg](tasks.svg) | 任务中心 | ListChecks |
| ![日志](previous/logs.svg) | <img src="logs.svg" width="64" alt="日志"> | [logs.svg](logs.svg) | 系统日志 | ScrollText |
| ![设置](previous/settings.svg) | <img src="settings.svg" width="64" alt="设置"> | [settings.svg](settings.svg) | 系统设置 | Settings |
| ![几何标志](taminas.svg) | <img src="hamster.svg" width="64" alt="仓鼠标志"> | [hamster.svg](hamster.svg) · [taminas.svg](taminas.svg) | 桌面与首次设置顶栏、浏览器标签页 | brand |

2026-12-31 · 仓鼠候选稿基于仓库根目录的用户原画 `taminas_logo_mascot_1798522931687.jpg` 单独绘制，保留卷毛、腮红和瓜子。通过 `/#icons` 可切换系统标志，独立于 Dock 版本选择。刷新恢复仓鼠稿。

## 窗口控制（三古玉方印）

窗口左上角三枚控制键采用无金边、微圆角方形古玉印顶面（2026-12-30 定稿，设计探索见 [UX 意图](../../../../design/ux.md#窗口控制定稿三古玉方印) 与 [定稿对照图](../../../../design/window-controls/jade-square-glow.jpg)）。原稿为 64 单位独立 SVG，由 [index.js](index.js) 的 `jadeControl` 组合悬停符号与点击起莹发光层。

| 预览 | 源文件 | 玉石材质 | 使用位置与动作 | 标识 |
| --- | --- | --- | --- | --- |
| <img src="jade-close.svg" width="32" alt="关闭 · 昌化鸡血石"> | [jade-close.svg](jade-close.svg) | 昌化鸡血石（朱砂红带血脉纹） | 窗口左上第 1 枚 · 关闭 | close |
| <img src="jade-minimize.svg" width="32" alt="最小化 · 和田羊脂玉"> | [jade-minimize.svg](jade-minimize.svg) | 和田羊脂白玉（温润凝脂暖白） | 窗口左上第 2 枚 · 最小化 | minimize |
| <img src="jade-maximize.svg" width="32" alt="最大化 · 老坑正阳翠"> | [jade-maximize.svg](jade-maximize.svg) | 老坑正阳翠玉（饱满冰翠色根） | 窗口左上第 3 枚 · 最大化 / 还原 | maximize |

- **通用控件**　[controls.js](controls.js) 集中引用 [Lucide](https://lucide.dev/) 的对话框、表单与状态线条图标，安装版本见 [package-lock.json](../../package-lock.json)。窗口左上角三古玉方印与 Dock 自绘图标均在当前目录独立维护。
- **其他自绘素材**　[设备插画](../nas.svg) 用于系统设置，[山水壁纸](../landscape.svg) 保留为历史素材。桌面和首次设置默认使用纯浅色背景。
- **来源**　2026-12-30 从原型的 dock.js 和 main.js 拆出自绘图形。以后可按文件路径查看 Git 历史。视觉参考统一记录在 [UX 意图](../../../../design/ux.md)。
