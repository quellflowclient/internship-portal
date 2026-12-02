/**
 * The library roadmaps in content/plans/*.json (docs/21 §2) pass the same checks as "Replace roadmap".
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRoadmapJson } from "@/lib/roadmap-json";

const dir = path.join(process.cwd(), "content", "plans");
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));

describe("content/plans", () => {
  it("has the six standard plans", () => {
    expect(files.sort()).toEqual(["AA-45.json", "AA-90.json", "FE-45.json", "FE-90.json", "FS-45.json", "FS-90.json"]);
  });

  for (const f of files) {
    it(`${f} is a valid roadmap with explore, intermediate and project phases and a final demo`, () => {
      const [code, days] = f.replace(".json", "").split("-");
      const res = parseRoadmapJson(readFileSync(path.join(dir, f), "utf8"), { course_code: code, duration_days: Number(days) });
      if (!res.ok) throw new Error(res.errors.join("\n"));
      const items = res.doc.items;
      const lastDay = items[items.length - 1].day;
      expect(lastDay).toBe(Number(days) === 45 ? 38 : 75);
      for (let d = 1; d <= lastDay; d++) {
        expect(items.filter((i) => i.day === d && ["session", "test", "buffer"].includes(i.kind)), `day ${d}`).toHaveLength(1);
      }
      expect(items[items.length - 1]).toMatchObject({ kind: "milestone", title: "Final project demo" });
      const text = JSON.stringify(items);
      for (const p of ["Explore phase", "Intermediate phase", "Project phase"]) expect(text).toContain(p);
      expect(items.every((i) => i.duration_min === null)).toBe(true);
      expect(text).not.toMatch(/₹|\bRs\b|INR|\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)day\b/);
    });
  }
});
