import { ActionForm } from "@/components/forms/action-form";
import { NativeSelect } from "@/components/ui/native-select";
import { TRIP_STATUS, type TripStatus } from "@/lib/trip-labels";
import { setTripStatus } from "@/server/actions/trips";

// Status schnell ändern, ohne bis ans Ende von „Reise bearbeiten“ zu scrollen.
export function TripStatusForm({
  tripId,
  status,
}: {
  tripId: string;
  status: TripStatus;
}) {
  return (
    <ActionForm
      action={setTripStatus}
      submitLabel="Status speichern"
      aria-label="Status ändern"
      className="space-y-2"
    >
      <input type="hidden" name="id" value={tripId} />
      <label htmlFor="trip-status-quick" className="text-sm font-medium">
        Status
      </label>
      <NativeSelect
        id="trip-status-quick"
        name="status"
        defaultValue={status}
        key={status}
      >
        {Object.entries(TRIP_STATUS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </NativeSelect>
      <p className="text-xs text-muted-foreground">
        Stellt sich am ersten Reisetag automatisch auf „unterwegs“ und nach dem
        letzten Tag auf „vorbei“. Ideen bleiben Ideen.
      </p>
    </ActionForm>
  );
}
