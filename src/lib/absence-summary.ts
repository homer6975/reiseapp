// Zusammenfassung Urlaub und Schulbefreiung für die Übersicht.
// Berechnet aus den Terminen, nicht gespeichert.
import type { ConflictEvent } from "./conflicts";
import { schoolYearOf, type DateRange } from "./dates";

export type AbsenceRow = {
  personId: string;
  name: string;
  /** benötigte Tage gesamt */
  needed: number;
  approved: number;
  /** beantragt, aber noch nicht genehmigt */
  requested: number;
  /** abgelehnt (nur Schulbefreiung) */
  rejected: number;
  /** noch nicht beantragt */
  open: number;
};

export type AbsenceSummary = {
  range: DateRange;
  label: string;
  rows: AbsenceRow[];
  total: Omit<AbsenceRow, "personId" | "name">;
};

/**
 * Urlaub zählt im Kalenderjahr, Schulbefreiung im Schuljahr (1.8.–31.7.).
 * yearOffset verschiebt beide Zeiträume um ganze Jahre (Umschalter).
 */
export function absenceRanges(
  today: string,
  yearOffset = 0,
): {
  leave: DateRange & { label: string };
  school: DateRange & { label: string };
} {
  const year = Number(today.slice(0, 4)) + yearOffset;
  const sy = schoolYearOf(today) + yearOffset;
  return {
    leave: {
      start: `${year}-01-01`,
      end: `${year}-12-31`,
      label: String(year),
    },
    school: {
      start: `${sy}-08-01`,
      end: `${sy + 1}-07-31`,
      label: `Schuljahr ${sy}/${String(sy + 1).slice(2)}`,
    },
  };
}

type Entry = { personId: string; name: string; days: number; status: string };

function summarize(
  entries: Entry[],
  range: DateRange & { label: string },
  order: string[],
): AbsenceSummary {
  const byPerson = new Map<string, AbsenceRow>();
  for (const e of entries) {
    if (e.days <= 0) continue;
    const row = byPerson.get(e.personId) ?? {
      personId: e.personId,
      name: e.name,
      needed: 0,
      approved: 0,
      requested: 0,
      rejected: 0,
      open: 0,
    };
    row.needed += e.days;
    if (e.status === "approved") row.approved += e.days;
    else if (e.status === "requested") row.requested += e.days;
    else if (e.status === "rejected") row.rejected += e.days;
    else row.open += e.days;
    byPerson.set(e.personId, row);
  }
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i === -1 ? order.length : i;
  };
  const rows = [...byPerson.values()].sort(
    (a, b) =>
      rank(a.personId) - rank(b.personId) || a.name.localeCompare(b.name),
  );
  const total = { needed: 0, approved: 0, requested: 0, rejected: 0, open: 0 };
  for (const r of rows) {
    total.needed += r.needed;
    total.approved += r.approved;
    total.requested += r.requested;
    total.rejected += r.rejected;
    total.open += r.open;
  }
  return { range, label: range.label, rows, total };
}

const startsIn = (e: ConflictEvent, r: DateRange) =>
  e.start >= r.start && e.start <= r.end;

/**
 * Benötigte Urlaubstage (nur Eltern, Dienstreisen sind schon ausgefiltert)
 * und Schulbefreiungstage je Person. Ein Termin zählt in dem Zeitraum,
 * in dem er beginnt.
 */
export function summarizeAbsences(
  events: ConflictEvent[],
  today: string,
  options: {
    includeLeave: boolean;
    personOrder?: string[];
    yearOffset?: number;
  },
): { leave: AbsenceSummary | null; school: AbsenceSummary } {
  const ranges = absenceRanges(today, options.yearOffset ?? 0);
  const personOrder = options.personOrder ?? [];

  const leaveEntries = events
    .filter((e) => startsIn(e, ranges.leave))
    .flatMap((e) =>
      (e.leave ?? [])
        .filter((l) => l.leaveStatus !== "not_needed")
        .map((l) => ({
          personId: l.personId,
          name: l.name,
          days: l.leaveDays,
          status: l.leaveStatus,
        })),
    );
  const schoolEntries = events
    .filter((e) => startsIn(e, ranges.school))
    .flatMap((e) =>
      e.persons.map((p) => ({
        personId: p.personId,
        name: p.name,
        days: p.schoolDays,
        status: p.schoolStatus,
      })),
    );

  return {
    leave: options.includeLeave
      ? summarize(leaveEntries, ranges.leave, personOrder)
      : null,
    school: summarize(schoolEntries, ranges.school, personOrder),
  };
}
