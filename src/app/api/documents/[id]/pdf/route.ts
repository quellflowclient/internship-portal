/**
 * GET /api/documents/<id>/pdf – the PDF, made on demand and never stored (docs/19 P6).
 * Access is decided by RLS on documents: admins see every document, students only their own issued ones.
 * Drafts (admins only) carry a "DRAFT – not valid" watermark.
 * HTML designs (docs/22 §12.5) are printed by headless Chromium, exactly like "Save as PDF" in the browser.
 * ?download=1 sends it as a file named "<number>_<Name>.pdf".
 */
import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth/session";
import { formatDate } from "@/lib/utils";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { DocStatus, DocType } from "@/lib/types";
import { renderPdf, type PdfTemplate } from "@/server/documents/pdf";
import { verifyBase, verifyUrlFor } from "@/server/documents/links";
import type { DocData } from "@/server/documents/snapshot";
import { docFileName } from "@/server/documents/html/designs";
import { hasDesign, renderHtmlDocument } from "@/server/documents/html/render";
import { htmlToPdf } from "@/server/documents/html/pdf-browser";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WATERMARK: Partial<Record<DocStatus, string>> = {
  draft: "DRAFT – not valid",
  revoked: "REVOKED – not valid",
  superseded: "REPLACED – not valid",
};

const text = (status: number, message: string) =>
  new NextResponse(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

type Doc = {
  id: string;
  type: DocType;
  number: string | null;
  status: DocStatus;
  verify_token: string | null;
  template_id: string;
  data: Partial<DocData>;
  content_hash: string | null;
  updated_at: string;
};

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) return text(404, "Document not found");
  const session = await getSession();
  if (!session?.profile?.is_active) return text(401, "Sign in to open this document");
  const isAdmin = session.profile.role === "admin";

  const supabase = await createClient();
  const { data } = await supabase
    .from("documents")
    .select("id, type, number, status, verify_token, template_id, data, content_hash, updated_at")
    .eq("id", id)
    .maybeSingle();
  const doc = data as Doc | null;
  // RLS limits students to their own documents; of those, only issued or accepted ones (no drafts, revoked or replaced).
  if (!doc || (!isAdmin && doc.status !== "issued" && doc.status !== "accepted")) return text(404, "Document not found");

  // Same document, same status, same content: the browser's copy is still right, skip printing it again (Chromium takes 1-5 s).
  const etag = `"${doc.status}-${doc.content_hash ?? doc.updated_at}"`;
  if (req.headers.get("if-none-match") === etag) {
    return new NextResponse(null, { status: 304, headers: { ETag: etag, "Cache-Control": "private, no-cache" } });
  }

  // Templates are admin-only in RLS; a student who may see the document gets its (immutable) template version here.
  const fields = "title, layout, background_path";
  let tpl = (await supabase.from("document_templates").select(fields).eq("id", doc.template_id).maybeSingle()).data as PdfTemplate | null;
  if (!tpl) {
    try {
      tpl = (await createAdminClient().from("document_templates").select(fields).eq("id", doc.template_id).maybeSingle()).data as PdfTemplate | null;
    } catch {
      tpl = null; // no service key: the demo layout is used
    }
  }
  const { data: org } = await supabase.from("org_settings").select("verify_base_url").eq("id", 1).maybeSingle();
  const origin = req.nextUrl.origin;
  const verifyUrl = verifyUrlFor(verifyBase((org as { verify_base_url: string | null } | null)?.verify_base_url, origin), doc.verify_token);

  const snap = doc.data ?? {};
  let acceptance: { name: string; date: string } | null = null;
  if (doc.type === "offer" && doc.status === "accepted") {
    const { data: acc } = await supabase.from("document_acceptances").select("typed_name, accepted_at").eq("document_id", doc.id).maybeSingle();
    const a = acc as { typed_name: string; accepted_at: string } | null;
    if (a) acceptance = { name: a.typed_name, date: formatDate(a.accepted_at) };
  }
  try {
    const bytes =
      hasDesign(snap.design) && snap.fields
        ? await htmlToPdf(
            renderHtmlDocument({
              design: snap.design,
              title: docFileName(doc.number, snap.name, snap.student_code).replace(/\.pdf$/, ""),
              fields: snap.fields,
              number: doc.number,
              verifyUrl,
              signature: snap.signature ?? null,
              mentorSignature: snap.mentor_signature ?? null,
              acceptance,
              watermark: WATERMARK[doc.status] ?? null,
            }),
          )
        : await renderPdf({ type: doc.type, number: doc.number, data: snap }, tpl, null, verifyUrl, {
            watermark: WATERMARK[doc.status] ?? null,
            origin,
          });
    const fileName = docFileName(doc.number, snap.name, snap.student_code);
    const disposition = req.nextUrl.searchParams.get("download") === "1" ? "attachment" : "inline";
    return new NextResponse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${fileName}"`,
        "Cache-Control": "private, no-cache",
        ETag: etag,
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (e) {
    console.error("PDF render failed", id, e);
    return text(500, "The PDF could not be made. Check the template layout in Settings, Templates.");
  }
}
