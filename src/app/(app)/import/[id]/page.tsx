import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";

import { ActionForm } from "@/components/forms/action-form";
import { ImportReview } from "@/components/import/import-review";
import { Card } from "@/components/ui/card";
import { requireParent } from "@/lib/auth";
import {
  matchTrip,
  readSkippedFiles,
  readStoredParse,
} from "@/lib/booking-import";
import { addDays, todayInBerlin } from "@/lib/dates";
import { formatDate } from "@/lib/format";
import { INBOUND_STATUS, OPEN_STATUSES } from "@/lib/import-labels";
import { createClient } from "@/lib/supabase/server";
import { closeEmail, recognizeAgain } from "@/server/actions/import";

export const metadata: Metadata = { title: "Buchung prüfen" };
// „Erneut erkennen“ ruft die Claude API auf.
export const maxDuration = 300;

export default async function ImportDetailPage({
  params,
}: PageProps<"/import/[id]">) {
  const { id } = await params;
  const me = await requireParent();
  const supabase = await createClient();
  const { data: email } = await supabase
    .from("inbound_email")
    .select(
      "id, subject, label, from_address, received_at, status, parsed, error, trip_id, body_text, source",
    )
    .eq("id", id)
    .eq("household_id", me.householdId)
    .maybeSingle();
  if (!email) notFound();

  const [{ data: atts }, { data: tripRows }] = await Promise.all([
    supabase
      .from("inbound_attachment")
      .select("id, filename, size_bytes, document_link_id")
      .eq("inbound_email_id", email.id)
      .order("created_at"),
    supabase
      .from("trip")
      .select("id, title, start_date, end_date")
      .eq("household_id", me.householdId)
      .order("start_date", { ascending: false }),
  ]);
  const parse = readStoredParse(email.parsed);
  const skippedFiles = readSkippedFiles(email.parsed);
  // Zur Auswahl: laufende und künftige Reisen, dazu die bereits gewählte.
  const recent = addDays(todayInBerlin(), -60);
  const trips = (tripRows ?? [])
    .filter((t) => t.end_date >= recent || t.id === email.trip_id)
    .reverse();
  const matched =
    email.trip_id ??
    (parse ? matchTrip(parse.items, tripRows ?? [])?.id : null);
  const isOpen = OPEN_STATUSES.includes(email.status);

  return (
    <section className="space-y-4">
      <div className="space-y-2">
        <Link
          href="/import"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ChevronLeft className="size-4" aria-hidden />
          Import
        </Link>
        <h1 className="text-2xl font-semibold break-words">
          {email.label || email.subject || "(ohne Betreff)"}
        </h1>
        <p className="text-sm text-muted-foreground">
          {email.source === "upload" ? "Hochgeladen" : "Mail"} vom{" "}
          {formatDate(email.received_at.slice(0, 10))}
          {email.from_address ? ` · ${email.from_address}` : ""} ·{" "}
          {INBOUND_STATUS[email.status]}
        </p>
        {email.error && (
          <p role="alert" className="text-sm text-destructive">
            {email.error}
          </p>
        )}
        {skippedFiles.length > 0 && (
          <p role="alert" className="text-sm text-destructive">
            Nicht übernommen, weil größer als 4 MB: {skippedFiles.join(", ")}.
            Bitte direkt in den Reiseordner in kDrive legen und im Dokumente-Tab
            zuordnen.
          </p>
        )}
      </div>

      <ImportReview
        emailId={email.id}
        label={email.label}
        parse={parse}
        trips={trips}
        initialTripId={matched ?? null}
        attachments={(atts ?? []).map((a) => ({
          id: a.id,
          filename: a.filename,
          sizeBytes: a.size_bytes,
          linked: a.document_link_id !== null,
        }))}
      />

      <Card className="space-y-3">
        <h2 className="font-semibold">Abschließen</h2>
        <div className="flex flex-wrap gap-3">
          {isOpen ? (
            <>
              <ActionForm
                action={closeEmail}
                submitLabel="Erledigt"
                submitVariant="outline"
                aria-label="Als erledigt markieren"
              >
                <input type="hidden" name="id" value={email.id} />
                <input type="hidden" name="close" value="done" />
              </ActionForm>
              <ActionForm
                action={closeEmail}
                submitLabel="Verwerfen"
                submitVariant="outline"
                confirm="Mail verwerfen? Nicht abgelegte Anhänge werden gelöscht."
                aria-label="Verwerfen"
              >
                <input type="hidden" name="id" value={email.id} />
                <input type="hidden" name="close" value="reject" />
              </ActionForm>
            </>
          ) : (
            <ActionForm
              action={closeEmail}
              submitLabel="Wieder öffnen"
              submitVariant="outline"
              aria-label="Wieder öffnen"
            >
              <input type="hidden" name="id" value={email.id} />
              <input type="hidden" name="close" value="reopen" />
            </ActionForm>
          )}
          {!parse?.applied.some(Boolean) && (
            <ActionForm
              action={recognizeAgain}
              submitLabel="Erneut erkennen"
              submitVariant="ghost"
              aria-label="Erneut erkennen"
            >
              <input type="hidden" name="id" value={email.id} />
            </ActionForm>
          )}
        </div>
      </Card>

      {email.body_text && (
        <details className="rounded-lg border p-4">
          <summary className="cursor-pointer font-medium">Mailtext</summary>
          <pre className="mt-3 max-h-[60vh] overflow-auto text-sm break-words whitespace-pre-wrap">
            {email.body_text}
          </pre>
        </details>
      )}
    </section>
  );
}
