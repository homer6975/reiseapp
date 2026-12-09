import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Printer } from "lucide-react";

import { ActionForm } from "@/components/forms/action-form";
import { CoverEditor } from "@/components/reisen/cover-editor";
import { TripEventCard } from "@/components/reisen/trip-event-card";
import { TripFields } from "@/components/reisen/trip-fields";
import { TripStatusForm } from "@/components/reisen/trip-status-form";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getMe } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { tripRoleLabel } from "@/lib/trip-labels";
import { deleteTrip, saveTrip } from "@/server/actions/trips";
import { loadPersons } from "@/server/planner/data";
import { loadTrip } from "@/server/trips/data";

export const metadata: Metadata = { title: "Reise" };

export default async function TripDetailsPage({
  params,
}: PageProps<"/reisen/[id]">) {
  const { id } = await params;
  const me = await getMe();
  const supabase = await createClient();
  const [trip, persons] = await Promise.all([
    loadTrip(supabase, me.householdId, id),
    loadPersons(supabase, me.householdId),
  ]);
  if (!trip) notFound();

  const members = trip.members
    .map((m) => ({ ...m, person: persons.find((p) => p.id === m.personId) }))
    .filter((m) => m.person);

  return (
    <div className="space-y-4">
      {me.isParent && (
        <Card>
          <TripStatusForm tripId={trip.id} status={trip.status} />
        </Card>
      )}
      <Card className="space-y-2">
        <h2 className="font-semibold">Teilnehmende</h2>
        <ul className="space-y-1 text-sm">
          {members.map((m) => (
            <li key={m.personId} className="flex items-center gap-2">
              <span
                className="size-3 rounded-full"
                style={{ backgroundColor: m.person!.color }}
                aria-hidden
              />
              {m.person!.name}
              <span className="text-muted-foreground">
                · {tripRoleLabel(m)}
              </span>
            </li>
          ))}
        </ul>
        {trip.notes && (
          <p className="text-sm whitespace-pre-line text-muted-foreground">
            {trip.notes}
          </p>
        )}
      </Card>

      <Card className="space-y-2">
        <h2 className="font-semibold">Drucken</h2>
        <form
          action={`/reisen/${trip.id}/druck`}
          method="get"
          target="_blank"
          aria-label="Reise drucken"
          className="flex flex-wrap items-center gap-3"
        >
          {me.isParent && (
            <label className="flex min-h-9 items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="kosten"
                value="1"
                className="size-5"
              />
              mit Kosten
            </label>
          )}
          <Button type="submit" variant="outline">
            <Printer aria-hidden /> PDF öffnen
          </Button>
        </form>
      </Card>

      {me.isParent && (
        <>
          <TripEventCard trip={trip} householdId={me.householdId} />
          <Card>
            <h2 className="mb-3 font-semibold">Reisebild</h2>
            <CoverEditor tripId={trip.id} cover={trip.cover} />
          </Card>
          <Card>
            <h2 className="mb-3 font-semibold">Reise bearbeiten</h2>
            <ActionForm
              action={saveTrip}
              submitLabel="Speichern"
              aria-label="Reise bearbeiten"
              stickySubmit
            >
              <TripFields persons={persons} trip={trip} />
            </ActionForm>
          </Card>
          <ActionForm
            action={deleteTrip}
            submitLabel="Reise löschen"
            submitVariant="destructive"
            confirm="Reise mit allen Einträgen löschen?"
            aria-label="Reise löschen"
          >
            <input type="hidden" name="id" value={trip.id} />
          </ActionForm>
        </>
      )}
    </div>
  );
}
