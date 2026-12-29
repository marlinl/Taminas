# Taminas

Taminas 计划基于 Debian 13 构建一套 NAS 系统。目标是从源码构建精简的只读系统镜像，开机即可通过浏览器管理本地存储。

**当前阶段为意图收集和路线图梳理。** 仓库目前只有规划文档，尚无可运行版本。

- **启动与持久化**　从只读 U 盘将系统加载到内存，`initramfs` 按首次初始化、正常启动和保护性恢复三态分流。一块 NVMe 或 SATA SSD 即可完成 Init，主盘区和应用区可共盘。有两块 SSD 时推荐 RAID1。主盘文件系统候选为 Btrfs 和 XFS。宿主机 `/etc` 采用内存无状态层，启动早期从主盘投影机器身份、合成账号并渲染受管配置。更换启动 U 盘应能继续使用原有系统配置。
- **系统基础**　梳理 Debian 13 的最小只读宿主机集合、随系统发行的 Rootless Docker，以及位于 SSD 应用区的持久化管理员 Debian 系统容器（`systemd-nspawn` / LXC）。主盘区保存系统配置库、宿主机白名单扩展片段（如自定义防火墙规则）、引擎配置和日志；SSD 应用区保存持久化管理员子系统（独立 `/usr` 与 `/etc`）、Docker Root、卷和 AppData。
- **存储与迁移**　按目录选择直写 HDD 或先写 SSD 暂存共享，再由 Mover 将冷数据归档到 HDD。NonRAID 和 mergerfs 仅用于 HDD 数据池，前者管理阵列与校验，后者合并目录并为新文件选盘。Mover 迁移已有文件，rclone 连接远端。
- **管理入口**　首次设置和日常管理默认访问 `http://taminas.local/` 或管理网卡的局域网 IP。仅在可信网络使用，HTTP 不加密凭据。Taminas UX 提供 Web 和 HTTP API，通过 [UDS + Protobuf 本机控制接口](ARCHITECTURE.md#本机控制接口)调用 Taminas System Services。管理员也可通过 Shell 直接使用 Linux 系统接口。Web 界面随镜像发布，首次选盘前即可使用。
- **账号权限**　Taminas 自研系统服务以 root 运行。Administrator 通过 Web 和 SSH 管理，仅可按授权使用 sudo。普通用户只访问获授权的存储仓库。仅维护者在 Recovery 模式下可登录 root。

## 规划文档

- [整体架构](ARCHITECTURE.md) 说明管理通道、身份权限和仓库布局，附早期 APT 方案对照。
- [项目意图](docs/intent.md) 记录希望解决的问题、使用场景和待确认的边界。
- [三类存储与按目录归档](docs/storage-layout.md) 定义 SSD、Docker、HDD 的边界和资源预算。
- [无头启动](docs/first-boot.md) 说明 taminas.local、首次配对、网络防护和磁盘核对。
- [共享访问、Mover 与双容器环境](docs/shares-and-apps.md) 讨论客户端协议、权限映射、迁移一致性、Rootless Docker 与持久化管理员系统容器。
- [启动与发行设想](docs/boot-and-release.md) 区分内核态和用户态组件，讨论只读启动、首次选盘和发行介质。
- [开发、构建与发布](docs/development-and-build.md) 从磁盘列表功能说明服务如何独立开发、随系统镜像发布。
- [路线图](docs/roadmap.md) 按阶段列出需要回答的问题和预期产出。
