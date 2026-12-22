import type { KindDef, Registry, RegistryInput, ValidationIssue } from "@mark1russell7/ontology";
import {
  CLAIM_VERDICTS,
  RegistryError,
  SPINE,
  VersionError,
  columnShape,
  endsOf,
  entityIdSchema,
  generateAll,
  generateJsonSchemas,
  rangeMeets,
  spineRegistry,
  versionRangeSchema,
} from "@mark1russell7/ontology";

/** The registry of a choice, or the reason why the registry refuses the add-ons. */
export type Built = { readonly ok: true; readonly registry: Registry } | { readonly ok: false; readonly reason: string };

/** This function joins the add-ons to the spine. A registry that refuses them gives its reason. */
export const build = (addOns: readonly RegistryInput[]): Built => {
  try {
    return { ok: true, registry: spineRegistry(...addOns) };
  } catch (error) {
    if (error instanceof RegistryError) return { ok: false, reason: error.message };
    throw error;
  }
};

const SPINE_NAMES: ReadonlySet<string> = new Set([...SPINE.kinds, ...SPINE.relations].map((part) => part.name));

/** One row of the tree of kinds. */
export interface TreeRow {
  readonly name: string;
  readonly parent: string | null;
  /** The number of kinds above the kind. */
  readonly depth: number;
  /** It is `true` for a relation kind. */
  readonly relation: boolean;
  /** It is `true` for a kind of an add-on. */
  readonly added: boolean;
}

/** This function gives the kinds as rows of a tree: each kind, then the kinds under it. The relation kinds come last. */
export const treeRows = (registry: Registry): readonly TreeRow[] => {
  const children = new Map<string | null, KindDef[]>();
  for (const kind of registry.kinds.values()) children.set(kind.parent, [...(children.get(kind.parent) ?? []), kind]);
  const rows: TreeRow[] = [];
  const add = (kind: KindDef, depth: number): void => {
    rows.push({
      name: kind.name,
      parent: kind.parent,
      depth,
      relation: registry.relations.has(kind.name),
      added: !SPINE_NAMES.has(kind.name),
    });
    const under = children.get(kind.name) ?? [];
    for (const child of [...under.filter((k) => k.mode !== "relation"), ...under.filter((k) => k.mode === "relation")]) add(child, depth + 1);
  };
  for (const root of children.get(null) ?? []) add(root, 0);
  return rows;
};

/** A line from one kind to another kind, with each relation kind that relates the two. */
export interface Arc {
  readonly from: string;
  readonly to: string;
  readonly relations: readonly string[];
}

/** This function gives one arc for each pair of kinds that a relation kind relates. */
export const arcsOf = (registry: Registry): readonly Arc[] => {
  const arcs = new Map<string, Arc>();
  for (const relation of registry.relations.values()) {
    for (const pair of endsOf(relation)) {
      for (const from of pair.from) {
        for (const to of pair.to) {
          const key = `${from} ${to}`;
          const known = arcs.get(key)?.relations ?? [];
          if (!known.includes(relation.name)) arcs.set(key, { from, to, relations: [...known, relation.name] });
        }
      }
    }
  }
  return [...arcs.values()];
};

/** This function tells if an arc touches a kind: the kind is an end of it, or one of its relation kinds. */
export const touches = (arc: Arc, name: string): boolean => arc.from === name || arc.to === name || arc.relations.includes(name);

/** One attribute of a kind, with the kind or the facet that gives it. */
export interface AttributeRow {
  readonly name: string;
  readonly type: string;
  readonly required: boolean;
  readonly origin: string;
}

/** One way to relate a kind: the relation kind and its two ends. */
export interface Link {
  readonly relation: string;
  readonly from: string;
  readonly to: string;
}

/** The parts of a kind that the page shows. */
export interface KindDetail {
  readonly name: string;
  readonly mode: string;
  readonly description: string;
  /** The kinds from the root to the kind. */
  readonly path: readonly string[];
  readonly attributes: readonly AttributeRow[];
  readonly rules: readonly string[];
  readonly links: readonly Link[];
}

const typeText = (schema: KindDef["attributes"][string]): string => {
  const shape = columnShape(schema);
  switch (shape.kind) {
    case "array":
      return shape.element === "json" ? "list of records" : `list of ${shape.element}`;
    case "quantity":
      return "amount with a unit";
    case "json":
      return "record";
    default:
      return shape.kind;
  }
};

/** This function gives the parts of a kind: its path, its attributes with their origin, its rules and its links. */
export const kindDetail = (registry: Registry, name: string): KindDetail => {
  const ancestry = registry.ancestry(name);
  const kind = ancestry[ancestry.length - 1] as KindDef;
  const attributes = new Map<string, AttributeRow>();
  const add = (shape: KindDef["attributes"], origin: string): void => {
    for (const [key, schema] of Object.entries(shape)) {
      attributes.set(key, { name: key, type: typeText(schema), required: !schema.safeParse(undefined).success, origin });
    }
  };
  for (const step of ancestry) {
    for (const facet of step.facets ?? []) add(registry.facets.get(facet)?.attributes ?? {}, `facet ${facet}`);
    add(step.attributes, step.name);
  }
  const own = registry.relations.get(name);
  const path = ancestry.map((step) => step.name);
  const links = [...registry.relations.values()].flatMap((relation) =>
    endsOf(relation).flatMap((pair) =>
      pair.from.flatMap((from) =>
        pair.to
          .filter((to) => (own === undefined ? path.includes(from) || path.includes(to) : relation.name === name))
          .map((to) => ({ relation: relation.name, from, to })),
      ),
    ),
  );
  return {
    name,
    mode: kind.mode,
    description: kind.description,
    path,
    attributes: [...attributes.values()],
    rules: registry.effectiveRequirements(name).map((rule) => rule.description),
    links,
  };
};

/** The stores of the codegen, in the order of the page. */
export const STORES = ["sqlite", "duckdb", "jsonschema"] as const;

/** A store of the codegen. */
export type Store = (typeof STORES)[number];

/**
 * This function gives the view of one kind in the DuckDB file of a registry.
 *
 * @throws Error when the file has no view of the kind
 */
const viewOf = (ddl: string, kind: string): string => {
  const start = ddl.indexOf(`CREATE OR REPLACE VIEW v_${kind.replaceAll("-", "_")} AS\n`);
  const end = ddl.indexOf(";\n", start);
  if (start < 0 || end < 0) throw new Error(`the DuckDB file has no view of ${kind}`);
  return ddl.slice(start, end + 2);
};

/**
 * This function gives the generated text of a store. With a kind, it gives only the part of that kind. The SQLite
 * tables are the same for each kind, so the text of SQLite is always the full file.
 */
export const storeText = (registry: Registry, store: Store, kind?: string): string => {
  if (store === "jsonschema" && kind !== undefined) return `${JSON.stringify(generateJsonSchemas(registry).kinds[kind], null, 2)}\n`;
  const files = generateAll(registry);
  if (store === "sqlite") return files["sqlite.sql"];
  if (store === "jsonschema") return files["jsonschema.json"];
  return kind === undefined ? files["duckdb.sql"] : viewOf(files["duckdb.sql"], kind);
};

/** The fields of the claim editor. */
export interface ClaimFields {
  readonly statement: string;
  readonly verdict: string;
  readonly system: string;
  readonly range: string;
  /** The architecture of the second condition. An empty text gives no second condition. */
  readonly architecture: string;
  /** The versions that the reader asks for, with commas or spaces between them. */
  readonly versions: string;
}

/** How a claim meets one version: the full series, a part of it, nothing of it, or a text that is not a version. */
export interface Meets {
  readonly version: string;
  readonly result: "all" | "some" | "none" | "not a version";
}

/** The result of the check of a claim. */
export interface ClaimCheck {
  readonly record: { readonly id: string; readonly kind: string; readonly attrs: Readonly<Record<string, unknown>> };
  /** The problems of the claim, each with its field. A correct claim has none. */
  readonly problems: readonly ValidationIssue[];
  /** The versions of the reader. It is empty when the range is not correct. */
  readonly meets: readonly Meets[];
}

const meetsOf = (range: string, version: string): Meets => {
  try {
    return { version, result: rangeMeets(range, version) };
  } catch (error) {
    if (error instanceof VersionError) return { version, result: "not a version" };
    throw error;
  }
};

/** This function makes the record of a claim from the fields, checks it with the registry, and compares each version with its range. */
export const checkClaim = (registry: Registry, fields: ClaimFields): ClaimCheck => {
  const system = fields.system.trim();
  const range = fields.range.trim();
  const architecture = fields.architecture.trim();
  const record = {
    id: "sample.claim",
    kind: "claim",
    attrs: {
      statement: fields.statement,
      ...(CLAIM_VERDICTS.some((verdict) => verdict === fields.verdict) ? { verdict: fields.verdict } : {}),
      conditions: [{ of: system, versions: range }, ...(architecture === "" ? [] : [{ architecture }])],
    },
  };
  // The schema of a condition is a union, and its error does not name the field. So the page checks the two fields first
  const problems: ValidationIssue[] = [];
  if (!entityIdSchema.safeParse(system).success) {
    problems.push({ path: "system", message: "an id has two or more names with a dot between them, for example app.server" });
  }
  const checked = versionRangeSchema.safeParse(range);
  if (!checked.success) problems.push(...checked.error.issues.map((issue) => ({ path: "range", message: issue.message })));
  if (problems.length === 0) {
    try {
      registry.validateEntity(record);
    } catch (error) {
      if (!(error instanceof RegistryError)) throw error;
      problems.push(...(error.issues.length > 0 ? error.issues : [{ path: "claim", message: error.message }]));
    }
  }
  const asked = fields.versions.split(/[\s,]+/).filter((version) => version !== "");
  return { record, problems, meets: checked.success ? asked.map((version) => meetsOf(range, version)) : [] };
};
