import { brand, dockIcon, compareIcons } from "./assets/icons/index.js";
import { icon, paint } from "./assets/icons/controls.js";
import "./style.css";
import "./matte.css";
import nas from "./assets/nas.svg";
import { setup, drives as candidates } from "./setup.js";
import { desktop } from "./windows.js";
const pages = [
  "系统设置",
  "存储管理",
  "文件共享",
  "应用管理",
  "网络管理",
  "任务中心",
  "系统日志",
];

const symbols = [
  "Settings",
  "HardDrive",
  "FolderOpen",
  "Box",
  "Network",
  "ListChecks",
  "ScrollText",
];
const link = (id, label = "查看全部") =>
  `<button class="link" data-nav="${id}">${label}${icon("ChevronRight")}</button>`;
const badge = (s = "运行正常", ok = true) =>
  `<span class="badge ${ok ? "" : "idle"}">${s}</span>`;
const pools = [
  [
    "HDD 数据池",
    "Database",
    "14.4 TB",
    "24 TB",
    60,
    "NonRAID · 3 块数据盘 + 1 块校验盘，mergerfs 聚合目录",
  ],
  [
    "SSD 应用区",
    "Box",
    "272 GB",
    "640 GB",
    42.5,
    "双 NVMe 镜像 · Docker、AppData 和管理员 Debian 子系统",
  ],
  [
    "SSD 主盘区",
    "Server",
    "24 GB",
    "128 GB",
    18.75,
    "双 NVMe 镜像 · 配置、账号、日志和任务记录",
  ],
  [
    "SSD 暂存区",
    "Archive",
    "48 GB",
    "232 GB",
    20.7,
    "双 NVMe 镜像 · incoming/movies 等待 Mover 归档",
  ],
];
const tasks = [
  ["媒体文件归档", "Archive", "Mover · 暂存区 → Movies", "运行中"],
  ["云端备份", "Cloud", "rclone · Documents", "已完成"],
  ["阵列校验", "ShieldCheck", "NonRAID · HDD 数据池", "已完成"],
];
const apps = ["Jellyfin", "Immich", "qBittorrent", "Debian 13"].map((name) => ({
  name,
  running: true,
}));
const logs = [
  ["14:20", "Mover", "开始归档媒体文件"],
  ["13:40", "rclone", "Documents 备份完成"],
  ["09:05", "NonRAID", "校验完成，未发现错误"],
  ["08:30", "系统", "Administrator 已登录"],
];
const disks = Array.from({ length: 6 }, (_, i) => [
  i < 2 ? "NVMe " + (i + 1) : "HDD " + (i - 1),
  i < 2 ? "主盘区 / 应用区 / 暂存区" : i === 5 ? "校验盘" : "数据盘 " + (i - 1),
  i < 2 ? "1 TB" : "8 TB",
  [41, 39, 32, 34, 33, 31][i] + " °C",
  badge("健康"),
]);
let range = 0;
const app = document.querySelector("#app"),
  dialog = document.querySelector("dialog");
function storage() {
  return volumesForHost()
    .map(
      ([name, s, used, total, pct], i) =>
        `<button class="pool p${i}" data-pool="${i}"><span class="tile">${icon(s)}</span><div><div class="row"><b>${name}</b><span><strong>${used}</strong> / ${total}</span></div><div class="track"><div style="width:${pct}%"></div></div></div></button>`,
    )
    .join("");
}
function table(headers, rows) {
  return `<div class="scroll"><table><thead><tr>${headers.map((h) => "<th>" + h + "</th>").join("")}</tr></thead><tbody>${rows.map((r) => "<tr>" + r.map((c) => "<td>" + c + "</td>").join("") + "</tr>").join("")}</tbody></table></div>`;
}
function card(title, body, action = "", cls = "") {
  return `<section class="${cls}"><div class="row heading"><h2>${title}</h2>${action}</div>${body}</section>`;
}
let config;
function volumesForHost() {
  return config
    ? [
        [
          "SSD 主盘区",
          "Server",
          "1.6 GB",
          "128 GB",
          1.25,
          config.fs +
            " · " +
            (config.selected.length === 2 ? "双盘 RAID1" : "单盘") +
            " · 系统配置和日志",
        ],
      ]
    : pools;
}
function device() {
  const stats = [
    ["Cpu", "CPU", 18, "%"],
    ["MemoryStick", "内存", 42, "%"],
    ["Thermometer", "温度", 41, "°C"],
  ];
  return `<section class="device"><div class="machine"><img src="${nas}" alt="四盘位 NAS"><div><h2>Taminas NAS</h2><p>taminas.local</p><div class="uptime">${icon("Clock")} ${config ? "刚刚启动" : "已运行 12 天 6 小时"}</div></div></div>
 <div class="stats">${stats.map(([s, n, v, u]) => `<div><span>${icon(s)}${n}</span><strong>${v}<small>${u}</small></strong></div>`).join("")}</div></section>`;
}
function graph(page) {
  const values = [0, 1].map((k) =>
    Array.from({ length: 61 }, (_, i) => {
      const x = i + range * 13 + k * 20;
      return Math.round(
        (k ? 20 : 53) +
          (k ? 6 : 14) * Math.sin(x * 0.29) +
          Math.sin(x * 0.82) * 6 +
          Math.cos(x * 2) * 4 +
          Math.max(0, Math.sin(x * 0.54)) * (k ? 7 : 19),
      );
    }),
  );
  const times = ["近 1 小时", "近 6 小时", "近 24 小时"];
  const body = `<div class="speeds">${["下载", "上传"].map((t, i) => `<span>${icon(i ? "ArrowUpRight" : "ArrowDownLeft")}${t} <strong>${values[i][60]}</strong> MB/s</span>`).join("")}</div>
 <div class="plot"><div class="axis">${[100, 75, 50, 25, 0].map((n) => "<span>" + n + "</span>").join("")}</div><svg viewBox="0 0 600 150" preserveAspectRatio="none" role="img" aria-label="下载和上传速度 MB/s">
 ${[0, 1, 2, 3, 4].map((i) => `<path d="M0 ${i * 37.5}h600" stroke="#dce4ef" stroke-dasharray="4 4"/>`).join("")}
 ${values
   .map((points, k) => {
     const color = k ? "#13b79b" : "#006ca3";
     const d = points
       .map((v, i) => (i ? "L" : "M") + i * 10 + " " + (150 - v * 1.5))
       .join(" ");
     return `<defs><linearGradient id="g${page}-${k}" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".23"/><stop offset="1" stop-color="${color}" stop-opacity=".01"/></linearGradient></defs><path d="${d}V150H0Z" fill="url(#g${page}-${k})"/><path d="${d}" fill="none" stroke="${color}" stroke-linejoin="round" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
   })
   .join("")}</svg></div><div class="time">${Array.from(
   { length: 7 },
   (_, i) => {
     const m = (1440 + 870 - (6 - i) * [10, 60, 240][range]) % 1440;
     return (
       "<span>" +
       String(Math.floor(m / 60)).padStart(2, "0") +
       ":" +
       String(m % 60).padStart(2, "0") +
       "</span>"
     );
   },
 ).join("")}</div>`;
  return card(
    "网络流量",
    body,
    `<select aria-label="流量时间范围">${times.map((t, i) => `<option ${i === range ? "selected" : ""}>${t}</option>`).join("")}</select>`,
    "traffic",
  );
}
function jobs(full = false, items = tasks) {
  return items
    .map(
      ([name, s, desc, status], i) =>
        `<div class="task"><span class="tile">${icon(s)}</span><div><div class="row"><b>${name}</b>${i ? "<em>" + icon("Check") + status + "</em>" : '<em class="blue">' + status + " · 68%</em>"}</div><p>${desc}</p>${i ? "" : '<div class="track"><div style="width:68%"></div></div>'}</div>${full && !i ? `<button class="action" data-task>${status === "运行中" ? "暂停" : "继续"}</button>` : ""}</div>`,
    )
    .join("");
}
function content(page) {
  const drives = card(
    "物理磁盘",
    table(
      ["设备", "用途", "容量", "温度", "状态"],
      config
        ? candidates.map(([n], i) => [
            n,
            config.selected.includes(i) ? "主盘区" : "未分配",
            "1 TB",
            "39 °C",
            badge("健康"),
          ])
        : disks,
    ),
  );
  const volumes = card(
    "存储空间",
    storage(),
    page ? "" : link(1, "管理存储"),
    "volumes",
  );
  if (config && [2, 3, 5].includes(page))
    return card(
      ["", "", "尚未创建共享目录", "尚未配置应用区", "", "暂无运行中的任务"][
        page
      ],
      link(1, "查看存储"),
    );
  if (config && page === 0)
    return (
      '<div class="grid">' +
      device() +
      volumes +
      "</div>" +
      systemInfo() +
      drives
    );
  switch (page) {
    case 0:
      return (
        `<div class="grid">${device()}${volumes}${graph(page)}${card("近期任务", jobs(), link(5))}</div>` +
        card(
          "系统日志",
          table(["时间", "来源", "事件"], logs.slice(0, 3)),
          link(6),
        ) +
        systemInfo()
      );
    case 1:
      return volumes + drives;
    case 2:
      return (
        card(
          "共享目录",
          table(
            ["名称", "协议", "写入策略", "访问权限"],
            [
              ["Movies", "SMB", "SSD 暂存 → 每日 03:00 归档", "媒体组 · 读写"],
              ["Photos", "SMB", "直写 HDD", "家庭组 · 读写"],
              ["Documents", "SMB", "直写 HDD", "管理员 · 读写"],
            ],
          ),
        ) + card("归档任务", jobs(true, tasks.slice(0, 1)), link(5))
      );
    case 3:
      return card(
        "应用与运行环境",
        table(
          ["应用", "运行环境", "存储", "状态", "操作"],
          apps.map(({ name, running }, i) => [
            name,
            i === 3 ? "管理员系统容器" : "Rootless Docker",
            "SSD 应用区",
            badge(running ? "运行中" : "已停止", running),
            `<button class="action" data-app="${i}">${running ? "停止" : "启动"}</button>`,
          ]),
        ),
      );
    case 4:
      return (
        card(
          "网络接口",
          table(
            ["接口", "用途", "IPv4 地址", "链路"],
            [
              ["eth0", "管理网络", "192.168.1.20", "2.5 Gbps"],
              ["eth1", "数据网络", "192.168.2.20", "10 Gbps"],
              ["wg0", "WireGuard", "—", "未启用"],
            ],
          ),
        ) + graph(page)
      );
    case 5:
      return card("后台任务", jobs(true));
    case 6:
      return card("最近事件", table(["时间", "来源", "事件"], logs));
  }
}
function systemInfo() {
  return card(
    "系统信息",
    table(
      ["项目", "当前配置"],
      [
        ["主机名", "taminas.local"],
        ["管理地址", "http://192.168.1.20"],
        ["系统基础", "Debian 13 · amd64"],
        ["启动方式", "只读 USB · 内存运行"],
        ["当前身份", config?.name || "Administrator"],
        ["数据来源", "本地模拟数据，刷新页面后恢复初始状态"],
      ],
    ),
  );
}
let manager;
function updateClock() {
  const time = document.querySelector("time");
  if (time)
    time.textContent = new Date().toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
}
setInterval(updateClock, 10000);
function render() {
  document.querySelector("dialog.compare")?.remove();
  const init = !["#desktop", "#icons"].includes(location.hash);
  window.onresize = null;
  manager = null;
  app.innerHTML = `<header>${init ? `<strong>${brand()}</strong>` : `<button class="brand" title="显示桌面" data-hide>${brand()}</button>`}<span>${init ? "首次设置" : "taminas.local"}</span>
 <button class="route" data-route>${icon(init ? "Monitor" : "RotateCcw")}${init ? "预览桌面" : "初始化向导"}</button>
 ${init ? "" : `<button data-compare>图标对比</button><button title="系统日志" data-nav="6">${icon("Bell")}</button><button data-nav="0" title="系统设置">${icon("UserRound")}<span>${config?.name || "Administrator"}</span></button>`}
 <time></time></header>
 ${init ? '<main class="first"></main>' : `<nav aria-label="Dock">${[1, 2, 3, 4, 5, 6, 0].map((i) => `<button aria-label="${pages[i]}" title="${pages[i]}" data-nav="${i}">${dockIcon(symbols[i])}</button>`).join("")}</nav><main class="desk"></main><div class="signature">Taminas OS　 /　模拟环境</div>`}`;
  updateClock();
  const root = app.querySelector("main");
  if (init)
    setup(root, icon, paint, (result) => {
      config = result;
      logs.splice(
        0,
        logs.length,
        ["刚刚", "系统", "已从主盘载入配置"],
        ["刚刚", "Init", "初始化完成"],
      );
      location.hash = "desktop";
    });
  else {
    manager = desktop(root, pages, symbols, icon, content, paint);
    if (location.hash === "#icons") compareIcons(pages, symbols);
  }
  paint();
}
app.addEventListener("change", (e) => {
  if (manager && e.target.matches("select")) {
    range = e.target.selectedIndex;
    manager.refresh();
  }
});
app.addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  const d = b.dataset;
  if ("route" in d) {
    location.hash = manager ? "init" : "desktop";
    return;
  }
  if (!manager) return;
  if ("compare" in d) return compareIcons(pages, symbols);
  if ("hide" in d) return manager.hideAll();
  if ("nav" in d) return manager.show(+d.nav, !!b.closest("nav"));
  if ("pool" in d) {
    const [name, , used, total, , desc] = volumesForHost()[d.pool];
    dialog.innerHTML = `<form method="dialog"><div class="row"><h2>${name}</h2><button aria-label="关闭">${icon("X")}</button></div><p>${desc}</p>已用 ${used} / ${total}</form>`;
    paint();
    dialog.showModal();
  }
  if ("app" in d) {
    const a = apps[d.app];
    a.running = !a.running;
    logs.unshift(["14:30", a.name, a.running ? "已启动" : "已停止"]);
    manager.refresh();
  }
  if ("task" in d) {
    const t = tasks[0];
    t[3] = t[3] === "运行中" ? "已暂停" : "运行中";
    logs.unshift(["14:30", "Mover", "媒体文件归档 · " + t[3]]);
    manager.refresh();
  }
});
window.onhashchange = render;
render();
