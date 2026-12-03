import { describe, expect, it } from "vitest";
import { compareVersions, parseVersion, rangeMeets, versionRangeSchema } from "./versions.ts";

describe("versions and the ranges a claim holds for", () => {
  it("reads a version's dotted numbers and orders them, a shorter one padded with zeros", () => {
    expect(parseVersion("6.6.87.2-custom-build")).toEqual([6, 6, 87, 2]);
    expect(parseVersion("v6.6")).toEqual([6, 6]);
    expect(compareVersions([6, 6], [6, 6, 0])).toBe(0);
    expect(compareVersions([6, 10], [6, 9])).toBe(1);
    expect(() => parseVersion("next")).toThrow(/not a version/);
  });

  it("says whether a range allows all of a series asked about, some of it, or none", () => {
    // the default since 2.6.12 holds for every 6.6 kernel
    expect(rangeMeets(">=2.6.12", "6.6")).toBe("all");
    // an observation on one 6.6 release says something about 6.6, not all of it
    expect(rangeMeets("=6.6.87.2", "6.6")).toBe("some");
    expect(rangeMeets("=6.6.87.2", "6.6.87.2")).toBe("all");
    // a per-socket maximum that arrived in 6.15 says nothing about 6.6
    expect(rangeMeets(">=6.15", "6.6")).toBe("none");
    // a bare version is its series
    expect(rangeMeets("6.6", "6.6.87")).toBe("all");
    expect(rangeMeets("6", "6.6")).toBe("all");
    expect(rangeMeets(">=6.6 <6.7", "6.6")).toBe("all");
    expect(rangeMeets(">=6.6 <6.7", "6.7")).toBe("none");
    // alternatives
    expect(rangeMeets("<5 || >=6.6", "6.6")).toBe("all");
    expect(rangeMeets("6.1 || 6.6", "6.2")).toBe("none");
  });

  it("refuses a range that names no version or allows none", () => {
    const issues = (range: string): string[] =>
      versionRangeSchema.safeParse(range).error?.issues.map((issue) => issue.message) ?? [];
    expect(issues(">=6.6 <6.7")).toEqual([]);
    expect(issues(">=6.7 <6.6")).toEqual(["version range >=6.7 <6.6 allows no version at all"]);
    expect(issues(">=soon")).toEqual(["version range >=soon: >=soon names no version"]);
    expect(issues("6.6 ||")).toEqual(["version range 6.6 ||: an empty alternative"]);
  });
});
