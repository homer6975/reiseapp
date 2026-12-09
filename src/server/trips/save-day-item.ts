import "server-only";

import { z } from "zod";

import type { Me } from "@/lib/auth";
import { zodMessage } from "@/lib/form-state";
import { STEP } from "@/lib/ordering";
import { parseDayItemForm, parsePlaceGeo } from "@/lib/schemas/day-item";
import { createClient } from "@/lib/supabase/server";
import { syncDriveExpense } from "@/server/costs/drive-expense";
import { placeIdFor } from "@/server/places";

const SAVE_ERROR = "Speichern hat nicht geklappt. Bitte nochmal versuchen.";
const uuid = z.uuid();
type Supabase = Awaited<ReturnType<typeof createClient>>;

export async function loadTrip(supabase: Supabase, me: Me, tripId: string) {
  const { data } = await supabase
    .from("trip")
    .select("id, start_date, end_date")
    .eq("id", tripId)
    .eq("household_id", me.householdId)
    .maybeSingle();
  return data;
}

export async function lastPosition(
  supabase: Supabase,
  tripId: string,
  day: string | null,
) {
  const query = supabase
    .from("day_item")
    .select("position")
    .eq("trip_id", tripId);
  const { data } = await (
    day === null ? query.is("day", null) : query.eq("day", day)
  )
    .order("position", { ascending: false })
    .limit(1);
  return data?.[0]?.position ?? 0;
}

/**
 * Eintrag aus dem Formular anlegen oder ändern (RP-01..03, RP-05). Gemeinsamer Kern von
 * saveDayItem und der Übernahme aus dem Buchungsimport. Aufrufer prüfen requireParent().
 */
export async function persistDayItem(
  me: Me,
  formData: FormData,
): Promise<
  { ok: true; itemId: string; tripId: string } | { ok: false; message: string }
> {
  const fail = (message: string) => ({ ok: false as const, message });
  const tripId = uuid.safeParse(formData.get("trip_id"));
  if (!tripId.success) return fail("Reise nicht gefunden.");
  const rawId = formData.get("id");
  const id = rawId ? uuid.safeParse(rawId) : null;
  if (id && !id.success) return fail("Eintrag nicht gefunden.");
  const parsed = parseDayItemForm(formData);
  if (!parsed.success) return fail(zodMessage(parsed.error));
  const { row, placeName, endPlaceName } = parsed.data;

  const supabase = await createClient();
  const trip = await loadTrip(supabase, me, tripId.data);
  if (!trip) return fail("Reise nicht gefunden.");
  if (row.day && (row.day < trip.start_date || row.day > trip.end_date)) {
    return fail("Der Tag liegt außerhalb der Reise.");
  }
  const place_id = await placeIdFor(
    supabase,
    me.householdId,
    placeName,
    parsePlaceGeo(formData),
  );
  const end_place_id = await placeIdFor(
    supabase,
    me.householdId,
    endPlaceName,
    parsePlaceGeo(formData, "end_place"),
  );

  let itemId: string;
  if (id) {
    const { data: current } = await supabase
      .from("day_item")
      .select("day, position")
      .eq("id", id.data)
      .eq("trip_id", trip.id)
      .maybeSingle();
    if (!current) return fail("Eintrag nicht gefunden.");
    const position =
      current.day === row.day
        ? current.position
        : (await lastPosition(supabase, trip.id, row.day)) + STEP;
    const { error } = await supabase
      .from("day_item")
      .update({ ...row, place_id, end_place_id, position })
      .eq("id", id.data);
    if (error) return fail(SAVE_ERROR);
    itemId = id.data;
  } else {
    const position = (await lastPosition(supabase, trip.id, row.day)) + STEP;
    const { data: created, error } = await supabase
      .from("day_item")
      .insert({
        ...row,
        place_id,
        end_place_id,
        position,
        trip_id: trip.id,
        created_by: me.personId,
      })
      .select("id")
      .single();
    if (error || !created) return fail(SAVE_ERROR);
    itemId = created.id;
  }
  // Fahrtkosten als geplante Transport-Ausgabe (nur Eltern, RLS).
  await syncDriveExpense(supabase, {
    householdId: me.householdId,
    tripId: trip.id,
    tripStart: trip.start_date,
    itemId,
    row,
  });
  return { ok: true, itemId, tripId: trip.id };
}
