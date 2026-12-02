/** Roadmap JSON validator, export and diff (src/lib/roadmap-json.ts, docs/21 §2 self-check, docs/22 §12.3). */
import { describe, expect, it } from "vitest";
import { diffRoadmap, parseRoadmapJson, toRoadmapJson, type CurrentItem, type RoadmapItem } from "@/lib/roadmap-json";

const item = (seq: number, day: number, extra: Partial<RoadmapItem> = {}): RoadmapItem => ({
  seq,
  week: Math.ceil(day / 5),
  day,
  kind: "session",
  title: `Session ${seq}`,
  description: null,
  duration_min: 60,
  resources: [],
  ...extra,
});
const doc = (items: RoadmapItem[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ course_code: "AA", duration_days: 30, version_note: "First", items, ...extra });
const AA30 = { course_code: "AA", duration_days: 30 };
const valid = [item(1, 1), item(2, 1, { kind: "task", title: "Install the tools", duration_min: null }), item(3, 1, { kind: "milestone", duration_min: null, title: "Demo" })];

function errorsOf(text: string, expect = AA30): string[] {
  const r = parseRoadmapJson(text, expect);
  return r.ok ? [] : r.errors;
}

describe("parseRoadmapJson", () => {
  it("accepts the docs/21 example shape", () => {
    const r = parseRoadmapJson(doc(valid), AA30);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.doc.items).toHaveLength(3);
      expect(r.warnings).toEqual([]);
    }
  });

  it("reports bad JSON in plain words", () => {
    expect(errorsOf("{ items: ")[0]).toMatch(/^This is not valid JSON/);
  });

  it("checks the exact shape: missing and unknown fields, with the item number", () => {
    const { description: _d, ...noDesc } = item(1, 1);
    void _d;
    expect(errorsOf(doc([noDesc as RoadmapItem]))).toContain("Item 1: description is missing");
    expect(errorsOf(doc([{ ...item(1, 1), date: "2026-12-01" } as RoadmapItem]))).toContain('Item 1: unknown field "date"');
    expect(errorsOf(JSON.stringify({ course_code: "AA", items: [item(1, 1)] }))).toContain("The file: duration_days is missing");
    expect(errorsOf(doc([item(1, 1, { kind: "lecture" as never })]))[0]).toMatch(/^Item 1: kind must be session, task, test, milestone or buffer/);
  });

  it("1. course_code and duration_days must match the roadmap", () => {
    const errs = errorsOf(doc(valid, { course_code: "FS", duration_days: 60 }));
    expect(errs).toContain("course_code is FS, but this roadmap is AA");
    expect(errs).toContain("duration_days is 60, but this roadmap is 30 days");
    expect(errorsOf(doc(valid, { duration_days: 40 }))[0]).toMatch(/duration_days must be 30, 45, 60 or 90/);
  });

  it("2. seq is 1…N with no gaps", () => {
    expect(errorsOf(doc([item(1, 1), item(3, 2)]))).toContain("Item 2: seq is 3, expected 2 (1, 2, 3 … with no gaps)");
  });

  it("3. day never decreases and week matches day", () => {
    expect(errorsOf(doc([item(1, 3), item(2, 2)]))).toContain("Item 2: day 2 comes after day 3; days never go down");
    expect(errorsOf(doc([item(1, 7, { week: 1 })]))).toContain("Item 1: week 1 does not match day 7 (should be week 2, or 2 with 6 class days a week)");
    expect(errorsOf(doc([item(1, 6, { week: 1 })]))).toEqual([]); // 6 class days a week
  });

  it("4. the highest day is within the plan; past the 5-day-week count is a warning", () => {
    expect(errorsOf(doc([item(1, 31, { week: 7 })]))).toContain("Item 1: day 31 is past the 30 days of this plan");
    const batch = { course_code: "AA", duration_days: 30, max_day: 45 };
    expect(parseRoadmapJson(doc([item(1, 38, { week: 7, kind: "milestone", duration_min: null })]), batch).ok).toBe(true);
    expect(errorsOf(doc([item(1, 46, { week: 8 })]), batch)).toContain("Item 1: day 46 is past the 45 days of this batch");
    const six = parseRoadmapJson(doc([item(1, 25, { week: 5, kind: "milestone", duration_min: null })]), { course_code: "AA", duration_days: 30 });
    expect(six.ok).toBe(true);
    if (six.ok) expect(six.warnings.join(" ")).toContain("Day 25 is past 22 class days");
    expect(parseRoadmapJson(doc([item(1, 44)], { duration_days: 60 }), { course_code: "AA", duration_days: 60 }).ok).toBe(true);
  });

  it("6. sessions and tests have minutes; other kinds have null", () => {
    expect(errorsOf(doc([item(1, 1, { duration_min: null })]))).not.toContain("Item 1: a session needs duration_min");
    expect(errorsOf(doc([item(1, 1, { kind: "task" })]))).toContain("Item 1: duration_min must be null for a task");
  });

  it("7. every url starts with https://", () => {
    const errs = errorsOf(doc([item(1, 1, { resources: [{ label: "Guide", url: "http://example.com" }] })]));
    expect(errs).toContain("Item 1, resource 1: url must be a full https:// link");
  });

  it("8. titles are not empty and at most 120 characters; field rules for text", () => {
    expect(errorsOf(doc([item(1, 1, { title: " " })]))).toContain("Item 1: title is empty");
    expect(errorsOf(doc([item(1, 1, { title: "x".repeat(121) })]))).toContain("Item 1: title is longer than 120 characters");
    expect(errorsOf(doc([item(1, 1, { title: "Kick-off." })]))).toContain("Item 1: title ends with a full stop");
    expect(errorsOf(doc([item(1, 1, { title: "Kick-off 🚀" })]))).toContain("Item 1: title has an emoji");
    expect(errorsOf(doc([item(1, 1, { description: "Read **this** first" })]))).toContain("Item 1: description has Markdown or HTML; use plain text");
    expect(errorsOf(doc([item(1, 1, { description: "y".repeat(501) })]))).toContain("Item 1: description is longer than 500 characters");
  });

  it("warns (without blocking) about content rules", () => {
    const r = parseRoadmapJson(doc([item(1, 1), item(2, 2, { kind: "task", duration_min: null })]), AA30);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.warnings).toContain("No session, test or buffer on day 2");
      expect(r.warnings.some((w) => w.includes("not a milestone"))).toBe(true);
    }
  });
});

describe("toRoadmapJson", () => {
  it("round-trips through the validator", () => {
    const text = toRoadmapJson({ ...AA30, version_note: null, items: valid });
    const r = parseRoadmapJson(text, AA30);
    expect(r.ok).toBe(true);
    expect(Object.keys(JSON.parse(text).items[0])).toEqual(["seq", "week", "day", "kind", "title", "description", "duration_min", "resources"]);
  });
});

describe("diffRoadmap", () => {
  const current: CurrentItem[] = [
    { ...item(1, 1) },
    { ...item(2, 2) },
    { ...item(3, 3), moves: true },
    { ...item(4, 4), has_history: true },
    { ...item(5, 5) },
  ];

  it("matches by seq: added, changed (with fields), removed and unchanged", () => {
    const next = [item(1, 1), item(2, 3, { title: "Renamed" }), item(3, 3)];
    const d = diffRoadmap(current, next);
    expect(d.unchanged).toBe(1);
    expect(d.added).toEqual([]);
    expect(d.changed.map((c) => [c.seq, c.fields])).toEqual([
      [2, ["day", "title"]],
      [3, ["date"]],
    ]);
    expect(d.removed.map((r) => [r.seq, !!r.has_history])).toEqual([
      [4, true],
      [5, false],
    ]);
  });

  it("lists new seqs as added", () => {
    const d = diffRoadmap(current.slice(0, 1), [item(1, 1), item(2, 2)]);
    expect(d.added.map((a) => a.seq)).toEqual([2]);
    expect(d.unchanged).toBe(1);
  });

  it("compares resources by label and link", () => {
    const withLink = [{ ...item(1, 1), resources: [{ label: "Guide", url: "https://a.example" }] }];
    expect(diffRoadmap(withLink, [item(1, 1, { resources: [{ label: "Guide", url: "https://a.example" }] })]).unchanged).toBe(1);
    expect(diffRoadmap(withLink, [item(1, 1, { resources: [{ label: "Guide", url: "https://b.example" }] })]).changed[0].fields).toEqual(["resources"]);
  });
});
