"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { requireParent } from "@/lib/auth";
import { shiftTimesToDay } from "@/lib/copy-item";
import { fail, ok, type FormState } from "@/lib/form-state";
import { placeAt, STEP } from "@/lib/ordering";
import { createClient } from "@/lib/supabase/server";
import { refreshDriveExpenses } from "@/server/costs/drive-expense";
import {
  lastPosition,
  loadTrip,
  persistDayItem,
} from "@/server/trips/save-day-item";

const SAVE_ERROR = "Speichern hat nicht geklappt. Bitte nochmal versuchen.";
const uuid = z.uuid();

// Eintrag im Tagesplan anlegen oder ändern (RP-01..03, RP-05).
export async function saveDayItem(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireParent();
  const result = await persistDayItem(me, formData);
  if (!result.ok) return fail(result.message);
  revalidatePath(`/reisen/${result.tripId}`, "layout");
  return ok("Gespeichert.");
}

export async function deleteDayItem(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireParent();
  const id = uuid.safeParse(formData.get("id"));
  const tripId = uuid.safeParse(formData.get("trip_id"));
  if (!id.success || !tripId.success) return fail("Eintrag nicht gefunden.");
  const supabase = await createClient();
  const trip = await loadTrip(supabase, me, tripId.data);
  if (!trip) return fail("Reise nicht gefunden.");
  // Automatische Fahrtkosten gehen mit der Fahrt; selbst gepflegte Ausgaben bleiben.
  await supabase
    .from("expense")
    .delete()
    .eq("trip_id", trip.id)
    .eq("day_item_id", id.data)
    .eq("auto_source", "drive");
  const { error } = await supabase
    .from("day_item")
    .delete()
    .eq("id", id.data)
    .eq("trip_id", trip.id);
  if (error) return fail(SAVE_ERROR);
  revalidatePath(`/reisen/${trip.id}`, "layout");
  return ok("Gelöscht.");
}

const moveSchema = z.object({
  tripId: uuid,
  id: uuid,
  day: z.iso.date().nullable(),
  index: z.number().int().min(0),
});

// Verschieben per Drag & Drop oder Menü (RP-04, NF-11). Letzter Schreiber gewinnt.
export async function moveDayItem(input: z.input<typeof moveSchema>) {
  const me = await requireParent();
  const parsed = moveSchema.safeParse(input);
  if (!parsed.success) return { ok: false as const };
  const { tripId, id, day, index } = parsed.data;
  const supabase = await createClient();
  const trip = await loadTrip(supabase, me, tripId);
  if (!trip || (day && (day < trip.start_date || day > trip.end_date))) {
    return { ok: false as const };
  }

  const { data: moved } = await supabase
    .from("day_item")
    .select(
      "id, trip_id, kind, title, day, start_at, end_at, tz, end_tz, details",
    )
    .eq("id", id)
    .eq("trip_id", trip.id)
    .maybeSingle();
  if (!moved) return { ok: false as const };
  // Auf einen Tag: Uhrzeiten (Ortszeit) aufs Datum des Tags ziehen, damit Kalender-Abo
  // und Check-in-Erinnerung stimmen. In der Ideen-Ablage bleiben sie, wie sie sind.
  const times =
    day !== null
      ? (({ start_at, end_at, details }) => ({ start_at, end_at, details }))(
          shiftTimesToDay(moved, day),
        )
      : {};

  const listQuery = supabase
    .from("day_item")
    .select("id, trip_id, kind, title, position")
    .eq("trip_id", trip.id);
  const { data: list } = await (
    day === null ? listQuery.is("day", null) : listQuery.eq("day", day)
  ).order("position");
  const { position, renumbered } = placeAt(list ?? [], id, index);

  if (renumbered) {
    // Ein einziges Upsert = eine Transaktion.
    const byId = new Map([...(list ?? []), moved].map((i) => [i.id, i]));
    const { error } = await supabase.from("day_item").upsert(
      renumbered.map((r) => {
        const item = byId.get(r.id)!;
        return {
          id: r.id,
          trip_id: item.trip_id,
          kind: item.kind,
          title: item.title,
          day,
          position: r.position,
          ...(r.id === id ? times : {}),
        };
      }),
    );
    if (error) return { ok: false as const };
  } else {
    const { error } = await supabase
      .from("day_item")
      .update({ day, position, ...times })
      .eq("id", id)
      .eq("trip_id", trip.id);
    if (error) return { ok: false as const };
  }
  if (moved.kind === "transport" && moved.day !== day)
    await refreshDriveExpenses(supabase, me.householdId, { itemId: id });
  revalidatePath(`/reisen/${trip.id}`, "layout");
  return { ok: true as const };
}

const copySchema = z.object({
  tripId: uuid,
  id: uuid,
  targetTripId: uuid,
  day: z.iso.date().nullable(),
});

// Eintrag auf einen anderen Tag kopieren, auch in eine andere Reise. Ortszeiten bleiben
// gleich; Kosten und Dokumente hängen am Original und werden nicht mitkopiert.
export async function copyDayItem(input: z.input<typeof copySchema>) {
  const me = await requireParent();
  const parsed = copySchema.safeParse(input);
  if (!parsed.success) return { ok: false as const };
  const { tripId, id, targetTripId, day } = parsed.data;
  const supabase = await createClient();
  const [source, target] = await Promise.all([
    loadTrip(supabase, me, tripId),
    targetTripId === tripId ? null : loadTrip(supabase, me, targetTripId),
  ]);
  const targetTrip = targetTripId === tripId ? source : target;
  if (!source || !targetTrip) return { ok: false as const };
  if (day && (day < targetTrip.start_date || day > targetTrip.end_date)) {
    return { ok: false as const };
  }

  const { data: item } = await supabase
    .from("day_item")
    .select(
      "kind, title, day, start_at, end_at, tz, end_tz, span_days, place_id, end_place_id, booking_ref, url, details",
    )
    .eq("id", id)
    .eq("trip_id", source.id)
    .maybeSingle();
  if (!item) return { ok: false as const };

  const position = (await lastPosition(supabase, targetTrip.id, day)) + STEP;
  const { error } = await supabase.from("day_item").insert({
    ...item,
    ...shiftTimesToDay(item, day),
    position,
    trip_id: targetTrip.id,
    created_by: me.personId,
  });
  if (error) return { ok: false as const };
  revalidatePath(`/reisen/${source.id}`, "layout");
  if (targetTrip.id !== source.id) {
    revalidatePath(`/reisen/${targetTrip.id}`, "layout");
  }
  return { ok: true as const };
}
