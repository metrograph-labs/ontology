import type { RegistryInput } from "@mark1russell7/ontology";
import { quantitySchema } from "@mark1russell7/quantity/schema";
import { z } from "zod";

/** A sample add-on: books, people and copies on a shelf. */
export const LIBRARY: RegistryInput = {
  kinds: [
    {
      name: "book",
      parent: "entity",
      mode: "continuant",
      description: "A book with its pages.",
      attributes: { pages: z.number().int(), language: z.string().optional() },
    },
    { name: "person", parent: "entity", mode: "continuant", description: "A person who writes or reads.", attributes: {} },
    {
      name: "loan",
      parent: "entity",
      mode: "occurrent",
      description: "The time in which a person has a book.",
      attributes: { state: z.enum(["open", "ended"]), ended_on: z.string().optional() },
      requirements: [{ description: "an ended loan has the date of its end", when: { state: "ended" }, then: ["ended_on"] }],
    },
  ],
  relations: [
    { name: "written-by", description: "A person wrote the book.", from: ["book"], to: ["person"] },
    { name: "cites", description: "A book cites a claim.", from: ["book"], to: ["claim"], qualifiers: { page: z.number().int().optional() } },
  ],
  // Each extension adds one pair of ends to a relation kind of the spine
  extensions: [
    { relation: "classified-as", from: ["book"] },
    { relation: "instance-of", from: ["book"] },
  ],
};

/** A sample add-on: programs, the settings of a program and the machines that they need. */
export const SYSTEMS: RegistryInput = {
  kinds: [
    {
      name: "system",
      parent: "entity",
      mode: "continuant",
      description: "A program or a machine with versions.",
      attributes: { versions: z.array(z.string()).optional() },
    },
    { name: "program", parent: "system", mode: "continuant", description: "A system that a machine starts.", attributes: { license: z.string().optional() } },
    { name: "machine", parent: "system", mode: "continuant", description: "A system with its own memory.", attributes: { memory: quantitySchema("data").optional() } },
    {
      name: "setting",
      parent: "entity",
      mode: "information",
      description: "A named value that changes a program.",
      attributes: { default_value: z.string() },
      facets: ["evidenced"],
    },
  ],
  relations: [
    { name: "runs-on", description: "A program operates on a machine.", from: ["program"], to: ["machine"] },
    { name: "talks-to", description: "Two programs send data to each other.", from: ["program"], to: ["program"], symmetric: true },
    { name: "sets", description: "A setting changes a program.", from: ["setting"], to: ["program"] },
  ],
};

/** A sample add-on that is not correct: it declares the kind `claim` of the spine again. */
export const CLASH: RegistryInput = {
  kinds: [{ name: "claim", parent: "entity", mode: "information", description: "A second claim kind.", attributes: {} }],
  relations: [],
};

/** The choices of the reader: the add-ons that join the spine. */
export const CHOICES = [
  { value: "library", label: "Library", addOns: [LIBRARY] },
  { value: "systems", label: "Systems", addOns: [SYSTEMS] },
  { value: "both", label: "Library and systems", addOns: [LIBRARY, SYSTEMS] },
  { value: "spine", label: "Only the spine", addOns: [] },
  { value: "clash", label: "An add-on with an error", addOns: [CLASH] },
] as const satisfies readonly { readonly value: string; readonly label: string; readonly addOns: readonly RegistryInput[] }[];

/** The value of a choice of the reader. */
export type ChoiceName = (typeof CHOICES)[number]["value"];
