import { describe, expect, it } from "vitest";

import { applyLeaveDays } from "./leave-recalc";

describe("applyLeaveDays", () => {
  it("vom Wochenende auf Werktage: Urlaub ist wieder geplant", () => {
    expect(
      applyLeaveDays({ leaveDays: 0, leaveStatus: "not_needed" }, 3),
    ).toEqual({ leaveDays: 3, leaveStatus: "planned" });
  });

  it("neue Person bekommt den Vorschlag", () => {
    expect(applyLeaveDays(null, 2).leaveStatus).toBe("planned");
    expect(applyLeaveDays(null, 0).leaveStatus).toBe("not_needed");
  });

  it("von Werktagen aufs Wochenende: kein Urlaub mehr nötig", () => {
    expect(applyLeaveDays({ leaveDays: 2, leaveStatus: "planned" }, 0)).toEqual(
      { leaveDays: 0, leaveStatus: "not_needed" },
    );
  });

  it("bewusst „nicht nötig“ trotz Urlaubstagen bleibt", () => {
    expect(
      applyLeaveDays({ leaveDays: 2, leaveStatus: "not_needed" }, 3),
    ).toEqual({ leaveDays: 3, leaveStatus: "not_needed" });
  });

  it.each(["requested", "approved"] as const)(
    "Status %s bleibt erhalten",
    (leaveStatus) => {
      expect(applyLeaveDays({ leaveDays: 2, leaveStatus }, 0)).toEqual({
        leaveDays: 0,
        leaveStatus,
      });
    },
  );
});
