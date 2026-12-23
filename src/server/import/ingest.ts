import "server-only";

import { simpleParser, type ParsedMail } from "mailparser";

import type { Json } from "@/lib/database.types";
import {
  clipText,
  extractJsonLd,
  isFamilySender,
  isPdf,
  readSkippedFiles,
  toStoredParse,
} from "@/lib/booking-import";
import { MAX_UPLOAD_BYTES, safeName } from "@/lib/documents";
import { createServiceClient } from "@/lib/supabase/service";
import {
  ClaudeImportError,
  extractBooking,
} from "@/server/integrations/claude";
import { processUnseen } from "@/server/integrations/imap";

// Eingang des Buchungsimports (RP-07): Mail → inbound_email (+ PDF-Anhänge) → Erkennung.
// Läuft mit dem Service-Client; Aufrufer prüfen vorher requireParent() oder das Cron-Secret.

type Db = ReturnType<typeof createServiceClient>;

type Pdf = { filename: string; content: Buffer };
type Digest = {
  messageId: string | null;
  from: string | null;
  subject: string | null;
  date: Date | null;
  text: string;
  jsonLd: string[];
  pdfs: Pdf[];
  otherFiles: string[];
};

/** Mail zerlegen; weitergeleitete Mails als Anhang (message/rfc822) werden mit ausgepackt. */
export async function digestMail(source: Buffer, depth = 0): Promise<Digest> {
  const mail: ParsedMail = await simpleParser(source);
  const html = typeof mail.html === "string" ? mail.html : null;
  const digest: Digest = {
    messageId: mail.messageId ?? null,
    from: mail.from?.value[0]?.address ?? null,
    subject: mail.subject ?? null,
    date: mail.date ?? null,
    text: mail.text ?? "",
    jsonLd: extractJsonLd(html),
    pdfs: [],
    otherFiles: [],
  };
  for (const a of mail.attachments) {
    const name = a.filename?.trim() || "Anhang";
    if (a.contentType === "message/rfc822" && depth < 2) {
      const inner = await digestMail(a.content, depth + 1);
      digest.text += `\n\n--- Weitergeleitete Nachricht: ${inner.subject ?? ""} (von ${inner.from ?? "?"}) ---\n${inner.text}`;
      digest.jsonLd.push(...inner.jsonLd);
      digest.pdfs.push(...inner.pdfs);
      digest.otherFiles.push(...inner.otherFiles);
    } else if (isPdf(a.contentType, name)) {
      digest.pdfs.push({ filename: safeName(name), content: a.content });
    } else if (a.contentDisposition === "attachment") {
      digest.otherFiles.push(name);
    }
  }
  return digest;
}

async function familyMember(db: Db, from: string | null) {
  if (!from) return null;
  const { data } = await db
    .from("person")
    .select("id, household_id, email")
    .ilike("email", from.trim());
  const match = (data ?? []).find((p) => isFamilySender(from, [p.email]));
  return match ? { personId: match.id, householdId: match.household_id } : null;
}

export type StoreResult =
  | { ok: true; id: string; duplicate: boolean }
  | { ok: false; reason: "unknown_sender" | "db" };

/** Mail speichern. Ohne `owner` (IMAP) muss der Absender ein Familienmitglied sein. */
export async function storeMail(
  db: Db,
  digest: Digest,
  source: "imap" | "upload",
  owner?: { householdId: string; personId: string },
): Promise<StoreResult> {
  const who = owner ?? (await familyMember(db, digest.from));
  if (!who) {
    console.warn("[import] mail from unknown sender ignored");
    return { ok: false, reason: "unknown_sender" };
  }
  if (digest.messageId) {
    const { data: existing } = await db
      .from("inbound_email")
      .select("id")
      .eq("household_id", who.householdId)
      .eq("message_id", digest.messageId)
      .maybeSingle();
    if (existing) return { ok: true, id: existing.id, duplicate: true };
  }
  const skippedFiles = digest.pdfs
    .filter((p) => p.content.length > MAX_UPLOAD_BYTES)
    .map((p) => p.filename);
  const { data: email, error } = await db
    .from("inbound_email")
    .insert({
      household_id: who.householdId,
      created_by: who.personId,
      message_id: digest.messageId,
      source,
      from_address: digest.from,
      subject: digest.subject?.slice(0, 500) ?? null,
      body_text: clipText(digest.text),
      received_at: (digest.date ?? new Date()).toISOString(),
      // JSON-LD bis zur Erkennung mitführen; wird dann durch das Ergebnis ersetzt.
      // Zu große PDFs bleiben auch danach vermerkt.
      parsed:
        digest.jsonLd.length || skippedFiles.length
          ? { jsonLd: digest.jsonLd, skippedFiles }
          : null,
    })
    .select("id")
    .single();
  if (error || !email) {
    console.error("[import] store mail", error?.message);
    return { ok: false, reason: "db" };
  }
  const attachments = digest.pdfs
    .filter((p) => p.content.length <= MAX_UPLOAD_BYTES)
    .map((p) => ({
      inbound_email_id: email.id,
      household_id: who.householdId,
      filename: p.filename,
      mime_type: "application/pdf",
      size_bytes: p.content.length,
      content_b64: p.content.toString("base64"),
    }));
  if (attachments.length) {
    const { error: attError } = await db
      .from("inbound_attachment")
      .insert(attachments);
    if (attError) console.error("[import] store attachments", attError.message);
  }
  return { ok: true, id: email.id, duplicate: false };
}

/** Erkennung für eine gespeicherte Mail ausführen und Ergebnis ablegen. */
export async function recognize(db: Db, emailId: string) {
  const { data: email } = await db
    .from("inbound_email")
    .select("id, subject, from_address, received_at, body_text, parsed")
    .eq("id", emailId)
    .single();
  if (!email) return;
  const { data: atts } = await db
    .from("inbound_attachment")
    .select("filename, content_b64")
    .eq("inbound_email_id", emailId)
    .order("created_at");
  const stored = email.parsed as { jsonLd?: unknown } | null;
  const jsonLd = Array.isArray(stored?.jsonLd)
    ? stored.jsonLd.filter((s): s is string => typeof s === "string")
    : [];
  try {
    const { extraction, model } = await extractBooking({
      subject: email.subject,
      from: email.from_address,
      date: email.received_at,
      text: email.body_text ?? "",
      jsonLd,
      pdfs: (atts ?? [])
        .filter((a) => a.content_b64)
        .map((a) => ({
          filename: a.filename,
          base64: a.content_b64 as string,
        })),
      otherFiles: [],
    });
    await db
      .from("inbound_email")
      .update({
        status: "parsed",
        parsed: toStoredParse(
          extraction,
          model,
          readSkippedFiles(email.parsed),
        ) as unknown as Json,
        parsed_at: new Date().toISOString(),
        error: null,
      })
      .eq("id", emailId);
  } catch (e) {
    const message =
      e instanceof ClaudeImportError ? e.message : "Erkennung fehlgeschlagen.";
    if (!(e instanceof ClaudeImportError))
      console.error("[import] recognize", e);
    await db
      .from("inbound_email")
      .update({ status: "failed", error: message })
      .eq("id", emailId);
  }
}

/** Noch nicht erkannte Mails abarbeiten (höchstens `limit` pro Lauf). */
export async function recognizePending(
  db: Db,
  householdId?: string,
  limit = 4,
) {
  let query = db
    .from("inbound_email")
    .select("id")
    .eq("status", "received")
    .order("received_at")
    .limit(limit);
  if (householdId) query = query.eq("household_id", householdId);
  const { data } = await query;
  for (const row of data ?? []) await recognize(db, row.id);
  return (data ?? []).length;
}

/** Postfach abrufen, neue Mails speichern und erkennen. */
export async function pullMailbox(db: Db, householdId?: string) {
  let stored = 0;
  let ignored = 0;
  const result = await processUnseen(async ({ source }) => {
    const digest = await digestMail(source);
    const res = await storeMail(db, digest, "imap");
    if (res.ok && !res.duplicate) stored++;
    if (!res.ok && res.reason === "unknown_sender") ignored++;
    if (!res.ok && res.reason === "db") throw new Error("store failed");
  });
  const recognized = await recognizePending(db, householdId);
  return { stored, ignored, skipped: result.skipped, recognized };
}
