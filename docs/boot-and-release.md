# 启动与发行设想

当前处于意图收集阶段。只读启动、内存运行、首次选盘和本地持久化是目标。以下组件组合、发行格式和恢复流程均为候选方案。

## 一份镜像，多台机器

正常模式使用 Administrator 管理。首次设置和故障恢复界面均不自动开放 root。自研系统服务以 root 运行，只有维护者在 Recovery 模式下可交互登录 root，详见[身份与权限](../ARCHITECTURE.md#身份与权限)。

同版本、同架构的机器使用相同的启动镜像。机器身份和用户配置随本地磁盘保留。更换写入同一镜像的 U 盘后，应能继续使用原有配置。

| 位置 | 保存的内容 | 生命周期 |
| --- | --- | --- |
| 只读 U 盘 | 引导程序、内核、早期启动环境、只读根文件系统及匹配的内核模块 | 制作或重刷时写入，正常启动、运行和关机均不写入 |
| 内存 | 系统镜像副本、宿主机无状态 `/etc` 临时层、`/run` 渲染产物和临时日志 | 重启即重建为镜像基线 |
| 本地配置存储（SSD 主盘区） | 主机身份文件、账号库、结构化配置库、宿主机白名单扩展（如自定义防火墙片段）、磁盘槽位、NonRAID 阵列元数据、Docker 引擎配置和持久日志 | 跨重启保留，在组装阵列前可读，主盘预留系统空间并限制日志用量 |
| SSD 应用盘 | 持久化管理员 Debian 系统容器（独立 `/usr`、`/var`、`/etc`）、Docker Root、镜像、卷、AppData 和数据库 | 原生文件系统，排除普通 Mover，与宿主机只读镜像升级解耦 |
| HDD 数据区 | 大容量共享文件 | 单盘或经 mergerfs 聚合，可接收来自 SSD 暂存共享的归档 |

## `initramfs` 三态启动分流

无论哪种模式，`initramfs` 在完成 `toram` 并卸载、排除启动 U 盘后，统一将宿主机 `/` 挂载为只读 `uroot`，并将宿主机 `/etc` 组装为 `OverlayFS(lower = uroot/etc, upper = 内存 tmpfs)`。随后在 `switch_root` 进入 `systemd`（PID 1）之前只读探测本地 SSD 主盘（内置 `nvme`/`ahci`、`btrfs`、`md_mod`/`raid1`、`xfs` 模块），按以下三态分流：

| 启动模式 | `initramfs` 判定条件 | `switch_root` 前后对 `/etc` 与服务的处理 |
| --- | --- | --- |
| `first-boot`（首次初始化） | 本地未发现任何带有 Taminas 主盘签名的卷 | 不挂载本地盘，保持纯内存默认 `/etc`。仅拉起双栈防火墙、管理网络、mDNS、`Services` 与 `UX`（并列提供首次设置与找回主盘）；跳过 `sshd`、共享服务、NonRAID 与容器 |
| `normal`（正常启动） | 发现唯一主盘、RAID1/文件系统校验可读、存在 `INIT_COMPLETED` 提交标记且配置 Schema 版本兼容 | 挂载主盘至 `/var/lib/taminas`，绑定 `machine-id`、SSH Host Keys 等机器身份文件；早期 `sysinit` 阶段合并生成内存 `/etc/passwd` 等账户文件，渲染受管配置与宿主机白名单扩展，再按序启动业务服务 |
| `recovery`（保护性恢复） | 主盘缺少 `INIT_COMPLETED`（上次中断）、多块主盘候选冲突、RAID1 代数/事件计数不明，或主盘配置版本高于当前旧 U 盘 | 强制退回纯内存默认 `/etc`，**绝不挂载或执行盘上 `/etc`**，仅开放恢复诊断入口，防止残缺配置卡死 PID 1 或未确认磁盘借 `/etc` 执行特权代码 |

Btrfs 双盘 RAID1 缺失一盘时默认挂载会失败，须在 `initramfs` 核验幸存成员代数安全后显式以 `-o degraded` 挂载并置降级告警；若无法确认最新成员则转入 `recovery`。引导菜单另保留“跳过宿主机白名单自定义扩展层”的排障启动项。

## Init 首次初始化

主盘是保存本机身份和管理状态的本地 SSD 卷，推荐双盘 RAID1，允许单 SSD。只读 U 盘继续承担启动职责。主盘必须在阵列启动前可访问，不能依赖 NonRAID、mergerfs 或 Docker。Init 可在所选 SSD 上为应用区和暂存区预留空间，确认时展示各区容量。完成后按需配置各区及 HDD 数据盘，无需额外 SSD，详见[三类存储与归档](storage-layout.md)。

| 阶段 | 用户操作和系统行为 | 未满足条件时 |
| --- | --- | --- |
| 发现 | 按[无头启动方案](first-boot.md)根据 `initramfs` 分流结果先加载双栈防火墙，启动 UX 和 Services，发布 taminas.local。`normal` 直接恢复服务；非 `normal` 只读展示磁盘与诊断状态 | `recovery` 展示冲突或中断原因。`first-boot` 并列显示首次设置和找回配置，不能仅凭缺盘判定新机 |
| 确认初始化人 | 在可信局域网或直连环境通过 HTTP 设置，建议通过本机控制台提供一次性 PIN，限制同一时间仅一个初始化会话 | 未配对不能写盘或创建管理员。无显示器设备的首次信任方式待定 |
| 指定主盘 | 选择两块独立 SSD 建立 RAID1 或选择单块 SSD，优先推荐 NVMe SSD，也接受 SATA 等其他 SSD。显示型号、容量、序列号、已有分区、用途以及[主盘文件系统与保护方式](storage-layout.md#主盘文件系统与耐用性) | 排除启动介质、HDD、阵列成员、在用盘。结合设备类型及旋转属性识别，介质不明时不自动接纳。无合格盘时允许重新扫描或恢复，不能完成 Init |
| 创建 Administrator | 设置管理员登录名、密码并确认密码。Administrator 是角色。可选登记 SSH 公钥 | 不提供通用默认密码，拒绝保留账号名和重名。提交前仅保留临时状态 |
| 确认与写入 | 展示选定磁盘及精确写入范围。若需分区或格式化，单独明确确认。Services 持锁复核稳定设备标识和占用状态，将新主盘临时挂载到私有目录准备状态区 | 仅选盘不写入。设备已变更或被占用则停止。不在运行中的 `first-boot` 系统上热替换宿主机 `/etc`，不得初始化其他盘或自动创建数据阵列 |
| 完成与重启交接 | 写入实例与卷标识、新生成的 `machine-id` 与 SSH Host Keys、首次启动期间确认的管理网卡与网络配置、管理员账号、稳定 UID/GID、角色与带盐密码哈希。读回验证后 `fsync` 写入 `INIT_COMPLETED` 标记，销毁配对凭据并触发重启进入 `normal` 模式 | 中断未写出 `INIT_COMPLETED` 时下次开机进入 `recovery` 核查，不开放正常登录、共享或容器，不自动重复格式化 |

密码只保存由成熟密码哈希库生成的验证值，建议采用 Argon2id 并按目标硬件校准成本。密码明文不得写入 U 盘、主盘、日志或任务记录。主盘身份库仅供受信服务访问。Web 与 SSH 使用同一管理员身份，SSH 认证方式另定。首次管理员不获得交互式 root。

## 正常启动和恢复

正常启动先核对主盘和完成标记，挂载主盘状态到 `/var/lib/taminas`，恢复身份及权限后分别检查应用盘和 HDD。Docker 要等应用盘可写，HDD 共享要等对应数据卷就绪，SSD 暂存共享单独核对卷身份。涉及未完成归档的目录先核对任务记录再开放，使用共享的应用最后启动。重插同版 U 盘无需重设密码。主盘缺失时保留只读发现和恢复入口，不自动发放新管理员对旧数据的权限。恢复界面与维护者的 Recovery root 分开认证。

配置存储须能在 NonRAID 启动前访问。若唯一的阵列配置放在依赖该配置才能挂载的阵列内，缺盘恢复将遇到循环依赖。参见 [NonRAID 的 Superblock 说明](https://github.com/qvr/nonraid/blob/main/docs/manual-management.md)。主盘应另有独立的受保护备份，RAID1 不替代备份。

## 哪些部分运行在内核中

| 运行位置 | 候选组件 | 职责 |
| --- | --- | --- |
| Linux 启动前 | UEFI、引导程序 | 加载内核和 initramfs |
| 内核态 | 磁盘驱动、md_nonraid、nonraid6_pq、Btrfs、XFS、Linux MD 等 | 块设备读写、阵列校验和重建、单盘文件系统 |
| 内核态 | SquashFS、OverlayFS、tmpfs、FUSE 内核接口 | 只读系统、临时可写层、与用户态文件系统通信 |
| 早期用户态 | initramfs 中的启动脚本、live-boot | 将镜像复制到内存并挂载根文件系统 |
| 用户态 | nmdctl、Taminas 管理服务、mergerfs、Mover、rclone | 发起阵列操作、合并目录、迁移和远端传输 |
| 用户态 | Web、HTTP、请求路由、Rootless Docker 守护进程及容器应用 | 管理入口和应用运行。容器共享宿主内核 |

若 Router 指网络路由，路由配置服务在用户态，常规 IP 转发由内核完成。具体范围待确认。

## 候选发行方式

优先验证可直接写入 U 盘的 Debian 13 Live 混合 ISO，随附摘要、签名、版本说明和对应源码及构建清单。内核与 NonRAID 模块一起构建和发布，目标机无需现场编译。

可用 [live-build](https://manpages.debian.org/trixie/live-build/lb_config.1.en.html) 生成混合镜像，通过 [live-boot](https://manpages.debian.org/trixie/live-boot-doc/live-boot.7.en.html) 的 `toram` 复制只读介质到内存，关闭通用持久化，单独加载 Taminas 本地配置。若采用本地根目录可写层，还需验证 initramfs 如何在挂载最终根目录前完成选层。只读根文件系统不能保证整只 U 盘零写入，需检查引导器、其他分区、日志和关机流程。

升级可先用另一只 U 盘启动新版，保留旧介质。若新版改变本地配置格式，回退前还需兼容旧格式或恢复升级前的配置快照。启动后是否支持直接拔盘，需在确认没有残留挂载和读依赖后再决定。

## 最小可用镜像里有什么

第一步以用户能在局域网打开管理页、列出磁盘和选择本地存储为准。建议把编译好的 HTML、CSS、JavaScript 和图标嵌入 `taminas-ux`。它通过 UDS + Protobuf 调用 `taminas-services`，对外提供 HTTP 服务和请求路由，浏览器执行前端代码。页面、字体等资源全部随镜像发布，首次启动不需要下载资源、启动容器或安装前端构建工具。若以后需要独立更新页面，也可以把静态文件放进同一镜像的 `/taminas/share/web/`。

[Debian 13 debootstrap](https://manpages.debian.org/trixie/debootstrap/debootstrap.8.en.html) 的 `minbase` 包含 required 级别的软件包和 apt，可作为核对基础依赖的起点。它本身不能直接从 U 盘启动。以下按功能列出候选组件，实际依赖和固件以目标硬件及启动测试为准。

| 目标 | 代表性组件 |
| --- | --- |
| 从 U 盘启动 | UEFI 引导程序、Linux 内核、initramfs、live-boot、磁盘和网卡驱动及必要固件 |
| 运行基础系统 | 动态加载器、libc 及依赖库、systemd、udev、sh、coreutils、mount、kmod |
| 局域网首次设置 | systemd-networkd 获取地址，lsblk、blkid 识别磁盘和文件系统，UX 提供页面和 API，Services 查询磁盘 |
| 按功能增加 | NonRAID 模块和 nmdctl、文件系统工具、mergerfs、Mover、rclone、文件共享服务、Docker |

## 目录示例

以下展示主要位置，省略引导器辅助文件和常规 Debian 目录。镜像内路径与开机后看到的路径分开看。

```text
启动 U 盘（amd64 UEFI 示例）
├── EFI/BOOT/BOOTX64.EFI
└── live/
    ├── vmlinuz
    ├── initrd.img
    └── filesystem.squashfs

启动后的系统 /
├── taminas/bin/taminas-ux         Web 静态资源、HTTP 和路由
├── taminas/bin/taminas-services   本机系统管理服务
├── taminas/systemd/               官方服务定义
├── usr/lib/systemd/system/        Debian 软件包服务定义
├── usr/lib/modules/               匹配内核的模块
├── etc/                           系统默认配置
├── dev/  proc/  sys/              设备与内核接口
├── run/  tmp/                     临时状态
└── var/lib/taminas/               选盘后挂载的本机持久化状态
```

首次设置前只用内存保存临时状态。确认本地存储已挂载后才保存配置。共享文件使用用户选择的目录，单盘可直接共享，多块 HDD 按需通过 mergerfs 合并。管理程序的状态目录不限定共享路径。
