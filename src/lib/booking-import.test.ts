import { describe, expect, it } from "vitest";

import {
  allApplied,
  docTypeForKind,
  extractJsonLd,
  firstDate,
  isFamilySender,
  matchTrip,
  readSkippedFiles,
  readStoredParse,
  toPrefill,
  toStoredParse,
  type ExtractedItem,
} from "./booking-import";

const blank: ExtractedItem = {
  kind: "activity",
  title: "",
  startDate: null,
  startTime: null,
  endDate: null,
  endTime: null,
  timeZone: null,
  endTimeZone: null,
  placeName: null,
  endPlaceName: null,
  bookingRef: null,
  url: null,
  airline: null,
  flightNo: null,
  fromIata: null,
  toIata: null,
  terminalDep: null,
  terminalArr: null,
  seats: [],
  baggage: null,
  transportMode: null,
  provider: null,
  pickup: null,
  dropoff: null,
  checkIn: null,
  checkOut: null,
  phone: null,
  breakfast: null,
  pitch: null,
  notes: null,
};
const item = (o: Partial<ExtractedItem>): ExtractedItem => ({ ...blank, ...o });

const trips = [
  {
    id: "summer",
    title: "Sommer",
    start_date: "2027-07-30",
    end_date: "2027-08-20",
  },
  {
    id: "rome",
    title: "Rom",
    start_date: "2027-08-02",
    end_date: "2027-08-06",
  },
  {
    id: "easter",
    title: "Ostern",
    start_date: "2027-03-27",
    end_date: "2027-04-03",
  },
];

describe("isFamilySender", () => {
  it("vergleicht ohne Groß-/Kleinschreibung", () => {
    expect(isFamilySender("Markus@Example.org", ["markus@example.org"])).toBe(
      true,
    );
  });
  it("lehnt fremde und fehlende Absender ab", () => {
    expect(
      isFamilySender("info@hotel.example", ["markus@example.org", null]),
    ).toBe(false);
    expect(isFamilySender(null, ["markus@example.org"])).toBe(false);
  });
});

describe("extractJsonLd", () => {
  it("findet schema.org-Blöcke in HTML", () => {
    const html = `<p>x</p><script type="application/ld+json">{"@type":"LodgingReservation"}</script>`;
    expect(extractJsonLd(html)).toEqual(['{"@type":"LodgingReservation"}']);
    expect(extractJsonLd(null)).toEqual([]);
  });
});

describe("matchTrip", () => {
  it("nimmt die kürzeste Reise, die den ersten Tag enthält", () => {
    expect(
      matchTrip(
        [item({ startDate: "2027-08-05" }), item({ startDate: "2027-08-03" })],
        trips,
      )?.id,
    ).toBe("rome");
  });
  it("erlaubt einen Tag vor Beginn (Anreise am Vorabend)", () => {
    expect(matchTrip([item({ startDate: "2027-03-26" })], trips)?.id).toBe(
      "easter",
    );
  });
  it("findet nichts ohne Datum oder außerhalb", () => {
    expect(matchTrip([item({})], trips)).toBeNull();
    expect(matchTrip([item({ startDate: "2027-10-01" })], trips)).toBeNull();
  });
  it("ignoriert ungültige Datumsangaben", () => {
    expect(firstDate([item({ startDate: "05.08.2027" })])).toBeNull();
  });
});

describe("toPrefill", () => {
  const rome = trips[1];

  it("Flug: Zeiten in Ortszeit der Flughäfen, Zeitzonen aus IATA", () => {
    const p = toPrefill(
      item({
        kind: "flight",
        title: "Flug LH 232 FRA → FCO",
        startDate: "2027-08-02",
        startTime: "9:40",
        endTime: "11:30",
        fromIata: "fra",
        toIata: "FCO",
        flightNo: "LH 232",
        seats: ["12A", "12B"],
        bookingRef: "ABC123",
      }),
      rome,
    );
    expect(p.day).toBe("2027-08-02");
    expect(p.tz).toBe("Europe/Berlin");
    expect(p.start_at).toBe("2027-08-02T07:40:00.000Z");
    expect(p.end_at).toBe("2027-08-02T09:30:00.000Z");
    expect(p.details).toMatchObject({
      fromIata: "FRA",
      toIata: "FCO",
      seats: ["12A", "12B"],
    });
    expect(p.booking_ref).toBe("ABC123");
  });

  it("Hotel: Nächte aus An- und Abreise, Check-out am letzten Tag", () => {
    const p = toPrefill(
      item({
        kind: "lodging",
        title: "Hotel Roma",
        startDate: "2027-08-02",
        endDate: "2027-08-05",
        checkIn: "15:00",
        checkOut: "11:00",
        timeZone: "Europe/Rome",
        breakfast: true,
      }),
      rome,
    );
    expect(p.span_days).toBe(4);
    expect(p.start_at).toBe("2027-08-02T13:00:00.000Z");
    expect(p.end_at).toBe("2027-08-05T09:00:00.000Z");
    expect(p.details).toEqual({
      checkIn: "15:00",
      checkOut: "11:00",
      breakfast: true,
    });
  });

  it("Tag außerhalb der Reise → Ideen-Ablage ohne Zeiten", () => {
    const p = toPrefill(
      item({
        kind: "activity",
        title: "Kolosseum",
        startDate: "2027-09-01",
        startTime: "10:00",
      }),
      rome,
    );
    expect(p.day).toBeNull();
    expect(p.start_at).toBeNull();
    expect(p.details.text).toContain("2027-09-01 um 10:00");
  });

  it("verwirft unsichere Links und unbekannte Zeitzonen", () => {
    const p = toPrefill(
      item({
        kind: "activity",
        title: "x",
        url: "javascript:alert(1)",
        timeZone: "Mars/Base",
      }),
      rome,
    );
    expect(p.url).toBeNull();
    expect(p.tz).toBeNull();
  });
});

describe("gespeicherte Erkennung", () => {
  const extraction = {
    isBooking: true,
    summary: "Hotel in Rom",
    items: [item({ kind: "lodging", title: "Hotel" }), item({ title: "Tour" })],
    attachments: [],
  };
  it("führt den Stand der Übernahme mit", () => {
    const stored = toStoredParse(extraction, "m", ["gross.pdf"]);
    expect(stored.applied).toEqual([null, null]);
    const read = readStoredParse({ ...stored, applied: ["id-1", null] });
    expect(read?.applied).toEqual(["id-1", null]);
    // Zu große PDFs bleiben auch nach der Übernahme vermerkt.
    expect(read?.skippedFiles).toEqual(["gross.pdf"]);
    expect(readSkippedFiles({ jsonLd: [], skippedFiles: ["x.pdf"] })).toEqual([
      "x.pdf",
    ]);
    expect(readSkippedFiles(null)).toEqual([]);
    expect(allApplied(read!)).toBe(false);
    expect(allApplied({ applied: ["a", "b"] })).toBe(true);
  });
  it("liest unvollständige Daten als null", () => {
    expect(readStoredParse({ jsonLd: [] })).toBeNull();
    expect(readStoredParse(null)).toBeNull();
  });
});

describe("docTypeForKind", () => {
  it("Flug/Fahrt → Ticket, Unterkunft → Buchung", () => {
    expect(docTypeForKind("flight")).toBe("ticket");
    expect(docTypeForKind("campsite")).toBe("booking");
    expect(docTypeForKind("note")).toBe("other");
  });
});
