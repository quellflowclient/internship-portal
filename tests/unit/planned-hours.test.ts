import { describe, expect, it } from "vitest";
import { plannedHours } from "@/lib/planned-hours";
import { durationText } from "@/server/documents/html/fields";
describe("planned internship hours", () => {
 it("includes both endpoints and excludes Sundays and declared holidays", () => {
  expect(plannedHours("2027-01-01","2027-01-31",[1,2,3,4,5,6],["2027-01-14","2027-01-26"],330)).toBe(132);
 });
 it("does not fabricate hours when daily duration is absent and preserves half hours", () => {
  expect(plannedHours("2027-01-01","2027-01-31",[1,2,3,4,5,6],[],null)).toBeNull();
  expect(durationText("2027-01-01","2027-01-01",30,5.5)).toBe("1 day (5.5 planned hours)");
 });
});
