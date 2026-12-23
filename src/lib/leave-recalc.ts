// Urlaubstage nach geändertem Zeitraum übernehmen (SPEC §6.1). Rein funktional.
import type { LeaveStatus } from "./conflicts";

export type LeaveRow = { leaveDays: number; leaveStatus: LeaveStatus };

/**
 * Setzt die berechneten Urlaubstage und passt den Status an. „Nicht nötig“ bleibt nur,
 * wenn es bewusst trotz Urlaubstagen gewählt war; beantragt/genehmigt bleibt immer.
 */
export function applyLeaveDays(
  before: LeaveRow | null,
  leaveDays: number,
): LeaveRow {
  let leaveStatus = before?.leaveStatus ?? "not_needed";
  const hadDays = (before?.leaveDays ?? 0) > 0;
  if (leaveDays > 0 && leaveStatus === "not_needed" && !hadDays)
    leaveStatus = "planned";
  else if (leaveDays === 0 && leaveStatus === "planned")
    leaveStatus = "not_needed";
  return { leaveDays, leaveStatus };
}
