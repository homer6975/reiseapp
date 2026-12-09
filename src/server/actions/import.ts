"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import type { Json } from "@/lib/database.types";
import { requireParent } from "@/lib/auth";
import {
  allApplied,
  docTypeForKind,
  readStoredParse,
} from "@/lib/booking-import";
import { DOC_TYPES, type DocType } from "@/lib/documents";
import { fail, ok, type FormState } from "@/lib/form-state";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import {
  moveAttachmentsToTrip,
  type AttachmentChoice,
} from "@/server/import/attachments";
import { pullMailbox, recognize } from "@/server/import/ingest";
import { ImapError, imapConfig } from "@/server/integrations/imap";
import { persistDayItem } from "@/server/trips/save-day-item";

const uuid = z.uuid();
const docType = z.enum(Object.keys(DOC_TYPES) as [DocType, ...DocType[]]);

function revalidateImport(id?: string) {
  revalidatePath("/import");
  if (id) revalidatePath(`/import/${id}`);
}

// Postfach abrufen (beim Öffnen der Import-Seite und per Button).
export async function pullInbox(): Promise<FormState> {
  const me = await requireParent();
  if (!imapConfig()) {
    return fail(
      "Das Import-Postfach ist auf dem Server noch nicht eingerichtet.",
    );
  }
  try {
    const r = await pullMailbox(createServiceClient(), me.householdId);
    revalidateImport();
    const parts = [
      r.stored === 0
        ? "Keine neuen Mails."
        : r.stored === 1
          ? "1 neue Mail."
          : `${r.stored} neue Mails.`,
      r.ignored ? `${r.ignored} von fremden Absendern ignoriert.` : null,
      r.skipped ? `${r.skipped} zu groß, übersprungen.` : null,
    ];
    return ok(parts.filter(Boolean).join(" "));
  } catch (e) {
    if (e instanceof ImapError) return fail(e.message);
    console.error("[import] pull", e);
    return fail("Abruf fehlgeschlagen. Bitte später erneut versuchen.");
  }
}

async function loadEmail(householdId: string, id: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("inbound_email")
    .select("id, status, parsed, trip_id")
    .eq("id", id)
    .eq("household_id", householdId)
    .maybeSingle();
  return { supabase, email: data };
}

// Erkennung erneut ausführen (z. B. nach Fehler oder fehlendem API-Schlüssel).
export async function recognizeAgain(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireParent();
  const id = uuid.safeParse(formData.get("id"));
  if (!id.success) return fail("Mail nicht gefunden.");
  const { email } = await loadEmail(me.householdId, id.data);
  if (!email) return fail("Mail nicht gefunden.");
  if (readStoredParse(email.parsed)?.applied.some(Boolean)) {
    return fail("Aus dieser Mail wurde schon etwas übernommen.");
  }
  await recognize(createServiceClient(), email.id);
  revalidateImport(email.id);
  return ok("Erkennung abgeschlossen.");
}

// Vorschlag (ggf. korrigiert) als Eintrag übernehmen, Anhänge mitnehmen.
export async function importDayItem(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireParent();
  const id = uuid.safeParse(formData.get("inbound_email_id"));
  const index = z.coerce
    .number()
    .int()
    .min(-1)
    .safeParse(formData.get("suggestion_index"));
  if (!id.success || !index.success) return fail("Mail nicht gefunden.");
  const { supabase, email } = await loadEmail(me.householdId, id.data);
  if (!email) return fail("Mail nicht gefunden.");
  const parse = readStoredParse(email.parsed);
  if (index.data >= 0 && (!parse || index.data >= parse.items.length)) {
    return fail("Vorschlag nicht gefunden.");
  }
  if (index.data >= 0 && parse?.applied[index.data]) {
    return fail("Dieser Vorschlag ist schon übernommen.");
  }

  const saved = await persistDayItem(me, formData);
  if (!saved.ok) return fail(saved.message);

  // Anhänge, die noch nicht abgelegt sind, gehören zu diesem Eintrag.
  const { data: open } = await supabase
    .from("inbound_attachment")
    .select("id, filename")
    .eq("inbound_email_id", email.id)
    .is("document_link_id", null);
  const kind = String(formData.get("kind") ?? "activity");
  const fallback = docTypeForKind(kind as Parameters<typeof docTypeForKind>[0]);
  const choices: AttachmentChoice[] = (open ?? []).map((a) => {
    const classified = parse?.attachments.find(
      (x) => x.filename === a.filename,
    );
    return { id: a.id, type: classified?.docType ?? fallback };
  });
  const docs = await moveAttachmentsToTrip(
    supabase,
    me.householdId,
    saved.tripId,
    choices,
    saved.itemId,
  );

  const update: {
    trip_id: string;
    parsed?: Json;
    status?: "applied";
  } = { trip_id: saved.tripId };
  if (parse && index.data >= 0) {
    parse.applied[index.data] = saved.itemId;
    update.parsed = parse as unknown as Json;
    if (allApplied(parse)) update.status = "applied";
  } else if (!parse || parse.items.length === 0) {
    update.status = "applied";
  }
  await supabase.from("inbound_email").update(update).eq("id", email.id);

  revalidateImport(email.id);
  revalidatePath(`/reisen/${saved.tripId}`, "layout");
  if (!docs.ok) return ok(`Eingetragen. Anhänge: ${docs.message}`);
  return ok(
    docs.count
      ? `Eingetragen, ${docs.count === 1 ? "1 Anhang" : `${docs.count} Anhänge`} im Dokumente-Tab.`
      : "Eingetragen.",
  );
}

// Anhänge ohne Eintrag in die Dokumente einer Reise legen.
export async function importAttachments(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireParent();
  const id = uuid.safeParse(formData.get("id"));
  const tripId = uuid.safeParse(formData.get("trip_id"));
  if (!id.success) return fail("Mail nicht gefunden.");
  if (!tripId.success) return fail("Bitte zuerst eine Reise wählen.");
  const { supabase, email } = await loadEmail(me.householdId, id.data);
  if (!email) return fail("Mail nicht gefunden.");
  const choices: AttachmentChoice[] = [];
  for (const [key, value] of formData.entries()) {
    const m = key.match(/^att_(.+)$/);
    if (!m || value === "skip") continue;
    const attId = uuid.safeParse(m[1]);
    const type = docType.safeParse(value);
    if (attId.success && type.success) {
      choices.push({ id: attId.data, type: type.data });
    }
  }
  if (!choices.length) return fail("Kein Anhang ausgewählt.");
  const { data: own } = await supabase
    .from("inbound_attachment")
    .select("id")
    .eq("inbound_email_id", email.id);
  const ownIds = new Set((own ?? []).map((a) => a.id));
  const result = await moveAttachmentsToTrip(
    supabase,
    me.householdId,
    tripId.data,
    choices.filter((c) => ownIds.has(c.id)),
  );
  if (!email.trip_id) {
    await supabase
      .from("inbound_email")
      .update({ trip_id: tripId.data })
      .eq("id", email.id);
  }
  revalidateImport(email.id);
  revalidatePath(`/reisen/${tripId.data}/dokumente`);
  if (!result.ok) return fail(result.message);
  return ok(
    result.count === 1
      ? "1 Anhang im Dokumente-Tab abgelegt."
      : `${result.count} Anhänge im Dokumente-Tab abgelegt.`,
  );
}

const labelSchema = z.object({
  id: uuid,
  label: z.preprocess(
    (v) => (typeof v === "string" ? v.trim() || null : null),
    z.string().max(200).nullable(),
  ),
  trip_id: z.preprocess((v) => (v === "" ? null : v), uuid.nullable()),
});

// Von Hand beschriften und einer Reise zuordnen.
export async function labelEmail(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireParent();
  const parsed = labelSchema.safeParse({
    id: formData.get("id"),
    label: formData.get("label"),
    trip_id: formData.get("trip_id") ?? "",
  });
  if (!parsed.success) return fail("Eingaben prüfen.");
  const supabase = await createClient();
  const { error } = await supabase
    .from("inbound_email")
    .update({ label: parsed.data.label, trip_id: parsed.data.trip_id })
    .eq("id", parsed.data.id)
    .eq("household_id", me.householdId);
  if (error) return fail("Speichern hat nicht geklappt.");
  revalidateImport(parsed.data.id);
  return ok("Gespeichert.");
}

// Als erledigt markieren oder verwerfen. Verworfene Anhänge werden gelöscht.
export async function closeEmail(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const me = await requireParent();
  const id = uuid.safeParse(formData.get("id"));
  const action = z
    .enum(["done", "reject", "reopen"])
    .safeParse(formData.get("close"));
  if (!id.success || !action.success) return fail("Mail nicht gefunden.");
  const supabase = await createClient();
  const status =
    action.data === "done"
      ? "applied"
      : action.data === "reject"
        ? "rejected"
        : "parsed";
  const { error } = await supabase
    .from("inbound_email")
    .update({ status })
    .eq("id", id.data)
    .eq("household_id", me.householdId);
  if (error) return fail("Speichern hat nicht geklappt.");
  if (action.data === "reject") {
    await supabase
      .from("inbound_attachment")
      .delete()
      .eq("inbound_email_id", id.data)
      .is("document_link_id", null);
  }
  revalidateImport(id.data);
  return ok(
    action.data === "reject"
      ? "Verworfen."
      : action.data === "done"
        ? "Erledigt."
        : "Wieder offen.",
  );
}
