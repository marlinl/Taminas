const steps = ["选择主盘", "管理员", "确认配置"];
export const drives = [
  ["NVMe 1", "Samsung 990 EVO", "TM-N01"],
  ["NVMe 2", "Samsung 990 EVO", "TM-N02"],
  ["SATA SSD", "Crucial MX500", "TM-S03"],
];
export function setup(root, icon, paint, complete) {
  let step = 0,
    name = "",
    fs = "Btrfs";
  const selected = new Set([0, 1]);
  const form = document.createElement("form");
  form.className = "wizard";
  form.autocomplete = "off";
  root.append(form);
  function screen() {
    if (step === -1)
      return `<h1>找回主盘</h1><p>只读检查发现 3 块空白 SSD，未发现带有 Taminas 标识的主盘。请确认原主盘已接入，再重新扫描。</p><p>找回操作不会格式化磁盘。</p><button type="button" class="action" data-scan>重新扫描</button>`;
    if (step === 0)
      return `<h1>选择主盘</h1><p>选择一块 SSD，或选两块组成 RAID1。启动 U 盘和 HDD 已排除。</p>
   ${drives.map(([label, model, id], i) => `<label class="disk"><input type="checkbox" name="drive" value="${i}" ${selected.has(i) ? "checked" : ""}>${icon("HardDrive")}<span>${label}<small>${model} · ${id}</small></span>1 TB · 空白</label>`).join("")}
   <div class="row"><b id="mode"></b><label>文件系统 <select name="fs"><option>Btrfs</option><option>XFS</option></select></label></div>`;
    if (step === 1)
      return `<h1>创建管理员</h1><p>管理页使用 HTTP，请仅在可信局域网设置。演示时请勿使用真实密码。</p>
  <label>登录名<input name="login" required maxlength="32" pattern="[a-z][a-z0-9_]{0,31}" value="${name}" placeholder="小写字母开头，可含数字和下划线"></label>
  <label>演示密码<input name="pass" type="password" autocomplete="new-password" required minlength="8" placeholder="至少 8 位"></label>
  <label>确认密码<input name="repeat" type="password" autocomplete="new-password" required placeholder="再次输入密码"></label>`;
    if (step === 2)
      return `<h1>确认初始化配置</h1><p>仅创建主盘区。应用区、暂存区和 HDD 数据池稍后配置。</p>
   ${[
     ["主盘设备", [...selected].map((i) => drives[i][2]).join(" + ")],
     [
       "存储方式",
       fs +
         " · " +
         (selected.size === 2 ? (fs === "XFS" ? "MD RAID1" : "RAID1") : "单盘"),
     ],
     ["分区范围", "每盘前 128 GB · 剩余空间保留"],
     ["管理网络", "eth0 · 192.168.1.20"],
     ["管理员", name],
   ]
     .map(([k, v]) => `<div class="summary row">${k}<b>${v}</b></div>`)
     .join("")}
   <label class="agree"><input type="checkbox" required>确认模拟分区和格式化所选范围，不写入真实设备</label>`;
    return `<div class="done">${icon("CircleCheck")}<h1>初始化完成</h1><p>主盘区和管理员 ${name} 已在演示中创建。</p><p>下一步将模拟重启，进入新设备桌面。</p></div>`;
  }
  function draw() {
    form.innerHTML = `<div class="wizardBar">${icon("Layers")} 系统初始化 <small>模拟环境</small></div>
  <div class="stepBody">${step >= 0 ? `<div class="steps">${steps.map((label, i) => `<span class="${i <= step ? "current" : ""}"><i>${i < step ? icon("Check") : i + 1}</i>${label}</span>`).join("")}</div>` : ""}
  ${screen()}<div class="error" role="alert"></div>
  <footer>${step === 3 ? "" : `<button type="button" data-back>${step === 0 ? "找回已有主盘" : step < 0 ? "返回首次设置" : "上一步"}</button>`}${step < 0 ? "" : `<button class="primary">${["下一步", "下一步", "模拟初始化", "模拟重启并进入桌面"][step]}${icon("ArrowRight")}</button>`}</footer></div>`;
    if (step === 0) {
      form.elements.fs.value = fs;
      sync();
    }
    paint();
  }
  function sync() {
    form.querySelector("#mode").textContent = [
      "请选择主盘",
      "单盘 · 无镜像保护",
      "双盘 RAID1 · 推荐",
    ][selected.size];
    form
      .querySelectorAll("[name=drive]")
      .forEach((c) => (c.disabled = !c.checked && selected.size === 2));
    form.querySelector(".primary").disabled = !selected.size;
  }
  const error = (msg) => (form.querySelector(".error").textContent = msg);
  form.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.hasAttribute("data-back")) {
      step = step < 0 ? 0 : step - 1;
      draw();
    }
    if (b.hasAttribute("data-scan")) error("扫描完成，仍未找到原主盘。");
  };
  form.onchange = (e) => {
    const c = e.target;
    if (c.name === "drive") {
      selected[c.checked ? "add" : "delete"](+c.value);
      sync();
    }
    if (c.name === "fs") fs = c.value;
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    const f = form.elements;
    if (step === 1) {
      if (
        ["root", "system", "taminas", "daemon", "nobody"].includes(
          f.login.value,
        )
      )
        return error("此名称已保留，请更换。");
      if (f.pass.value !== f.repeat.value) return error("两次密码不一致。");
      name = f.login.value;
    }
    if (step === 3) return complete({ name, fs, selected: [...selected] });
    step++;
    draw();
  };
  draw();
}
