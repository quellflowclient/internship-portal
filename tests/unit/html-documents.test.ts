/**
 * HTML document designs (docs/22 §12.5): src/server/documents/html/*.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cleanInputs, designKey, HTML_DOC_TYPES, inputsFor, missingInputs } from "@/server/documents/html/designs";
import { compensationFor, contactLines, durationText, kpiScores, resolveFields, type FieldContext } from "@/server/documents/html/fields";
import { designFields, escapeHtml, fillFields, FIT_LENGTHS, fitClass, renderHtmlDocument } from "@/server/documents/html/render";
import { HTML_TEMPLATES } from "@/server/documents/html/templates.generated";
import { missingData, RECORD_FIELDS } from "@/server/documents/html/required";
import { buildSource } from "../../scripts/build-html-templates.mjs";

const printDate = (iso: string | null | undefined) => (iso ? `P(${iso})` : "");

function ctx(over: Partial<FieldContext> = {}): FieldContext {
  return {
    type: "offer",
    printDate,
    name: "Riya Shah",
    issueDate: "2026-12-01",
    org: { name: "Quellflow Technologies LLP", tagline: "Build Beyond Limits.", address: "Ahmedabad,\nGujarat", phone: null, email: "contact@quellflow.com", website: "quellflow.com" },
    student: { email: "riya@example.com", college: "LD College of Engineering", course: "Computer Engineering", phone: "+919876543210", collegeEnrollmentNumber: "EN123", residentialAddress: "Sector 3, Gandhinagar" },
    sessionTime: "Mon–Sat, 2:00–7:30 PM",
    enrolment: { type: "stipend", startDate: "2026-12-01", endDate: "2026-12-30", early: false, durationDays: 30 },
    role: "AI Automation Intern",
    mentor: "Ashish",
    offerNumber: "QF-OFR-2627-AA-0001",
    project: "Invoice reader bot",
    signatory: { name: "Dharmik Patel", title: "Founder & Designated Partner" },
    inputs: {},
    ...over,
  };
}

describe("generated templates", () => {
  it("are in sync with the .html design files and the logo", () => {
    const file = readFileSync(path.join(process.cwd(), "src/server/documents/html/templates.generated.ts"), "utf8");
    expect(file).toBe(buildSource());
  });

  it("hard-code no signatory, address, phone or email", () => {
    for (const [key, html] of Object.entries(HTML_TEMPLATES)) {
      const body = html.slice(html.indexOf("<body"));
      for (const s of ["Dharmik", "Ashish", "Ahmedabad", "8160781716", "contact@", "data:image/png;base64,iVBOR"]) {
        expect(body.includes(s), `${key} contains ${s}`).toBe(false);
      }
      expect(html).toContain("{{logo}}");
    }
  });

  it("every design a type uses exists, and every field of it is resolved or filled when rendered", () => {
    const renderTime = new Set(["documentId", "verificationQr", "authorizedSignature", "reviewerSignature", "candidateSignature", "mentorSignature"]);
    for (const type of HTML_DOC_TYPES) {
      for (const stipend of [false, true]) {
        const key = designKey(type, stipend)!;
        expect(HTML_TEMPLATES[key], key).toBeTruthy();
        const fields = resolveFields(ctx({ type }));
        const missing = designFields(key).filter((f) => !renderTime.has(f) && !(f in fields));
        expect(missing, key).toEqual([]);
        const html = renderHtmlDocument({ design: key, title: "t", fields, number: "N-1", verifyUrl: "https://x.test/v/1", signature: null });
        expect(html.includes("Ahmedabad") || html.includes("Gujarat"), `${key} prints the office address`).toBe(false);
        expect(/data-field="[A-Za-z0-9]+"[^>]*>\[[^\]<]+\]</.test(html), `${key} has an unfilled [placeholder]`).toBe(false);
      }
    }
  });
});

describe("fields", () => {
  it("joins the contact lines, leaves empty parts out and never prints the address", () => {
    expect(contactLines(ctx().org)).toEqual(["contact@quellflow.com · quellflow.com", ""]);
    expect(contactLines({ ...ctx().org, website: "https://quellflow.com/", phone: "+91 81607 81716" })).toEqual([
      "contact@quellflow.com · quellflow.com",
      "+91 81607 81716",
    ]);
  });

  it("prints the duration from the plan, else from the dates", () => {
    expect(durationText("2026-12-01", "2026-12-30", 30)).toBe("30 days");
    expect(durationText("2026-12-01", "2026-12-10")).toBe("10 days");
    expect(durationText("2026-12-01", "2026-12-01")).toBe("1 day");
    expect(durationText("2026-12-01", "2026-12-30", 30, 120)).toBe("30 days (120 planned hours)");
    expect(durationText("2026-12-01", "2026-12-30", 30, 0)).toBe("30 days");
    expect(durationText("2026-12-01", "2027-01-14", 30, 120)).toBe("45 days (120 planned hours)"); // batch longer than its plan
    expect(durationText(null, null, 30)).toBe("30 days");
    expect(resolveFields(ctx({ type: "certificate", enrolment: { ...ctx().enrolment!, endDate: "2026-12-20", early: true } })).duration).toBe("20 days");
  });

  it("keeps offer letters reusable and never prints planned hours", () => {
    for (const studentType of ["free", "paid", "stipend"] as const) {
      const fields = resolveFields(ctx({ type: "offer", enrolment: { ...ctx().enrolment!, type: studentType, plannedHours: 132 } }));
      expect(fields.duration).toBe("30 days");
      expect(fields.duration).not.toMatch(/hours?/i);
    }
  });

  it("never prints a stipend amount", () => {
    const offer = resolveFields(ctx({ type: "offer" }));
    expect(offer.stipend).toBe("as per the agreed terms");
    expect(offer.acceptanceDeadline).toBe("P(2026-12-08)");
    for (const t of ["stipend", "paid", "free"] as const) expect(compensationFor(t)).not.toMatch(/\d/);
  });

  it("takes typed values over the defaults", () => {
    const f = resolveFields(ctx({ type: "joining", inputs: { joiningDate: "2026-12-03", mentorName: "Priya", department: "AI" } }));
    expect([f.joiningDate, f.mentorName, f.department]).toEqual(["P(2026-12-03)", "Priya", "AI"]);
    const d = resolveFields(ctx({ type: "joining" }));
    expect([d.joiningDate, d.mentorName, d.department, d.offerId]).toEqual(["P(2026-12-01)", "Ashish", "Technology", "QF-OFR-2627-AA-0001"]);
  });

  it("scores the KPIs out of 100 and words the outcome", () => {
    expect(kpiScores(["5", "4", "3", "4.5", "5"])).toEqual({ points: ["25", "20", "12", "13.5", "15"], overall: "85.5 / 100", total: 85.5 });
    const f = resolveFields(ctx({ type: "kpi_assessment", inputs: { kpi1Rating: "3", kpi2Rating: "3", kpi3Rating: "3", kpi4Rating: "3", kpi5Rating: "3" } }));
    expect([f.overallScore, f.reviewOutcome, f.kpi1Weight]).toEqual(["60 / 100", "Meets expectations", "25%"]);
  });
});

describe("typed inputs", () => {
  it("keeps known keys only, checks dates, ratings, selects and length", () => {
    const r = cleanInputs("kpi_assessment", { kpi1Rating: "4.5", reviewCycle: "Monthly", unknown: "x", achievements: "  Built the bot  " });
    expect(r).toEqual({ inputs: { kpi1Rating: "4.5", reviewCycle: "Monthly", achievements: "Built the bot" }, error: null });
    expect(cleanInputs("kpi_assessment", { kpi1Rating: "7" }).error?.key).toBe("kpi1Rating");
    expect(cleanInputs("offer", { acceptanceDeadline: "next week" }).error?.key).toBe("acceptanceDeadline");
    expect(cleanInputs("tnc", { scope: "x".repeat(601) }).error?.key).toBe("scope");
  });

  it("caps every free-text field so the worst case still prints on one A4 page", () => {
    const LIMIT = { text: 120, textarea: 400 } as const;
    for (const type of HTML_DOC_TYPES) {
      for (const spec of inputsFor(type)) {
        if (spec.kind !== "text" && spec.kind !== "textarea") continue;
        const where = `${type}.${spec.key}`;
        expect(spec.max, where).toBeGreaterThan(0);
        expect(spec.max!, where).toBeLessThanOrEqual(LIMIT[spec.kind]);
        expect(cleanInputs(type, { [spec.key]: "a".repeat(spec.max!) }).error, where).toBeNull();
        expect(cleanInputs(type, { [spec.key]: "a".repeat(spec.max! + 1) }).error?.key, where).toBe(spec.key);
      }
    }
  });

  it("refuses amounts", () => {
    for (const v of ["₹5,000 per month", "Rs. 5000", "Rs 5000", "INR 5000", "5000/-"]) {
      expect(cleanInputs("tnc", { compensationTerms: v }).error?.key, v).toBe("compensationTerms");
    }
    expect(cleanInputs("tnc", { compensationTerms: "Stipend as per the agreed terms, paid by the 5th" }).error).toBeNull();
  });

  it("lists the required fields still empty", () => {
    expect(missingInputs("experience", { skills: "SQL" }).map((s) => s.key)).toEqual(["workSummary", "performanceSummary"]);
    expect(missingInputs("offer", {})).toEqual([]);
    expect(inputsFor("consent")).toEqual([]);
  });
});

describe("render", () => {
  it("escapes values and keeps line breaks", () => {
    expect(escapeHtml(`<b>"x" & 'y'</b>`)).toBe("&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt;");
    const out = fillFields('<p><span data-field="a">[A]</span> <b class="x" data-field="b">[B]</b> <i data-field="c">[C]</i></p>', {
      a: "<script>alert(1)</script>",
      b: "line 1\nline 2",
    });
    expect(out).toBe('<p><span data-field="a">&lt;script&gt;alert(1)&lt;/script&gt;</span> <b class="x" data-field="b">line 1<br>line 2</b> <i data-field="c"></i></p>');
  });

  it("fills a full document: logo, number, QR, signature, watermark, toolbar", () => {
    const fields = resolveFields(ctx({ type: "offer" }));
    const sig = "data:image/png;base64,iVBORw0KGgo=";
    const html = renderHtmlDocument({
      design: "offer_letter_stipend",
      title: "QF-OFR-2627-AA-0002 · Riya Shah",
      fields,
      number: "QF-OFR-2627-AA-0002",
      verifyUrl: "https://internship.quellflow.online/v/abc",
      signature: sig,
      watermark: "DRAFT – not valid",
      toolbar: true,
    });
    expect(html).toContain("<title>QF-OFR-2627-AA-0002 · Riya Shah</title>");
    expect(html).toContain("data:image/png;base64,iVBORw0KGgoAAAANSUhEUg"); // the logo
    expect(html).not.toContain("{{logo}}");
    expect(html).toContain(`<img src="${sig}" alt="Signature">`);
    expect(html).toContain("<svg role=\"img\" aria-label=\"Verification QR code\"");
    expect(html).toContain(">QF-OFR-2627-AA-0002</b>");
    expect(html).toContain(">Dharmik Patel</div>");
    expect(html).toContain("as per the agreed terms");
    expect(html).toContain("DRAFT – not valid");
    expect(html).toContain("Save as PDF");
    expect(html).not.toMatch(/\[(Candidate Full Name|Internship Role|Signatory name|Stipend Details)\]/);
  });

  it("every design is one A4 sheet; long text is set tighter (fit-1, fit-2)", () => {
    for (const [key, html] of Object.entries(HTML_TEMPLATES)) {
      expect(html.match(/<article class="sheet"/g)?.length, key).toBe(1);
      expect(html, key).toContain("@page { size: A4; margin: 0; }");
    }
    for (const key of Object.keys(FIT_LENGTHS)) expect(HTML_TEMPLATES[key], key).toContain("body.fit-2");

    const render = (inputs: Record<string, string>, name = "Riya Shah") =>
      renderHtmlDocument({
        design: "agreement",
        title: "t",
        fields: resolveFields(ctx({ type: "tnc", name, inputs })),
        number: "QF-TNC-1",
        verifyUrl: "https://x/v/1",
        toolbar: true,
      });
    expect(render({})).toMatch(/<body><div class="qf-bar"/);
    const long = Object.fromEntries(inputsFor("tnc").map((s) => [s.key, "word ".repeat(200).slice(0, s.max).trim()]));
    expect(render(long, "Venkata Subramanian Lakshminarayanan Krishnamurthy")).toMatch(/<body class="fit-2"><div class="qf-bar"/);
    expect(fitClass("agreement", { scope: "x".repeat(FIT_LENGTHS.agreement[0] + 1) })).toBe("fit-1");
    expect(fitClass("joining", { scope: "x".repeat(5000) })).toBe("");
  });

  it("ignores a signature that is not a PNG data URL and prints the online acceptance", () => {
    const html = renderHtmlDocument({
      design: "offer_acceptance",
      title: "t",
      fields: resolveFields(ctx({ type: "offer" })),
      number: "QF-OFR-1",
      verifyUrl: "https://x/v/1",
      signature: 'javascript:alert(1)"',
      acceptance: { name: "Riya <Shah>", date: "02 Dec 2026" },
    });
    expect(html).not.toContain("javascript:");
    expect(html).toContain("Accepted online by Riya &lt;Shah&gt;<br>on 02 Dec 2026");
  });
});

describe("required record data", () => {
  it("a full record leaves nothing missing on any design", () => {
    for (const type of HTML_DOC_TYPES) {
      for (const stipend of [false, true]) {
        const key = designKey(type, stipend)!;
        const inputs = { workSummary: "w", projectTitle: "p", achievementExample: "a", strengths: "s", evidenceExample: "e", recommendationPurpose: "r" };
        const fields = resolveFields(ctx({ type, inputs }));
        if (type === "certificate") fields.mentorTitle = "Mentor";
        expect(missingData(key, fields), key).toEqual([]);
      }
    }
  });

  it("blocks a missing college, course and dates, and says where to fill them", () => {
    const fields = resolveFields(ctx({ student: { email: "r@example.com", college: null, course: null }, enrolment: null }));
    const gaps = missingData("offer_letter", fields).map((g) => g.field);
    expect(gaps).toEqual(expect.arrayContaining(["college", "branch", "startDate", "endDate"]));
    expect(gaps).not.toContain("offerId"); // the offer prints its own number
    expect(RECORD_FIELDS.college[1]).toContain("Students");
  });

  it("an agreement or joining letter needs the issued offer first", () => {
    for (const type of ["tnc", "joining"] as const) {
      const gaps = missingData(designKey(type, false)!, resolveFields(ctx({ type, offerNumber: null })));
      expect(gaps.map((g) => g.field)).toContain("offerId");
    }
  });
});


describe("student offer details and assigned mentor", () => {
  it("requires the student details and schedule on the new offer", () => {
    const fields = resolveFields(ctx({ student: { email: "x@example.com", college: "College", course: "BSc" }, sessionTime: null }));
    expect(missingData("offer_letter_v2", fields).map((g) => g.field)).toEqual(expect.arrayContaining(["candidatePhone", "collegeEnrollmentNumber", "residentialAddress", "workingSchedule"]));
  });
  it("renders a mentor signature only from an allowed PNG data URL", () => {
    const fields = { ...resolveFields(ctx({ type: "certificate" })), mentorName: "Mentor <A>", mentorTitle: "Mentor" };
    const base = { design: "certificate_v2", title: "Draft", fields, number: null, verifyUrl: "https://example.test" };
    expect(renderHtmlDocument({ ...base, mentorSignature: "javascript:alert(1)" })).not.toContain("javascript:alert(1)");
    expect(renderHtmlDocument({ ...base, mentorSignature: "data:image/png;base64,aGVsbG8=" })).toContain('alt="Mentor signature"');
    expect(renderHtmlDocument(base)).toContain("Mentor &lt;A&gt;");
  });
  it("prints the student's online acceptance in the same offer", () => {
    const fields = resolveFields(ctx());
    const result = renderHtmlDocument({ design: "offer_letter_v2", title: "Offer", fields, number: "O-1", verifyUrl: "https://example.test", acceptance: { name: "Student <Name>", date: "31 Dec 2026" } });
    expect(result).toContain("Accepted online by Student &lt;Name&gt;");
  });
  it("keeps the original designs available for existing issued snapshots", () => {
    expect(HTML_TEMPLATES.offer_letter).toBeTruthy();
    expect(HTML_TEMPLATES.certificate).toBeTruthy();
    expect(designKey("offer")).toBe("offer_letter_v2");
    expect(designKey("certificate")).toBe("certificate_v2");
  });
});
