import Link from "next/link";

import { ActionForm } from "@/components/forms/action-form";
import { Field } from "@/components/forms/field";
import { Card } from "@/components/ui/card";
import { NativeSelect } from "@/components/ui/native-select";
import { formatDateRange } from "@/lib/format";
import { sortLinkCandidates } from "@/lib/link-candidates";
import { EVENT_KINDS } from "@/lib/planner-labels";
import { createClient } from "@/lib/supabase/server";
import { createEventFromTrip, linkEventToTrip } from "@/server/actions/events";

type Props = {
  trip: { id: string; start_date: string; end_date: string };
  householdId: string;
};

// Termin im Jahresplaner zur Reise: anzeigen, nachträglich anlegen oder vorhandenen verknüpfen.
// Nur für Eltern eingebunden.
export async function TripEventCard({ trip, householdId }: Props) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("event")
    .select("id, title, kind, start_date, end_date, trip_id")
    .eq("household_id", householdId)
    .or(`trip_id.eq.${trip.id},trip_id.is.null`)
    .order("start_date");
  const events = data ?? [];
  const linked = events.filter((e) => e.trip_id === trip.id);
  const candidates = sortLinkCandidates(
    trip,
    events.filter((e) => e.trip_id === null),
  );

  return (
    <Card className="space-y-3">
      <h2 className="font-semibold">Termin im Jahresplaner</h2>
      {linked.length > 0 ? (
        <ul className="space-y-1">
          {linked.map((e) => (
            <li key={e.id}>
              <Link
                href={`/jahr/termin/${e.id}`}
                className="underline underline-offset-4"
              >
                {e.title}
              </Link>{" "}
              <span className="text-muted-foreground">
                ({EVENT_KINDS[e.kind]} ·{" "}
                {formatDateRange(e.start_date, e.end_date)})
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Diese Reise hat noch keinen Termin. Ohne Termin rechnet der
            Jahresplaner keine Schul- und Urlaubstage aus.
          </p>
          <ActionForm
            action={createEventFromTrip}
            submitLabel="Termin anlegen"
            aria-label="Termin aus Reise anlegen"
          >
            <input type="hidden" name="trip_id" value={trip.id} />
            <Field label="Art des Termins" htmlFor="event-kind">
              <NativeSelect id="event-kind" name="kind" defaultValue="vacation">
                {Object.entries(EVENT_KINDS).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <p className="text-sm text-muted-foreground">
              Übernimmt Titel, Zeitraum, Reiseziel und alle Teilnehmenden der
              Reise.
            </p>
          </ActionForm>
          {candidates.length > 0 && (
            <ActionForm
              action={linkEventToTrip}
              submitLabel="Verknüpfen"
              submitVariant="outline"
              aria-label="Vorhandenen Termin verknüpfen"
            >
              <input type="hidden" name="trip_id" value={trip.id} />
              <Field
                label="Oder vorhandenen Termin verknüpfen"
                htmlFor="link-event"
              >
                <NativeSelect id="link-event" name="event_id">
                  {candidates.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.title} · {formatDateRange(e.start_date, e.end_date)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            </ActionForm>
          )}
        </>
      )}
    </Card>
  );
}
