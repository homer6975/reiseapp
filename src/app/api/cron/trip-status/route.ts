import { formatInTimeZone } from "date-fns-tz";

import { isAuthorizedCron } from "@/lib/cron";
import { createServiceClient } from "@/lib/supabase/service";
import { autoTripStatus } from "@/lib/trip-status";

// Täglich früh morgens: Reisen am ersten Tag auf „unterwegs“, nach dem letzten
// Tag auf „vorbei“ setzen (Stichtage, Handänderungen bleiben, Ideen nie).
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const today = formatInTimeZone(new Date(), "Europe/Berlin", "yyyy-MM-dd");

  const db = createServiceClient();
  const { data: trips, error } = await db
    .from("trip")
    .select("id, status, start_date, end_date")
    .in("status", ["planned", "booked", "ongoing"])
    .lte("start_date", today);
  if (error) return Response.json({ ok: false }, { status: 500 });

  const byStatus = new Map<"ongoing" | "done", string[]>();
  for (const t of trips ?? []) {
    const next = autoTripStatus(t, today);
    if (next === "ongoing" || next === "done") {
      byStatus.set(next, [...(byStatus.get(next) ?? []), t.id]);
    }
  }

  let updated = 0;
  for (const [status, ids] of byStatus) {
    const { error: updateError } = await db
      .from("trip")
      .update({ status })
      .in("id", ids);
    if (updateError) return Response.json({ ok: false }, { status: 500 });
    updated += ids.length;
  }
  return Response.json({ ok: true, today, updated });
}
