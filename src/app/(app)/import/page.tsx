import type { Metadata } from "next";
import Link from "next/link";
import { FileUp, Mail } from "lucide-react";

import { Field } from "@/components/forms/field";
import { PullInbox } from "@/components/import/pull-inbox";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requireParent } from "@/lib/auth";
import { readStoredParse } from "@/lib/booking-import";
import { formatDate } from "@/lib/format";
import {
  INBOUND_STATUS,
  OPEN_STATUSES,
  type InboundStatus,
} from "@/lib/import-labels";
import { createClient } from "@/lib/supabase/server";
import { claudeConfigured } from "@/server/integrations/claude";
import { imapConfig } from "@/server/integrations/imap";

export const metadata: Metadata = { title: "Buchungen importieren" };
// Abruf und Erkennung laufen als Server Action dieser Seite.
export const maxDuration = 300;

type Row = {
  id: string;
  subject: string | null;
  label: string | null;
  from_address: string | null;
  received_at: string;
  status: InboundStatus;
  parsed: unknown;
  trip: { title: string } | null;
};

export default async function ImportPage({
  searchParams,
}: PageProps<"/import">) {
  const me = await requireParent();
  const query = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase
    .from("inbound_email")
    .select(
      "id, subject, label, from_address, received_at, status, parsed, trip:trip_id(title)",
    )
    .eq("household_id", me.householdId)
    .order("received_at", { ascending: false })
    .limit(80);
  const rows = (data ?? []) as Row[];
  const open = rows.filter((r) => OPEN_STATUSES.includes(r.status));
  const closed = rows
    .filter((r) => !OPEN_STATUSES.includes(r.status))
    .slice(0, 20);
  const imap = imapConfig();
  const fehler = typeof query.fehler === "string" ? query.fehler : null;

  return (
    <section className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold">Buchungen importieren</h1>
        <p className="text-muted-foreground">
          Buchungsmails (Flug, Hotel, Bahn, Mietwagen …) an{" "}
          {imap ? (
            <strong className="text-foreground">{imap.user}</strong>
          ) : (
            "das Import-Postfach"
          )}{" "}
          weiterleiten. Die App erkennt die Einträge, du prüfst und übernimmst
          sie. PDF-Anhänge landen im Dokumente-Tab der Reise.
        </p>
      </div>

      {fehler && (
        <p role="alert" className="text-sm text-destructive">
          {fehler}
        </p>
      )}
      {!claudeConfigured() && (
        <p role="alert" className="text-sm text-destructive">
          Die automatische Erkennung ist noch nicht eingerichtet
          (ANTHROPIC_API_KEY fehlt). Mails lassen sich trotzdem von Hand
          zuordnen.
        </p>
      )}

      {imap ? (
        <PullInbox auto />
      ) : (
        <p className="text-sm text-muted-foreground">
          Das Import-Postfach ist auf dem Server noch nicht eingerichtet
          (IMAP_USER, IMAP_PASSWORD). Bis dahin geht der Upload.
        </p>
      )}

      <Card className="space-y-3">
        <h2 className="flex items-center gap-2 font-semibold">
          <FileUp aria-hidden className="size-5" /> Datei hochladen
        </h2>
        <form
          action="/api/import/upload"
          method="post"
          encType="multipart/form-data"
          aria-label="Buchung hochladen"
          className="space-y-3"
        >
          <Field
            label="Mail (.eml) oder PDF, höchstens 4 MB"
            htmlFor="imp-file"
          >
            <Input
              id="imp-file"
              name="file"
              type="file"
              required
              accept=".eml,message/rfc822,.pdf,application/pdf"
            />
          </Field>
          <Button type="submit">Hochladen und erkennen</Button>
        </form>
      </Card>

      <MailList title="Offen" rows={open} empty="Keine offenen Buchungen." />
      {closed.length > 0 && <MailList title="Zuletzt erledigt" rows={closed} />}
    </section>
  );
}

function MailList({
  title,
  rows,
  empty,
}: {
  title: string;
  rows: Row[];
  empty?: string;
}) {
  return (
    <div className="space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {rows.length === 0 && empty && (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
      <ul className="space-y-2">
        {rows.map((r) => {
          const parse = readStoredParse(r.parsed);
          const count = parse?.items.length ?? 0;
          const done = parse?.applied.filter(Boolean).length ?? 0;
          return (
            <li key={r.id}>
              <Link href={`/import/${r.id}`} className="block">
                <Card className="flex items-center gap-3 hover:bg-accent">
                  <Mail
                    aria-hidden
                    className="size-5 shrink-0 text-muted-foreground"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">
                      {r.label || r.subject || "(ohne Betreff)"}
                    </p>
                    <p className="truncate text-sm text-muted-foreground">
                      {formatDate(r.received_at.slice(0, 10))}
                      {r.trip ? ` · ${r.trip.title}` : ""}
                      {count > 0
                        ? ` · ${done}/${count} ${count === 1 ? "Eintrag" : "Einträge"} übernommen`
                        : parse && !parse.isBooking
                          ? " · keine Buchung erkannt"
                          : ""}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full border px-2 py-0.5 text-xs">
                    {r.status === "parsed" && parse && count === 0
                      ? "Nicht zugeordnet"
                      : INBOUND_STATUS[r.status]}
                  </span>
                </Card>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
