import { byId, copyText, h, Segmented, setupTheme } from "@mark1russell7/site-pages/chrome";
import { examples, setField, verdict } from "@mark1russell7/site-pages/demo";
import { CLAIM_VERDICTS, spineRegistry } from "@mark1russell7/ontology";
import type { Registry } from "@mark1russell7/ontology";
import type { ChoiceName } from "./add-ons.ts";
import { CHOICES } from "./add-ons.ts";
import type { Graph } from "./graph.ts";
import { showGraph } from "./graph.ts";
import type { KindDetail, Meets, Store } from "./model.ts";
import { arcsOf, build, checkClaim, kindDetail, storeText, treeRows } from "./model.ts";

setupTheme(byId<HTMLButtonElement>("theme"), "theme");

const copy = byId<HTMLButtonElement>("copy");
copy.addEventListener("click", () => {
  void copyText(copy, byId("install").textContent ?? "");
});

/** The kind that each choice shows first: a kind of its add-on. */
const FIRST: Readonly<Record<ChoiceName, string>> = { library: "book", systems: "program", both: "book", spine: "claim", clash: "claim" };

const NOTES: Readonly<Record<Store, string>> = {
  sqlite: "The SQLite tables are the same for each registry. A kind is a value of the column kind, and its attributes are JSON.",
  duckdb: "DuckDB gets two tables, and one view for each kind. The view shows the records of the kind and of each kind under it.",
  jsonschema: "The JSON Schema of a kind has the attributes of the kinds above it, of its facets and its own.",
};

const refused = byId("refused");
const work = byId("work");
const generated = byId("generated");
const detail = byId("detail");
const output = byId("output");
const note = byId("store-note");
const copyStore = byId<HTMLButtonElement>("copy-store");

let registry: Registry | undefined;
let graph: Graph | undefined;
let selected = "book";

const detailNodes = (kind: KindDetail): readonly Node[] => [
  h("h3", {}, kind.name),
  h("p", { class: "path" }, kind.path.join(" › ")),
  h("p", {}, kind.description, " ", h("span", { class: "quiet" }, `Mode: ${kind.mode}.`)),
  h("h4", {}, "Attributes"),
  h(
    "ul",
    { class: "facts" },
    ...kind.attributes.map((attribute) =>
      h(
        "li",
        {},
        h("code", {}, attribute.name),
        ` ${attribute.type}${attribute.required ? ", necessary" : ""}`,
        h("span", { class: "quiet" }, attribute.origin === kind.name ? "" : ` from ${attribute.origin}`),
      ),
    ),
  ),
  ...(kind.rules.length === 0 ? [] : [h("h4", {}, "Rules"), h("ul", { class: "facts" }, ...kind.rules.map((rule) => h("li", {}, rule)))]),
  ...(kind.links.length === 0
    ? []
    : [
        h("h4", {}, "Relations"),
        h("ul", { class: "facts" }, ...kind.links.map((link) => h("li", {}, `${link.from} `, h("code", {}, link.relation), ` → ${link.to}`))),
      ]),
];

const showStore = (): void => {
  if (registry === undefined) return;
  const kind = scope.value === "kind" ? selected : undefined;
  output.textContent = storeText(registry, store.value, kind);
  note.textContent = NOTES[store.value];
  byId("scope").hidden = store.value === "sqlite";
};

const showKind = (name: string): void => {
  if (registry === undefined) return;
  selected = name;
  graph?.select(name);
  detail.replaceChildren(...detailNodes(kindDetail(registry, name)));
  detail.scrollTop = 0;
  scope.set(scope.value);
  byId("scope-kind").textContent = name;
  showStore();
};

const showChoice = (name: ChoiceName): void => {
  const choice = CHOICES.find((candidate) => candidate.value === name);
  const built = build(choice?.addOns ?? []);
  registry = built.ok ? built.registry : undefined;
  work.hidden = !built.ok;
  generated.hidden = !built.ok;
  refused.replaceChildren(...(built.ok ? [] : [verdict(false, "The registry refuses this add-on:", ` ${built.reason}`)]));
  if (built.ok) {
    graph = showGraph(byId("graph"), treeRows(built.registry), arcsOf(built.registry), showKind);
    showKind(FIRST[name]);
  }
  showClaim();
};

const statement = byId<HTMLTextAreaElement>("statement");
const claimVerdict = byId<HTMLSelectElement>("verdict");
const system = byId<HTMLInputElement>("system");
const range = byId<HTMLInputElement>("range");
const architecture = byId<HTMLInputElement>("architecture");
const versions = byId<HTMLInputElement>("versions");

const MEETS: Readonly<Record<Meets["result"], readonly [mark: string, text: string]>> = {
  all: ["●", "holds for each release"],
  some: ["◐", "holds for a part of the releases"],
  none: ["○", "does not hold"],
  "not a version": ["?", "is not a version"],
};

const showClaim = (): void => {
  const check = checkClaim(registry ?? spineRegistry(), {
    statement: statement.value,
    verdict: claimVerdict.value,
    system: system.value,
    range: range.value,
    architecture: architecture.value,
    versions: versions.value,
  });
  const bad = (path: string): boolean => check.problems.some((problem) => problem.path === path);
  system.setAttribute("aria-invalid", String(bad("system")));
  range.setAttribute("aria-invalid", String(bad("range")));
  byId("claim-result").replaceChildren(
    ...(check.problems.length === 0
      ? [verdict(true, "The claim is correct.", " The registry accepts the record.")]
      : check.problems.map((problem) => verdict(false, `Correct the ${problem.path}:`, ` ${problem.message}`))),
  );
  byId("meets").replaceChildren(
    ...check.meets.map(({ version, result }) => {
      const [mark, text] = MEETS[result];
      return h("li", { "data-result": result }, h("span", { class: "meets-mark", "aria-hidden": "true" }, mark), h("b", {}, version), h("span", {}, text));
    }),
  );
  byId("claim-record").textContent = JSON.stringify(check.record, null, 2);
};

const store = new Segmented<Store>(
  byId("store"),
  [
    { value: "duckdb", label: "DuckDB" },
    { value: "sqlite", label: "SQLite" },
    { value: "jsonschema", label: "JSON Schema" },
  ],
  "duckdb",
  showStore,
);
const scope = new Segmented<"kind" | "file">(
  byId("scope"),
  [
    { value: "kind", label: "The selected kind" },
    { value: "file", label: "The full file" },
  ],
  "kind",
  showStore,
);
copyStore.addEventListener("click", () => {
  void copyText(copyStore, output.textContent ?? "");
});

claimVerdict.append(...CLAIM_VERDICTS.map((value) => h("option", { value }, value)));
for (const field of [statement, claimVerdict, system, range, architecture, versions]) field.addEventListener("input", showClaim);
examples(
  byId("range-examples"),
  [
    ["Two limits", ">=2.1 <3"],
    ["One series", "2.4"],
    ["One release", "=2.4.7"],
    ["Two alternatives", "<2 || >=3"],
    ["No version", ">=3 <2"],
  ],
  (value) => setField(range, value),
);

new Segmented<ChoiceName>(byId("add-on"), CHOICES, "library", showChoice);
showChoice("library");
// A tool that measures the page waits for this mark
performance.mark("ontology-demo-ready");
