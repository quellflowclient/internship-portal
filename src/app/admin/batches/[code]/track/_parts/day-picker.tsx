/** Day picker for Daily → Today / Reports: previous / next day icons and a date field (GET form, state in the URL). */
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, IconLink, Input } from "@/components/ui";
import { hrefWith, PANEL_PARAMS, type SearchParams } from "@/lib/url";
import { formatDay } from "@/lib/utils";

export const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function DayPicker({ path, query, day, today }: { path: string; query: SearchParams; day: string; today: string }) {
  const to = (d: string) => hrefWith(path, query, { ...PANEL_PARAMS, day: d === today ? null : d, page: null, show: null });
  const view = typeof query.view === "string" ? query.view : undefined;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <IconLink href={to(addDays(day, -1))} label="Previous day" scroll={false} outline>
        <ChevronLeft aria-hidden />
      </IconLink>
      <form action={path} method="get" className="flex items-center gap-2">
        {view ? <input type="hidden" name="view" value={view} /> : null}
        <label htmlFor="daily-day" className="sr-only">
          Day
        </label>
        <Input id="daily-day" name="day" type="date" max={today} defaultValue={day} className="w-[10.5rem]" />
        <Button type="submit" variant="ghost" size="sm" className="max-md:h-11">
          Show
        </Button>
      </form>
      {day < today ? (
        <IconLink href={to(addDays(day, 1))} label="Next day" scroll={false} outline>
          <ChevronRight aria-hidden />
        </IconLink>
      ) : null}
      <span className="text-sm font-semibold">{day === today ? "Today" : formatDay(day)}</span>
    </div>
  );
}
