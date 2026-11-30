import { Sk } from "@/components/skeleton";

/** My reports: header, KPI tiles and the history list. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-5" aria-busy="true" aria-label="Loading">
      <div>
        <Sk className="h-[26px] w-[160px]" />
        <Sk className="mt-2 h-3.5 w-[280px] max-w-[85%]" />
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Sk key={i} className="h-[84px] rounded-xl" />
        ))}
      </div>
      <section className="rounded-xl border border-line bg-surface">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-3 border-b border-line px-4 py-3.5 last:border-b-0">
            <Sk className="h-3 w-24" />
            <Sk className="h-3 flex-1" />
            <Sk className="h-[22px] w-16 rounded-full" />
          </div>
        ))}
      </section>
    </div>
  );
}
