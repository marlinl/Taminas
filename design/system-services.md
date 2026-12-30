# Taminas System Services 设计

本文档定义宿主机控制面核心服务 `taminas-services` 与前端网关进程 `taminas-ux`、受控命令行 `taminasctl` 及底层 Linux 系统接口（System Interfaces）之间的协作模型、UDS + Protobuf 通信契约、运行身份与请求鉴权边界，以及配置渲染与变更互斥机制。

---

## 一、管理控制面定位与双通道架构

在宿主机用户态中，`Taminas System Services`（进程 `taminas-services`）与原生 Linux `System Interfaces` 并列存在：前者聚合底层能力、维护持久化配置真源并统一鉴权；后者统称内核与基础系统自身提供的接口及工具（Netlink、`systemd` D-Bus、挂载系统调用、`procfs`/`sysfs`、`nmdctl`、`nft` 等），**无需在底层工具外面再包裹一层无状态的通用命令代理进程**。

系统提供 **Web** 与 **Shell** 两条管理通道，共享同一个内核与宿主机实时运行状态：

```text
  浏览器 (管理页与 HTTP API)                     Administrator SSH 登录
             │                                            │
             ▼                                            ├───▶ 只读诊断工具 (ip / lsblk / ...)
  ┌──────────────────────────┐                            │          │
  │       taminas-ux         │                            ▼          │
  │ (Web UI / HTTP / Router) │                     ┌────────────┐    │
  └────────────┬─────────────┘                     │ taminasctl │    │
               │ UX 专用 UDS + Protobuf            └──────┬─────┘    │
               │ (转发会话令牌)                           │ CLI 专用 UDS + Protobuf
               ▼                                          │ (内核 SO_PEERCRED 核验 UID)
  ┌───────────────────────────────────────────────────────▼──────────┐
  │                      taminas-services                            │
  │                                                                  │
  │   Identity & Auth    Storage & Share    Network & Router Sync    │
  │   Sandbox Supervisor                    Task Engine & Monitoring │
  └──────────────────────────────────┬───────────────────────────────┘
                                     │ 直接调用原生接口与受管渲染
                                     ▼
  ┌──────────────────────────────────────────────────────────────────┐
  │  System Interfaces: Netlink · systemd D-Bus · Syscalls · Tools   │
  │                     procfs / sysfs · nmdctl · nft · mount        │
  └──────────────────────────────────────────────────────────────────┘
```

- **双通道状态可见性**：例如管理员通过 Web 修改路由或查看网卡状态，`taminas-services` 通过 Netlink 操作内核；管理员从 SSH 执行 `ip route` 看到的是同一网络命名空间下的同一张内核路由表。即便管理服务重启或异常，受控 Shell 仍保留基础只读排障能力。
- **保存态与运行态区分**：若排障时外部直接改变了运行态（未写入主盘配置库），建议 Web 界面分别展示“主盘已保存配置”与“当前系统实际状态”，重启后始终以主盘配置真源为准。

---

## 二、本机控制接口（UDS + Protobuf）

`taminas-ux`、`taminasctl` 与 `taminas-services` 之间采用 **Unix Domain Socket（UDS）+ Protocol Buffers（Protobuf）** 进行本机进程间通信：

1. **传输隔离（零 TCP 暴露）**
   - 控制套接字仅创建在宿主机内存运行目录 `/run/taminas/` 下，按文件权限与连接入口拆分为**两个独立流式套接字**：
     - `/run/taminas/ux.sock`：仅供 `taminas-ux` 连接转发 Web 管理请求与订阅反向代理路由表。
     - `/run/taminas/cli.sock`：供宿主机登录的 `Administrator` 通过 `taminasctl` 连接执行受控管理命令。
   - `taminas-services` 不监听任何对外或回环的 TCP 端口。
2. **消息契约与职责边界**
   - 双方共享同一套 `.proto` 定义，严格约束请求参数、返回值、结构化错误码及异步任务标识。
   - **控制面与数据面分离**：UDS + Protobuf 仅传输状态查询、配置变更、任务启停与进度状态（例如触发 Mover 或阵列校验只传参数并返回 `task_id`）。大文件读写、SMB 共享流量、Mover 数据搬运、rclone 远端同步及反向代理转发的业务 HTTP 流量**一律不经过控制接口**。
3. **待原型确认项**
   - 具体 RPC 承载选型：轻量级自定义长度前缀分帧（Length-Prefixed Protobuf）对比 gRPC over UDS，结合长任务进度的服务端流式推送（Server Streaming）与断线按 `task_id` 续查需求在首个磁盘列表 + 任务控制原型中选定。

---

## 三、`taminas-services` 内部职责模块

`taminas-services` 为单一内聚的宿主机守护进程，内部按领域划分为五个模块：

| 内部模块 | 核心职责 | 调用的底层接口 / 依赖 |
| --- | --- | --- |
| **Identity & Auth** | 管理员登录认证（Argon2id）、Web 会话签发与吊销；主盘账户、角色、仓库组与沙箱 `subuid/subgid` 管理；内存 `/etc/passwd` 等文件合成 | `/var/lib/taminas` 身份库、单调时钟、内存 `/etc` 原子替换 |
| **Storage & Share** | 物理磁盘探测、启动盘排除与 WWN/UUID 交叉核对；Init 主盘格式化与挂载；NonRAID 阵列组装、校验、扩容与重建；`mergerfs` 聚合挂载；Samba / NFS 共享配置生成与热重载 | `sysfs`、`udev` 属性、`blkid`、`nmdctl`、`mount`/`mount_setattr`、`smbcontrol` / `systemd` D-Bus |
| **Network & Router Sync** | 管理网卡绑定与 DHCP/Link-Local 状态跟踪；`nftables` 双栈默认拒绝基线及主盘白名单扩展（`nft -c` 校验）加载；全局路由与 WireGuard 配置；mDNS 主机名与动态应用别名发布；汇集容器服务路由表推送给 `taminas-ux` 内置七层反向代理 | Netlink、`systemd-networkd`、`nft`、`wg`、mDNS 发布器 |
| **Sandbox Supervisor** | 管理 SSD 应用区两大持久化系统容器（Docker 引擎沙箱与管理员 Debian 系统容器）的生命周期、`systemd` slice 内存上限、授权目录挂载（ID-mapped mounts）与设备白名单（如 `/dev/dri`）；**单向只读/受控连接** Docker 沙箱内部 socket 以自动探测活跃 Web 容器及端口 | `systemd` D-Bus、LXC / 系统容器运行接口、沙箱单向暴露的 `docker.sock` |
| **Task, Telemetry & Logs** | 统一调度长耗时后台任务（磁盘初始化、NonRAID 校验/重建、Mover 文件归档、rclone 传输）并持久化任务状态；内置硬件与容器 cgroup v2 实时指标环形缓冲及低频历史落盘；统一路由查询主盘审计/告警日志、宿主机内存 `journald` 与 SSD 双沙箱/容器日志（详见 [监控与日志系统设计](monitoring-and-logging.md)） | 持久任务与趋势库、`procfs` / `sysfs` / cgroup v2、`smartctl -n standby`、`journald` 游标与沙箱 `docker.sock` 日志流 |

---

## 四、服务运行身份、请求鉴权与风险收敛

### 1. 运行身份与“零隐式 root 信任”

正常模式下，`taminas-services` 与 `taminas-ux` 均以宿主机 `root`（UID 0）启动（`taminas-ux` 需按动态管理口 IP 绑定特权端口 TCP 80/443，`taminas-services` 需执行挂载、Netlink 与阵列控制）；用户执行的 `taminasctl` 则继承当前 SSH 登录用户的普通非特权 UID。

**核心安全铁律：`taminas-services` 绝不因为 UDS 连接对端进程的 UID 是 0 就直接授予管理权限。**

| 请求入口 | 身份识别方式 | 鉴权与拦截规则 |
| --- | --- | --- |
| **Web → `taminas-ux` → `ux.sock`** | `taminas-ux` 仅做协议转换与会话凭据透传，不持有管理员特权令牌 | `taminas-services` 逐请求校验会话令牌有效性、来源条件与角色权限。未认证状态下，仅放行明确枚举的**设备发现状态查询、首次设置和登录认证**相关接口，首次设置仅在 `first-boot` 开放，其余管理 RPC 一律拒绝 |
| **SSH → `taminasctl` → `cli.sock`** | 内核级套接字凭据 [`SO_PEERCRED`](https://man7.org/linux/man-pages/man7/unix.7.html) | `taminas-services` 直接向内核读取连接进程的真实 `UID/PID`，忽略请求载荷中自报的任何用户名；核验该 UID 在主盘账户库中属于激活的 `Administrator` 角色。**显式拒绝 `UID 0` 通过 `cli.sock` 代发起管理员请求** |

所有状态变更操作均写入结构化审计日志，记录真实操作者账号、请求入口（Web 会话或 CLI 对端 UID）、操作类型、目标对象与执行结果；密码明文、密码哈希、会话令牌与云盘密钥严禁写入日志或任务记录。

### 2. `taminas-ux` 的进程权限收缩

虽然 `taminas-ux` 与 `taminas-services` 同在宿主机运行，但 `taminas-ux` 直接暴露在局域网 HTTP 入口且承担向内部容器转发流量的七层反向代理职责，攻击面显著大于纯本地的 `taminas-services`。

为防止 `taminas-ux` 出现逻辑或内存漏洞时攻击者绕过 `ux.sock` 直接操纵宿主机，启动配置须对 `taminas-ux` 施加 `systemd` 沙箱与能力集限制：

- **文件系统视图隔离**：`taminas-ux` 在正常流程中**不可访问** `/var/lib/taminas` 主盘身份库（密码哈希、云盘凭据、阵列元数据）及任何底层磁盘块设备 `/dev/sd*`、`/dev/nvme*`、`/dev/nmd*`（通过 `ProtectSystem=strict`、`PrivateDevices=yes`、`InaccessiblePaths=/var/lib/taminas` 隔离，仅放行 `/run/taminas/ux.sock` 与自身静态资源）。
- **最小化 Linux Capabilities**：仅保留绑定管理口 `80/443` 所需的 `CAP_NET_BIND_SERVICE`（或在 `systemd` Socket Activation / 动态端口重绑方案可行时直接降权至专用非特权系统账号运行），剥离 `CAP_SYS_ADMIN`、`CAP_SYS_RAWIO`、`CAP_NET_ADMIN` 等一切宿主机特权能力。

---

## 五、配置渲染流水线与精准变更互斥

### 1. 主盘结构化真源 → `/run` 原子渲染

宿主机所有受管服务（`systemd-networkd`、`nftables`、WireGuard、Samba、`mergerfs` 等）均不直接手改 `/etc` 原文件，统一采用以下两段式生效流水线：

1. **校验与持久化提交**：`taminas-services` 校验请求参数（以及白名单扩展槽如自定义 `nftables` 片段的语法与基线冲突），检查主盘 `schema_version` 兼容后，以事务/原子写更新 `/var/lib/taminas` 中的结构化配置库。
2. **渲染与热加载**：从配置库在内存 `/run/taminas/<service>/` 下生成完整目标配置文件，原子替换就位后通过 Netlink、服务专用重载命令或 `systemd` D-Bus 触发对应服务平滑应用；若加载失败则自动回滚并向调用方返回明确诊断错误。

### 2. 变更互斥锁的精确边界（不绑架容器生命周期）

为避免 Web 管理员、SSH `taminasctl` 与后台定时调度器同时修改底层存储结构导致阵列或文件系统损坏，`taminas-services` 在进程内维护**底层存储拓扑变更锁**，但其覆盖范围保持克制，不做跨界强耦合：

- **纳入互斥锁的操作**：磁盘分区与格式化、主盘 RAID1 重建、NonRAID 阵列组盘/扩容/校验/重建/停阵、数据盘与 `mergerfs` 的挂载与卸载、共享导出的启停切换。
- **锁的生命周期**：与后台实际存储任务的起止绑定，**绝不随发起请求的 HTTP 连接断开或 `taminasctl` 退出而提前释放**；并发冲突请求立即返回当前持锁任务 ID 与繁忙原因。服务异常重启后，须先核对内核实际挂载态、NonRAID 驱动状态与持久任务日志，确认一致后才重新开放变更。
- **明确不纳入此锁的操作**：
  - **SSD Docker 沙箱内的日常容器拉取、启停、Compose 更新与 `restart` 自愈重启**（除非正在卸载整个 SSD 应用区本身）；
  - **Mover 日常文件级归档任务**可与正常文件共享及 Docker 容器运行并存（Mover 自身按单文件“遇忙跳过”运行，仅在遇到阵列停阵、卸载目标盘等拓扑级变更时才优雅中断当前批次并让出拓扑锁）。
