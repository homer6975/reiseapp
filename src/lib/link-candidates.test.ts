import { describe, expect, it } from "vitest";

import { rangeGapDays, sortLinkCandidates } from "./link-candidates";

const r = (start_date: string, end_date: string) => ({ start_date, end_date });

describe("rangeGapDays", () => {
  it("is 0 for overlapping or touching ranges", () => {
    expect(
      rangeGapDays(
        r("2026-12-11", "2026-12-13"),
        r("2026-12-13", "2026-12-14"),
      ),
    ).toBe(0);
    expect(
      rangeGapDays(
        r("2026-12-01", "2026-12-31"),
        r("2026-12-11", "2026-12-13"),
      ),
    ).toBe(0);
  });

  it("counts days between separate ranges in both directions", () => {
    expect(
      rangeGapDays(
        r("2026-12-11", "2026-12-13"),
        r("2026-12-20", "2026-12-21"),
      ),
    ).toBe(7);
    expect(
      rangeGapDays(
        r("2026-12-20", "2026-12-21"),
        r("2026-12-11", "2026-12-13"),
      ),
    ).toBe(7);
  });

  it("ignores DST changes", () => {
    expect(
      rangeGapDays(
        r("2027-03-27", "2027-03-27"),
        r("2027-03-29", "2027-03-29"),
      ),
    ).toBe(2);
  });
});

describe("sortLinkCandidates", () => {
  it("puts overlapping ranges first, then the nearest ones", () => {
    const target = r("2026-12-11", "2026-12-13");
    const far = { id: "far", ...r("2027-05-01", "2027-05-03") };
    const near = { id: "near", ...r("2026-12-01", "2026-12-02") };
    const overlap = { id: "overlap", ...r("2026-12-12", "2026-12-12") };
    expect(
      sortLinkCandidates(target, [far, near, overlap]).map((c) => c.id),
    ).toEqual(["overlap", "near", "far"]);
  });
});
