/**
 * GET /api/documents/<id>/view – the document as one HTML page from its HTML design (docs/22 §12.5), made on
 * demand from the frozen snapshot and never stored. "Save as PDF" in the page prints it.
 * ?part=acceptance – the offer acceptance letter of an accepted offer (same number and QR).
 *
 * Access is decided by RLS on documents (admins: all; students: their own issued ones), like the PDF route.
 * Drafts (admins only) and revoked or replaced documents carry a watermark. Types without an HTML design
 * redirect to the PDF.
 */
import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { DocStatus, DocType } from "@/lib/types";
import { formatDate } from "@/lib/utils";
import { acceptanceDesignKey } from "@/server/documents/html/designs";
import { hasDesign, renderHtmlDocument } from "@/server/documents/html/render";
import { verifyBase, verifyUrlFor } from "@/server/documents/links";
import type { DocData } from "@/server/documents/snapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WATERMARK: Partial<Record<DocStatus, string>> = {
  draft: "DRAFT – not valid",
  revoked: "REVOKED – not valid",
  superseded: "REPLACED – not valid",
};

const text = (status: number, message: string) =>
  new NextResponse(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/** Our own design, inline images only: no scripts other than the inline print button, no outside requests. */
const CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

type Doc = {
  id: string;
  type: DocType;
  number: string | null;
  status: DocStatus;
  verify_token: string | null;
  data: Partial<DocData>;
};

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return text(404, "Document not found");
  const session = await getSession();
  if (!session?.profile?.is_active) return text(401, "Sign in to open this document");
  const isAdmin = session.profile.role === "admin";

  const supabase = await createClient();
  const { data } = await supabase.from("documents").select("id, type, number, status, verify_token, data").eq("id", id).maybeSingle();
  const doc = data as Doc | null;
  if (!doc || (doc.status === "draft" && !isAdmin)) return text(404, "Document not found");

  const snap = doc.data ?? {};
  if (!hasDesign(snap.design) || !snap.fields) {
    return NextResponse.redirect(new URL(`/api/documents/${doc.id}/pdf`, req.nextUrl.origin));
  }

  let design = snap.design;
  let acceptance: { name: string; date: string } | null = null;
  let titlePrefix = "";
  if (doc.type === "offer" && doc.status === "accepted") {
    const { data: acc } = await supabase.from("document_acceptances").select("typed_name, accepted_at").eq("document_id", doc.id).maybeSingle();
    const a = acc as { typed_name: string; accepted_at: string } | null;
    if (a) acceptance = { name: a.typed_name, date: formatDate(a.accepted_at) };
  }
  if (req.nextUrl.searchParams.get("part") === "acceptance") {
    if (doc.type !== "offer") return text(404, "Only an offer has an acceptance letter");
    if (!acceptance) return text(404, "This offer is not accepted yet");
    design = acceptanceDesignKey(design.startsWith("offer_letter_stipend"));
    titlePrefix = "Acceptance of ";
  }

  const { data: org } = await supabase.from("org_settings").select("verify_base_url").eq("id", 1).maybeSingle();
  const verifyUrl = verifyUrlFor(verifyBase((org as { verify_base_url: string | null } | null)?.verify_base_url, req.nextUrl.origin), doc.verify_token);
  const fields = acceptance ? { ...snap.fields, acceptanceDate: acceptance.date } : snap.fields;

  try {
    const html = renderHtmlDocument({
      design,
      title: `${titlePrefix}${doc.number ?? "Draft"} · ${snap.name ?? ""}`.trim(),
      fields,
      number: doc.number,
      verifyUrl,
      signature: snap.signature ?? null,
              mentorSignature: snap.mentor_signature ?? null,
      acceptance,
      watermark: WATERMARK[doc.status] ?? null,
      toolbar: true,
    });
    return new NextResponse(html, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": CSP,
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (e) {
    console.error("HTML document render failed", id, e);
    return text(500, "The document could not be shown. Try again, or ask an admin to check the template.");
  }
}
