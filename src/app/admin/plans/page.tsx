import type { Metadata } from "next";
import { Plus } from "lucide-react";
import { ButtonLink, Card, EmptyState, PageHeader, Pill, Toolbar } from "@/components/ui";
import { Chevron, End, List, ListRow, MainCell, Pager, Wide } from "@/components/list";
import { FilterSelect } from "@/components/filters";
import { createClient } from "@/lib/supabase/server";
import { requireRole } from "@/lib/auth/session";
import { hrefWith, PANEL_PARAMS, paging, sp, type SearchParams } from "@/lib/url";
import { siteOrigin } from "@/server/site-origin";
import { AddStackPanel } from "./_parts/add-stack";
import { PlanPanel } from "./_parts/plan-panel";
import { TemplateDrawer } from "./_parts/template-drawer";
import { LIBRARY_SELECT, PLANS_PATH, plural, USE_LABEL, USE_OPTIONS, type LibraryPlan } from "./_parts/shared";

export const metadata: Metadata = { title: "Plans" };

type TplRow = { course_plan_id: string; version: number; plan_template_items: { count: number }[] };

export default async function PlansPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  await requireRole(["admin"]);
  const supabase = await createClient();

  const [plansRes, tplRes, batchRes] = await Promise.all([
    supabase.from("course_plans").select(LIBRARY_SELECT),
    supabase.from("plan_templates").select("course_plan_id, version, plan_template_items(count)").eq("active", true),
    supabase.from("batches").select("course_plan_id"),
  ]);
  const all = ((plansRes.data ?? []) as unknown as LibraryPlan[]).sort(
    (a, b) => (a.courses?.name ?? "").localeCompare(b.courses?.name ?? "") || a.duration_days - b.duration_days,
  );
  const tpl = new Map(
    ((tplRes.data ?? []) as unknown as TplRow[]).map((t) => [t.course_plan_id, { version: t.version, items: t.plan_template_items[0]?.count ?? 0 }]),
  );
  const batchCount = new Map<string, number>();
  for (const b of (batchRes.data ?? []) as { course_plan_id: string }[]) batchCount.set(b.course_plan_id, (batchCount.get(b.course_plan_id) ?? 0) + 1);

  // Filters (a short list: stacks × 3 durations), so filter and page here.
  const stacks = [...new Map(all.filter((p) => p.courses).map((p) => [p.courses!.code, p.courses!.name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const stack = sp(params, "stack");
  const use = sp(params, "use");
  const rows = all.filter((p) => (!stack || p.courses?.code === stack) && (!use || p.batch_use === use));
  const pg = paging(params);
  const pageRows = rows.slice(pg.from, pg.to + 1);

  const listHref = hrefWith(PLANS_PATH, params, PANEL_PARAMS);
  const openId = sp(params, "open");
  const tplId = sp(params, "tpl");
  const sel = openId ? all.find((p) => p.id === openId) : undefined;
  const tplPlan = tplId && !sel ? all.find((p) => p.id === tplId) : undefined;
  const origin = sel ? await siteOrigin() : "";

  const itemsText = (id: string) => {
    const t = tpl.get(id);
    return t ? plural(t.items, "item") : "No items";
  };

  return (
    <div className="flex flex-col gap-4 md:gap-5">
      <PageHeader
        title="Plans"
        info="A plan is a tech stack and a length (30, 60 or 90 days). New batches copy its items; a batch then edits its own copy. The library plan never changes from a batch."
        description="The library of course plans. Share a plan with anyone who asks what is covered."
        actions={
          <ButtonLink variant="primary" href={hrefWith(PLANS_PATH, params, { ...PANEL_PARAMS, new: 1 })} scroll={false}>
            <Plus aria-hidden />
            Add tech stack
          </ButtonLink>
        }
      />

      <Toolbar>
        <FilterSelect
          param="stack"
          label="Tech stack"
          options={[{ value: "", label: "All stacks" }, ...stacks.map(([code, name]) => ({ value: code, label: `${name} (${code})` }))]}
        />
        <FilterSelect param="use" label="Use" options={[{ value: "", label: "Any use" }, ...USE_OPTIONS]} />
      </Toolbar>

      <Card>
        {all.length ? (
          <>
            <List
              cols="minmax(0,2fr) 130px 90px 70px 80px 80px 20px"
              head={[["Plan"], ["Use"], ["Items", "wide"], ["Version", "wide"], ["Batches", "wide-right"], ["Share", "wide"], ["", "wide"]]}
            >
              {pageRows.map((p, i) => {
                const t = tpl.get(p.id);
                const n = batchCount.get(p.id) ?? 0;
                return (
                  <ListRow key={p.id} href={hrefWith(PLANS_PATH, params, { ...PANEL_PARAMS, open: p.id })} i={i} selected={p.id === openId || p.id === tplId}>
                    <MainCell
                      title={`${p.courses?.name ?? "Course"}, ${p.duration_days} days`}
                      sub={[p.courses?.code, p.active ? null : "inactive"].filter(Boolean).join(", ")}
                      narrow={[itemsText(p.id), t ? `v${t.version}` : null, plural(n, "batch", "batches")].filter(Boolean).join(", ")}
                    />
                    <End>
                      <Pill tone={p.batch_use === "batches" ? "acc" : "mute"}>{USE_LABEL[p.batch_use]}</Pill>
                    </End>
                    <Wide className="text-fg-2">{itemsText(p.id)}</Wide>
                    <Wide className="text-fg-2">{t ? `v${t.version}` : "—"}</Wide>
                    <Wide right className="font-semibold tabular-nums">
                      {n}
                    </Wide>
                    <Wide>{p.share_enabled && p.active ? <Pill tone="ok">On</Pill> : <Pill>Off</Pill>}</Wide>
                    <Chevron />
                  </ListRow>
                );
              })}
            </List>
            <Pager path={PLANS_PATH} params={params} total={rows.length} page={pg.page} show={pg.show} />
          </>
        ) : (
          <EmptyState title="No plans yet">Add a tech stack to create its 30, 60 and 90 day plans.</EmptyState>
        )}
      </Card>

      {sel ? (
        <PlanPanel
          plan={sel}
          origin={origin}
          items={tpl.get(sel.id)?.items}
          version={tpl.get(sel.id)?.version}
          batches={batchCount.get(sel.id) ?? 0}
          closeHref={listHref}
          itemsHref={hrefWith(PLANS_PATH, params, { ...PANEL_PARAMS, tpl: sel.id })}
        />
      ) : null}
      {tplPlan ? (
        <TemplateDrawer
          coursePlan={{ id: tplPlan.id, duration_days: tplPlan.duration_days, name: tplPlan.courses?.name ?? "Course plan" }}
          ti={sp(params, "ti")}
          closeHref={listHref}
        />
      ) : null}
      {sp(params, "new") === "1" ? <AddStackPanel closeHref={listHref} /> : null}
    </div>
  );
}
