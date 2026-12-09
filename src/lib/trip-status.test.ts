import { describe, expect, it } from "vitest";

import { autoTripStatus } from "./trip-status";

const trip = (
  status: Parameters<typeof autoTripStatus>[0]["status"],
  end_date: string | null = "2027-08-10",
) => ({ status, start_date: "2027-08-01", end_date });

describe("autoTripStatus", () => {
  it("lässt Reisen vor dem Start unverändert", () => {
    expect(autoTripStatus(trip("planned"), "2027-07-31")).toBeNull();
    expect(autoTripStatus(trip("booked"), "2027-07-31")).toBeNull();
  });

  it("setzt ab dem ersten Reisetag auf unterwegs", () => {
    expect(autoTripStatus(trip("booked"), "2027-08-01")).toBe("ongoing");
    expect(autoTripStatus(trip("planned"), "2027-08-10")).toBe("ongoing");
    expect(autoTripStatus(trip("ongoing"), "2027-08-05")).toBeNull();
  });

  it("setzt nach dem letzten Tag auf vorbei", () => {
    expect(autoTripStatus(trip("ongoing"), "2027-08-11")).toBe("done");
    expect(autoTripStatus(trip("booked"), "2027-09-01")).toBe("done");
  });

  it("behält eine Handänderung auf vorbei während der Reise", () => {
    expect(autoTripStatus(trip("done"), "2027-08-05")).toBeNull();
  });

  it("stellt Ideen nie um", () => {
    expect(autoTripStatus(trip("idea"), "2027-08-05")).toBeNull();
    expect(autoTripStatus(trip("idea"), "2027-09-01")).toBeNull();
  });

  it("nimmt ohne Enddatum den Starttag als letzten Tag", () => {
    expect(autoTripStatus(trip("booked", null), "2027-08-01")).toBe("ongoing");
    expect(autoTripStatus(trip("ongoing", null), "2027-08-02")).toBe("done");
  });
});
