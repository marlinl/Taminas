# Docker Service 与双沙箱容器环境设计

本文档定义运行在 SSD 应用区上的容器与软件扩展架构：通过**“Docker 引擎沙箱 + 管理员 Debian 系统容器”双沙箱分离模型**，在保持宿主机只读极简、零端口占用与安全隔离的前提下，提供对标 OrbStack 的原生 Docker / Compose 使用体验。

---

## 一、设计目标与双沙箱分离架构

Taminas 不在只读宿主机镜像中直接内置和运行 Docker 守护进程，而是在 **SSD 应用区**上构建两个职责独立、彼此隔离的非特权持久化系统容器（System Containers）：

| 沙箱环境 | 运行定位 | 内部软件与持久化范围 | 为什么拆分为两个沙箱 |
| --- | --- | --- | --- |
| **沙箱 A：Docker 引擎沙箱**（`taminas-docker-sandbox`） | 标准化容器与 Docker Compose 应用运行底座 | 精简受管的系统容器底座 + 原生 `dockerd`、`containerd`、Docker CLI 与 Compose 插件；持久化 `/var/lib/docker`、镜像、卷与各应用 AppData | 环境干净稳定，专职跑容器业务；不因管理员手工做 `apt` 试验或改坏系统库而影响线上容器 |
| **沙箱 B：管理员 Debian 系统容器**（`taminas-admin-debian`） | 传统非 Docker Linux 软件、个人工具与排障环境 | 完整且独立持久化的 Debian 13 `/usr`、`/var`、`/etc` 与独立 `systemd`；Administrator 在其中拥有完整子系统 `sudo` 与 `apt` | 满足 `apt install`、编译排障、自定义常驻服务需求，同时既不污染只读宿主机，也不干扰沙箱 A 中的 Docker 服务 |

```text
  宿主机 (只读内存 uroot)
    ├── taminas-ux (七层反向代理网关 :80/:443) ──┐
    └── taminas-services ──────────────────────┼── 单向读取沙箱 A 的 docker.sock
                                               │   (同步活跃容器 IP/端口，不暴露宿主机接口)
  SSD 应用区 (原生文件系统：XFS ftype=1 / Btrfs) │
    ├───┬─▶ [沙箱 A：Docker 引擎沙箱 (非特权 LXC / Sysbox · 100.64.0.2)]
    │   │     ├── 内部 /run/docker.sock (仅沙箱 A 内可见，支持完整 docker compose)
    │   │     ├── bind mount ◀── SSD 应用区 /docker-root  (/var/lib/docker)
    │   │     ├── bind mount ◀── SSD 应用区 /appdata      (各应用配置与 SQLite)
    │   │     ├── ID-mapped  ◀── HDD 数据池 获授权共享目录 (如 /media 只读、/downloads 读写)
    │   │     └── 业务容器群 (172.18.x.y) ◀────┘ (网关跨虚拟网直连容器 IP:Port，宿主机零端口占用)
    │   │
    └───┴─▶ [沙箱 B：管理员 Debian 系统容器 (非特权系统容器 · 100.64.0.3)]
              └── 独立 /usr /var /etc + systemd (管理员自由 sudo / apt install)
```

### 该架构带来的四项核心收益

1. **宿主机 `toram` 镜像大幅瘦身**：只读 U 盘无需打包数百 MB 的 Docker Engine / containerd / Buildx 二进制文件，在 8 GiB 无 swap 硬件上显著节省常驻内存；且 Docker 引擎版本可在 SSD 应用区独立升级与回滚，无需重刷启动 U 盘。
2. **宿主机零端口占用、防火墙零污染**：Docker 引擎被完整封装在沙箱 A 的独立 Network Namespace 中，既不会抢占宿主机端口，也不会在启动和建网桥时篡改宿主机的 `nftables` 防火墙规则。
3. **保留 100% 原生 Docker Compose 生态**：在沙箱 A 内部运行的是原汁原味的官方 Docker Engine 与 Compose，无需被迫切换到存在边缘语法差异的替代运行时，社区现成的 Compose 模板无需大改即可运行。
4. **与 HDD Mover 彻底解耦**：容器服务全部运行在 SSD 应用区；即便业务容器挂载了 HDD 共享目录，HDD 侧的 Mover 也仅按文件级“遇忙跳过”独立工作（见 [存储逻辑设计](storage.md#四mover-文件迁移与冷数据归档与容器环境彻底解耦)），**绝不跨界暂停容器或干预容器的 `restart` 自愈策略**。

---

## 二、免端口访问与容器服务自动发现链路

配合 [网络层设计](network.md#四类-orbstack-的免端口应用发布与动态域名路由)，沙箱 A 内的 Web 容器无需在宿主机映射端口即可通过独立域名访问：

1. **容器启动（无需宿主机 `-p`）**：
   - 用户通过 Taminas Web 应用管理页部署应用，或直接进入沙箱 A 执行 `docker compose up -d`。
   - 即使模板中包含 `ports: ["8080:80"]` 甚至 `["80:80"]`，该端口也仅绑定在沙箱 A 的内部虚拟网卡 `100.64.0.2` 上，宿主机对外端口保持零占用。
2. **宿主机单向事件监听与端口识别**：
   - 宿主机 `taminas-services` 的 `Sandbox Supervisor` 模块从宿主机侧**单向连接**沙箱 A 运行目录下的 `docker.sock`（订阅容器 `start` / `die` 事件与网络元数据）。
   - **端口与域名确定优先级**：
     1. 优先读取用户在 Taminas Web 管理页或容器 `taminas.route.*` Label 中显式指定的目标域名与容器端口；
     2. 未显式标注时，自动提取容器在沙箱内发布的 HTTP 端口或 `EXPOSE` / 实际监听端口作为候选路由（支持在 Web 界面一键开关对外域名暴露或切换目标端口，避免多端口容器误暴露内部管理口）。
3. **网关路由与 mDNS 动态注册**：
   - `taminas-services` 将 `<应用域名> -> <容器可达虚拟 IP : 服务端口>` 增量推送给宿主机 `taminas-ux` 七层反向代理，并在局域网管理口同步广播 `<app>.local`（以及匹配 `*.nas.home.arpa` 等自定义泛域名）。
   - 容器停止或销毁时，自动摘除对应反向代理路由与 mDNS 别名。

> **特殊二层网络需求边界**：默认不支持业务容器使用宿主机 `network_mode: host`（在沙箱 A 内写 `network_mode: host` 共享的也只是沙箱 A 的 `100.64.0.2` 网络栈，而非宿主机物理网卡）。对于极少数强依赖局域网二层广播发现或独立局域网 IP 的容器（如特定智能家居桥接服务），留作后续专项评估受控 `ipvlan` / 独立子接口白名单，不破坏默认沙箱隔离。

---

## 三、`docker.sock` 与操作入口安全边界（沙箱内可用、对外封闭）

针对 `docker.sock` 兼具“生态刚需”与“高权限控制面”的双重属性，系统执行**“外层沙箱焊死逃逸上限、socket 仅留沙箱内部、默认不挂业务容器”**的三层防护策略：

### 1. 外层非特权沙箱锁死逃逸上限

- 沙箱 A 采用**非特权 User Namespace** 运行（例如将沙箱内 `UID 0..65535` 映射为宿主机高段非特权从属 ID `100000..165535`），剥离宿主机内核模块加载、裸块设备创建（`mknod`）与任意文件系统挂载能力。
- **文件系统物理不可见**：沙箱 A 的挂载命名空间内**完全不存在**宿主机主盘 `/var/lib/taminas`（密码哈希、机器密钥、阵列元数据）、不存在宿主机控制套接字 `/run/taminas/*.sock`、也不存在任何 `/dev/sd*`、`/dev/nvme*`、`/dev/nmd*` 块设备节点。
- 因此，即便攻击者利用沙箱内权限或通过沙箱内的 `docker.sock` 取得了沙箱 A 的“root”，其最大影响半径也被外层系统容器严格封死在沙箱 A 自身及已被显式授权挂载进沙箱的数据目录内，**无法穿透接管宿主机 Taminas 或破坏 NonRAID 阵列**。

### 2. `docker.sock` 的可见范围与单向控制

| 访问方向 / 主体 | 是否可访问沙箱 A 的 `docker.sock` | 规则说明 |
| --- | --- | --- |
| **外部网络（TCP）** | **严禁** | `dockerd` 仅监听沙箱内本地 Unix Socket，禁止开启 TCP 监听（`2375`/`2376`） |
| **宿主机 `taminas-services`** | **允许（宿主机 → 沙箱单向）** | 宿主机从外层挂载点单向读取沙箱 A 的 `/run/docker.sock`，用于发现容器状态、展示日志及执行 Web 端发起的容器编排；沙箱 A 内部无法反向看到宿主机的任何 socket |
| **沙箱 A 内部（Administrator）** | **允许** | 管理员受控进入沙箱 A 后可正常使用原生 `docker` 与 `docker compose` CLI，保留完整官方命令行体验 |
| **沙箱 B（管理员 Debian 容器）** | **默认隔离** | 沙箱 B 与沙箱 A 文件系统及运行目录彼此独立，不在沙箱 B 内跨沙箱直挂 `docker.sock` |
| **沙箱 A 内的业务容器** | **默认不挂载** | 反向代理、域名发现和日志查看已由宿主机网关原生提供，无需像 Traefik / Portainer 那样给业务容器挂载 `docker.sock` |

### 3. 沙箱内业务容器的横向隔离建议

- 在沙箱 A 内部，不同 Docker Compose 应用栈默认使用各自独立的自定义 bridge 网络，应用之间不默认互通。
- 若用户确需在沙箱 A 内自行部署强依赖 Docker API 的第三方监控面板（如 Homepage 状态展示），文档与模板引导使用**受限只读 Socket 代理**（仅放行 `GET /containers/json` 等只读查询，拦截创建容器、挂载目录与 `exec` 写接口），防止单个对外暴露的 Web 业务容器被攻破后，借 `docker.sock` 横向读取沙箱 A 内其他全部应用的 `/appdata` 数据库。

---

## 四、存储挂载、避免嵌套 OverlayFS 与硬件透传

### 1. 原生文件系统直挂（彻底规避“OverlayFS 套 OverlayFS”）

在系统容器内运行 Docker 最常见的性能与兼容性陷阱是“外层容器根文件系统是 OverlayFS，内层 Docker 又在上面跑 `overlay2`”（Linux 内核禁止或严重限制嵌套 OverlayFS，且会导致 SQLite `mmap`/文件锁异常）。Taminas 通过以下布局从根源规避：

| 沙箱 A 内部路径 | 宿主机实际存储来源 | 约束与目的 |
| --- | --- | --- |
| `/`（沙箱系统底座） | SSD 应用区上的原生目录或独立 Btrfs 子卷 | 不经过宿主机内存 `uroot` OverlayFS |
| `/var/lib/docker` | SSD 应用区专用子目录直接 **bind mount** | 使内层 `dockerd` 的 `overlay2` 或 `containerd` 快照器直接运行在单层原生文件系统（XFS 须满足 `ftype=1`，或 Btrfs 原生子卷）之上，零嵌套损耗；同时在 `daemon.json` 全局强制默认开启容器 `stdout/stderr` 大小封顶与自动轮转，使容器日志严格留在 SSD 应用区（详见 [监控与日志系统设计](monitoring-and-logging.md#三三层分流日志系统logging)） |
| `/appdata/<app>` | SSD 应用区专用子目录直接 **bind mount** | 存放各应用配置文件与 SQLite（主库、WAL、SHM 必须在同一原生文件系统内），**严禁把 AppData 放到 HDD `mergerfs` 或网络共享上** |
| `/shares/<repo>`（按需） | 管理员显式授权的 HDD 数据池共享目录（或 SSD 暂存目录） | 仅挂载获授权的具体仓库（如影视库以 `ro` 只读注入，下载目录以 `rw` 注入），配合内核 **ID-mapped mounts** 对齐宿主机仓库读写组 `UID/GID` |

### 2. 挂载就绪校验（防空目录误写）

- 启动沙箱 A 之前，`taminas-services` 必须核验 SSD 应用区卷 UUID、挂载 ID 与原生文件系统可写性；若 SSD 应用区缺失、未挂载或处于只读故障态，立即停用双沙箱并告警，**严禁在未挂载的空目录上自动创建 `/var/lib/docker` 把数据写进宿主机内存**。
- 当 SSD 应用区已就绪而部分 HDD 数据盘尚未就绪时：沙箱 A 与仅依赖 SSD 的容器可正常启动；引用了未就绪 HDD 共享目录的容器或绑定挂载项须等待对应共享挂载就绪（或通过禁止空挂载点回退保护阻断启动），避免应用往空挂载目录写入脏数据遮蔽后续真实挂载。

### 3. 硬件加速设备白名单（如核显硬解）

- 沙箱 A 默认启用严格设备 cgroup 白名单（仅提供 `/dev/null`、`/dev/zero`、`/dev/urandom`、`/dev/pts` 等标准虚拟字符设备），拒绝一切磁盘、USB 控制器或宿主机总线设备透传。
- 针对影音转码（Jellyfin / Plex）与 AI 相册（Immich）所需的 GPU 硬件加速，管理员可在 Taminas 管理面显式勾选“向 Docker 沙箱开放核显渲染设备”：由宿主机 `taminas-services` 按白名单将 `/dev/dri/renderD128`（及必要的 `card*` 节点与 `render`/`video` 组权限映射）安全注入沙箱 A，供内层容器通过 `devices: ["/dev/dri:/dev/dri"]` 按需调用。

---

## 五、内存预算与故障隔离

针对 **8 GiB RAM、无 swap** 的基础硬件目标，两个沙箱在宿主机侧分别归属独立的 `systemd` 资源控制组（cgroup v2委派）：

- `taminas-docker-sandbox.slice`：为整个 Docker 引擎沙箱设定总体 `MemoryHigh` 与硬上限 `MemoryMax`（随物理内存总容量扣除宿主机底座、NonRAID 与 `mergerfs` 预留余量后动态或按档位计算），并向沙箱内 `dockerd` 完整委派子 cgroup 树，使内层容器的 `--memory` 限制正常生效。
- `taminas-admin-debian.slice`：为管理员 Debian 系统容器单独设定内存与进程数配额（`TasksMax`、`MemoryMax`）。
- 两个沙箱进程树的 `OOMScoreAdjust` 均高于宿主机核心服务：一旦某个容器或编译任务耗尽配额，OOM Killer 严格在该沙箱内部终止超限进程，宿主机 Web 管理、阵列与 SMB 文件共享不受波及。

---

## 六、原型阶段重点验证项

1. **外层沙箱运行时选型实测**：在 Debian 13（Linux 6.12）最小系统上，对比 **非特权 LXC（`lxc.nesting=1` + UserNS + cgroup v2 委派）** 与 **[Sysbox](https://github.com/nestybox/sysbox)** 嵌套运行官方 Docker Engine（覆盖 `overlay2` 与 Docker 29 默认 `containerd` 镜像存储）的兼容性、打包体积与空闲常驻内存开销。
2. **跨虚拟网直连与源 IP 保留**：验证宿主机七层反向代理通过 `taminas0` 虚拟网桥路由至沙箱 A 内层容器子网（`172.18.x.y`）时的转发延迟、WebSocket 长连接稳定性及局域网客户端真实源地址传递。
3. **穿透双层命名空间的 ID-mapped mounts**：验证 HDD 单盘 XFS 及 `mergerfs` 聚合目录经宿主机 ID-mapped mount 注入非特权沙箱 A、再由内层 Docker bind mount 给固定 UID 容器（如 `UID 1000`）后的文件新建属主、目录 `setgid` 继承与 POSIX ACL 表现。
