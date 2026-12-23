import { describe, expect, it } from "vitest";

import { applySchoolDays, recalcSchoolRow } from "./school-recalc";

describe("recalcSchoolRow", () => {
  it("neuer Ferientag: Befreiung nicht mehr nötig", () => {
    expect(
      recalcSchoolRow({ schoolDays: 1, schoolStatus: "to_request" }, 1, 0),
    ).toEqual({ schoolDays: 0, schoolStatus: "not_needed" });
  });

  it("neuer Ferientag deckt nur einen Teil ab: weiter zu beantragen", () => {
    expect(
      recalcSchoolRow({ schoolDays: 3, schoolStatus: "to_request" }, 3, 2),
    ).toEqual({ schoolDays: 2, schoolStatus: "to_request" });
  });

  it("Ferientag entfernt: Befreiung wieder nötig", () => {
    expect(
      recalcSchoolRow({ schoolDays: 0, schoolStatus: "not_needed" }, 0, 1),
    ).toEqual({ schoolDays: 1, schoolStatus: "to_request" });
  });

  it("von Hand eingetragene Schultage bleiben", () => {
    expect(
      recalcSchoolRow({ schoolDays: 2, schoolStatus: "to_request" }, 1, 0),
    ).toBeNull();
  });

  it("ohne Änderung der Berechnung passiert nichts", () => {
    expect(
      recalcSchoolRow({ schoolDays: 1, schoolStatus: "to_request" }, 1, 1),
    ).toBeNull();
  });
});

describe("applySchoolDays", () => {
  it.each(["requested", "approved", "rejected"] as const)(
    "Status %s bleibt erhalten",
    (schoolStatus) => {
      expect(applySchoolDays({ schoolDays: 1, schoolStatus }, 0)).toEqual({
        schoolDays: 0,
        schoolStatus,
      });
    },
  );
});
