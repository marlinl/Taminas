import { jadeControl } from "./assets/icons/index.js";

export function desktop(area, pages, symbols, icon, content, paint) {
  let z = 0;
  const windows = new Map();
  const fit = (w, x, y, width, height) => {
    width = Math.min(area.clientWidth, Math.max(width, 370));
    height = Math.min(area.clientHeight, Math.max(height, 275));
    Object.assign(w.style, {
      left: Math.max(0, Math.min(x, area.clientWidth - width)) + "px",
      top: Math.max(0, Math.min(y, area.clientHeight - height)) + "px",
      width: width + "px",
      height: height + "px",
    });
  };
  function focus(w) {
    if (w) {
      w.hidden = false;
      w.style.zIndex = ++z;
    }
    const active = [...windows.values()]
      .filter((v) => !v.hidden)
      .sort((a, b) => b.style.zIndex - a.style.zIndex)[0];
    document.querySelectorAll("nav [data-nav]").forEach((btn) => {
      const win = windows.get(Number(btn.dataset.nav));
      btn.classList.toggle("running", !!win);
      btn.classList.toggle("active", !!win && win === active);
      win?.classList.toggle("focused", win === active);
    });
  }
  function show(i, fromDock = false) {
    const old = windows.get(i);
    if (old) {
      if (fromDock && old.classList.contains("focused")) {
        old.hidden = true;
        focus();
      } else focus(old);
      return;
    }
    const w = document.createElement("div");
    w.className = "window";
    w.setAttribute("role", "region");
    w.setAttribute("aria-label", pages[i]);
    windows.set(i, w);
    area.append(w);
    const width = i === 0 ? 954 : 730,
      height = [654, 620, 500, 404, 604, 365, 372][i];
    const shift = ((windows.size - 1) % 4) * 30;
    fit(
      w,
      (area.clientWidth - width) / 2 + shift,
      (area.clientHeight - height) / 2 + shift,
      width,
      height,
    );
    const controls = [
      ["close", "关闭"],
      ["minimize", "最小化"],
      ["maximize", "最大化"],
    ];
    w.innerHTML = `<div class="winTitle"><div class="controls" role="group" aria-label="窗口控制">${controls.map(([kind, label]) => `<button type="button" class="jade ${kind}" title="${label}" aria-label="${label}" data-control="${kind}">${jadeControl(kind)}</button>`).join("")}</div><span class="winHeading">${icon(symbols[i])}${pages[i]}</span></div><article>${content(i)}</article><span class="grip"></span>`;
    const max = () => {
      const large = w.classList.toggle("max");
      const b = w.querySelector('[data-control="maximize"]');
      b.title = large ? "还原" : "最大化";
      b.setAttribute("aria-label", b.title);
    };
    w.querySelector(".winTitle").ondblclick = (e) => {
      if (!e.target.closest("button")) max();
    };
    w.querySelector(".controls").onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      switch (b.dataset.control) {
        case "close":
          windows.delete(i);
          w.remove();
          break;
        case "minimize":
          w.hidden = true;
          break;
        case "maximize":
          max();
          break;
      }
      focus();
    };
    w.onpointerdown = (e) => {
      focus(w);
      const resize = e.target.classList.contains("grip");
      if (
        e.button !== 0 ||
        w.classList.contains("max") ||
        e.target.closest("button") ||
        (!resize && !e.target.closest(".winTitle"))
      )
        return;
      const x = w.offsetLeft,
        y = w.offsetTop,
        width = w.offsetWidth,
        height = w.offsetHeight;
      w.setPointerCapture(e.pointerId);
      w.onpointermove = (m) => {
        const dx = m.clientX - e.clientX,
          dy = m.clientY - e.clientY;
        if (resize)
          fit(
            w,
            x,
            y,
            Math.min(area.clientWidth - x, width + dx),
            Math.min(area.clientHeight - y, height + dy),
          );
        else fit(w, x + dx, y + dy, width, height);
      };
      w.onlostpointercapture = () => (w.onpointermove = null);
    };
    focus(w);
    paint();
  }
  window.onresize = () =>
    windows.forEach((w) => {
      fit(
        w,
        ...["left", "top", "width", "height"].map((k) =>
          parseFloat(w.style[k]),
        ),
      );
    });
  return {
    show,
    hideAll() {
      windows.forEach((w) => (w.hidden = true));
      focus();
    },
    refresh() {
      windows.forEach(
        (w, i) => (w.querySelector("article").innerHTML = content(i)),
      );
      paint();
    },
  };
}
