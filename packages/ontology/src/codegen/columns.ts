import { isQuantitySchema } from "@mark1russell7/quantity/schema";
import type { z } from "zod";

/** The column shape of an attribute in a view of a store. */
export type ColumnShape =
  | { readonly kind: "text" }
  | { readonly kind: "number" }
  | { readonly kind: "boolean" }
  | { readonly kind: "array"; readonly element: "text" | "number" | "json" }
  /** A quantity `{ value, unit }` becomes a number column and a unit column. */
  | { readonly kind: "quantity" }
  | { readonly kind: "json" };

interface AnyDef {
  readonly type: string;
  readonly innerType?: z.ZodType;
  readonly element?: z.ZodType;
}

const defOf = (schema: z.ZodType): AnyDef => (schema as unknown as { def: AnyDef }).def;

const WRAPPERS = new Set(["optional", "nullable", "default", "readonly", "nonoptional"]);

const unwrap = (schema: z.ZodType): AnyDef => {
  let def = defOf(schema);
  while (WRAPPERS.has(def.type) && def.innerType !== undefined) {
    def = defOf(def.innerType);
  }
  return def;
};

const scalar = (def: AnyDef): "text" | "number" | "boolean" | "json" => {
  switch (def.type) {
    case "string":
    case "enum":
    case "literal":
      return "text";
    case "number":
    case "int":
      return "number";
    case "boolean":
      return "boolean";
    default:
      return "json";
  }
};

/** This function tells if the schema of an attribute refuses each value (`z.never()`), so a column of it is always empty. */
export const takesNoValue = (schema: z.ZodType): boolean => unwrap(schema).type === "never";

/** This function gives the column shape of the schema of an attribute. */
export const columnShape = (schema: z.ZodType): ColumnShape => {
  if (isQuantitySchema(schema)) return { kind: "quantity" };
  const def = unwrap(schema);
  if (def.type === "array" && def.element !== undefined) {
    const element = scalar(unwrap(def.element));
    return { kind: "array", element: element === "boolean" ? "json" : element };
  }
  const kind = scalar(def);
  return kind === "json" ? { kind: "json" } : { kind };
};
