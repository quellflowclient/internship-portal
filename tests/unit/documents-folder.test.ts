/**
 * Where issued PDFs are saved on the office PC (docs/20 §9, docs/23 §15): documentsFolder() and docFileName().
 */
import { describe, expect, it } from "vitest";
import { academicYear, DOC_FOLDER, documentsFolder, paymentsFolder, studentFolder, yearFolder } from "@/lib/files";
import { docFileName } from "@/server/documents/html/designs";

const HIRING = "C:\\Users\\15ind\\OneDrive\\Desktop\\Quellflow\\docs\\Hiring\\";

describe("documentsFolder", () => {
  it("puts each document type in its own folder right under the records folder", () => {
    expect(documentsFolder(null, HIRING, "offer")).toEqual({ path: `${HIRING}Offer Letters\\`, root: HIRING, segments: ["Offer Letters"] });
    expect(documentsFolder(null, HIRING, "lor").segments).toEqual(["Recommendation Letters"]);
    expect(documentsFolder(null, HIRING, "timesheet").segments).toEqual(["Timesheets"]);
  });

  it("has a Windows-safe folder for every document type", () => {
    for (const [type, folder] of Object.entries(DOC_FOLDER)) {
      expect(folder, type).toMatch(/^[A-Za-z][A-Za-z ]+[a-z]$/);
    }
  });

  it("prefers the documents folder, trims it and adds the backslash", () => {
    const r = documentsFolder("  D:\\Quellflow Docs  ", HIRING, "tnc");
    expect(r.root).toBe("D:\\Quellflow Docs\\");
    expect(r.path).toBe("D:\\Quellflow Docs\\Agreements\\");
  });

  it("gives a relative folder when no root is set", () => {
    expect(documentsFolder(undefined, "  ", "consent")).toEqual({ path: "Consent Forms\\", root: "", segments: ["Consent Forms"] });
  });

  it("files payment proofs and applications by kind too", () => {
    expect(paymentsFolder(HIRING)).toBe(`${HIRING}Payment Proofs\\`);
    expect(studentFolder("D:\\Records")).toBe("D:\\Records\\Applications\\");
  });
});

describe("year folder", () => {
  it.each([
    ["2026-12-01T10:00:00Z", 6, null, "2026-27"],
    ["2027-03-15T10:00:00Z", 6, null, "2026-27"],
    ["2027-06-01T10:00:00Z", 6, null, "2027-28"],
    ["2026-05-31T20:00:00Z", 6, null, "2026-27"], // 1 June in India
    ["2026-12-01T10:00:00Z", 1, null, "2026"],
    ["2026-12-01T10:00:00Z", 6, "2526", "2025-26"],
  ])("%s (start month %i, override %s) -> %s", (at, start, override, year) => expect(academicYear(at, start, override)).toBe(year));

  it("turns a label into a folder name", () => {
    expect(yearFolder("2627")).toBe("2026-27");
    expect(yearFolder("2026-27")).toBe("2026-27");
    expect(yearFolder(null)).toBe("");
  });
});

describe("docFileName", () => {
  it("is <number>_<Name>.pdf", () => {
    expect(docFileName("QF-OFR-2627-0001", "Riya Shah")).toBe("QF-OFR-2627-0001_Riya-Shah.pdf");
    expect(docFileName("QF-OFR-2627-FE-0001", "Riya Shah", "QF-2627-0001")).toBe("QF-OFR-2627-FE-0001_QF-2627-0001_Riya-Shah.pdf");
  });

  it("joins spaces and symbols with one hyphen and trims the ends", () => {
    expect(docFileName("QF-OFR-2627-0001", "  Riya   Shah / Patel & Co ")).toBe("QF-OFR-2627-0001_Riya-Shah-Patel-Co.pdf");
    expect(docFileName("QF/2627:0016", "Riya")).toBe("QF-2627-0016_Riya.pdf");
  });

  it("never has a character Windows refuses in a file name", () => {
    const n = docFileName('QF<1>:"2"', 'R\\i/y*a? |Shah|');
    expect(n).not.toMatch(/[<>:"/\\|?*]/);
    expect(n.endsWith(".pdf")).toBe(true);
  });

  it("says DRAFT without a number and drops an empty name", () => {
    expect(docFileName(null, "Riya Shah")).toBe("DRAFT_Riya-Shah.pdf");
    expect(docFileName("QF-OFR-2627-0001", null)).toBe("QF-OFR-2627-0001.pdf");
    expect(docFileName(undefined, "  ")).toBe("DRAFT.pdf");
    expect(docFileName("///", "@@@")).toBe("DRAFT.pdf");
  });
});
