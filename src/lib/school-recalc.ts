// Schulbefreiung nachziehen, wenn sich schulfreie Tage ändern (SPEC §6.1). Rein funktional.
import type { SchoolStatus } from "./conflicts";

export type SchoolRow = { schoolDays: number; schoolStatus: SchoolStatus };

/** Setzt die berechneten Schultage und passt den Status an. Bereits gestellte Anträge bleiben. */
export function applySchoolDays(row: SchoolRow, schoolDays: number): SchoolRow {
  let schoolStatus = row.schoolStatus;
  if (schoolDays > 0 && schoolStatus === "not_needed")
    schoolStatus = "to_request";
  else if (schoolDays === 0 && schoolStatus === "to_request")
    schoolStatus = "not_needed";
  return { schoolDays, schoolStatus };
}

/**
 * Neuer Stand nach einer Änderung der schulfreien Tage, oder null, wenn nichts zu tun ist.
 * Weicht der gespeicherte Wert vom bisher berechneten ab, wurde er von Hand
 * eingetragen und bleibt stehen.
 */
export function recalcSchoolRow(
  row: SchoolRow,
  computedBefore: number,
  computedAfter: number,
): SchoolRow | null {
  if (computedBefore === computedAfter) return null;
  if (row.schoolDays !== computedBefore) return null;
  return applySchoolDays(row, computedAfter);
}
