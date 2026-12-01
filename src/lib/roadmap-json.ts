/**
 * Roadmap JSON (docs/22 §12.3): the content hand-off shape of docs/21 §2, used for "Export JSON" and
 * "Replace roadmap" on a library roadmap and on a batch roadmap. Pure (no server imports): the browser
 * checks and previews; the server action checks again; replace_*_roadmap() in the database checks once more.
 */
import { z } from "zod";
import { KIND_VALUES } from "@/lib/plan";
import type { PlanKind, PlanResource } from "@/lib/types";

export const DURATIONS = [30, 60, 90] as const;
/** Usual highest class day per plan length (5 class days a week; docs/21 §2 content rules). Past it is a warning. */
export const MAX_CLASS_DAY: Record<(typeof DURATIONS)[number], number> = { 30: 22, 60: 44, 90: 66 };
export const CLASS_DAYS_PER_WEEK = 5;
/** A batch may also run 6 class days a week (Mon–Sat); `week` may follow either. */
const WEEK_LENGTHS = [5, 6];
export const MAX_ITEMS = 600;
const TIMED: PlanKind[] = ["session", "test"];

/** zod error option: "<key> is missing" when absent, else "<key> <msg>". */
const req = (key: string, msg: string) => ({ error: (iss: { input?: unknown }) => (iss.input === undefined ? `${key} is missing` : `${key} ${msg}`) });

const resourceSchema = z.strictObject({
  label: z.string(req("label", "must be text")).trim().min(1, "label is empty").max(80, "label is longer than 80 characters"),
  url: z.string(req("url", "must be text")),
});

const itemSchema = z.strictObject({
  seq: z.number(req("seq", "must be a number")).int("seq must be a whole number").min(1, "seq starts at 1"),
  week: z.number(req("week", "must be a number")).int("week must be a whole number").min(1, "week starts at 1"),
  day: z.number(req("day", "must be a number")).int("day must be a whole number").min(1, "day starts at 1"),
  kind: z.enum(KIND_VALUES, req("kind", "must be session, task, test, milestone or buffer")),
  title: z.string(req("title", "must be text")),
  description: z.string(req("description", "must be text or null")).nullable(),
  duration_min: z
    .number(req("duration_min", "must be minutes or null"))
    .int("duration_min must be whole minutes")
    .min(1, "duration_min must be 1 or more")
    .max(600, "duration_min is more than 600")
    .nullable(),
  resources: z.array(resourceSchema, req("resources", "must be a list ([] if none)")).max(20, "resources has more than 20 links"),
});

const docSchema = z.strictObject({
  course_code: z.string(req("course_code", "must be text")).regex(/^[A-Z]{2}$/, "course_code must be 2 capital letters, for example AA"),
  duration_days: z.union([z.literal(30), z.literal(60), z.literal(90)], req("duration_days", "must be 30, 60 or 90")),
  version_note: z.string("version_note must be text or null").max(200, "version_note is longer than 200 characters").nullish(),
  items: z
    .array(itemSchema, req("items", "must be a list"))
    .min(1, "items is empty")
    .max(MAX_ITEMS, `a roadmap has at most ${MAX_ITEMS} items`),
});

export type RoadmapItem = z.infer<typeof itemSchema>;
export type RoadmapDoc = z.infer<typeof docSchema>;
/** A current item as loaded for the diff (batch items also say whether they have history or move date). */
export type CurrentItem = RoadmapItem & { has_history?: boolean; moves?: boolean; planned_date?: string };

export type ParseResult =
  | { ok: true; doc: RoadmapDoc; warnings: string[] }
  | { ok: false; errors: string[] };

const MAX_ERRORS = 40;
const EMOJI = /\p{Extended_Pictographic}/u;
const MARKUP = /<\/?[a-z][^>]*>|\*\*|^\s*#{1,6}\s|^\s*[-*]\s|\]\(|`/im;

/** Where an issue is: "Item 3", "Item 3, resource 2" or "The file". */
function where(path: PropertyKey[]): string {
  if (path[0] !== "items" || typeof path[1] !== "number") return "The file";
  const res = path[2] === "resources" && typeof path[3] === "number" ? `, resource ${path[3] + 1}` : "";
  return `Item ${path[1] + 1}${res}`;
}

function zodErrors(err: z.ZodError): string[] {
  return err.issues.map((i) => {
    if (i.code === "unrecognized_keys") return `${where(i.path)}: unknown field ${i.keys.map((k) => `"${k}"`).join(", ")}`;
    return `${where(i.path)}: ${i.message}`;
  });
}

/**
 * Parses and checks roadmap JSON: the docs/21 §2 field rules and every point of its self-check list.
 * `expect` = the plan being replaced (its course code and length must match).
 */
/** `max_day`: a batch may run longer than its plan (e.g. 45 days on a 30-day plan): its calendar days are the limit. */
export function parseRoadmapJson(text: string, expect?: { course_code: string; duration_days: number; max_day?: number }): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`This is not valid JSON: ${e instanceof Error ? e.message : "parse error"}`] };
  }
  const parsed = docSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, errors: zodErrors(parsed.error).slice(0, MAX_ERRORS) };
  const doc = parsed.data;
  const errors: string[] = [];
  const warnings: string[] = [];
  const add = (msg: string) => {
    if (errors.length < MAX_ERRORS) errors.push(msg);
  };

  // 1. course_code and duration_days match the plan.
  if (expect && doc.course_code !== expect.course_code) add(`course_code is ${doc.course_code}, but this roadmap is ${expect.course_code}`);
  if (expect && doc.duration_days !== expect.duration_days) add(`duration_days is ${doc.duration_days}, but this roadmap is ${expect.duration_days} days`);
  const maxDay = MAX_CLASS_DAY[doc.duration_days];
  const dayLimit = Math.max(doc.duration_days, expect?.max_day ?? 0);

  let prevDay = 0;
  doc.items.forEach((it, idx) => {
    const n = idx + 1;
    const at = `Item ${n}`;
    // 2. seq is 1…N with no gaps or repeats.
    if (it.seq !== n) add(`${at}: seq is ${it.seq}, expected ${n} (1, 2, 3 … with no gaps)`);
    // 3. day never decreases; week matches day.
    if (it.day < prevDay) add(`${at}: day ${it.day} comes after day ${prevDay}; days never go down`);
    prevDay = Math.max(prevDay, it.day);
    const week = Math.ceil(it.day / CLASS_DAYS_PER_WEEK);
    if (!WEEK_LENGTHS.some((n) => it.week === Math.ceil(it.day / n))) {
      add(`${at}: week ${it.week} does not match day ${it.day} (should be week ${week}, or ${Math.ceil(it.day / 6)} with 6 class days a week)`);
    }
    // 4. highest day within the plan length (the database rule); past the 5-day-week count is a warning below.
    if (it.day > dayLimit) add(`${at}: day ${it.day} is past the ${dayLimit} days of this ${expect?.max_day ? "batch" : "plan"}`);
    // 6. session/test have minutes; others null.
    if (TIMED.includes(it.kind) && it.duration_min === null) add(`${at}: a ${it.kind} needs duration_min`);
    if (!TIMED.includes(it.kind) && it.duration_min !== null) add(`${at}: duration_min must be null for a ${it.kind}`);
    // 8. title: not empty, at most 120 characters (+ the field rules: no emojis, no trailing full stop).
    const title = it.title.trim();
    if (!title) add(`${at}: title is empty`);
    else if (title.length > 120) add(`${at}: title is longer than 120 characters`);
    else if (/\.$/.test(title) && !/\.\.\.$/.test(title)) add(`${at}: title ends with a full stop`);
    if (EMOJI.test(it.title)) add(`${at}: title has an emoji`);
    if (title !== it.title) add(`${at}: title has spaces at the start or end`);
    // Description: plain text, at most 500 characters.
    if (it.description !== null) {
      if (it.description.length > 500) add(`${at}: description is longer than 500 characters`);
      if (MARKUP.test(it.description)) add(`${at}: description has Markdown or HTML; use plain text`);
    }
    // 7. every url starts with https://.
    it.resources.forEach((r, j) => {
      if (!/^https:\/\/\S+$/.test(r.url)) add(`${at}, resource ${j + 1}: url must be a full https:// link`);
      else if (r.url.length > 500) add(`${at}, resource ${j + 1}: url is longer than 500 characters`);
    });
  });
  if (errors.length) return { ok: false, errors };

  // Content rules (docs/21 §2): reported, not blocking.
  const days = new Map<number, PlanKind[]>();
  for (const it of doc.items) days.set(it.day, [...(days.get(it.day) ?? []), it.kind]);
  const bare = [...days.entries()].filter(([, kinds]) => !kinds.some((k) => k === "session" || k === "test" || k === "buffer")).map(([d]) => d);
  if (bare.length) warnings.push(`No session, test or buffer on day ${bare.slice(0, 8).join(", ")}${bare.length > 8 ? " …" : ""}`);
  const doubled = [...days.entries()].filter(([, kinds]) => kinds.filter((k) => k === "session" || k === "test").length > 1).map(([d]) => d);
  if (doubled.length) warnings.push(`More than one session or test on day ${doubled.slice(0, 8).join(", ")}${doubled.length > 8 ? " …" : ""}`);
  if (prevDay > maxDay) {
    warnings.push(`Day ${prevDay} is past ${maxDay} class days (5 a week); fine for a batch with 6 class days a week`);
  }
  const last = doc.items[doc.items.length - 1];
  if (last.kind !== "milestone") warnings.push("The last item is not a milestone (for example “Final project demo”)");
  return { ok: true, doc, warnings };
}

/* ---------- export ---------- */

/** Keys in the hand-off order, so exported files read like docs/21 §2. */
export function toRoadmapJson(doc: { course_code: string; duration_days: number; version_note?: string | null; items: RoadmapItem[] }): string {
  const out = {
    course_code: doc.course_code,
    duration_days: doc.duration_days,
    version_note: doc.version_note ?? null,
    items: doc.items.map((it) => ({
      seq: it.seq,
      week: it.week,
      day: it.day,
      kind: it.kind,
      title: it.title,
      description: it.description ?? null,
      duration_min: it.duration_min ?? null,
      resources: (it.resources ?? []).map((r: PlanResource) => ({ label: r.label, url: r.url })),
    })),
  };
  return `${JSON.stringify(out, null, 2)}\n`;
}

/** The plain item (no extra fields) of a current item. */
export const plainItem = (it: CurrentItem): RoadmapItem => ({
  seq: it.seq,
  week: it.week,
  day: it.day,
  kind: it.kind,
  title: it.title,
  description: it.description ?? null,
  duration_min: it.duration_min ?? null,
  resources: (it.resources ?? []).map((r) => ({ label: r.label, url: r.url })),
});

/* ---------- diff (matched by seq) ---------- */

export const DIFF_FIELDS = ["week", "day", "kind", "title", "description", "duration_min", "resources"] as const;
export type DiffField = (typeof DIFF_FIELDS)[number] | "date";

export interface RoadmapDiff {
  added: RoadmapItem[];
  changed: { seq: number; before: CurrentItem; after: RoadmapItem; fields: DiffField[] }[];
  /** Removed items; `has_history` ones are kept as removed (soft delete) in a batch. */
  removed: CurrentItem[];
  unchanged: number;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** What "Replace roadmap" will do: items are matched by seq (seq N replaces the N-th current item). */
export function diffRoadmap(current: CurrentItem[], next: RoadmapItem[]): RoadmapDiff {
  const bySeq = new Map(current.map((c) => [c.seq, c]));
  const diff: RoadmapDiff = { added: [], changed: [], removed: [], unchanged: 0 };
  for (const it of next) {
    const before = bySeq.get(it.seq);
    if (!before) {
      diff.added.push(it);
      continue;
    }
    const plain = plainItem(before);
    const fields: DiffField[] = DIFF_FIELDS.filter((f) =>
      f === "resources" ? !same(plain.resources, it.resources.map((r) => ({ label: r.label, url: r.url }))) : !same(plain[f], it[f]),
    );
    if (!fields.includes("day") && before.moves) fields.push("date");
    if (fields.length) diff.changed.push({ seq: it.seq, before, after: it, fields });
    else diff.unchanged += 1;
  }
  const seqs = new Set(next.map((i) => i.seq));
  diff.removed = current.filter((c) => !seqs.has(c.seq));
  return diff;
}
