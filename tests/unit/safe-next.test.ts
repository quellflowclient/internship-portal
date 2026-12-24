import { describe, expect, it } from "vitest";
import { needsFullNavigation, safeNext } from "@/lib/safe-next";

describe("safeNext", () => {
  it("keeps same-site paths, including the ChatGPT consent screen", () => {
    expect(safeNext("/student")).toBe("/student");
    expect(safeNext("/api/oauth/interaction/abc_123")).toBe("/api/oauth/interaction/abc_123");
  });
  it.each(["//evil.example", "/\\evil.example", "https://evil.example", "evil", ""])("falls back for %s", (value) => {
    expect(safeNext(value)).toBe("/");
  });
  it("uses the given fallback when the value is missing", () => {
    expect(safeNext(null, "/account/password")).toBe("/account/password");
  });
});

describe("needsFullNavigation", () => {
  it("is true only for API routes", () => {
    expect(needsFullNavigation("/api/oauth/interaction/x")).toBe(true);
    expect(needsFullNavigation("/student")).toBe(false);
  });
});
