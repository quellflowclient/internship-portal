/**
 * Fills an HTML design (docs/22 §12.5) with a frozen snapshot. The result is one self-contained HTML page:
 * logo and signature inline, QR code as inline SVG, no external requests. The browser prints it to PDF
 * ("Save as PDF"); the batch ZIP stores the same page as a .html file.
 *
 * Every value is HTML-escaped. Only our own design files are trusted markup; typed text never becomes markup.
 * Pure (no server-only import): unit-tested in tests/unit/html-documents.test.ts.
 */
import bwipjs from "bwip-js/node";
import { HTML_TEMPLATES, LOGO_DATA_URL } from "./templates.generated";

const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

/** Escaped text with line breaks kept. */
const textHtml = (value: string) => escapeHtml(value).replace(/\r?\n/g, "<br>");

/** QR code (inline SVG) for the verify address. */
export function qrSvg(text: string): string {
  try {
    const svg = bwipjs.toSVG({ bcid: "qrcode", text, scale: 2, paddingwidth: 0, paddingheight: 0 });
    return svg.replace("<svg ", '<svg role="img" aria-label="Verification QR code" style="width:100%;height:100%;display:block" ');
  } catch {
    return "";
  }
}

const FIELD = /<([a-zA-Z][a-zA-Z0-9]*)(\s[^>]*?\bdata-field="([A-Za-z0-9_]+)"[^>]*)>([\s\S]*?)<\/\1>/g;

/**
 * Replaces the content of every element with data-field="key": `html[key]` as trusted markup (images, QR),
 * else `values[key]` as escaped text. A key in neither is emptied (or kept, for a design check).
 */
export function fillFields(
  template: string,
  values: Record<string, string | null | undefined>,
  html: Record<string, string> = {},
  keepUnknown = false,
): string {
  return template.replace(FIELD, (whole, tag: string, attrs: string, key: string, inner: string) => {
    let content: string;
    if (Object.prototype.hasOwnProperty.call(html, key)) content = html[key];
    else if (Object.prototype.hasOwnProperty.call(values, key)) content = textHtml(values[key] ?? "");
    else content = keepUnknown ? inner : "";
    return `<${tag}${attrs}>${content}</${tag}>`;
  });
}

/** The data-field names a design uses (for checks and tests). */
export function designFields(key: string): string[] {
  const tpl = HTML_TEMPLATES[key];
  if (!tpl) return [];
  return [...new Set([...tpl.matchAll(FIELD)].map((m) => m[3]))].sort();
}

export const hasDesign = (key: string | null | undefined): key is string => !!key && Object.prototype.hasOwnProperty.call(HTML_TEMPLATES, key);

export interface HtmlRenderInput {
  design: string;
  /** <title> of the page, e.g. "QF-OFR-2627-AA-0001 · Riya Shah". */
  title: string;
  fields: Record<string, string>;
  /** The document number; null on a draft. */
  number: string | null;
  verifyUrl: string;
  /** Signature PNG (data URL) of the signatory; anything else is ignored. */
  signature?: string | null;
  mentorSignature?: string | null;
  /** The student's online acceptance, printed in the candidate signature box. */
  acceptance?: { name: string; date: string } | null;
  /** Big diagonal text on every page, e.g. "DRAFT – not valid". */
  watermark?: string | null;
  /** Screen-only bar with "Save as PDF" (left out of the batch ZIP files). */
  toolbar?: boolean;
  /** Keep the bracketed placeholders of empty fields (Settings → Templates design check). */
  keepUnknown?: boolean;
}

const WATERMARK_CSS =
  ".qf-wm{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none;z-index:60}" +
  ".qf-wm span{transform:rotate(-38deg);font:700 46pt Arial,sans-serif;letter-spacing:2pt;color:rgba(217,45,32,.2);white-space:nowrap}";

const TOOLBAR_CSS =
  ".qf-bar{position:sticky;top:0;z-index:100;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;justify-content:center;" +
  "padding:10px 16px;background:#14263e;color:#fff;font:14px/1.4 Inter,Arial,sans-serif}" +
  ".qf-bar button{font:600 14px Inter,Arial,sans-serif;background:#fff;color:#14263e;border:0;border-radius:8px;padding:8px 16px;cursor:pointer}" +
  ".qf-bar small{opacity:.8}@media print{.qf-bar{display:none!important}}";

const TOOLBAR_HTML =
  '<div class="qf-bar" role="region" aria-label="Document actions"><button type="button" onclick="window.print()">Save as PDF</button>' +
  "<small>In the print window choose “Save as PDF”, paper A4, margins none, background graphics on.</small></div>";

/**
 * Every document prints on ONE A4 page (owner, 1 Dec). A design whose printed text is long is set tighter:
 * above the first length `fit-1` goes on <body>, above the second `fit-2` (each design styles both).
 * Calibrated with worst-case data (long name and college, every typed field at its max length in designs.ts),
 * so even the longest allowed text stays on one page.
 */
export const FIT_LENGTHS: Record<string, readonly [number, number]> = {
  offer_letter_v2: [550, 800],
  offer_letter_stipend_v2: [550, 800],
  agreement: [750, 1050],
  lor: [1400, 1900],
  kpi_assessment: [580, 950],
  project_submission: [750, 1350],
  offer_acceptance: [480, 2000],
  offer_acceptance_stipend: [480, 2000],
};

/** Characters printed by the data fields of a design (each field once). */
export function fitLength(design: string, values: Record<string, string | null | undefined>): number {
  return designFields(design).reduce((n, k) => n + (values[k]?.length ?? 0), 0);
}

/** "fit-1" / "fit-2" for long text, "" otherwise. */
export function fitClass(design: string, values: Record<string, string | null | undefined>): string {
  const limits = FIT_LENGTHS[design];
  if (!limits) return "";
  const n = fitLength(design, values);
  return n > limits[1] ? "fit-2" : n > limits[0] ? "fit-1" : "";
}

export function renderHtmlDocument(input: HtmlRenderInput): string {
  const tpl = HTML_TEMPLATES[input.design];
  if (!tpl) throw new Error(`Unknown document design: ${input.design}`);

  const values: Record<string, string> = { ...input.fields };
  if (input.number) {
    values.documentId = input.number;
    if (!values.offerId) values.offerId = input.number;
    if (input.design === "project_submission" && !values.projectId) values.projectId = input.number;
  } else {
    values.documentId = "Draft, no number yet";
    if (!values.offerId) values.offerId = "Draft, no number yet";
  }

  const sig = input.signature && PNG_DATA_URL.test(input.signature) ? `<img src="${input.signature}" alt="Signature">` : "";
  const qr = qrSvg(input.verifyUrl);
  const html: Record<string, string> = {
    authorizedSignature: sig,
    mentorSignature: input.mentorSignature && PNG_DATA_URL.test(input.mentorSignature) ? `<img src="${input.mentorSignature}" alt="Mentor signature">` : "",
    reviewerSignature: sig,
    verificationQr: qr || "QR code",
    candidateSignature: input.acceptance
      ? `<span style="font-size:8pt;line-height:1.3;color:#26374b">Accepted online by ${escapeHtml(input.acceptance.name)}<br>on ${escapeHtml(input.acceptance.date)}</span>`
      : "",
  };

  let out = fillFields(tpl, values, html, !!input.keepUnknown)
    .replace("{{title}}", escapeHtml(input.title))
    .replaceAll("{{logo}}", LOGO_DATA_URL);

  const css = `${input.watermark ? WATERMARK_CSS : ""}${input.toolbar ? TOOLBAR_CSS : ""}`;
  if (css) out = out.replace("</head>", `<style>${css}</style></head>`);
  if (input.watermark) {
    const wm = `<div class="qf-wm" aria-hidden="true"><span>${escapeHtml(input.watermark)}</span></div>`;
    out = out.replace(/(<article class="sheet"[^>]*>)/g, `$1${wm}`);
  }
  const fit = fitClass(input.design, values);
  if (fit) out = out.replace(/<body(?![^>]*\bclass=)([^>]*)>/, `<body class="${fit}"$1>`);
  if (input.toolbar) out = out.replace(/<body([^>]*)>/, `<body$1>${TOOLBAR_HTML}`);
  return out;
}
