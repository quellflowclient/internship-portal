/**
 * GET /api/documents/template-preview/<type> – the active template of a type filled with sample data
 * (Settings → Templates "Preview with sample data"). Admins only; marked "SAMPLE – not valid".
 * Types with an HTML design (docs/22 §12.5) return the filled design as an HTML page; ?stipend=1 shows the stipend variant.
 */
import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { DOC_TYPE_LABEL } from "@/lib/labels";
import type { DocType } from "@/lib/types";
import { todayIST } from "@/lib/utils";
import { formatPhone } from "@/lib/phone";
import { renderPdf, type PdfTemplate } from "@/server/documents/pdf";
import { verifyBase } from "@/server/documents/links";
import { SAMPLE_VALUES } from "@/server/documents/rules";
import { placeholderValues, printDate, renderPlaceholders, resolveSignatory, type DocData } from "@/server/documents/snapshot";
import { designKey } from "@/server/documents/html/designs";
import { resolveFields } from "@/server/documents/html/fields";
import { renderHtmlDocument } from "@/server/documents/html/render";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const text = (status: number, message: string) =>
  new NextResponse(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function GET(req: NextRequest, { params }: { params: Promise<{ type: string }> }) {
  const { type: raw } = await params;
  if (!Object.prototype.hasOwnProperty.call(DOC_TYPE_LABEL, raw)) return text(404, "Unknown document type");
  const type = raw as DocType;
  const session = await getSession();
  if (!session?.profile?.is_active || session.profile.role !== "admin") return text(403, "Admins only");

  const supabase = await createClient();
  const [tplRes, orgRes] = await Promise.all([
    supabase.from("document_templates").select("title, body, layout, background_path, version").eq("type", type).eq("active", true).maybeSingle(),
    supabase
      .from("org_settings")
      .select("org_name, verify_base_url, tagline, address, contact_phone, contact_email, website")
      .eq("id", 1)
      .maybeSingle(),
  ]);
  const tpl = tplRes.data as (PdfTemplate & { title: string; body: string; version: number }) | null;
  if (!tpl) return text(404, "There is no active template for this type");
  const org = orgRes.data as {
    org_name: string | null;
    verify_base_url: string | null;
    tagline: string | null;
    address: string | null;
    contact_phone: string | null;
    contact_email: string | null;
    website: string | null;
  } | null;

  const mine = await resolveSignatory(supabase, session.userId);
  const sig =
    mine ??
    ((await supabase.from("signatories").select("name, title, title_on_docs, signature_data").eq("is_active", true).order("sort").limit(1)).data?.[0] as
      | { name: string; title: string; title_on_docs: string | null; signature_data: string | null }
      | undefined);

  const base: Omit<DocData, "text"> = {
    ...SAMPLE_VALUES,
    name: SAMPLE_VALUES.name,
    title: tpl.title,
    issue_date: todayIST(),
    org_name: org?.org_name || "Quellflow Technologies LLP",
    template_version: tpl.version,
  };
  const data: DocData = {
    ...base,
    text: renderPlaceholders(tpl.body, placeholderValues(base, { student_type: SAMPLE_VALUES.student_type, min_attendance: SAMPLE_VALUES.min_attendance })).trim(),
  };
  const origin = req.nextUrl.origin;

  const stipend = req.nextUrl.searchParams.get("stipend") === "1";
  const design = designKey(type, stipend);
  if (design) {
    const sigName = sig?.name ?? "Signatory name";
    const sigTitle = sig ? sig.title_on_docs?.trim() || sig.title : "Title on documents";
    const fields = resolveFields({
      type,
      printDate,
      name: SAMPLE_VALUES.name,
      issueDate: base.issue_date,
      org: {
        name: base.org_name,
        tagline: org?.tagline ?? null,
        address: org?.address ?? null,
        phone: org?.contact_phone ? formatPhone(org.contact_phone) : null,
        email: org?.contact_email ?? null,
        website: org?.website ?? null,
      },
      student: { email: "riya.shah@example.com", college: "LD College of Engineering", course: "Computer Engineering" },
      enrolment: { type: stipend ? "stipend" : "free", startDate: SAMPLE_VALUES.start_date, endDate: SAMPLE_VALUES.end_date, early: false, durationDays: 30 },
      role: SAMPLE_VALUES.role,
      mentor: sigName,
      offerNumber: "QF-OFR-SAMPLE-0001",
      project: SAMPLE_VALUES.project,
      signatory: { name: sigName, title: sigTitle },
      inputs: SAMPLE_INPUTS,
    });
    const html = renderHtmlDocument({
      design,
      title: `Sample: ${tpl.title}`,
      fields,
      number: "QF-SAMPLE-0001",
      verifyUrl: `${verifyBase(org?.verify_base_url, origin)}/v/sample`,
      signature: sig?.signature_data ?? null,
      watermark: "SAMPLE – not valid",
      toolbar: true,
    });
    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      },
    });
  }

  try {
    const bytes = await renderPdf(
      { type, number: `QF-SAMPLE-0001`, data },
      tpl,
      sig ? { name: sig.name, title: sig.title_on_docs?.trim() || sig.title, signature: sig.signature_data } : { name: "Signatory name", title: "Title on documents" },
      `${verifyBase(org?.verify_base_url, origin)}/v/sample`,
      { watermark: "SAMPLE – not valid", origin },
    );
    return new NextResponse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="sample-${type}-v${tpl.version}.pdf"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (e) {
    console.error("Template preview failed", type, e);
    return text(500, "The preview could not be made. Check the layout JSON of this template.");
  }
}

/** Sample text for the fields typed when issuing (only the keys a type asks for are used). */
const SAMPLE_INPUTS: Record<string, string> = {
  workSummary: "the invoice reader bot and two client automations",
  skills: "n8n, Python, REST APIs and prompt design",
  performanceSummary: "the intern was punctual, took ownership and delivered every task on time",
  achievementExample: "the invoice reader bot cut manual data entry for the client by half",
  strengths: "ownership, clear communication and steady learning",
  evidenceExample: "the weekly client demos the intern ran on their own",
  recommendationPurpose: "a full-time role in automation or software development",
  kpi1Rating: "4",
  kpi2Rating: "4.5",
  kpi3Rating: "4",
  kpi4Rating: "3.5",
  kpi5Rating: "5",
  achievements: "Built and shipped the invoice reader bot.",
  improvementAreas: "Write tests earlier in each task.",
  nextTargets: "Own one client module end to end.",
  projectSummary: "A bot that reads supplier invoices and posts the entries to the ledger.",
  projectResults: "Deployed for one client; about 300 invoices read per month.",
  reviewRemarks: "Accepted. Clean handover and documentation.",
  deliverableStatus1: "Accepted",
  deliverableStatus2: "Accepted",
  deliverableStatus3: "Submitted",
  deliverableStatus4: "Submitted",
};
