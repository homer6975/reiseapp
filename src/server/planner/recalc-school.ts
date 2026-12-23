import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/database.types";
import { schoolDaysMissed } from "@/lib/dates";
import { recalcSchoolRow, type SchoolRow } from "@/lib/school-recalc";
import { calendarFor, loadHolidays, loadPersons } from "@/server/planner/data";

type Db = SupabaseClient<Database>;
type SnapshotRow = SchoolRow & {
  eventId: string;
  personId: string;
  computed: number;
};

/** Gespeicherte und berechnete Schultage aller Kinder an allen Terminen des Haushalts. */
async function snapshot(db: Db, householdId: string): Promise<SnapshotRow[]> {
  const [persons, { data: household }, { data: events, error }] =
    await Promise.all([
      loadPersons(db, householdId),
      db.from("household").select("state_code").eq("id", householdId).single(),
      db
        .from("event")
        .select(
          "id, start_date, end_date, event_person(person_id, school_days, school_status)",
        )
        .eq("household_id", householdId),
    ]);
  if (error || !household) throw new Error("Termine laden");
  if (events.length === 0) return [];

  const holidays = await loadHolidays(
    db,
    {
      start: events.map((e) => e.start_date).sort()[0],
      end: events
        .map((e) => e.end_date)
        .sort()
        .at(-1)!,
    },
    household.state_code,
  );
  const children = new Map(
    persons.filter((p) => p.kind === "child").map((p) => [p.id, p]),
  );
  return events.flatMap((e) =>
    e.event_person.flatMap((ep) => {
      const child = children.get(ep.person_id);
      if (!child) return [];
      return {
        eventId: e.id,
        personId: child.id,
        schoolDays: ep.school_days,
        schoolStatus: ep.school_status,
        computed: schoolDaysMissed(
          { start: e.start_date, end: e.end_date },
          calendarFor(holidays, child.schoolId),
        ),
      };
    }),
  );
}

/**
 * Merkt sich die berechneten Schultage vor einer Änderung (Ferientag, Schule, Ferienimport).
 * Die zurückgegebene Funktion nach der Änderung aufrufen: Sie zieht die betroffenen Termine
 * nach und liefert deren Anzahl. Von Hand eingetragene Werte bleiben stehen.
 */
export async function trackSchoolDays(
  db: Db,
  householdId: string,
): Promise<() => Promise<number>> {
  const before = await snapshot(db, householdId);
  return async () => {
    const after = await snapshot(db, householdId);
    const changed = new Set<string>();
    for (const row of after) {
      const old = before.find(
        (b) => b.eventId === row.eventId && b.personId === row.personId,
      );
      const next = old && recalcSchoolRow(row, old.computed, row.computed);
      if (!next) continue;
      const { error } = await db
        .from("event_person")
        .update({
          school_days: next.schoolDays,
          school_status: next.schoolStatus,
        })
        .eq("event_id", row.eventId)
        .eq("person_id", row.personId);
      if (error) throw new Error(`Schultage speichern: ${error.message}`);
      changed.add(row.eventId);
    }
    return changed.size;
  };
}
