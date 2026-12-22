import { FEATURES, type Feature } from "../drawing.ts";

// CSS also paints the author's SVG and the library's passability marks.
for (const [key, feature] of Object.entries(FEATURES)) {
  document.documentElement.style.setProperty("--feature-" + key, feature.color);
}

const marks: Partial<Record<Feature, string>> = {
  loot: "●", walker: "●", route: "━", "hunter-route": "━", portal: "━", passable: "━",
  "strong-hint": "━", "weak-hint": "┄", relinquished: "▨", interface: "━", opportunity: "┄",
};

export function renderLegend(legend: HTMLElement, keys: Feature[]) {
  legend.replaceChildren();
  for (const key of keys) {
    const mark = document.createElement("span");
    mark.style.color = FEATURES[key].color;
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = marks[key] ?? "■";
    legend.append(mark, " " + FEATURES[key].label + "  ");
  }
}

export function renderPageLegends() {
  for (const legend of document.querySelectorAll<HTMLElement>("[data-features]")) {
    renderLegend(legend, legend.dataset.features!.split(" ") as Feature[]);
  }
}

renderPageLegends();
