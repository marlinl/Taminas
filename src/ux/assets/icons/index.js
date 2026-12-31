import classic from "./taminas.svg";
import hamster from "./hamster.svg";

const files = import.meta.glob(["./*.svg", "./previous/*.svg"], {
  eager: true,
  import: "default",
});
const names = {
  HardDrive: "storage",
  FolderOpen: "shares",
  Box: "apps",
  Network: "network",
  ListChecks: "tasks",
  ScrollText: "logs",
  Settings: "settings",
};
let previous = false;
const source = (symbol, old) =>
  files[`./${old ? "previous/" : ""}${names[symbol]}.svg`];
const brands = { hamster, classic };
let selectedBrand = "hamster";
export const brand = (name = selectedBrand) =>
  `<img class="mark-${name}" alt="" draggable="false" src="${brands[name]}">Taminas`;
export const dockIcon = (symbol) =>
  `<img alt="" draggable="false" data-symbol="${symbol}" src="${source(symbol, previous)}">`;

const jadeGlyphs = {
  close: '<path d="M3.6 3.6L8.4 8.4M8.4 3.6L3.6 8.4"/>',
  minimize: '<path d="M3.2 6H8.8"/>',
  maximize:
    '<rect class="gMax" x="3.3" y="3.3" width="5.4" height="5.4" rx=".9"/><path class="gRestore" d="M3.1 4.9H4.9V3.1M8.9 4.9H7.1V3.1M3.1 7.1H4.9V8.9M8.9 7.1H7.1V8.9"/>',
};
export const jadeControl = (kind) =>
  `<img alt="" draggable="false" src="${files[`./jade-${kind}.svg`]}"><svg class="jadeGlyph" aria-hidden="true" viewBox="0 0 12 12" fill="none">${jadeGlyphs[kind]}</svg>`;

export function compareIcons(pages, symbols) {
  const panel = document.createElement("dialog");
  panel.className = "compare";
  panel.setAttribute("aria-label", "图标对比");
  panel.innerHTML = `<form method="dialog">
   <div class="row"><h2>系统标志</h2><button aria-label="关闭" class="action">关闭</button></div>
   <div class="brandOptions">
    ${Object.keys(brands)
      .map(
        (
          key,
        ) => `<button type="button" data-brand="${key}" aria-pressed="${key === selectedBrand}">
    <img class="largeMark" src="${brands[key]}" alt="${key === "hamster" ? "仓鼠" : "几何"}标志">
    <strong>${brand(key)}</strong></button>`,
      )
      .join("")}
   </div>
   <h2>Dock 图标</h2>
   <div class="samples"><div class="labels"><span>上一版</span><span>新版</span></div>
   ${[1, 2, 3, 4, 5, 6, 0].map((i) => `<div class="pair"><b>${pages[i]}</b>${[true, false].map((old) => `<img src="${source(symbols[i], old)}" alt="${pages[i]}${old ? "上一版" : "新版"}">`).join("")}</div>`).join("")}</div>
   <div class="versions">${[true, false].map((old) => `<button value="${old ? "old" : "new"}" class="${previous === old ? "primary" : "action"}">${previous === old ? "当前使用" : "切换到"}${old ? "上一版" : "新版"}</button>`).join("")}</div>
  </form>`;
  panel.addEventListener("click", (e) => {
    const button = e.target.closest("[data-brand]");
    if (!button) return;
    selectedBrand = button.dataset.brand;
    document.querySelector("header .brand").innerHTML = brand();
    document.querySelector('link[rel="icon"]').href = brands[selectedBrand];
    panel
      .querySelectorAll("[data-brand]")
      .forEach((item) => item.setAttribute("aria-pressed", item === button));
  });
  document.body.append(panel);
  panel.onclose = () => {
    if (panel.returnValue) {
      previous = panel.returnValue === "old";
      document
        .querySelectorAll("nav img[data-symbol]")
        .forEach((img) => (img.src = source(img.dataset.symbol, previous)));
    }
    panel.remove();
    if (location.hash === "#icons") history.replaceState(null, "", "#desktop");
  };
  panel.showModal();
}
