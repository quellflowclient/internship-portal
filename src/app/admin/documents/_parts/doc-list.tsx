import Link from "next/link";
import { FileText, Users, X } from "lucide-react";
import { ActionButton } from "@/components/toast";
import { issueBatchDrafts } from "@/server/actions/documents";
import { Card, Pill, Toolbar } from "@/components/ui";
import { Chevron, End, List, ListRow, MainCell, Pager, Wide } from "@/components/list";
import { FilterSelect, SearchBox } from "@/components/filters";
import { createClient } from "@/lib/supabase/server";
import { DOC_DISPLAY, DOC_TYPE_LABEL } from "@/lib/labels";
import { safeSearch } from "@/lib/search";
import type { DocumentListRow } from "@/lib/types";
import { paging, sp, type SearchParams } from "@/lib/url";
import { formatDate } from "@/lib/utils";
import { DOC_GROUPS, type DocGroup } from "@/server/documents/rules";
import { docFilterHref, docHref, DOCS_PATH, isUuid, STATUS_FILTER } from "./shared";

const COLS = "minmax(0,2fr) minmax(0,1.3fr) 110px 70px 110px 20px";

/** Documents list: newest first (drafts on top), filtered by type group, status and search. */
export async function DocList({ params, group }: { params: SearchParams; group: DocGroup | null }) {
  const supabase = await createClient();
  const statusRaw = sp(params, "status");
  const status = STATUS_FILTER.some((o) => o.value && o.value === statusRaw) ? statusRaw : undefined;
  const q = safeSearch(sp(params, "q"));
  const open = sp(params, "open");
  const pg = paging(params);
  // ?batch=<id>: the documents of one batch (after "Issue for a whole batch").
  const batchId = sp(params, "batch");
  const batch = isUuid(batchId)
    ? ((await supabase.from("batches").select("id, code").eq("id", batchId).maybeSingle()).data as { id: string; code: string } | null)
    : null;
  const batchEnrolIds = batch
    ? ((await supabase.from("enrollments").select("id").eq("batch_id", batch.id)).data ?? []).map((e) => (e as { id: string }).id)
    : null;
  const batchDrafts =
    batchEnrolIds && batchEnrolIds.length
      ? ((await supabase.from("documents").select("id", { count: "exact", head: true }).in("enrollment_id", batchEnrolIds).eq("status", "draft")).count ?? 0)
      : 0;

  let query = supabase
    .from("v_document_list")
    .select("id, type, number, status, student_id, student_name, student_code, enrollment_id, issued_at, display_status, scans", {
      count: "exact",
    });
  if (group) query = query.in("type", DOC_GROUPS.find((g) => g.key === group)?.types ?? []);
  if (batchEnrolIds) query = query.in("enrollment_id", batchEnrolIds.length ? batchEnrolIds : ["00000000-0000-0000-0000-000000000000"]);
  if (status) query = query.eq("display_status", status);
  if (q) query = query.or(`number.ilike."%${q}%",student_name.ilike."%${q}%",student_code.ilike."%${q}%"`);
  const res = await query
    .order("issued_at", { ascending: false, nullsFirst: true })
    .order("number", { ascending: false })
    .range(pg.from, pg.to);
  const rows = (res.data ?? []) as DocumentListRow[];
  const total = res.count ?? 0;

  return (
    <>
      {batch ? (
        <Card>
          <div className="flex flex-wrap items-center gap-3 p-3">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-2 text-fg-2 [&_svg]:size-4">
              <Users aria-hidden />
            </span>
            <div className="min-w-0 flex-1 text-sm">
              <b>Batch {batch.code}</b>
              <span className="block text-xs text-fg-3">
                {batchDrafts
                  ? `${batchDrafts} ${batchDrafts === 1 ? "draft" : "drafts"} waiting. Open a few to preview them, then issue all. Each gets its own number and QR code.`
                  : "No drafts waiting in this batch."}
              </span>
            </div>
            {batchDrafts ? (
              <ActionButton action={issueBatchDrafts.bind(null, batch.id)} variant="primary" className="max-md:w-full">
                Issue all {batchDrafts}
              </ActionButton>
            ) : null}
            <Link
              href={docFilterHref(params, { batch: null })}
              scroll={false}
              aria-label="Show all batches"
              className="grid size-11 place-items-center rounded-full text-fg-2 hover:bg-surface-2 md:size-8 [&_svg]:size-4"
            >
              <X aria-hidden />
            </Link>
          </div>
        </Card>
      ) : null}
      <Toolbar>
        <FilterSelect param="status" label="Status" options={STATUS_FILTER} />
        <SearchBox placeholder="Search number or student" />
      </Toolbar>
      <Card>
        <List
          cols={COLS}
          head={[["Document"], ["Student", "wide"], ["Issued", "wide"], ["Scans", "wide"], ["Status", "wide-right"], ["", "wide"]]}
          empty={
            status || q || group || batch
              ? "No documents match these filters."
              : (
                  <>
                    No documents yet. Use <b>Issue document</b> to make the first one.
                  </>
                )
          }
        >
          {rows.map((d, i) => {
            const st = DOC_DISPLAY[d.display_status] ?? DOC_DISPLAY.issued;
            return (
              <ListRow key={d.id} href={docHref(params, { open: d.id })} i={i} selected={open === d.id}>
                <MainCell
                  icon={
                    <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-2 text-fg-2 [&_svg]:size-4">
                      <FileText aria-hidden />
                    </span>
                  }
                  title={DOC_TYPE_LABEL[d.type] ?? d.type}
                  sub={d.number ?? "Draft"}
                  narrow={d.student_name}
                />
                <Wide>
                  {d.student_name}
                  <span className="block truncate text-xs text-fg-3">{d.student_code}</span>
                </Wide>
                <Wide className="text-fg-2">{d.issued_at ? formatDate(d.issued_at) : "Not issued"}</Wide>
                <Wide className="text-fg-2 tabular-nums">{d.scans}</Wide>
                <End>
                  <Pill tone={st.tone} dot>
                    {st.label}
                  </Pill>
                </End>
                <Chevron />
              </ListRow>
            );
          })}
        </List>
        <Pager path={DOCS_PATH} params={params} total={total} page={pg.page} show={pg.show} />
      </Card>
    </>
  );
}
