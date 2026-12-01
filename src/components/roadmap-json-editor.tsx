"use client";

/**
 * Roadmap JSON (docs/22 §12.3): "Export JSON" (copy or download) and "Replace roadmap"
 * (paste → check → preview the diff → apply). Shared by Plans (library roadmap) and Batch → Plan.
 * The browser checks and previews with src/lib/roadmap-json.ts; the server action checks again.
 */
import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Download, FileCheck2, TriangleAlert } from "lucide-react";
import { Button, Field, IconButton, Notice, Pill, Textarea } from "@/components/ui";
import { useToast } from "@/components/toast";
import { startNavProgress } from "@/components/nav-progress";
import { PLAN_KIND } from "@/lib/labels";
import { diffRoadmap, parseRoadmapJson, toRoadmapJson, type CurrentItem, type RoadmapDiff } from "@/lib/roadmap-json";
import { applyBatchRoadmap, applyLibraryRoadmap } from "@/server/actions/roadmap";

const SHOW = 40;
const FIELD_LABEL: Record<string, string> = {
  week: "week",
  day: "day",
  kind: "kind",
  title: "title",
  description: "description",
  duration_min: "minutes",
  resources: "links",
  date: "date",
};

function Rows({ title, items, render }: { title: string; items: unknown[]; render: (i: number) => React.ReactNode }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <h4 className="text-xs font-semibold text-fg-2">{title}</h4>
      <ul className="overflow-hidden rounded-xl border border-line text-sm">
        {items.slice(0, SHOW).map((_, i) => (
          <li key={i} className="flex min-w-0 items-start gap-2.5 border-b border-line px-3 py-2 last:border-b-0">
            {render(i)}
          </li>
        ))}
        {items.length > SHOW ? <li className="px-3 py-2 text-xs text-fg-3">and {items.length - SHOW} more</li> : null}
      </ul>
    </div>
  );
}

const Day = ({ day }: { day: number }) => <span className="w-12 shrink-0 text-xs font-medium text-fg-3">Day {day}</span>;

function DiffView({ diff, batch }: { diff: RoadmapDiff; batch: boolean }) {
  const kept = diff.removed.filter((r) => r.has_history).length;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5" aria-label="Changes">
        <Pill tone="ok">{diff.added.length} added</Pill>
        <Pill tone="warn">{diff.changed.length} changed</Pill>
        <Pill tone="bad">{diff.removed.length} removed</Pill>
        <Pill>{diff.unchanged} the same</Pill>
      </div>
      {batch && kept ? (
        <p className="text-xs text-fg-3">
          {kept} removed {kept === 1 ? "item has" : "items have"} Daily entries or timesheet ticks, so {kept === 1 ? "it is" : "they are"} marked removed and
          {kept === 1 ? " keeps its" : " keep their"} history.
        </p>
      ) : null}
      <Rows
        title="Added"
        items={diff.added}
        render={(i) => (
          <>
            <Day day={diff.added[i].day} />
            <span className="min-w-0 break-words">
              <span className="text-fg-3">{PLAN_KIND[diff.added[i].kind].label}: </span>
              {diff.added[i].title}
            </span>
          </>
        )}
      />
      <Rows
        title="Changed"
        items={diff.changed}
        render={(i) => {
          const c = diff.changed[i];
          return (
            <>
              <Day day={c.after.day} />
              <span className="min-w-0 break-words">
                {c.after.title}
                {c.before.title !== c.after.title ? <span className="block text-xs text-fg-3 line-through">{c.before.title}</span> : null}
                <span className="block text-xs text-fg-3">
                  {c.fields.map((f) => (f === "day" ? `day ${c.before.day} to ${c.after.day}` : FIELD_LABEL[f])).join(", ")}
                </span>
              </span>
            </>
          );
        }}
      />
      <Rows
        title="Removed"
        items={diff.removed}
        render={(i) => {
          const r = diff.removed[i];
          return (
            <>
              <Day day={r.day} />
              <span className="min-w-0 flex-1 break-words">{r.title}</span>
              {batch && r.has_history ? <Pill>Kept as removed</Pill> : null}
            </>
          );
        }}
      />
    </div>
  );
}

export function RoadmapJsonEditor({
  target,
  targetId,
  fileName,
  current,
  closeHref,
}: {
  target: "library" | "batch";
  targetId: string;
  fileName: string;
  current: { course_code: string; duration_days: number; max_day?: number; items: CurrentItem[] };
  closeHref: string;
}) {
  const toast = useToast();
  const router = useRouter();
  const exported = React.useMemo(() => toRoadmapJson({ ...current, items: current.items }), [current]);
  const [text, setText] = React.useState("");
  const [errors, setErrors] = React.useState<string[] | null>(null);
  const [warnings, setWarnings] = React.useState<string[]>([]);
  const [diff, setDiff] = React.useState<RoadmapDiff | null>(null);
  const [checked, setChecked] = React.useState<string | null>(null);
  const [pending, start] = React.useTransition();
  const batch = target === "batch";

  const download = () => {
    const url = URL.createObjectURL(new Blob([exported], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(exported);
      toast("JSON copied");
    } catch {
      toast("Copy was blocked. Use Download instead.", { tone: "error" });
    }
  };

  const check = () => {
    const res = parseRoadmapJson(text, { course_code: current.course_code, duration_days: current.duration_days, max_day: current.max_day });
    if (!res.ok) {
      setErrors(res.errors);
      setWarnings([]);
      setDiff(null);
      setChecked(null);
      return;
    }
    setErrors(null);
    setWarnings(res.warnings);
    setDiff(diffRoadmap(current.items, res.doc.items));
    setChecked(text);
  };

  const apply = () =>
    start(async () => {
      const r = target === "library" ? await applyLibraryRoadmap(targetId, text) : await applyBatchRoadmap(targetId, text);
      if (!r) return;
      if (!r.ok) {
        toast(r.message, { tone: "error" });
        return;
      }
      toast(r.message);
      startNavProgress();
      router.push(closeHref, { scroll: false });
      router.refresh();
    });

  const nothing = diff && !diff.added.length && !diff.changed.length && !diff.removed.length;

  return (
    <div className="flex flex-col gap-5">
      <section className="flex flex-col gap-2.5 rounded-xl border border-line p-3.5" aria-labelledby="rj-export">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 id="rj-export" className="text-sm font-semibold">
              Export JSON
            </h3>
            <p className="text-xs text-fg-3">
              {current.items.length} {current.items.length === 1 ? "item" : "items"}. Edit the file and paste it back below.
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <IconButton label="Copy the JSON" outline onClick={copy}>
              <Copy aria-hidden />
            </IconButton>
            <IconButton label="Download the JSON file" outline onClick={download}>
              <Download aria-hidden />
            </IconButton>
          </div>
        </div>
        <details className="text-xs">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-accent-ink md:min-h-0">Show the JSON</summary>
          <pre className="mt-1 max-h-72 overflow-auto rounded-lg bg-surface-2 p-2.5 font-mono text-[11px] leading-snug">{exported}</pre>
        </details>
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="rj-replace">
        <div>
          <h3 id="rj-replace" className="text-sm font-semibold">
            Replace roadmap
          </h3>
          <p className="text-xs text-fg-3">
            {batch
              ? "Items are matched by seq. Dates come from the day numbers and the batch's class days. Items with Daily entries or timesheet ticks are never deleted, only marked removed."
              : "Items are matched by seq. Running batches keep their own copy."}
          </p>
        </div>
        <Field label="Roadmap JSON" htmlFor="rj-text" hint={`Same shape as the export. Course ${current.course_code}, ${current.duration_days} days.`}>
          <Textarea
            id="rj-text"
            rows={8}
            spellCheck={false}
            className="font-mono text-xs"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (checked !== null && e.target.value !== checked) setChecked(null);
            }}
            placeholder='{ "course_code": "AA", "duration_days": 30, "items": [ … ] }'
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={check} disabled={!text.trim() || pending}>
            <FileCheck2 aria-hidden />
            Check and preview
          </Button>
        </div>

        {errors ? (
          <Notice tone="error" icon={<TriangleAlert aria-hidden />}>
            <b className="block">
              {errors.length} {errors.length === 1 ? "problem" : "problems"} to fix
            </b>
            <ul className="mt-1 list-disc pl-5 text-xs">
              {errors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
          </Notice>
        ) : null}
        {warnings.length ? (
          <Notice tone="warn" icon={<TriangleAlert aria-hidden />}>
            <ul className="list-disc pl-5 text-xs">
              {warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </Notice>
        ) : null}
        {diff ? <DiffView diff={diff} batch={batch} /> : null}
        {diff && checked !== null ? (
          nothing ? (
            <p className="text-xs text-fg-3">Nothing changes. The roadmap is the same.</p>
          ) : (
            <div className="flex flex-col gap-2">
              <Button type="button" onClick={apply} disabled={pending} aria-busy={pending} className="w-full">
                <Check aria-hidden />
                {pending ? "Applying…" : "Apply changes"}
              </Button>
              {batch ? <p className="text-xs text-fg-3">After applying, publish a new version with a note so students see it.</p> : null}
            </div>
          )
        ) : diff ? (
          <p className="text-xs text-fg-3">The text changed. Check it again before applying.</p>
        ) : null}
      </section>
    </div>
  );
}
