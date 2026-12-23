"use client";

import { useState } from "react";

import { Field } from "@/components/forms/field";
import { Input } from "@/components/ui/input";
import { daysBetween } from "@/lib/dates";

/**
 * Zeitraum einer Reise. Ändert sich beim Bearbeiten der Beginn, fragt ein Häkchen, ob der
 * Tagesplan mitwandert. Vorausgewählt, wenn die Reise gleich lang bleibt (verschoben),
 * nicht aber, wenn sie nur länger oder kürzer wird.
 */
export function TripDates({
  start: initialStart = "",
  end: initialEnd = "",
}: {
  start?: string;
  end?: string;
}) {
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(initialEnd);
  const [choice, setChoice] = useState<boolean | null>(null);

  const moved = Boolean(initialStart && start && start !== initialStart);
  const sameLength =
    moved &&
    Boolean(end) &&
    daysBetween(start, end) === daysBetween(initialStart, initialEnd);

  return (
    <>
      <Field label="Von" htmlFor="trip-start">
        <Input
          id="trip-start"
          name="start_date"
          type="date"
          value={start}
          onChange={(e) => setStart(e.target.value)}
          required
        />
      </Field>
      <Field label="Bis" htmlFor="trip-end">
        <Input
          id="trip-end"
          name="end_date"
          type="date"
          value={end}
          onChange={(e) => setEnd(e.target.value)}
        />
      </Field>
      {moved && (
        <div className="space-y-1 sm:col-span-2">
          <label className="flex min-h-9 items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="shift_plan"
              checked={choice ?? sameLength}
              onChange={(e) => setChoice(e.target.checked)}
              className="size-5"
            />
            Tagesplan mitverschieben
          </label>
          <p className="text-xs text-muted-foreground">
            Mit Haken wandern alle Einträge samt Uhrzeiten um gleich viele Tage
            mit. Was danach außerhalb der Reise liegt, kommt in die
            Ideen-Ablage. Gebuchte Zeiten bitte prüfen.
          </p>
        </div>
      )}
    </>
  );
}
