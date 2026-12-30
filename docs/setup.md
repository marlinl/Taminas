# 在 Mac 上开发和验证 Taminas

日常改页面或系统服务，只需重建对应组件。验证完整启动流程时让虚拟机直接加载 ISO。到验收 USB 引导和真实硬件时再制作 U 盘。

**当前进度（2026-12-30）**　仓库只有规划文档。可以先准备开发实例和虚拟硬盘。下文的启动示例需要未来的 Taminas ISO，尚未实测。首轮假定发布目标为 amd64。

## 选择验证环境

| 改动 | 在哪里验证 | 通过条件 |
| --- | --- | --- |
| 页面、路由、业务规则 | macOS，使用模拟数据 | 能展示无盘、单盘和多盘状态 |
| UX、Services、共享协议 | OrbStack Debian 13 arm64 | 浏览器 → HTTP → UX → UDS + Protobuf → Services 的磁盘列表与 Linux 一致 |
| 内核、NonRAID、initramfs、只读启动 | QEMU 独立 amd64 虚拟机 | 从 ISO 冷启动，使用镜像自己的内核与模块 |
| USB、固件、HBA、SMART、休眠、吞吐和掉电行为 | 真实 NAS 与专用测试盘 | 记录硬件型号、版本和实测结果 |

本次开发机为 Apple Silicon、16 GiB 内存，已检查到 OrbStack 的 Debian 13 arm64 实例使用 systemd 和 OrbStack 内核。建议构建机与测试机分时运行。Apple Silicon 上同架构虚拟机可以使用硬件加速，运行完整 x86_64 系统可用 [QEMU TCG](https://www.qemu.org/docs/master/system/introduction.html)，速度较慢。频繁构建 amd64 镜像时可改用原生 amd64 Linux 构建机。

## 1. 准备日常开发环境

在 Mac 终端检查环境。需要预先安装 OrbStack，后续安装 QEMU 的示例使用 Homebrew。

```sh
uname -m
sysctl -n kern.hv_support
df -h "$HOME"
orb status
orb list
```

若还没有专用实例，创建一次。已有同名实例时先核对用途。

```sh
orb create -a arm64 debian:13 taminas-dev
orb -m taminas-dev cat /etc/debian_version
orb -m taminas-dev uname -rm
orb -m taminas-dev ps -p 1 -o comm=
orb -m taminas-dev lsblk -o NAME,TYPE,SIZE,ROTA,MODEL
```

预期 Debian 版本为 13.x，架构为 aarch64，PID 1 为 systemd。首个功能只读查询磁盘。代码就绪后，在此实例中运行 Linux 版 Services 和 UX，修改哪个进程就重新部署哪个。修改共享协议时同步生成双方代码。不要对 OrbStack 中看到的设备做初始化、组阵或故障注入。

## 2. 构建完整镜像（规划）

准备一台可写的 Debian 13 amd64 构建机。可在 Mac 上用 QEMU 安装一台独立的 Debian 虚拟机，也可使用远端 Linux。构建机负责产出 ISO，另启一台空白虚拟机验收，避免依赖构建机中已安装的工具和配置。

1. 按 [Debian Live 手册](https://live-team.pages.debian.net/live-manual/html/live-manual/the-basics.en.html) 准备 live-build。固定 Debian 包来源、版本与目标架构，生成最小根文件系统。
2. 构建 Linux amd64 版 UX 和 Services，加入 Web 资源、服务定义及启动配置。加入 NonRAID 时使用与目标内核匹配的头文件和构建配置。
3. 组装 SquashFS、内核、initramfs 和引导程序，输出 ISO。记录版本清单与 SHA-256，将 ISO 复制到 Mac 的 `~/.taminas/images/taminas-amd64.iso`。这是下文的示例路径。

详见[构建依赖与改动范围](development-and-build.md)。计划中的 `make dev`、`make test`、`make iso`、`make vm-start` 和 `make vm-test` 尚未实现。

## 3. 准备虚拟 NAS

在 Mac 安装 [QEMU](https://formulae.brew.sh/formula/qemu) 并检查工具。用独立目录保存虚拟盘，避免提交到仓库。

```sh
brew install qemu
qemu-system-x86_64 --version
qemu-img --version
mkdir -p "$HOME/.taminas/images" "$HOME/.taminas/vm/nas-01"
```

首次可以完全不挂数据盘。要验证选盘时，以下示例创建两块 32 GiB 系统候选盘和四块 100 GiB 数据候选盘。只对不存在的文件执行创建。qcow2 会随写入增长，虚拟容量合计 464 GiB，批量写入或制作快照前先检查 Mac 的实际剩余空间。

```sh
(
  set -e
  cd "$HOME/.taminas/vm/nas-01"
  for disk in nvme0 nvme1 hdd0 hdd1 hdd2 hdd3; do
    case "$disk" in
      nvme*) size=32G ;;
      hdd*) size=100G ;;
    esac
    if [ ! -e "$disk.qcow2" ] && [ ! -L "$disk.qcow2" ]; then
      qemu-img create -f qcow2 "$disk.qcow2" "$size"
    fi
  done
)
```

## 4. 从 ISO 启动（待镜像就绪）

以下 Mac 端示例假定 ISO 支持传统 BIOS 引导。仅支持 UEFI 的镜像需要另配匹配的 UEFI 固件和独立的变量文件。只挂专用虚拟盘，禁止传入 Mac 的真实块设备。

```sh
(
  set -e
  cd "$HOME/.taminas/vm/nas-01"
  iso="$HOME/.taminas/images/taminas-amd64.iso"
  test -r "$iso" || { echo "缺少镜像 $iso"; exit 1; }
  set -- -machine q35 -accel tcg -cpu max -smp 4 -m 4096 -boot order=d -cdrom "$iso"
  for disk in nvme0 nvme1; do
    set -- "$@" -drive "file=$disk.qcow2,format=qcow2,if=none,id=$disk" \
      -device "nvme,drive=$disk,serial=TAM-$disk"
  done
  set -- "$@" -device virtio-scsi-pci,id=scsi0
  for disk in hdd0 hdd1 hdd2 hdd3; do
    set -- "$@" -drive "file=$disk.qcow2,format=qcow2,if=none,id=$disk" \
      -device "scsi-hd,bus=scsi0.0,drive=$disk,serial=TAM-$disk,rotation_rate=7200"
  done
  qemu-system-x86_64 "$@" -nic user,model=virtio-net-pci,hostfwd=tcp:127.0.0.1:8080-:80
)
```

无盘测试时省略两个磁盘循环。单 SSD 测试时只保留 nvme0。4 GiB 是启动实验参数，不能据此确定产品最低内存。镜像需要包含对应的 NVMe、VirtIO SCSI 和网卡驱动。

从 Mac 打开 `http://127.0.0.1:8080/`。[QEMU 端口转发](https://www.qemu.org/docs/master/system/invocation.html) 只绑定 Mac 回环地址。若 UX 拒绝请求，检查虚拟机管理地址、防火墙和测试环境的 Host、Origin 允许列表，不关闭发行版校验。验证 `taminas.local` 和多网卡隔离时另建支持组播的测试网络。

## 5. 验收顺序

1. **首个里程碑**。无数据盘、无外网时从 ISO 启动，核对 `uname -m`、`findmnt /` 和服务状态。浏览器打开首次设置页，能列出 CPU、内存、网卡并正确报告无候选盘。暂不依赖 Docker、NonRAID 或已初始化的主盘。
2. **启动与持久化**。核对 `lsblk -o NAME,TYPE,SIZE,ROTA,SERIAL` 与虚拟硬件配置。用单 SSD 完成 Init，再用同一组虚拟盘重启，确认账号和配置保留。另用空白盘组验证双 SSD 镜像。检查只读挂载与内存加载，卸载并弹出虚拟光盘后验证服务可用。ISO 光盘引导不能覆盖真实 USB 的防误选和写入检查。
3. **存储与恢复**。用专用测试数据记录校验值，验证阵列、共享和 Mover。关机后保留整套虚拟盘副本，模拟缺一块数据盘启动，换入空盘并重建，再比对文件。升级回退前保留匹配的 ISO 和整套卷副本。
4. **真机验收**。使用已校验的同版镜像和专用 U 盘，按[启动与发行设想](boot-and-release.md)验证固件引导、启动盘保护、控制器识别和真实断电恢复。仿真吞吐量不作为产品性能指标。
