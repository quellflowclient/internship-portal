import { describe, expect, it } from "vitest";
import { initialStudentPassword, studentWelcomeEmail } from "@/lib/student-welcome";

describe("student welcome", () => {
  it("uses the first name and Indian local mobile prefix", () => {
    expect(initialStudentPassword("DIVYESH", "+916312345678")).toBe("Divyesh@63");
    expect(initialStudentPassword("honey", "9876543210")).toBe("Honey@98");
    expect(() => initialStudentPassword("", "9876543210")).toThrow();
    expect(() => initialStudentPassword("Two Names", "9876543210")).toThrow();
    expect(() => initialStudentPassword("Honey", "+911234567890")).toThrow();
  });
  it("escapes personal data in HTML and rejects insecure setup links", () => {
    const mail = studentWelcomeEmail({ firstName: "<Sam>", email: "a@example.com", password: "Sam&@98", setupUrl: "https://example.com/reset?a=1&b=2" });
    expect(mail.html).toContain("&lt;Sam&gt;");
    expect(mail.html).toContain("Sam&amp;@98");
    expect(mail.html).toContain("&amp;b=2");
    expect(() => studentWelcomeEmail({ firstName: "Sam", email: "a@example.com", password: "test", setupUrl: "http://example.com" })).toThrow();
  });
});
