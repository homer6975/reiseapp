"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";

import { requireParent } from "@/lib/auth";
import { shiftItemByDays } from "@/lib/copy-item";
import { daysBetween } from "@/lib/dates";
import { fail, ok, zodMessage, type FormState } from "@/lib/form-state";
import { parsePlaceGeo } from "@/lib/schemas/day-item";
import { parseTripForm, tripStatusSchema } from "@/lib/schemas/trip";
import { createClient } from "@/lib/supabase/server";
import { refreshDriveExpenses } from "@/server/costs/drive-expense";
import { ensureTripFolder } from "@/server/documents/folders";
import { generatePackingList } from "@/server/packing/generate";
import { placeIdFor } from "@/server/places";
import { refreshCityCover } from "@/server/trips/cover";

const SAVE_ERROR = "Speichern hat nicht geklappt. Bitte nochmal versuchen.";
const uuid = z.uuid();
type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Alle eingeplanten Einträge einer Reise um `delta` Tage verschieben (ein Upsert = eine Transaktion). */
async function shiftPlan(
  supabase: Supabase,
  tripId: string,
  delta: number,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("day_item")
    .select(
      "id, trip_id, kind, title, day, start_at, end_at, tz, end_tz, details",
    )
    .eq("trip_id", tripId)
    .not("day", "is", null);
  if (error) return false;
  const rows = data.flatMap(({ day, ...item }) =>
    day === null
      ? []
      : [{ ...item, ...shiftItemByDays({ ...item, day }, delta) }],
  );
  if (rows.length === 0) return true;
  const { error: saveError } = await supabase.from("day_item").upsert(rows);
  return !saveError;
}

// Reise anlegen oder ändern, inklusive Teilnehmenden und Rollen (ZE-02).
export async function saveTrip(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireParent();
  const parsed = parseTripForm(formData);
  if (!parsed.success) return fail(zodMessage(parsed.error));
  const { person_ids, planner_ids, destination_name, shift_plan, ...rest } =
    parsed.data;
  const rawId = formData.get("id");
  const id = rawId ? uuid.safeParse(rawId) : null;
  if (id && !id.success) return fail("Reise nicht gefunden.");

  const supabase = await createClient();
  const fields = {
    ...rest,
    destination_place_id: await placeIdFor(
      supabase,
      me.householdId,
      destination_name,
      parsePlaceGeo(formData, "destination"),
    ),
  };
  if (person_ids.length === 0)
    return fail("Mindestens eine Person wählen, die mitreist.");
  // Mitplanen geht auch ohne Mitreisen (z. B. Reise nur der Kinder), aber nur für Eltern.
  const { data: persons } = await supabase
    .from("person")
    .select("id, kind")
    .eq("household_id", me.householdId)
    .in("id", [...new Set([...person_ids, ...planner_ids])]);
  const members = (persons ?? []).flatMap((p) => {
    const travels = person_ids.includes(p.id);
    const plans = p.kind === "parent" && planner_ids.includes(p.id);
    return travels || plans ? [{ id: p.id, travels, plans }] : [];
  });
  if (!members.some((m) => m.travels))
    return fail("Mindestens eine Person wählen, die mitreist.");

  let tripId: string;
  if (id) {
    const { data: before } = await supabase
      .from("trip")
      .select("start_date, end_date")
      .eq("id", id.data)
      .eq("household_id", me.householdId)
      .maybeSingle();
    if (!before) return fail("Reise nicht gefunden.");
    const { data, error } = await supabase
      .from("trip")
      .update(fields)
      .eq("id", id.data)
      .eq("household_id", me.householdId)
      .select("id")
      .maybeSingle();
    if (error || !data) return fail(SAVE_ERROR);
    tripId = data.id;
    const delta = daysBetween(before.start_date, fields.start_date);
    if (shift_plan && delta !== 0) {
      if (!(await shiftPlan(supabase, tripId, delta))) {
        // Alten Zeitraum wiederherstellen, sonst passt der Plan nicht mehr zur Reise.
        await supabase.from("trip").update(before).eq("id", tripId);
        return fail(
          "Der Tagesplan ließ sich nicht verschieben. Der Zeitraum ist unverändert.",
        );
      }
    }
    // Einträge außerhalb des neuen Zeitraums wandern in die Ideen-Ablage.
    const outside = await Promise.all([
      supabase
        .from("day_item")
        .update({ day: null })
        .eq("trip_id", tripId)
        .lt("day", fields.start_date),
      supabase
        .from("day_item")
        .update({ day: null })
        .eq("trip_id", tripId)
        .gt("day", fields.end_date),
    ]);
    if (outside.some((r) => r.error)) return fail(SAVE_ERROR);
    await refreshDriveExpenses(supabase, me.householdId, { tripId });
  } else {
    const { data, error } = await supabase
      .from("trip")
      .insert({
        ...fields,
        household_id: me.householdId,
        created_by: me.personId,
      })
      .select("id")
      .single();
    if (error || !data) return fail(SAVE_ERROR);
    tripId = data.id;
  }

  const { error: delError } = await supabase
    .from("trip_member")
    .delete()
    .eq("trip_id", tripId)
    .not("person_id", "in", `(${members.map((m) => m.id).join(",")})`);
  if (delError) return fail(SAVE_ERROR);
  const { error: memberError } = await supabase.from("trip_member").upsert(
    members.map((m) => ({
      trip_id: tripId,
      person_id: m.id,
      role: m.plans ? ("planner" as const) : ("traveler" as const),
      travels: m.travels,
    })),
  );
  if (memberError) return fail(SAVE_ERROR);

  // Reiseordner in kDrive erst nach der Antwort: Die Reise soll nicht auf kDrive warten,
  // ein Fehler blockiert sie nicht (Retry im Dokumente-Tab).
  // Packliste aus den Vorlagen; danach nur noch per „Neu berechnen“ (SPEC §6.5).
  if (!id) {
    after(() => ensureTripFolder(supabase, me.householdId, tripId));
    await generatePackingList(supabase, me.householdId, tripId);
  }
  // Stadtbild zum Reiseziel (nur wenn kein eigenes Bild und sich das Ziel geändert hat).
  // Ist Wikipedia nicht erreichbar, bleibt die Reise trotzdem gespeichert.
  await refreshCityCover(supabase, me.householdId, tripId);

  revalidatePath("/", "layout");
  if (!id) redirect(`/reisen/${tripId}/plan`);
  return ok("Gespeichert.");
}

export async function deleteTrip(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireParent();
  const id = uuid.safeParse(formData.get("id"));
  if (!id.success) return fail("Reise nicht gefunden.");
  const supabase = await createClient();
  const { error } = await supabase
    .from("trip")
    .delete()
    .eq("id", id.data)
    .eq("household_id", me.householdId);
  if (error) return fail(SAVE_ERROR);
  revalidatePath("/", "layout");
  redirect("/reisen");
}

// Reisebild: zurück zum Stadtbild (neu suchen) oder ganz ohne Bild.
export async function setTripCover(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireParent();
  const id = uuid.safeParse(formData.get("id"));
  const mode = z.enum(["auto", "none"]).safeParse(formData.get("cover"));
  if (!id.success || !mode.success) return fail("Reise nicht gefunden.");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("trip")
    .update({ cover_mode: mode.data })
    .eq("id", id.data)
    .eq("household_id", me.householdId)
    .select("id")
    .maybeSingle();
  if (error || !data) return fail(SAVE_ERROR);
  revalidatePath("/", "layout");
  if (mode.data === "none") return ok("Bild entfernt.");
  const result = await refreshCityCover(supabase, me.householdId, data.id, {
    force: true,
  });
  if (!result.ok) return fail(result.message);
  return result.found
    ? ok("Stadtbild gefunden.")
    : fail(
        "Kein passendes Foto gefunden. Reiseziel eintragen oder ein eigenes Bild hochladen.",
      );
}

// Nur den Status ändern (oben auf der Details-Seite, ohne das ganze Formular).
export async function setTripStatus(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireParent();
  const id = uuid.safeParse(formData.get("id"));
  const status = tripStatusSchema.safeParse(formData.get("status"));
  if (!id.success) return fail("Reise nicht gefunden.");
  if (!status.success) return fail("Status ungültig.");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("trip")
    .update({ status: status.data })
    .eq("id", id.data)
    .eq("household_id", me.householdId)
    .select("id")
    .maybeSingle();
  if (error || !data) return fail(SAVE_ERROR);
  revalidatePath("/", "layout");
  return ok("Status gespeichert.");
}
