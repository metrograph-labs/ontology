import { h, svg } from "@mark1russell7/site-pages/chrome";
import type { Arc, TreeRow } from "./model.ts";
import { touches } from "./model.ts";

/** The height of a row in CSS pixels. The style sheet has the same value in `--row`. */
const ROW = 30;
/** The width of the drawing in CSS pixels. The style sheet has the same value in `--arcs`. */
const WIDTH = 116;

/** The graph on the page. */
export interface Graph {
  /** This method shows a kind as the selected kind: its row, its arcs and the kinds at their ends. */
  select(name: string): void;
}

/** This function gives the path of an arc between two rows. A longer arc goes further to the right. */
const pathOf = (from: number, to: number, longest: number): string => {
  const [a, b] = [(from + 0.5) * ROW, (to + 0.5) * ROW];
  // An arc from a kind to the same kind is a small loop
  if (from === to) return `M2 ${a - 7}C30 ${a - 13} 30 ${a + 13} 6 ${a + 7}`;
  // The two ends of an arc are not at the middle of their rows, so an arc that starts and one that stops do not touch
  const bend = 24 + (WIDTH - 34) * (Math.abs(to - from) / Math.max(longest, 1)) * 1.3;
  return `M2 ${a}C${bend} ${a} ${bend} ${b} 6 ${b}`;
};

/**
 * This function shows the kinds as a tree with one button for each kind, and the relations as arcs next to the tree.
 * A press on a kind starts `pick`.
 */
export const showGraph = (host: HTMLElement, rows: readonly TreeRow[], arcs: readonly Arc[], pick: (name: string) => void): Graph => {
  const at = new Map(rows.map((row, index) => [row.name, index]));
  const place = (name: string): number => at.get(name) ?? 0;
  const longest = Math.max(1, ...arcs.map((arc) => Math.abs(place(arc.to) - place(arc.from))));
  const buttons = rows.map((row) => {
    const button = h(
      "button",
      { type: "button", class: row.added ? "kind added" : "kind", style: `--depth:${row.depth}`, "aria-pressed": "false" },
      h("span", { class: "kind-name" }, row.name),
      row.parent === null ? null : h("span", { class: "sr" }, `, under ${row.parent}`),
      row.added ? h("span", { class: "sr" }, ", from an add-on") : null,
    );
    button.addEventListener("click", () => pick(row.name));
    return button;
  });
  const lines = arcs.map((arc) =>
    svg(
      "path",
      { class: "arc", d: pathOf(place(arc.from), place(arc.to), longest), "marker-end": "url(#arrow)" },
      svg("title", {}, `${arc.from} to ${arc.to}: ${arc.relations.join(", ")}`),
    ),
  );
  const height = rows.length * ROW;
  const drawing = svg(
    "svg",
    // The panel of a kind tells each relation in words, so a screen reader does not read the lines
    { class: "arcs", width: WIDTH, height, viewBox: `0 0 ${WIDTH} ${height}`, "aria-hidden": "true" },
    svg(
      "defs",
      {},
      svg(
        "marker",
        { id: "arrow", viewBox: "0 0 8 8", refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: "auto" },
        svg("path", { d: "M0 0L8 4L0 8Z", class: "arrow" }),
      ),
    ),
    ...lines,
  );
  host.replaceChildren(h("ul", { class: "tree" }, ...buttons.map((button) => h("li", {}, button))), drawing);
  return {
    select(name) {
      const chosen = arcs.map((arc) => touches(arc, name));
      const near = new Set(arcs.filter((_, index) => chosen[index]).flatMap((arc) => [arc.from, arc.to]));
      lines.forEach((line, index) => line.classList.toggle("on", chosen[index] === true));
      // A selected arc comes last, so no other arc covers it
      drawing.append(...lines.filter((_, index) => chosen[index]));
      buttons.forEach((button, index) => {
        const row = rows[index]?.name ?? "";
        button.setAttribute("aria-pressed", String(row === name));
        button.classList.toggle("near", row !== name && near.has(row));
      });
    },
  };
};
