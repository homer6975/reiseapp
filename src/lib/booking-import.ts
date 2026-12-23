// Buchungsimport (RP-07): Schema der Erkennung, Reise-Zuordnung und Vorbelegung des
// Eintragsformulars. Ohne Serverabhängigkeiten, damit testbar.

import { z } from "zod";

import type { DocType } from "@/lib/documents";
import { addDays, daysBetween } from "@/lib/dates";
import type { ItemKind } from "@/lib/schemas/day-item";
import {
  airportTimeZone,
  DEFAULT_TZ,
  isValidTimeZone,
  localToUtc,
} from "@/lib/timezone";

// ---------------------------------------------------------------------------
// Antwortschema der Erkennung (Claude, structured output). Alle Felder sind Pflicht
// und notfalls null, damit das JSON-Schema streng bleibt.
// ---------------------------------------------------------------------------

const nullableText = z.string().nullable();

export const IMPORT_ITEM_KINDS = [
  "flight",
  "transport",
  "lodging",
  "campsite",
  "activity",
] as const;

export const extractedItemSchema = z.object({
  kind: z.enum(IMPORT_ITEM_KINDS),
  title: z.string(),
  startDate: nullableText,
  startTime: nullableText,
  endDate: nullableText,
  endTime: nullableText,
  timeZone: nullableText,
  endTimeZone: nullableText,
  placeName: nullableText,
  endPlaceName: nullableText,
  bookingRef: nullableText,
  url: nullableText,
  airline: nullableText,
  flightNo: nullableText,
  fromIata: nullableText,
  toIata: nullableText,
  terminalDep: nullableText,
  terminalArr: nullableText,
  seats: z.array(z.string()),
  baggage: nullableText,
  transportMode: z.enum(["car", "train", "bus", "ferry", "rental"]).nullable(),
  provider: nullableText,
  pickup: nullableText,
  dropoff: nullableText,
  checkIn: nullableText,
  checkOut: nullableText,
  phone: nullableText,
  breakfast: z.boolean().nullable(),
  pitch: nullableText,
  notes: nullableText,
});
export type ExtractedItem = z.infer<typeof extractedItemSchema>;

export const extractionSchema = z.object({
  isBooking: z.boolean(),
  summary: z.string(),
  items: z.array(extractedItemSchema),
  attachments: z.array(
    z.object({
      filename: z.string(),
      docType: z.enum(["ticket", "booking", "insurance", "receipt", "other"]),
    }),
  ),
});
export type Extraction = z.infer<typeof extractionSchema>;

/** Gespeichert in inbound_email.parsed: Erkennung plus, was schon übernommen ist. */
export type StoredParse = Extraction & {
  /** day_item.id je Vorschlag (gleicher Index wie items), null = offen. */
  applied: (string | null)[];
  model?: string;
  /** PDF-Anhänge über der Größengrenze, die nicht übernommen wurden. */
  skippedFiles: string[];
};

/** Nicht übernommene PDFs aus inbound_email.parsed, auch vor der Erkennung lesbar. */
export function readSkippedFiles(value: unknown): string[] {
  const raw = (value as { skippedFiles?: unknown } | null)?.skippedFiles;
  return Array.isArray(raw)
    ? raw.filter((s): s is string => typeof s === "string")
    : [];
}

export function toStoredParse(
  extraction: Extraction,
  model: string,
  skippedFiles: string[] = [],
) {
  return {
    ...extraction,
    applied: extraction.items.map(() => null),
    model,
    skippedFiles,
  } satisfies StoredParse;
}

/** Robust lesen, was in der DB steht (ältere oder kaputte Einträge → null). */
export function readStoredParse(value: unknown): StoredParse | null {
  const parsed = extractionSchema.safeParse(value);
  if (!parsed.success) return null;
  const raw = (value as { applied?: unknown; model?: unknown }).applied;
  const applied = parsed.data.items.map((_, i) =>
    Array.isArray(raw) && typeof raw[i] === "string"
      ? (raw[i] as string)
      : null,
  );
  const model = (value as { model?: unknown }).model;
  return {
    ...parsed.data,
    applied,
    model: typeof model === "string" ? model : undefined,
    skippedFiles: readSkippedFiles(value),
  };
}

// ---------------------------------------------------------------------------
// Absender, Texte
// ---------------------------------------------------------------------------

/** Nur Familienmitglieder (person.email) dürfen Mails einliefern. */
export function isFamilySender(
  from: string | null | undefined,
  familyEmails: (string | null)[],
): boolean {
  if (!from) return false;
  const address = from.trim().toLowerCase();
  return familyEmails.some((e) => e && e.trim().toLowerCase() === address);
}

/** schema.org-Markup (JSON-LD) aus HTML-Mails, wie es viele Buchungsportale mitsenden. */
export function extractJsonLd(html: string | null | undefined): string[] {
  if (!html) return [];
  const blocks: string[] = [];
  const re =
    /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    const body = m[1].trim();
    if (body) blocks.push(body.slice(0, 20_000));
  }
  return blocks;
}

export const MAX_BODY_CHARS = 60_000;

export function clipText(
  text: string | null | undefined,
  max = MAX_BODY_CHARS,
) {
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max)}\n[…gekürzt]` : text;
}

export function isPdf(mime: string | null | undefined, filename?: string) {
  return mime === "application/pdf" || /\.pdf$/i.test(filename?.trim() ?? "");
}

// ---------------------------------------------------------------------------
// Reise-Zuordnung
// ---------------------------------------------------------------------------

export type TripRange = {
  id: string;
  title: string;
  start_date: string;
  end_date: string;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const isoOrNull = (v: string | null | undefined) =>
  v && ISO_DATE.test(v) ? v : null;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const timeOrNull = (v: string | null | undefined) => {
  if (!v) return null;
  const m = v.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const t = `${m[1].padStart(2, "0")}:${m[2]}`;
  return HHMM.test(t) ? t : null;
};

/** Frühester Tag der Vorschläge (für die Reise-Zuordnung). */
export function firstDate(items: Pick<ExtractedItem, "startDate">[]) {
  const dates = items
    .map((i) => isoOrNull(i.startDate))
    .filter((d): d is string => d !== null)
    .sort();
  return dates[0] ?? null;
}

/**
 * Passende Reise: die kürzeste, die den ersten Tag enthält. Ein Tag Spielraum davor
 * und danach (Anreise am Vorabend, Rückflug über Nacht).
 */
export function matchTrip<T extends TripRange>(
  items: Pick<ExtractedItem, "startDate">[],
  trips: T[],
): T | null {
  const day = firstDate(items);
  if (!day) return null;
  const candidates = trips.filter(
    (t) => addDays(t.start_date, -1) <= day && day <= addDays(t.end_date, 1),
  );
  candidates.sort(
    (a, b) =>
      daysBetween(a.start_date, a.end_date) -
      daysBetween(b.start_date, b.end_date),
  );
  return candidates[0] ?? null;
}

// ---------------------------------------------------------------------------
// Vorschlag → Vorbelegung des Eintragsformulars
// ---------------------------------------------------------------------------

/** Felder, die das Eintragsformular zur Vorbelegung liest (Teil von PlanItem). */
export type ItemPrefill = {
  day: string | null;
  kind: ItemKind;
  title: string;
  start_at: string | null;
  end_at: string | null;
  tz: string | null;
  end_tz: string | null;
  span_days: number;
  booking_ref: string | null;
  url: string | null;
  details: Record<string, unknown>;
  placeName: string | null;
  endPlaceName: string | null;
};

function zone(value: string | null | undefined, iata?: string | null) {
  if (value && isValidTimeZone(value)) return value;
  return airportTimeZone(iata ?? null) ?? DEFAULT_TZ;
}

function compact(o: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(o).filter(
      ([, v]) =>
        v !== null &&
        v !== undefined &&
        v !== "" &&
        !(Array.isArray(v) && !v.length),
    ),
  );
}

function safeUrl(v: string | null) {
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * Vorschlag in Formularwerte übersetzen. Tage außerhalb der Reise landen in der
 * Ideen-Ablage (day = null), Uhrzeiten bleiben dann als Hinweis im Text.
 */
export function toPrefill(
  item: ExtractedItem,
  trip: Pick<TripRange, "start_date" | "end_date"> | null,
): ItemPrefill {
  const start = isoOrNull(item.startDate);
  const end = isoOrNull(item.endDate);
  const inTrip = (d: string | null) =>
    !!d && !!trip && trip.start_date <= d && d <= trip.end_date;
  const day = inTrip(start) ? start : null;
  const multiDay = item.kind === "lodging" || item.kind === "campsite";
  const tz = zone(item.timeZone, item.kind === "flight" ? item.fromIata : null);
  const endTz = zone(
    item.endTimeZone ?? item.timeZone,
    item.kind === "flight" ? item.toIata : null,
  );

  const startTime = timeOrNull(
    multiDay ? (item.checkIn ?? item.startTime) : item.startTime,
  );
  const endTime = timeOrNull(
    multiDay ? (item.checkOut ?? item.endTime) : item.endTime,
  );
  let start_at: string | null = null;
  let end_at: string | null = null;
  let span_days = 1;
  if (start && startTime) start_at = localToUtc(start, startTime, tz);
  if (multiDay) {
    const nights = start && end ? Math.max(1, daysBetween(start, end)) : 1;
    span_days = nights + 1;
    if (start && endTime)
      end_at = localToUtc(addDays(start, nights), endTime, tz);
  } else if (start && endTime) {
    end_at = localToUtc(end ?? start, endTime, endTz);
  }

  const upper = (v: string | null) => v?.trim().toUpperCase() || null;
  let details: Record<string, unknown> = {};
  switch (item.kind) {
    case "flight":
      details = {
        airline: item.airline,
        flightNo: item.flightNo,
        fromIata: upper(item.fromIata),
        toIata: upper(item.toIata),
        terminalDep: item.terminalDep,
        terminalArr: item.terminalArr,
        seats: item.seats,
        baggage: item.baggage,
      };
      break;
    case "transport":
      details = {
        mode: item.transportMode ?? "train",
        provider: item.provider,
        pickup: item.pickup,
        dropoff: item.dropoff,
      };
      break;
    case "lodging":
      details = {
        checkIn: timeOrNull(item.checkIn),
        checkOut: timeOrNull(item.checkOut),
        phone: item.phone,
        breakfast: item.breakfast === true,
      };
      break;
    case "campsite":
      details = {
        pitch: item.pitch,
        checkIn: timeOrNull(item.checkIn),
        checkOut: timeOrNull(item.checkOut),
        phone: item.phone,
      };
      break;
    case "activity": {
      const lines = [
        item.notes,
        !day && start
          ? `Laut Buchung am ${start}${startTime ? ` um ${startTime}` : ""}.`
          : null,
      ].filter(Boolean);
      details = { text: lines.join("\n") };
      break;
    }
  }

  return {
    day,
    kind: item.kind,
    title: item.title.trim().slice(0, 200) || "Buchung",
    start_at: day ? start_at : null,
    end_at: day ? end_at : null,
    tz: day ? tz : null,
    end_tz: item.kind === "flight" || item.kind === "transport" ? endTz : null,
    span_days,
    booking_ref: item.bookingRef?.trim().slice(0, 100) || null,
    url: safeUrl(item.url),
    details: compact(details),
    placeName: item.placeName?.trim() || null,
    endPlaceName:
      item.kind === "transport" ? item.endPlaceName?.trim() || null : null,
  };
}

/** Dokumenttyp für Anhänge eines übernommenen Eintrags. */
export function docTypeForKind(kind: ItemKind): DocType {
  switch (kind) {
    case "flight":
    case "transport":
      return "ticket";
    case "lodging":
    case "campsite":
      return "booking";
    default:
      return "other";
  }
}

/** Status der Mail, nachdem ein Vorschlag übernommen wurde. */
export function allApplied(parse: Pick<StoredParse, "applied">) {
  return parse.applied.length > 0 && parse.applied.every((id) => id !== null);
}
