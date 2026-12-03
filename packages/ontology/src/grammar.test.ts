import { describe, expect, it } from "vitest";
import { nameOf } from "./grammar.ts";

describe("nameOf", () => {
  it("is the name attr when it is a string, else the id", () => {
    expect(nameOf({ id: "self.place.x", attrs: { name: "Somewhere" } })).toBe("Somewhere");
    expect(nameOf({ id: "self.place.x", attrs: {} })).toBe("self.place.x");
    expect(nameOf({ id: "self.place.x", attrs: { name: 42 } })).toBe("self.place.x");
    expect(nameOf({ id: "self.place.x", attrs: { name: "" } })).toBe("");
  });
});
