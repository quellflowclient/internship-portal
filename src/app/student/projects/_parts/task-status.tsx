"use client";

/** The student's own task status: To do, Doing, Review (saves on change). Done is set by an admin (docs/22 D6). */
import { ActionForm } from "@/components/toast";
import { setMyTaskStatus } from "@/server/actions/student-projects";

const OPTIONS = [
  { value: "todo", label: "To do" },
  { value: "doing", label: "Doing" },
  { value: "review", label: "Review" },
] as const;

export function MyTaskStatus({ id, status, title }: { id: string; status: "todo" | "doing" | "review"; title: string }) {
  return (
    <ActionForm action={setMyTaskStatus} key={status}>
      <input type="hidden" name="id" value={id} />
      <select
        name="status"
        aria-label={`Status of ${title}`}
        defaultValue={status}
        onChange={(e) => e.currentTarget.form?.requestSubmit()}
        className="h-11 rounded-lg border border-line-strong bg-surface px-2 text-xs font-semibold text-fg md:h-9"
      >
        {OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </ActionForm>
  );
}
