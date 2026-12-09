"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, FileText, Plus } from "lucide-react";

import { ActionForm } from "@/components/forms/action-form";
import { Field } from "@/components/forms/field";
import {
  ItemDialog,
  type EditTarget,
} from "@/components/reisen/plan/item-dialog";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import {
  docTypeForKind,
  toPrefill,
  type StoredParse,
  type TripRange,
} from "@/lib/booking-import";
import { eachDay } from "@/lib/dates";
import { DOC_TYPES } from "@/lib/documents";
import { formatDate, formatDateRange } from "@/lib/format";
import { ITEM_KINDS } from "@/lib/trip-labels";
import {
  importAttachments,
  importDayItem,
  labelEmail,
} from "@/server/actions/import";

export type ReviewAttachment = {
  id: string;
  filename: string;
  sizeBytes: number;
  linked: boolean;
};

// Prüfen, korrigieren und übernehmen (RP-07): Reise wählen, Vorschläge ins
// Eintragsformular, Anhänge in die Dokumente, Beschriftung von Hand.
export function ImportReview({
  emailId,
  label,
  parse,
  trips,
  initialTripId,
  attachments,
}: {
  emailId: string;
  label: string | null;
  parse: StoredParse | null;
  trips: TripRange[];
  initialTripId: string | null;
  attachments: ReviewAttachment[];
}) {
  const [tripId, setTripId] = useState(initialTripId ?? "");
  const [target, setTarget] = useState<EditTarget>(null);
  const trip = trips.find((t) => t.id === tripId) ?? null;
  const days = useMemo(
    () => (trip ? eachDay({ start: trip.start_date, end: trip.end_date }) : []),
    [trip],
  );
  const save = (index: number) => ({
    action: importDayItem,
    hidden: { inbound_email_id: emailId, suggestion_index: String(index) },
    submitLabel: "Übernehmen",
  });
  const openAttachments = attachments.filter((a) => !a.linked);
  const firstKind = parse?.items[0]?.kind;

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <h2 className="font-semibold">Reise</h2>
        <Field label="Gehört zu" htmlFor="imp-trip">
          <NativeSelect
            id="imp-trip"
            value={tripId}
            onChange={(e) => setTripId(e.target.value)}
          >
            <option value="">– Reise wählen –</option>
            {trips.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title} ({formatDateRange(t.start_date, t.end_date)})
              </option>
            ))}
          </NativeSelect>
        </Field>
        {!trip && (
          <p className="text-sm text-muted-foreground">
            Keine passende Reise gefunden. Wähle eine aus oder lege zuerst die
            Reise an (
            <Link href="/reisen/neu" className="underline">
              neue Reise
            </Link>
            ).
          </p>
        )}
        <ActionForm
          action={labelEmail}
          submitLabel="Beschriftung speichern"
          submitVariant="outline"
          aria-label="Beschriften"
        >
          <input type="hidden" name="id" value={emailId} />
          <input type="hidden" name="trip_id" value={tripId} />
          <Field label="Beschriftung (optional)" htmlFor="imp-label">
            <Input
              id="imp-label"
              name="label"
              defaultValue={label ?? ""}
              maxLength={200}
              placeholder="z. B. Hotel Rom, Rückflug"
            />
          </Field>
        </ActionForm>
      </Card>

      <Card className="space-y-3">
        <h2 className="font-semibold">Erkannte Einträge</h2>
        {parse?.summary && (
          <p className="text-sm text-muted-foreground">{parse.summary}</p>
        )}
        {(!parse || parse.items.length === 0) && (
          <p className="text-sm text-muted-foreground">
            Nichts erkannt. Du kannst den Eintrag von Hand anlegen.
          </p>
        )}
        <ul className="divide-y">
          {parse?.items.map((item, i) => {
            const appliedId = parse.applied[i];
            return (
              <li key={i} className="flex flex-wrap items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    <span className="mr-2 rounded-full border px-2 py-0.5 text-xs">
                      {ITEM_KINDS[item.kind]}
                    </span>
                    {item.title}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {[
                      item.startDate &&
                        /^\d{4}-\d{2}-\d{2}$/.test(item.startDate) &&
                        formatDate(item.startDate),
                      item.startTime,
                      item.bookingRef && `Buchung ${item.bookingRef}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                {appliedId ? (
                  <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
                    <CheckCircle2 aria-hidden className="size-4" /> übernommen
                  </span>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={!trip}
                    onClick={() => {
                      const prefill = toPrefill(item, trip);
                      setTarget({ day: prefill.day, prefill, save: save(i) });
                    }}
                  >
                    Prüfen und übernehmen
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!trip}
          onClick={() => setTarget({ day: null, save: save(-1) })}
        >
          <Plus aria-hidden /> Eintrag von Hand
        </Button>
        {trip && (
          <p className="text-xs text-muted-foreground">
            Beim Übernehmen kommen noch nicht abgelegte PDF-Anhänge mit in den
            Dokumente-Tab der Reise.{" "}
            <Link href={`/reisen/${trip.id}/plan`} className="underline">
              Zum Tagesplan
            </Link>
          </p>
        )}
      </Card>

      {attachments.length > 0 && (
        <Card className="space-y-3">
          <h2 className="font-semibold">Anhänge</h2>
          <ActionForm
            action={importAttachments}
            submitLabel="In Dokumente der Reise ablegen"
            submitVariant="outline"
            aria-label="Anhänge ablegen"
          >
            <input type="hidden" name="id" value={emailId} />
            <input type="hidden" name="trip_id" value={tripId} />
            <ul className="space-y-2">
              {attachments.map((a) => {
                const classified = parse?.attachments.find(
                  (x) => x.filename === a.filename,
                )?.docType;
                return (
                  <li key={a.id} className="flex flex-wrap items-center gap-3">
                    <FileText
                      aria-hidden
                      className="size-5 shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {a.filename}{" "}
                      <span className="text-muted-foreground">
                        ({Math.max(1, Math.round(a.sizeBytes / 1024))} KB)
                      </span>
                    </span>
                    {a.linked ? (
                      <span className="text-sm text-muted-foreground">
                        abgelegt
                      </span>
                    ) : (
                      <NativeSelect
                        name={`att_${a.id}`}
                        aria-label={`Typ für ${a.filename}`}
                        defaultValue={
                          classified ??
                          (firstKind ? docTypeForKind(firstKind) : "other")
                        }
                        className="w-auto"
                      >
                        <option value="skip">nicht ablegen</option>
                        {Object.entries(DOC_TYPES).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </NativeSelect>
                    )}
                  </li>
                );
              })}
            </ul>
            {openAttachments.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Alle Anhänge sind abgelegt.
              </p>
            )}
          </ActionForm>
        </Card>
      )}

      {trip && (
        <ItemDialog
          tripId={trip.id}
          days={days}
          target={target}
          home={null}
          onClose={() => setTarget(null)}
        />
      )}
    </div>
  );
}
