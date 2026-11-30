// Vorschläge zum nachträglichen Verknüpfen von Termin und Reise:
// zuerst überlappende Zeiträume, danach nach Abstand in Tagen.

type Range = { start_date: string; end_date: string };

const DAY_MS = 86_400_000;

function toDay(iso: string): number {
  return Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
}

// Tage zwischen zwei Zeiträumen; 0 bei Überlappung.
export function rangeGapDays(a: Range, b: Range): number {
  const gap = Math.max(
    toDay(b.start_date) - toDay(a.end_date),
    toDay(a.start_date) - toDay(b.end_date),
  );
  return gap > 0 ? Math.round(gap / DAY_MS) : 0;
}

export function sortLinkCandidates<T extends Range>(
  target: Range,
  candidates: T[],
): T[] {
  return candidates
    .map((c) => ({ c, gap: rangeGapDays(target, c) }))
    .sort(
      (x, y) => x.gap - y.gap || x.c.start_date.localeCompare(y.c.start_date),
    )
    .map(({ c }) => c);
}
