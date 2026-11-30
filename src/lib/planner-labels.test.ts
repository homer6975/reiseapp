import { describe, expect, it } from "vitest";

import { EVENT_KINDS, needsLeave, type EventKind } from "./planner-labels";

describe("needsLeave", () => {
  it("is false only for business trips", () => {
    const kinds = Object.keys(EVENT_KINDS) as EventKind[];
    expect(kinds.filter((k) => !needsLeave(k))).toEqual(["business_trip"]);
  });
});
