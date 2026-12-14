import { describe, expect, it } from "vitest";

import { absenceRanges, summarizeAbsences } from "./absence-summary";
import type { ConflictEvent } from "./conflicts";

const today = "2027-03-01";

function event(overrides: Partial<ConflictEvent> = {}): ConflictEvent {
  return {
    id: "e1",
    title: "Turnier",
    start: "2027-03-05",
    end: "2027-03-08",
    persons: [],
    leave: [],
    ...overrides,
  };
}

const child = (
  personId: string,
  schoolDays: number,
  schoolStatus: ConflictEvent["persons"][number]["schoolStatus"],
) => ({
  personId,
  name: personId === "tom" ? "Tom" : "Kimi",
  schoolDays,
  schoolStatus,
  schoolRequestDeadline: null,
});

const leaveOf = (
  personId: string,
  leaveDays: number,
  leaveStatus: NonNullable<ConflictEvent["leave"]>[number]["leaveStatus"],
) => ({
  personId,
  name: personId === "anna" ? "Anna" : "Ben",
  leaveDays,
  leaveStatus,
});

describe("absenceRanges", () => {
  it("Urlaub im Kalenderjahr, Schule im Schuljahr", () => {
    const r = absenceRanges("2027-03-01");
    expect(r.leave).toMatchObject({ start: "2027-01-01", end: "2027-12-31" });
    expect(r.school).toMatchObject({
      start: "2026-08-01",
      end: "2027-07-31",
      label: "Schuljahr 2026/27",
    });
  });

  it("Umschalter verschiebt beide Zeiträume", () => {
    const r = absenceRanges("2026-12-14", 1);
    expect(r.leave.label).toBe("2027");
    expect(r.school.label).toBe("Schuljahr 2027/28");
    expect(absenceRanges("2026-12-14", -1).leave.label).toBe("2025");
  });

  it("Schuljahr wechselt am 1. August", () => {
    expect(absenceRanges("2027-08-01").school.label).toBe("Schuljahr 2027/28");
  });
});

describe("summarizeAbsences", () => {
  it("summiert Schulbefreiung je Person nach Status", () => {
    const { school } = summarizeAbsences(
      [
        event({ id: "a", persons: [child("tom", 2, "approved")] }),
        event({
          id: "b",
          persons: [
            child("tom", 3, "requested"),
            child("kimi", 1, "to_request"),
          ],
        }),
        event({ id: "c", persons: [child("kimi", 2, "rejected")] }),
        event({ id: "d", persons: [child("kimi", 0, "not_needed")] }),
      ],
      today,
      { includeLeave: false },
    );
    expect(school.rows).toEqual([
      {
        personId: "kimi",
        name: "Kimi",
        needed: 3,
        approved: 0,
        requested: 0,
        rejected: 2,
        open: 1,
      },
      {
        personId: "tom",
        name: "Tom",
        needed: 5,
        approved: 2,
        requested: 3,
        rejected: 0,
        open: 0,
      },
    ]);
    expect(school.total).toEqual({
      needed: 8,
      approved: 2,
      requested: 3,
      rejected: 2,
      open: 1,
    });
  });

  it("zählt Schultage mit Status „nicht nötig“ als offen", () => {
    const { school } = summarizeAbsences(
      [event({ persons: [child("tom", 2, "not_needed")] })],
      today,
      { includeLeave: false },
    );
    expect(school.total.open).toBe(2);
  });

  it("summiert Urlaub, ignoriert „nicht nötig“ und andere Jahre", () => {
    const { leave } = summarizeAbsences(
      [
        event({
          id: "a",
          leave: [leaveOf("anna", 5, "approved"), leaveOf("ben", 3, "planned")],
        }),
        event({ id: "b", leave: [leaveOf("anna", 2, "requested")] }),
        event({ id: "c", leave: [leaveOf("ben", 4, "not_needed")] }),
        event({
          id: "d",
          start: "2028-01-02",
          end: "2028-01-05",
          leave: [leaveOf("anna", 9, "planned")],
        }),
      ],
      today,
      { includeLeave: true, personOrder: ["ben", "anna"] },
    );
    expect(
      leave?.rows.map((r) => [
        r.name,
        r.needed,
        r.approved,
        r.requested,
        r.open,
      ]),
    ).toEqual([
      ["Ben", 3, 0, 0, 3],
      ["Anna", 7, 5, 2, 0],
    ]);
    expect(leave?.total.needed).toBe(10);
  });

  it("Termin zählt im Zeitraum seines Beginns", () => {
    const { school } = summarizeAbsences(
      [
        event({
          start: "2027-07-30",
          end: "2027-08-03",
          persons: [child("tom", 1, "approved")],
        }),
        event({
          start: "2026-07-28",
          end: "2026-08-02",
          persons: [child("tom", 4, "approved")],
        }),
      ],
      today,
      { includeLeave: false },
    );
    expect(school.total.needed).toBe(1);
  });

  it("zählt mit Umschalter das nächste Jahr", () => {
    const { leave } = summarizeAbsences(
      [
        event({ id: "a", leave: [leaveOf("anna", 5, "approved")] }),
        event({
          id: "b",
          start: "2028-02-01",
          end: "2028-02-03",
          leave: [leaveOf("anna", 2, "planned")],
        }),
      ],
      today,
      { includeLeave: true, yearOffset: 1 },
    );
    expect(leave?.total).toMatchObject({ needed: 2, open: 2 });
  });

  it("ohne Elternrechte kein Urlaub", () => {
    expect(
      summarizeAbsences([], today, { includeLeave: false }).leave,
    ).toBeNull();
    expect(
      summarizeAbsences([], today, { includeLeave: true }).leave?.rows,
    ).toEqual([]);
  });
});
