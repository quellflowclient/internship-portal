/**
 * Timesheet PDF (docs/22 §12.4) with pdfme: A4 portrait, one page per week (Sr, Date, Day, Activity / work done,
 * Learning outcome, Hours, Status, Links + the week's total), then a summary page with the signature block
 * (intern line; supervisor = the issuing signatory, with signature image and title). Footer on every page:
 * verify QR, number, page, and for roadmap-filled timesheets how many days came from the log and the roadmap.
 * With a letterhead background (document_templates.background_path) every page uses it and the content
 * starts lower. Called through renderPdf() in pdf.ts, so the PDF route and the batch ZIP need no change.
 */
import type { Schema, Template } from "@pdfme/common";
import { generate } from "@pdfme/generator";
import { barcodes, image, line, rectangle, text } from "@pdfme/schemas";
import { printDate } from "./snapshot";
import { hoursText, printable, timesheetModel, type TimesheetData, type TimesheetModel, type TimesheetWeek } from "./timesheet";

const INK = "#1d2433";
const MUTED = "#5b6475";
const ACCENT = "#4a63ff";
const RULE = "#c9cfdb";
const HEAD_BG = "#eef1f8";

const PAGE = { width: 210, height: 297 };
const X = 12;
const W = 186;
const FOOTER_TOP = 266;
/** Sr, Date, Day, Activity / work done, Learning outcome, Hours, Status, Links (mm, sum = W). */
const COLS: [key: string, label: string, width: number][] = [
  ["sr", "Sr", 8],
  ["date", "Date", 19],
  ["day", "Day", 10],
  ["activity", "Activity / work done", 52],
  ["learning", "Learning outcome", 41],
  ["hours", "Hours", 11],
  ["status", "Status", 15],
  ["links", "Links", 30],
];
const ROWS_PER_PAGE = 7;

type Style = {
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize?: number;
  color?: string;
  align?: "left" | "center" | "right";
  lineHeight?: number;
  fit?: [min: number, max: number];
};

export interface TimesheetDoc {
  number: string | null;
  data: TimesheetData;
}

export interface TimesheetRenderOptions {
  watermark?: string | null;
  /** Letterhead PDF (one A4 portrait page) or null for the built-in header. */
  background?: Uint8Array | null;
}

class PageBuilder {
  schemas: Schema[] = [];
  constructor(
    private prefix: string,
    readonly inputs: Record<string, string>,
  ) {}
  private n = 0;
  private key(name: string) {
    this.n += 1;
    return `${this.prefix}_${name}_${this.n}`;
  }
  text(name: string, value: string, s: Style) {
    if (!value) return;
    const key = this.key(name);
    this.schemas.push({
      name: key,
      type: "text",
      position: { x: s.x, y: s.y },
      width: s.width,
      height: s.height,
      fontSize: s.fit ? s.fit[1] : (s.fontSize ?? 8),
      alignment: s.align ?? "left",
      verticalAlignment: "top",
      lineHeight: s.lineHeight ?? 1.25,
      characterSpacing: 0,
      fontColor: s.color ?? INK,
      backgroundColor: "",
      ...(s.fit ? { dynamicFontSize: { min: s.fit[0], max: s.fit[1], fit: "vertical" } } : {}),
    } as Schema);
    this.inputs[key] = value;
  }
  line(x: number, y: number, width: number, color = RULE, weight = 0.25) {
    this.schemas.push({ name: this.key("rule"), type: "line", position: { x, y }, width, height: weight, color, readOnly: true } as Schema);
  }
  box(x: number, y: number, width: number, height: number, fill: string) {
    this.schemas.push({
      name: this.key("box"),
      type: "rectangle",
      position: { x, y },
      width,
      height,
      borderWidth: 0,
      borderColor: fill,
      color: fill,
      readOnly: true,
    } as Schema);
  }
  qr(value: string, x: number, y: number, size: number) {
    const key = this.key("qr");
    this.schemas.push({ name: key, type: "qrcode", position: { x, y }, width: size, height: size, backgroundColor: "#ffffff", barColor: "#000000" } as Schema);
    this.inputs[key] = value;
  }
  image(dataUrl: string, x: number, y: number, width: number, height: number) {
    const key = this.key("sig");
    this.schemas.push({ name: key, type: "image", position: { x, y }, width, height } as Schema);
    this.inputs[key] = dataUrl;
  }
}

interface Ctx {
  doc: TimesheetDoc;
  model: TimesheetModel;
  verifyUrl: string;
  top: number;
  letterhead: boolean;
  pages: number;
  watermark: string | null;
}

/** Org line, number, title and the header block. Returns the y below it. */
function pageHead(p: PageBuilder, c: Ctx, subtitle: string): number {
  const d = c.doc.data;
  let y = c.top;
  if (!c.letterhead) p.text("org", printable(d.org_name ?? "Quellflow Technologies LLP", 80), { x: X, y, width: 120, height: 6, fontSize: 12, color: ACCENT });
  p.text("no", c.doc.number ? `No. ${c.doc.number}` : "Draft, no number yet", { x: 120, y: y + 0.8, width: 78, height: 5, fontSize: 8, color: MUTED, align: "right" });
  y += 7;
  p.text("title", c.model.title, { x: X, y, width: W, height: 7, fontSize: 13 });
  y += 8.5;
  const half = Math.ceil(c.model.header.length / 2);
  const col = (list: [string, string][]) => list.map(([k, v]) => `${k}: ${v}`).join("\n");
  p.text("head_l", col(c.model.header.slice(0, half)), { x: X, y, width: W / 2 - 2, height: 16, fontSize: 7.5, lineHeight: 1.3, fit: [6, 7.5] });
  p.text("head_r", col(c.model.header.slice(half)), { x: X + W / 2 + 2, y, width: W / 2 - 2, height: 16, fontSize: 7.5, lineHeight: 1.3, fit: [6, 7.5] });
  y += 17;
  p.line(X, y, W, ACCENT, 0.4);
  y += 2.5;
  p.text("sub", subtitle, { x: X, y, width: W, height: 6, fontSize: 9.5, color: ACCENT });
  return y + 7;
}

function pageFoot(p: PageBuilder, c: Ctx, page: number) {
  const y = FOOTER_TOP;
  p.line(X, y, W);
  const lines = [
    `${c.doc.number ? `No. ${c.doc.number}` : "Draft, no number yet"}   Page ${page} of ${c.pages}`,
    `Check this document at ${c.verifyUrl}`,
    c.model.counts,
  ];
  p.text("foot", lines.join("\n"), { x: X, y: y + 2.5, width: W - 26, height: 18, fontSize: 7, color: MUTED, lineHeight: 1.35, fit: [5.5, 7] });
  if (c.verifyUrl) p.qr(c.verifyUrl, X + W - 21, y + 2.5, 21);
  if (c.watermark) {
    const key = `wm_${page}`;
    p.schemas.push({
      name: key,
      type: "text",
      position: { x: 15, y: PAGE.height / 2 - 12 },
      width: 180,
      height: 24,
      fontSize: 34,
      alignment: "center",
      verticalAlignment: "top",
      lineHeight: 1,
      characterSpacing: 0,
      fontColor: "#d92d20",
      backgroundColor: "",
      rotate: 315,
      opacity: 0.22,
    } as Schema);
    p.inputs[key] = c.watermark;
  }
}

function weekPage(c: Ctx, inputs: Record<string, string>, w: TimesheetWeek, page: number): Schema[] {
  const p = new PageBuilder(`w${page}`, inputs);
  let y = pageHead(p, c, `Week ${w.week}, ${w.range}`);
  // Table head
  p.box(X, y, W, 7, HEAD_BG);
  let x = X;
  for (const [key, label, width] of COLS) {
    p.text(`h_${key}`, label, { x: x + 1, y: y + 1.8, width: width - 2, height: 5, fontSize: 7, color: MUTED, align: key === "hours" ? "right" : "left" });
    x += width;
  }
  y += 7;
  const rowsEnd = FOOTER_TOP - 10;
  const rh = Math.min(30, (rowsEnd - y) / ROWS_PER_PAGE);
  for (const r of w.rows) {
    const cells: Record<string, string> = {
      sr: String(r.sr),
      date: r.dateText,
      day: r.day,
      activity: r.activity || "No text",
      learning: r.learning,
      hours: r.hours == null ? "" : hoursText(r.hours),
      status: r.status,
      links: r.links.join("\n"),
    };
    x = X;
    for (const [key, , width] of COLS) {
      const long = key === "activity" || key === "learning" || key === "links";
      p.text(`c_${key}`, cells[key], {
        x: x + 1,
        y: y + 1.2,
        width: width - 2,
        height: rh - 2,
        fontSize: 7.5,
        lineHeight: 1.2,
        color: r.fromRoadmap && key !== "sr" && key !== "date" && key !== "day" ? MUTED : INK,
        align: key === "hours" ? "right" : "left",
        ...(long ? { fit: [5, 7.5] as [number, number] } : {}),
      });
      x += width;
    }
    y += rh;
    p.line(X, y, W);
  }
  const roadmapDays = w.rows.filter((r) => r.fromRoadmap).length;
  p.text(
    "wk_note",
    roadmapDays ? `${roadmapDays} of ${w.rows.length} days in this week are from the assigned roadmap (no daily log).` : "",
    { x: X, y: rowsEnd + 1.5, width: 120, height: 5, fontSize: 7, color: MUTED },
  );
  p.text("wk_total", `Week total: ${hoursText(w.hours)} h`, { x: X + W - 60, y: rowsEnd + 1.5, width: 60, height: 5, fontSize: 8.5, align: "right" });
  pageFoot(p, c, page);
  return p.schemas;
}

function summaryPage(c: Ctx, inputs: Record<string, string>, page: number): Schema[] {
  const p = new PageBuilder("sum", inputs);
  const d = c.doc.data;
  let y = pageHead(p, c, "Summary");
  for (const [label, value] of c.model.summary) {
    p.text("k", label, { x: X, y: y + 1.5, width: 80, height: 5, fontSize: 8.5, color: MUTED });
    p.text("v", value, { x: X + 82, y: y + 1.5, width: W - 82, height: 5, fontSize: 8.5 });
    y += 7;
    p.line(X, y, W);
  }
  y += 5;
  const statement = printable(d.text ?? "", 900);
  if (statement) {
    p.text("text", statement, { x: X, y, width: W, height: 34, fontSize: 9, lineHeight: 1.45, fit: [6.5, 9] });
    y += 36;
  }
  if (c.model.fromRoadmap) {
    p.text(
      "roadmap_note",
      "Days marked “Roadmap” list the roadmap items assigned for that class day. The student did not send a daily log for those days.",
      { x: X, y, width: W, height: 10, fontSize: 8, color: MUTED, lineHeight: 1.35 },
    );
  }

  // Signature block, above the footer.
  const sy = FOOTER_TOP - 46;
  p.text("intern_label", "Intern", { x: X, y: sy, width: 80, height: 5, fontSize: 8, color: MUTED });
  p.line(X, sy + 24, 70, "#9aa3b5", 0.3);
  p.text("intern_name", printable(d.name ?? "", 80), { x: X, y: sy + 25.5, width: 80, height: 5, fontSize: 9 });
  p.text("intern_date", "Signature and date", { x: X, y: sy + 31, width: 80, height: 5, fontSize: 7.5, color: MUTED });

  const sx = X + W - 80;
  p.text("sup_label", "Supervisor", { x: sx, y: sy, width: 80, height: 5, fontSize: 8, color: MUTED });
  if (d.signature) p.image(d.signature, sx, sy + 5, 50, 18);
  p.line(sx, sy + 24, 80, "#9aa3b5", 0.3);
  p.text("sup_name", printable(d.signatory ?? "", 80), { x: sx, y: sy + 25.5, width: 80, height: 5, fontSize: 9 });
  p.text("sup_title", printable(d.signatory_title ?? "", 120), { x: sx, y: sy + 31, width: 80, height: 5, fontSize: 7.5, color: MUTED });
  p.text("sup_date", d.issue_date ? `Date: ${printDate(d.issue_date)}` : "", { x: sx, y: sy + 36, width: 80, height: 5, fontSize: 7.5, color: MUTED });

  pageFoot(p, c, page);
  return p.schemas;
}

/** Repeats a one-page letterhead `count` times (pdfme can only place schemas on pages the base PDF has). */
async function repeatBackground(background: Uint8Array, count: number): Promise<Uint8Array> {
  if (count <= 1) return background;
  return generate({
    template: { basePdf: background, schemas: [[]] } as unknown as Template,
    inputs: Array.from({ length: count }, () => ({})),
    plugins: { text },
  });
}

export async function renderTimesheetPdf(doc: TimesheetDoc, verifyUrl: string, opts: TimesheetRenderOptions = {}): Promise<Uint8Array> {
  const model = timesheetModel(doc.data);
  const letterhead = !!opts.background;
  const pages = model.weeks.length + 1;
  const c: Ctx = { doc, model, verifyUrl, top: letterhead ? 40 : 12, letterhead, pages, watermark: opts.watermark ?? null };
  const inputs: Record<string, string> = {};
  const schemas: Schema[][] = model.weeks.map((w, i) => weekPage(c, inputs, w, i + 1));
  schemas.push(summaryPage(c, inputs, pages));

  const basePdf = opts.background
    ? await repeatBackground(opts.background, pages)
    : { width: PAGE.width, height: PAGE.height, padding: [0, 0, 0, 0] };
  const tpl = { basePdf, schemas } as unknown as Template;
  return generate({
    template: tpl,
    inputs: [inputs],
    plugins: { text, image, qrcode: barcodes.qrcode, line, rectangle },
    options: {
      title: `${model.title}${doc.number ? ` ${doc.number}` : ""}`,
      author: doc.data.org_name ?? "Quellflow Technologies LLP",
      creator: "Quellflow Internship Portal",
    },
  });
}
