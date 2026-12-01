/**
 * Where issued PDFs are saved on the office PC (docs/20 §9, docs/23 §15): documentsFolder() and docFileName().
 */
import { describe, expect, it } from "vitest";
import { academicYear, documentsFolder, yearFolder } from "@/lib/files";
import { docFileName } from "@/server/documents/html/designs";

const HIRING = "C:\\Users\\15ind\\OneDrive\\Desktop\\Quellflow\\docs\\Hiring\\";
const noFallback = { patterns: null, root: null };

describe("documentsFolder", () => {
  it("puts the PDF under <root>\\<year>\\<code>_<Name>\\", () => {
    expect(documentsFolder(HIRING, noFallback, "2026-27", "QF-2627-0016", "Riya Shah")).toEqual({
      path: `${HIRING}2026-27\\QF-2627-0016_Riya-Shah\\`,
      root: HIRING,
      segments: ["2026-27", "QF-2627-0016_Riya-Shah"],
    });
  });

  it("adds the missing backslash and trims the root", () => {
    const r = documentsFolder("  D:\\Quellflow Docs  ", noFallback, "2026-27", "QF-2627-0016", "Riya Shah");
    expect(r.root).toBe("D:\\Quellflow Docs\\");
    expect(r.path).toBe("D:\\Quellflow Docs\\2026-27\\QF-2627-0016_Riya-Shah\\");
  });

  it("keeps a root that ends with a forward slash", () => {
    expect(documentsFolder("D:/Records/", noFallback, "2026-27", "QF-1", "Riya").path).toBe("D:/Records/2026-27\\QF-1_Riya\\");
  });

  it("joins extra spaces in the name with one hyphen", () => {
    expect(documentsFolder(HIRING, noFallback, "2026-27", "QF-1", "  Riya   Kumari  Shah ").segments).toEqual(["2026-27", "QF-1_Riya-Kumari-Shah"]);
  });

  it.each([
    ["Riya Shah/Patel", "QF-1_Riya-Shah-Patel"],
    ['Riya "R" Shah', "QF-1_Riya-R-Shah"],
    ["Riya: Shah?*", "QF-1_Riya-Shah"],
    ["Riya <Shah> | Patel", "QF-1_Riya-Shah-Patel"],
    ["Riya Shah Jr.", "QF-1_Riya-Shah-Jr"],
    ["Riya\tShah", "QF-1_Riya-Shah"],
    ["D'Souza & Co-op", "QF-1_D'Souza-&-Co-op"],
  ])("makes %j a valid Windows folder name", (name, folder) => {
    const r = documentsFolder(HIRING, noFallback, "2026-27", "QF-1", name);
    expect(r.segments[1]).toBe(folder);
    expect(r.segments.every((s) => !/[<>:"/\\|?*]/.test(s) && !/[. ]$/.test(s))).toBe(true);
  });

  it("falls back to the student folder + 03_documents without a documents root", () => {
    const r = documentsFolder("   ", { patterns: null, root: "D:\\Quellflow-Records" }, "2026-27", "QF-2627-0016", "Riya Shah");
    expect(r).toEqual({
      path: "D:\\Quellflow-Records\\2026-27\\students\\QF-2627-0016_Riya-Shah\\03_documents\\",
      root: "D:\\Quellflow-Records\\",
      segments: ["2026-27", "students", "QF-2627-0016_Riya-Shah", "03_documents"],
    });
  });

  it("follows a custom student folder pattern", () => {
    const r = documentsFolder(null, { patterns: { student_folder: "{root}{year}\\{code}\\" }, root: "E:\\QF\\" }, "2026-27", "QF-1", "Riya Shah");
    expect(r.path).toBe("E:\\QF\\2026-27\\QF-1\\03_documents\\");
    expect(r.segments).toEqual(["2026-27", "QF-1", "03_documents"]);
  });

  it("gives relative sub-folders when no root is set at all", () => {
    const r = documentsFolder(undefined, noFallback, "2026-27", "QF-1", "Riya Shah");
    expect(r.root).toBe("");
    expect(r.path).toBe("2026-27\\students\\QF-1_Riya-Shah\\03_documents\\");
    expect(r.segments).toEqual(["2026-27", "students", "QF-1_Riya-Shah", "03_documents"]);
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

  it("is the first sub-folder of the documents folder", () => {
    const year = academicYear("2026-12-01T10:00:00Z", 6);
    expect(documentsFolder(HIRING, noFallback, year, "QF-2627-0016", "Riya Shah").path).toBe(`${HIRING}2026-27\\QF-2627-0016_Riya-Shah\\`);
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
