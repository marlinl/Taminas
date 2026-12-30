# Taminas 整体架构

当前处于意图收集阶段。只读 U 盘、内存启动、首次选盘和本地持久化是项目目标。正常模式保护系统组件，管理权限与仓库访问权限分开。

## 系统管理架构

Taminas System Services 和 System Interfaces 并列位于用户态。前者聚合后者提供的能力，统一管理通过 Web 和 API 发起的操作。Shell 是独立的管理通道，管理员可以按 Linux 权限直接使用系统接口。

```text
       Taminas UX (Web / HTTP / Router)
               │ UDS + Protobuf               Shell (SSH / Console)
               │                                       │
               ▼                                       ▼
┌──────────────────────────────┐       ┌──────────────────────────────┐
│   Taminas System Services    │       │      System Interfaces       │
│                              │       │                              │
│   Storage   Network   System │──────▶│   Netlink   D-Bus   Syscalls │
│   Tasks     Monitoring       │       │   procfs    sysfs   Tools    │
└──────────────────────────────┘       └───────────────┬──────────────┘
 User space                                            │
───────────────────────────────────────────────────────┼──────────────
 Kernel space                                          ▼
                Linux Kernel · VFS · NonRAID · TCP/IP · WireGuard
```

图中横向箭头表示调用关系。System Interfaces 统称 Linux 提供的接口、系统服务接口和命令行工具，无需为它们再启动一个统一的代理进程。UX 和 Services 是两个本机进程，Services 内部各功能按职责划分。

| 管理事项 | Taminas System Services 统一处理 | System Interfaces 可用入口 |
| --- | --- | --- |
| 存储 | 汇总磁盘与阵列状态，协调挂载和文件迁移 | sysfs、挂载系统调用、nmdctl、mergerfs |
| 网络 | 管理网卡、地址、路由和 WireGuard 配置，核对生效状态 | Netlink、ip、wg |
| 系统服务 | 查询服务状态，按请求启停服务并返回结果 | systemd 的 D-Bus 接口、systemctl |

### 本机控制接口

Taminas UX 负责 Web 页面、HTTP 端口和请求路由。Taminas System Services 提供本机控制接口，负责校验操作权限、调用系统接口和管理任务。

- **传输**使用 Unix Domain Socket（UDS）。UX 作为客户端连接 Services，控制接口无需对外监听 TCP 端口。
- **消息**使用 Protocol Buffers（Protobuf）。双方共享 `.proto` 定义，编码请求、结果和错误。
- **范围**限于状态查询、配置变更、任务控制和进度查询。例如启动 Mover 时传递任务参数，返回任务标识。文件内容由 Mover 在存储位置之间直接搬运，不经过 UX 或控制接口。
- **待定**项包括 RPC 框架和消息分帧。若使用字节流，接收方需要识别消息边界。UDS + Protobuf 这项决定不预设 gRPC 或自定义协议。

### 服务运行身份与请求授权

正常模式下，所有 Taminas 自研系统服务均以宿主机 root（UID 0）运行，包括 `taminas-ux`、`taminas-services` 和独立部署的自研后台服务。用户启动的 CLI 继承登录账号身份。第三方运行时遵循各自的权限设计，Docker 继续使用 Rootless 模式。

| 调用入口 | Services 如何确定操作者 |
| --- | --- |
| Web → UX → UDS | UX 转发登录请求和会话凭据。Services 校验凭据、签发和撤销会话令牌，逐请求核验会话与操作权限。仅允许明确列出的发现、首次设置和登录操作在登录前执行 |
| SSH → taminasctl → UDS | CLI 以 Administrator 本人运行。建议 Services 在独立的 CLI 流式套接字上通过 [SO_PEERCRED](https://man7.org/linux/man-pages/man7/unix.7.html) 取得连接方 UID，映射本机账号并校验权限。拒绝 UID 0 通过该入口代替管理员，忽略请求自报的身份 |

Services 不因 UDS 对端是 root 就授予管理权限。审计记录实际操作者、入口、操作和结果，不记录密码或令牌。UX 在正常流程中不直接访问密码库或云盘密钥。

**风险边界**。两个 root 进程的职责划分无法单独实现凭据隔离。若 UX 具备完整宿主机权限，攻击者在其中执行任意代码就可能绕过 Services 直接操作系统。建议评估在保留 UID 0 的前提下限制 UX 的 [Linux capabilities](https://man7.org/linux/man-pages/man7/capabilities.7.html)、文件系统视图和设备访问，单独验证实际限制。

### 初始化和持久身份

管理页和 API 默认使用 HTTP，仅监听管理网卡的局域网 IP 和 TCP 80。首次设置不依赖证书或外网校时。

[Init](docs/boot-and-release.md#init-首次初始化) 从[局域网管理入口](docs/first-boot.md)开始，用户指定本地 SSD 主盘（推荐双盘 RAID1，允许单盘，优先 NVMe，排除 HDD，文件系统候选为 [Btrfs 与 XFS](docs/storage-layout.md#主盘文件系统与耐用性)），设置首个 Administrator 的登录名和密码。主盘持久化账号、角色、密码哈希和身份映射，写入完成标记后重启进入正常模式。缺盘、未完成或身份冲突时不得自动接管原有数据或挂载盘上 `/etc`。

### 无状态 `/etc` 与主盘持久化投影

宿主机采用现代不可变系统思路：运行时 `/usr` 和 `/taminas` 保持只读，宿主机 `/etc` 统一组装为 `OverlayFS(只读镜像 uroot/etc + 内存 tmpfs)`。未显式登记到主盘的宿主机 `/etc` 改动在重启后自动还原为当前镜像出厂基线，避免跨版本更换 U 盘时旧配置文件遮蔽新镜像改动。

正常启动时，系统从 SSD 主盘区 `/var/lib/taminas` 向宿主机 `/etc` 和 `/run` 投影四类持久化状态：

| 持久化类别 | 代表内容 | 主盘保存形式与加载机制 |
| --- | --- | --- |
| 机器固有身份 | `/etc/machine-id`、`/etc/localtime`、`/etc/ssh/ssh_host_*_key*` | 在主盘原样保存文件，启动早期绑定或复制到内存 `/etc`，保证机器身份、DHCP 租约和 SSH 主机指纹跨重启稳定 |
| Taminas 受管服务 | 网络地址与路由、WireGuard、基础防火墙、Samba 共享、反向代理、主机名 | 以主盘结构化配置库为唯一真源。镜像主配置固定 `include` 内存 `/run/taminas/<服务>/` 或 `/etc/<服务>.d/`，服务启动前自动渲染生成 |
| Linux 账号与从属 ID | `/etc/passwd`、`group`、`shadow`、`subuid`、`subgid` | 主盘保存 Administrator、普通用户、专用服务账号与仓库组。启动早期将当前镜像 `UID < 1000` 系统内置行与主盘记录拼合写入内存 `/etc` |
| 宿主机白名单扩展槽 | 自定义防火墙规则（如 `nftables.d/*.nft`）、受控内核参数（如 `sysctl.d/`） | 默认封闭宿主机 `/etc`，仅开放主盘白名单扩展子目录。经受控 CLI 校验语法与安全基线后落盘并开机自动加载，启动项支持一键跳过该层排障 |

宿主机不采用“黑名单锁死部分 `/etc`、其余放开 `sudo` 修改”的方案：一方面 `/etc` 内存在大量可触发宿主机 `root` 执行的钩子（如 `systemd`、`cron`、`udev`、`ld.so.preload`），黑名单无法守住提权边界，写错还可能阻塞开机；另一方面宿主机 `/usr` 为只读，仅放开 `/etc` 仍无法在宿主机直接安装软件包。

### 身份与权限

| 身份 | 入口 | 权限边界 |
| --- | --- | --- |
| root | 仅限维护者在 Recovery 模式使用 | 故障诊断、修复和恢复。正常模式禁止 SSH 和控制台直接登录 root |
| Administrator | 正常模式的 Web 管理、宿主机受控 Shell 和管理员 Debian 系统容器 | 通过 Web 或受控 CLI 管理存储、网络、共享和宿主机白名单扩展（如自定义防火墙规则）；在持久化 Debian 系统容器内拥有环境内 `sudo` 与 `apt` |
| 普通用户 | 获授权的 NAS 存储仓库（共享目录） | 仅按仓库授权读写文件，无管理界面、管理 API、Shell 或 sudo 权限 |

只有维护者在 Recovery 可交互登录 root。正常模式下 Administrator 和普通用户都不能取得宿主机 root 账号、通用宿主机 root Shell 或任意宿主机特权命令执行权限。配置缺失或磁盘故障可以触发恢复界面，但不能自动授予 root Shell。维护者如何进入和认证 Recovery 待定。

**提权边界**。正常模式以防止获得宿主机 root 为设计目标。Administrator 按操作提权，不授予任意命令执行或交互式 root Shell。涉及阵列、卸载、迁移和宿主机白名单扩展（如自定义防火墙规则校验与写入）的变更通过 Services 统一鉴权、互斥，Shell 通过本人身份运行的受控 CLI 发起这些请求，不直接放行底层特权命令或任意宿主机 `/etc` 写入。允许修改网卡配置不代表可以替换网络工具。特权入口不得执行管理员可写的宿主机程序、脚本或任意服务定义。具体授权清单需逐项验证，参见 [Debian sudoers 手册](https://manpages.debian.org/trixie/sudo/sudoers.5.en.html)。

**系统底座与持久化管理员子系统（内核共享、目录分家）**。正常模式下，宿主机内核、模块、Taminas System Services、System Interfaces 使用的系统工具及其运行库由只读发行镜像统一提供，宿主机不开放 `sudo apt install`。为满足管理员按传统非 Docker 方式安装和配置常驻服务（如 `apt install nginx`、修改 `/etc/nginx`、安装个人开发与排障工具）的需求，系统在 SSD 应用区提供独立的**持久化管理员 Debian 系统容器**（基于 `systemd-nspawn` 或 LXC）：该环境与宿主机共享内核，但拥有独立且完整持久化的 `/usr`、`/var`、`/etc` 和 `systemd`。管理员在子系统内可自由使用 `sudo`、`apt` 并修改子系统 `/etc`，服务随开机自动拉起，且与宿主机只读镜像升级完全解耦。

### 两条通道共享系统状态

例如，用户从 Web 查看路由时，Taminas System Services 通过 Netlink 读取内核路由表。管理员从 SSH 进入 Shell 后可以直接运行 `ip route`。在同一网络命名空间内，两条通道看到同一张路由表。即使管理服务停止，Shell 仍可独立排查网络。

Shell 直接修改运行状态不会自动更新 Taminas 保存的配置。建议 Web 分别显示已保存配置和实际状态。发现差异时是否采纳外部修改、何时重新应用已保存配置，留待场景确认。

### 共享和容器

文件客户端通过各协议服务访问仓库。Web、Shell 和调度器发起的受管存储变更必须由 Services 协调。后台任务互斥与客户端打开文件的检查分别处理。[三类存储](docs/storage-layout.md)分别为 SSD 主盘、SSD 应用盘和 HDD 数据盘。主盘区保存系统配置库、机器身份、宿主机白名单扩展、引擎配置和日志；应用区保存持久化管理员 Debian 系统容器、Rootless Docker Root、卷与 AppData。两区可共用一块 SSD 或一组双盘镜像，分别限制容量。NonRAID 和 mergerfs 仅用于 HDD 数据池，分别负责阵列校验和目录聚合。目录可按需启用 SSD 暂存共享，由 Mover 将冷数据归档到 HDD。Docker 随发行镜像提供，仅允许 Rootless 模式；非 Docker 传统软件装包放入持久化管理员 Debian 系统容器，两者均禁止向管理员开放宿主机 root 控制权。详见[协议、身份映射、Mover 与双容器环境](docs/shares-and-apps.md)。

## 一个仓库交付什么

仓库负责从源码和选定的 Debian 13 基础组件构建一个可启动镜像。镜像包含匹配的内核与模块、基础命令和库。计划将 Web 资源编入 `/taminas/bin/taminas-ux`，与 `/taminas/bin/taminas-services` 分别构建、统一发行。首次设置和恢复入口不依赖本地安装的软件、Docker 或外网。

| 建议的仓库位置 | 职责 |
| --- | --- |
| `docs/` | 项目意图、路线图和发行说明 |
| `build/` | 锁定组件版本，构建内核、模块、根文件系统和发行镜像 |
| `boot/` | 引导配置、initramfs 中的本地盘发现与根目录组装 |
| `system/` | Debian 包清单、默认配置、服务定义 |
| `src/` | Taminas 管理程序、Web 界面和存储任务 |
| `tests/` | 虚拟机启动、软件安装、升级回退和存储恢复测试 |

服务独立构建，发行时再与基础系统组装。详见[开发、构建与发布](docs/development-and-build.md)。

以上是职责规划，当前 `src/ux/` 提供基于模拟数据的界面原型。发布物和本机配置不纳入源码目录。镜像内部文件及内核态、用户态划分见[启动与发行设想](docs/boot-and-release.md)。

## 附录：早期宿主机 APT 方案对照

以下两种方案曾假设用户能直接修改宿主机软件包。保留它们用于比较部署与升级成本，表中的写入行为不代表当前 Administrator 的授权。正常模式以[身份与权限](#身份与权限)为准。

### 文件归属和用户修改范围

`uroot` 表示 U 盘发行镜像，`root` 表示本地持久化存储。`/` 是运行时根目录，`/root` 是 root 账号的家目录。下表讨论两种候选布局，均假设 `/taminas` 从内存中的发行镜像单独只读挂载。

| 路径或内容 | 完整本地根目录 | OverlayFS 根目录 | 谁修改、改什么 |
| --- | --- | --- | --- |
| 引导、内核、initramfs、匹配的 NonRAID 模块 | uroot | uroot | Taminas 随镜像发布，启动前提供匹配模块 |
| `/taminas/bin`、`/taminas/lib`、`/taminas/etc/defaults` | uroot | uroot | 发行方更新程序、私有依赖和默认值 |
| `/taminas/systemd/*.service` | uroot | uroot | 发行方维护服务定义，随程序更新 |
| `/run/systemd/system`、`/run/taminas` | RAM | RAM | 启动时注册官方服务、生成启动依赖和临时状态，每次重建 |
| `/bin`、`/sbin`、`/lib` | root 上的链接 | uroot 提供链接 | 指向 `/usr` 下对应目录，保留链接，无需单独维护 |
| `/usr/bin`、`/usr/sbin`、`/usr/lib`、`/usr/share` | root | uroot 基础文件 + root 改动 | 管理员通过 APT 安装、升级或删除 Debian 软件，dpkg 写入包文件 |
| `/usr/lib/systemd/system` | root | uroot + root | Debian 软件包提供的服务，随包更新 |
| `/usr/local`、`/opt` | root | uroot + root | 管理员手工安装的本机软件 |
| `/etc`、`/etc/systemd/system` | root | uroot + root | 管理员修改网络、软件配置、自定义服务和服务覆盖项，安装脚本也可写入 |
| `/var/lib/dpkg`、`/var/lib/apt` | root | uroot + root | 包管理器维护已安装记录与索引，用户不直接编辑 |
| `/var/lib/taminas` | 独立本地状态 | 独立本地状态 | 用户通过管理界面修改配置，服务保存机器身份和阵列元数据 |
| `/home`、`/root`、用户选择的共享及应用目录 | 本地盘 | 建议独立挂载本地盘 | 用户修改个人文件、Shell 配置和业务数据，独立备份 |
| `/tmp`、`/run` | RAM | RAM | 用户及程序写临时文件，重启清空 |
| `/dev`、`/proc`、`/sys` | 运行时 | 运行时 | 内核和设备管理服务提供，不从镜像复制 |

官方服务可在进入正式 systemd 前将 `/run/systemd/system/taminas-services.service` 链接到 `/taminas/systemd/taminas-services.service`，并建立目标启动关系。管理员在 `/etc/systemd/system` 的同名文件可以覆盖运行时注册，核心服务是否允许此类覆盖待定。参见 [systemd 单元查找顺序](https://manpages.debian.org/trixie/systemd/systemd.unit.5.en.html)。

### 方案一：完整本地 Debian 根目录

如果要求 `/usr`、`/etc` 和包数据库完全来自本地盘，需要在首次选盘后部署一次完整的 Debian 用户态。此方案改变了全内存运行目标，尚未选定。

1. **首次设置**。从 uroot 的内存副本运行 Web 界面。用户确认空白目标后，将干净的 Debian 根文件系统镜像解包到本地卷，保留权限、所有者、链接和扩展属性。同步部署 `/usr`、`/etc` 和匹配的 `/var/lib/dpkg` 等内容，不移动只读源文件，不复制运行中的虚拟文件系统。已有实例先识别和恢复，不覆盖。
2. **后续启动**。initramfs 挂载已有本地卷作为正式的 `/`，再挂载只读 `/taminas` 并注册服务。不再复制 Debian。硬盘不可用时从 uroot 进入恢复环境。
3. **用户更新**。`apt-get update` 刷新索引。`apt-get install tree` 将 [tree 的可执行文件](https://packages.debian.org/trixie/amd64/tree/filelist) 写入本地 `/usr/bin/tree`。由于 [merged-usr](https://manpages.debian.org/trixie/debootstrap/debootstrap.8.en.html)，`/bin/tree` 访问同一文件。升级已装包时，dpkg 根据各包的文件清单更新程序、库、服务和包记录。
4. **更换发行镜像**。更新启动组件及 `/taminas`，不重铺本地 Debian，不自动将 Debian 13 升为 14。本地系统安全更新需另行管理。新内核、模块、Taminas 和本地 systemd 的组合须验证兼容性。

### 方案二：内存基础系统与本地 OverlayFS 可写层

本节及其后的启动、安装和回退流程沿用原有的增量方案。首次选盘只初始化空可写层，未修改的 Debian 程序继续从内存读取。

用 `uroot` 指代 U 盘提供的基础系统，用 `root` 指代本地盘保存的系统改动。这两个名字只用来描述来源。程序始终从同一个根目录 `/` 访问文件。

```text
只读 U 盘                              用户选择的本地磁盘
引导器、内核、initramfs                 ├── root/<镜像 ID>/upper
└── uroot (filesystem.squashfs)        ├── root/<镜像 ID>/work
          │ 复制到内存                  ├── state/
          ▼                            └── 应用和用户数据（位置可选）
   只读基础层 lowerdir                     可写层 upperdir
          └──────────────┬───────────────────┘
                     OverlayFS
                         │
                         /  宿主机统一视图
```

最简单的部署只需一只启动 U 盘和一块本地盘。基础系统在内存中，本地安装的程序和依赖运行时仍会读取硬盘。正常运行依赖这块本地盘，不能在线拔掉它再切换成纯内存系统。

### 启动时选择根目录

1. 引导器加载内核和 initramfs。早期用户态将基础镜像复制到内存，挂载只读 SquashFS，读取基础镜像 ID。
2. **首次启动或显式恢复**时，用 tmpfs 作为临时可写层。启动网络和 Web 管理，允许用户选择本地盘或找回已有配置。发现不明配置或多个候选时，不自动执行盘上的程序，不格式化。
3. **首次选盘后**，在用户确认的存储上写入实例标识、配置及对应版本的空可写层，建议重启一次。临时模式不开放持久安装，避免安装结果随重启消失。
4. **正常启动**时，在 initramfs 中核对本地卷标识和镜像版本，挂载本地卷，组装 OverlayFS，再通过 `switch_root` 进入正式系统。无需在 systemd 和各服务运行后替换根目录。
5. 挂载独立的本机状态，恢复网络、阵列和共享，再启动依赖这些目录的应用。缺盘、版本不匹配或可写层不可用时进入临时恢复环境。保留一个可手动跳过本地层的启动选项，以处理本地软件破坏正常启动的情况。

只读 U 盘不记录用户选盘结果。本地卷上的标识可以帮助发现配置，但不能证明磁盘可信。首次接管、移动磁盘和自动信任的条件待定。早期启动所需的驱动必须随镜像提供。

### 本地盘保存什么

以下均为本地卷内的相对路径示例。底层目录只交给启动和挂载逻辑管理。

| 位置 | 内容 | 升级时如何处理 |
| --- | --- | --- |
| `root/<镜像 ID>/upper/` | 该版本下对系统目录的新增、修改和删除记录，含 APT 安装结果 | 仅与对应的基础镜像配对 |
| `root/<镜像 ID>/work/` | OverlayFS 工作目录，创建时为空，与 upper 位于同一文件系统 | 随对应层管理 |
| `state/` | 挂载到 `/var/lib/taminas`，保存本机身份、配置、阵列元数据和用户选装包清单 | 独立备份，按配置版本迁移 |
| 应用盘及数据盘 | SSD 应用盘保存应用持久数据和 Docker 卷，HDD 存放共享文件 | 独立于系统层，升级或重建时保留 |

本地系统层和阵列元数据必须能在阵列组装前访问。不要把整个 `/var` 独立挂到一个空目录，否则会遮住镜像中的 dpkg 数据库。运行时的 `/run`、`/tmp` 和临时日志可单独放在内存。

### 跟踪一次 apt-get install

假设基础镜像有 `ls`，没有 `tree`。用户在正常模式下执行 `apt-get update` 和 `apt-get install tree`。

| 统一视图中的路径 | 实际来源或写入位置 |
| --- | --- |
| `/usr/bin/ls` | 内存中的基础层，原文件不变 |
| `/usr/bin/tree` | 本地可写层新增的文件 |
| `/usr/lib/…`、`/etc/…` | 如有依赖库或配置变更，写入同一可写层 |
| `/var/lib/dpkg/status` | 初始来自基础层，首次修改时复制到本地层再更新 |
| `/var/lib/dpkg/info/`、`/var/lib/apt/` | 本地保存的包记录、索引及 APT 状态 |

相同路径优先使用上层文件，两个目录的内容会合并。删除下层文件时，上层记录隐藏标记（whiteout）。因此无需修改 PATH，也无需复制整个基础目录。mergerfs 只用于用户选择的数据目录合并。

**代价是宿主机所有普通根目录改动都会保留**，包括手工修改、包维护脚本和系统服务变更。只读 U 盘能保证原始镜像不被改写，即使独立挂载的 `/taminas` 保持只读，宿主机共享库和 systemd 覆盖配置仍可改变服务行为。若期望每次开机都恢复干净的宿主系统，应改用临时根层和独立的本地 Debian 容器安装软件，容器命令默认只在容器内可用。

### 升级与回退

- **同一镜像重启或更换 U 盘**，复用原有可写层。以基础镜像内容标识匹配，不能只看 Debian 大版本。
- **换新镜像**，建议新建可写层。旧层的库、隐藏标记和 dpkg 数据库可能遮住新版文件。用用户选装清单重新解析依赖并验证，保留旧层。离线重装需准备兼容的软件包及依赖，清单本身无法保证还原。
- **配置和数据迁移**，选装包清单无法恢复手改的 `/etc`、软件自行写入的 `/var/lib` 或其他用户文件。升级前要明确导出和恢复范围，不能自动丢弃旧层。直接使用命令行安装时，还需验证如何相对基础包清单识别新增、移除及固定版本的包。
- **回退**，旧镜像使用其原有可写层，另行确认共享配置和应用数据的兼容性。内核、initramfs 和 NonRAID 模块由镜像一起发布，宿主机 APT 更新范围及其限制方式待定。

### 早期方案的验证场景

用一只只读启动盘和一块测试盘，依次验证无盘打开 Web、选盘重启、安装和卸载工具、同镜像换盘、全新镜像启动及旧版本回退。每一步检查命令实际版本、dpkg 记录、本机配置、用户文件和启动介质写入情况。另测本地盘缺失、写满和安装中断后的恢复入口。

机制依据见 [Linux OverlayFS 文档](https://docs.kernel.org/filesystems/overlayfs.html)、[Debian 13 dpkg](https://manpages.debian.org/trixie/dpkg/dpkg.1.en.html) 和 [apt-get](https://manpages.debian.org/trixie/apt/apt-get.8.en.html)。
