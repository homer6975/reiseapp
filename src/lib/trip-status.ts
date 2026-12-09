import type { TripStatus } from "@/lib/trip-labels";

type TripDates = {
  status: TripStatus;
  start_date: string;
  end_date: string | null;
};

/**
 * Automatischer Reisestatus an Stichtagen (Entscheidung Markus 09.12.):
 * ab dem ersten Reisetag „unterwegs“, nach dem letzten Tag „vorbei“.
 * Umgestellt wird nur aus den Vorstufen, damit Handänderungen bleiben
 * (z. B. früher auf „vorbei“ gesetzt). Ideen werden nie umgestellt.
 * `today` ist ein ISO-Datum (yyyy-MM-dd) in Europe/Berlin.
 * Gibt den neuen Status zurück oder null, wenn nichts zu tun ist.
 */
export function autoTripStatus(
  trip: TripDates,
  today: string,
): TripStatus | null {
  if (trip.status === "idea" || trip.status === "done") return null;
  const end = trip.end_date ?? trip.start_date;
  if (today > end) return "done";
  if (today >= trip.start_date && trip.status !== "ongoing") return "ongoing";
  return null;
}
