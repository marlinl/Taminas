# Taminas 操作系统整体架构

本文档定义 Taminas 操作系统的顶层分层结构、从通电引导到服务就绪的完整启动链路（Boot），以及运行态的内存持久化投影与权限隔离模型。各子系统的详细设计拆分为五个独立专篇：

- [存储逻辑设计](storage.md)：SSD 主盘区与应用区、HDD 数据池（NonRAID + mergerfs）、文件级遇忙跳过型 Mover 与共享权限。
- [Taminas System Services 设计](system-services.md)：`taminas-ux` 与 `taminas-services` 职责划分、UDS + Protobuf 控制接口、双通道鉴权与任务协调。
- [网络层设计](network.md)：`nftables` 双栈默认拒绝防火墙、无头启动本地发现、WireGuard 与面向内部沙箱的类 OrbStack 免端口反向代理网关。
- [Docker Service 与双沙箱容器环境设计](docker-service.md)：SSD 应用区“Docker 引擎沙箱 + 管理员 Debian 系统容器”双沙箱隔离、内部虚拟网络与 `docker.sock` 边界。
- [监控与日志系统设计](monitoring-and-logging.md)：CPU/内存细分/网速/磁盘实时流与低频历史采集（零唤醒休眠 HDD、直读 cgroup v2 容器指标），以及三层物理分流日志架构。

---

## 一、系统总体定位与分层架构

Taminas 基于 Debian 13 构建一套**只读 U 盘引导、全内存运行底座、本地磁盘状态持久化**的 NAS 操作系统。

系统在架构上严格切分为**“极简只读内存宿主机”**与**“SSD 应用区双沙箱”**两层：

- **宿主机底座（只读内存运行）**：仅保留 Linux 内核及模块、阵列与文件系统工具、基础共享服务（如 Samba）、防火墙、内置七层反向代理网关以及 Taminas 自研管理服务。**宿主机不内置 Docker 引擎，不开放 `apt` 写盘安装**，每次重启均还原为纯净的发行镜像基线。
- **SSD 应用区双沙箱（内核共享、目录与网络分家）**：在本地 SSD 应用区运行两个互相隔离的非特权持久化系统容器——一个专职承载原生 Docker Engine 与业务容器，另一个专职提供管理员日常 `sudo` / `apt` 的持久化 Debian 环境。两者均运行在独立的内部虚拟网络中，零占用宿主机端口。

```text
  局域网客户端 / 浏览器 (taminas.local / <app>.local / *.nas.home.arpa / SMB)
         │                                               │
         ▼ HTTP / HTTPS (:80/:443) & 控制通道             ▼ 文件协议 / 受控 SSH
┌────────────────────────────────────────────────────────────────────────────┐
│  宿主机用户态（只读内存镜像 uroot + 内存无状态 /etc 投影）                     │
│                                                                            │
│  ┌──────────────────────────────┐     ┌─────────────────────────────────┐  │
│  │  taminas-ux                  │     │  taminas-services               │  │
│  │  Web UI / HTTP API           │────▶│  存储 · 网络 · 沙箱编排 · 任务  │  │
│  │  内置七层反向代理 (Router)    │ UDS │  (调用 Netlink / D-Bus / 工具)   │  │
│  └──────────────┬───────────────┘     └────────────────┬────────────────┘  │
│                 │ 跨内部虚拟网直达容器 IP                │                   │
│  ┌──────────────┼──────────────────────────────────────┼────────────────┐  │
│  │ 存储与共享面 │  nmdctl · mergerfs · Mover · rclone · Samba / NFS     │  │
│  └──────────────┼───────────────────────────────────────────────────────┘  │
└─────────────────┼──────────────────────────────────────────────────────────┘
                  │ 内部私有虚拟网络 (独立 NetNS，不占宿主机端口)
        ┌─────────┴─────────────────────────────┐
        ▼                                       ▼
┌───────────────────────────────┐       ┌────────────────────────────────────┐
│  SSD 沙箱 A：Docker 引擎沙箱   │       │  SSD 沙箱 B：管理员 Debian 容器     │
│  (非特权系统容器 · 独立 NetNS) │       │  (非特权系统容器 · 独立 NetNS)      │
│  原生 dockerd + Compose       │       │  完整持久化 /usr /etc /var         │
│  └── 各业务容器 (AppData/卷)   │       │  管理员自由 sudo / apt / 常驻服务  │
└───────────────┬───────────────┘       └──────────────────┬─────────────────┘
════════════════╪══════════════════════════════════════════╪══════════════════
  内核态        ▼  Linux Kernel 6.12 (Debian 13)           ▼
  VFS · Btrfs / XFS / MD · NonRAID (md_nonraid) · FUSE · nftables · WireGuard
  Namespaces (User / Net / Mount / PID) · cgroups v2 · ID-mapped Mounts
══════════════════════════════════════════════════════════════════════════════
  物理介质： [只读启动 U 盘]    [SSD：主盘区 + 应用区 (+ 可选暂存区)]    [HDD 数据池]
```

---

## 二、系统如何启动（Boot 完整链路）

同版本、同架构的机器使用同一份只读 U 盘镜像启动，U 盘本身不保存任何本机身份或用户配置。通电后的引导过程分为四个阶段：

### 1. 固件加载与 `toram` 内存驻留

1. **UEFI 与引导器**从只读 U 盘加载匹配的 `vmlinuz`（内核）与 `initrd.img`（早期用户态 `initramfs`）。
2. **`toram` 复制与启动盘剥离**：`initramfs` 将 U 盘上的只读根文件系统镜像 `filesystem.squashfs` 完整复制到物理内存，记录启动介质的底层设备标识（整盘、分区及别名），随后**卸载启动 U 盘并将其从所有可写候选磁盘中永久剔除**。系统运行至刷机/关机全程对 U 盘零写入。

### 2. 无状态根目录组装与 `initramfs` 三态分流

在通过 `switch_root` 移交 `systemd`（PID 1）之前，`initramfs` 先将内存中的 SquashFS 只读挂载为宿主机根基线 `uroot`，并将宿主机 `/etc` 组装为 `OverlayFS(lower = uroot/etc, upper = 内存 tmpfs)`。随后加载本地存储驱动（`nvme`/`ahci`、`btrfs`、`md_mod`/`raid1`、`xfs`）只读探测本地 SSD 主盘签名，严格按三态分流：

```text
UEFI ─▶ vmlinuz + initramfs ─▶ toram 复制 SquashFS 并卸载 U 盘
                                    │
                       只读探测本地 SSD 主盘签名与状态
                  ┌─────────────────┼─────────────────┐
                  ▼                 ▼                 ▼
            [first-boot]        [normal]          [recovery]
            未发现主盘签名     唯一合规主盘且     缺少完成标记 / 多盘冲突 /
                               INIT_COMPLETED    RAID1 代数不明 / 版本不兼容
                  │                 │                 │
         保持纯内存默认 /etc  挂载 /var/lib/taminas   强制保持纯内存默认 /etc
         仅启防火墙/网络/mDNS 投影身份与账号后进 PID1 绝不执行盘上配置，仅开放恢复入口
         与 UX/Services 设置页 按序拉起共享与双沙箱
```

| 启动态 | 进入条件 | `switch_root` 前后行为 |
| --- | --- | --- |
| `first-boot`（首次初始化） | 本地未发现任何带有 Taminas 主盘签名的卷 | 不挂载任何本地盘，保持纯内存默认 `/etc`。仅拉起双栈默认拒绝防火墙、管理口网络、mDNS（`taminas.local`）、`taminas-services` 与 `taminas-ux`（并列提供首次初始化与找回已有主盘入口）；不启动 `sshd`、文件共享、NonRAID 与 SSD 沙箱 |
| `normal`（正常启动） | 发现唯一合规主盘、文件系统/RAID1 校验可读（Btrfs 双盘缺一盘时须核验幸存成员代数安全后才显式降级挂载并告警）、存在 `INIT_COMPLETED` 标记且配置 `schema_version` 兼容 | 将 SSD 主盘区挂载至 `/var/lib/taminas`，进入 `systemd` 早期阶段执行 `/etc` 身份投影与配置渲染，再按存储就绪状态拉起共享与 SSD 双沙箱 |
| `recovery`（保护性恢复） | 主盘缺少 `INIT_COMPLETED`（上次初始化中断）、发现多块冲突主盘、RAID1 代数/事件计数无法判定最新成员，或主盘配置版本高于当前旧 U 盘 | **强制退回纯内存默认 `/etc`，绝不挂载或执行盘上 `/etc` 内容**，防止残缺配置阻塞 PID 1 或未授信磁盘借钩子提权，仅开放只读诊断与恢复界面 |

引导菜单另保留“跳过宿主机白名单自定义扩展层”的启动项，供自定义防火墙或内核参数写错时一键排障。

### 3. 首次初始化闭环（Init）

新机首次处于 `first-boot` 时，管理员在局域网浏览器打开 `http://taminas.local/` 完成初始化，全程无需外网、证书或预装容器：

1. **指定 SSD 主盘**：选择单块 SSD 或两块 SSD 组建 RAID1（优先 NVMe，接受 SATA SSD，禁止使用 HDD 或启动 U 盘），建立主盘区并可按需预留同盘的 SSD 应用区与可选暂存区空间。
2. **创建 Administrator**：设置首个管理员账号与密码（仅存储 Argon2id 哈希）。
3. **确认配置与持久化身份**：确认选盘和写入范围后生成实例 UUID、`machine-id`、SSH Host Keys，连同当前确认的管理网卡绑定配置一并写入新主盘，`fsync` 落盘 `INIT_COMPLETED` 标记后自动重启进入 `normal` 模式。

### 4. `normal` 模式的按序启动编排

进入 `normal` 模式的 `systemd` 后，各层严格按依赖顺序就绪，局部故障不拖垮整体：

1. **早期系统准备（`sysinit`）**：从 `/var/lib/taminas` 绑定机器身份文件、合并生成内存 `/etc/passwd` 等账户文件，渲染受管服务配置并校验加载宿主机白名单扩展。
2. **防火墙与管理控制面**：先加载 `nftables` 双栈默认拒绝策略，再启用管理网卡、mDNS、`taminas-services`、`taminas-ux` 与受控 `sshd`。此时即便没有任何应用盘或 HDD 数据盘，Web 管理入口已完整可用。
3. **HDD 数据池与文件共享**：校验槽位与成员身份 → 组装 NonRAID 逻辑设备 → 挂载单盘文件系统 → 组装 `mergerfs` 聚合目录 → 开放 Samba / NFS 等共享导出与后台调度器。
4. **SSD 应用区与双沙箱**：核验 SSD 应用区原生文件系统已可写挂载（绝不在未挂载的空目录上初始化）→ 启动内部虚拟网桥 → 分别按资源组（`systemd` slice）拉起**管理员 Debian 系统容器**与 **Docker 引擎沙箱** → `taminas-services` 单向连接沙箱同步容器路由至宿主机七层反向代理。

---

## 三、系统运行态机制

### 1. 各存储介质的运行时职责与生命周期

| 位置 | 承载内容 | 运行期读写与升级行为 |
| --- | --- | --- |
| 只读启动 U 盘 | UEFI 引导器、`vmlinuz`、`initrd.img`、`filesystem.squashfs`（含匹配内核模块与 `/taminas/bin/*`） | 仅在启动早期 `toram` 读取一次，随后卸载；更换写有同版/新版镜像的 U 盘即可完成宿主机升级或回退 |
| 物理内存（RAM） | `uroot` 只读系统镜像副本、宿主机 `/etc` 内存可写层（tmpfs）、`/run` 渲染配置与控制套接字、`/tmp` | 重启即清空还原为当前 U 盘镜像出厂基线，杜绝跨版本升级时的陈旧配置残留 |
| SSD 主盘区（`/var/lib/taminas`） | 机器身份、账号与密码哈希库、结构化受管配置库、宿主机白名单扩展、NonRAID 阵列元数据、任务记录与受限系统日志 | 跨重启持久化，独立预留配额；在阵列与沙箱启动前挂载 |
| SSD 应用区 | 沙箱 A（Docker 引擎沙箱及 `/var/lib/docker`、镜像、卷、AppData/SQLite）与沙箱 B（管理员 Debian 系统容器独立 `/usr`、`/var`、`/etc`） | 直接挂载原生文件系统（XFS / Btrfs），独立于宿主机 U 盘镜像持久化与升级，排除 Mover 扫描 |
| HDD 数据池（及可选 SSD 暂存区） | 媒体、归档与共享仓库文件 | 单盘或经 NonRAID + mergerfs 管理；启用暂存的目录先写 SSD 暂存区，再由 Mover 按“遇忙跳过”归档至 HDD |

### 2. 无状态宿主机 `/etc` 的四类主盘投影

宿主机既不直接把本地盘挂作 `/etc`，也不向 `sudo` 放开任意宿主机 `/etc` 写入（`/etc` 内含 `systemd`、`cron`、`udev`、`ld.so.preload` 等大量宿主机 `root` 提权钩子，且宿主机 `/usr` 为只读，仅放开 `/etc` 也无法在宿主机装包）。`normal` 启动早期仅从 SSD 主盘向内存 `/etc` 和 `/run` 投影四类受控状态：

| 投影类别 | 代表内容 | 加载机制与设计目的 |
| --- | --- | --- |
| 机器固有身份 | `/etc/machine-id`、`/etc/localtime`、`/etc/ssh/ssh_host_*_key*` | 主盘原样保存，启动早期绑定或复制到内存 `/etc`，确保 DHCP 租约与 SSH 主机指纹跨重启和换 U 盘稳定 |
| Taminas 受管服务配置 | 网络与路由、WireGuard、基础防火墙、Samba/NFS 导出、七层反向代理、主机名 | 以主盘结构化配置库为唯一真源；镜像主配置固定 `include` `/run/taminas/<服务>/`，服务启动及变更提交时原子渲染生成 |
| Linux 账号与从属 ID | `/etc/passwd`、`group`、`shadow`、`subuid`、`subgid` | 镜像只读层仅保留 `UID < 1000` 系统内置账号；启动早期将当前镜像内置行与主盘保存的管理员、普通用户、沙箱映射段及仓库读写组合并写入内存 `/etc`，避免换新版 U 盘时遮蔽新增系统账号 |
| 宿主机白名单扩展槽 | 自定义防火墙片段（`nftables.d/*.nft`）、受控内核参数（`sysctl.d/*.conf`） | 仅开放明确列出的全局内核/网络扩展目录，须经 `taminasctl` 语法与核心基线冲突校验后才落盘并在开机自动加载 |

### 3. 身份、权限与运行环境边界

正常模式以**防止任何账号或容器取得宿主机 `root` 控制权**为安全基线，管理权限、容器运行环境与共享文件读写权限彼此独立：

| 身份 | 可用入口 | 权限边界 |
| --- | --- | --- |
| 宿主机 `root`（UID 0） | 正常模式仅供 `taminas-services`、`taminas-ux` 等自研后台服务运行；交互登录**仅限维护者在 `recovery` 模式使用** | 正常模式禁止 SSH、控制台或 `sudo` 进入宿主机交互式 root Shell；硬件缺盘或配置异常不会自动降级开放 root |
| `Administrator` | Web 管理页、宿主机受控 Shell（`taminasctl` 及只读诊断命令）、管理员 Debian 系统容器、Docker 引擎沙箱 | 通过 Web / `taminasctl` 经 `taminas-services` 鉴权后管理磁盘阵列、网络、共享与白名单扩展；在**管理员 Debian 容器**内拥有子系统完整 `sudo` 与 `apt`；在 **Docker 引擎沙箱**内管理 Compose 与容器应用。管理系统的权限不自动等同于无限制读取所有私有业务仓库 |
| 普通用户 | Samba / NFS / WebDAV / SFTP 等已启用的共享协议入口 | 无管理界面、无管理 API、无任何 Shell 或容器操作权限；仅按仓库读组/读写组授权访问指定共享目录 |

### 4. 资源隔离基线（面向 8 GiB RAM 无 swap 场景）

系统以 **8 GiB 物理内存、无 swap** 作为基础 NAS 与轻量沙箱负载的候选最低验证规格。宿主机通过 `systemd` cgroup v2 资源组（slice）将核心系统与扩展负载严格分层：

- **高优先级保护层**：`taminas-services`、`mergerfs` 及核心文件系统服务配置低水位内存保护（`MemoryLow`）与负值 `OOMScoreAdjust`。
- **受限应用沙箱层**：SSD 上的 **Docker 引擎沙箱**、**管理员 Debian 系统容器**以及后台传输工具（如 `rclone`）各自运行在独立限制的 `systemd` slice 下（设置 `MemoryHigh`、`MemoryMax` 与正值 `OOMScoreAdjust`）。当容器应用发生内存泄漏或峰值激增时，内核与 `systemd-oomd` 仅在对应沙箱内部回收进程，确保宿主机管理面、阵列校验与 SMB 共享持续可用。

---

## 四、仓库交付边界

Taminas 目标由单一源码仓库统一构建出一份可引导的混合 ISO 镜像（随附版本清单与校验摘要），首次启动与恢复流程不依赖外网或在线软件源：

| 规划目录 | 职责范围 |
| --- | --- |
| `design/`、`docs/` | 系统架构与各子模块设计规范、早期意图记录与验证路线图 |
| `boot/` | UEFI 引导配置、`initramfs` 的 `toram` 装载、主盘三态探测与无状态 `/etc` 组装脚本 |
| `system/` | Debian 13 最小宿主包清单、默认配置模板、官方 `systemd` 单元及 SSD 双沙箱基础模板配置 |
| `src/` | `taminas-services`、`taminas-ux`（内嵌编译后的前端静态资源与反向代理网关）、`taminasctl`、共享 `.proto` 与 Mover 任务实现 |
| `build/`、`tests/` | 版本快照锁定（Debian Snapshot）、内核与 NonRAID 外部模块编译、ISO 打包及虚拟机全链路回归测试 |
