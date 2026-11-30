import "server-only";
/**
 * Student app: the program the student is on (docs/22 §11.1). Read from v_my_programs, which has
 * no price column, so no money can reach this screen.
 */
import { cache } from "react";
import { CircleCheck } from "lucide-react";
import { InfoTip, Pill } from "@/components/ui";
import { createClient } from "@/lib/supabase/server";

export type MyProgram = {
  enrollment_id: string;
  code: string;
  name: string;
  tagline: string | null;
  badge: string | null;
  benefits: string[] | null;
};

/** Own programs by enrolment id. Explicit columns: never anything about money. */
export const getMyPrograms = cache(async (): Promise<Map<string, MyProgram>> => {
  const supabase = await createClient();
  const { data } = await supabase.from("v_my_programs").select("enrollment_id, code, name, tagline, badge, benefits");
  return new Map(((data ?? []) as MyProgram[]).map((p) => [p.enrollment_id, p]));
});

/** "Your program" block inside an enrolment card: name, tagline and what is included. */
export function ProgramBlock({ p }: { p: MyProgram | undefined }) {
  if (!p) return null;
  const benefits = p.benefits ?? [];
  return (
    <section aria-label={`Your program: ${p.name}`} className="flex flex-col gap-2 rounded-[10px] border border-line bg-surface-2 p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">{p.name}</h3>
        {p.badge ? <Pill tone="acc">{p.badge}</Pill> : null}
        <InfoTip text="Your program decides what you get. Some items depend on meeting the requirements." />
      </div>
      {p.tagline ? <p className="text-xs text-fg-2">{p.tagline}</p> : null}
      {benefits.length ? (
        <ul className="flex flex-col gap-1.5">
          {benefits.map((b) => (
            <li key={b} className="flex items-start gap-2 text-sm">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" aria-hidden />
              <span className="min-w-0 break-words">{b}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
