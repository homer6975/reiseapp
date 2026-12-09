import "server-only";

import type { DocType } from "@/lib/documents";
import { createClient } from "@/lib/supabase/server";
import {
  ensureTripFolder,
  folderForDocument,
  loadKdriveConfig,
} from "@/server/documents/folders";
import { kdriveMessage, uploadFile } from "@/server/integrations/kdrive";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type AttachmentChoice = { id: string; type: DocType; title?: string };

/**
 * PDF-Anhänge einer Import-Mail in den kDrive-Ordner der Reise legen (Unterordner je
 * Typ) und im Dokumente-Tab verknüpfen. Danach wird der Inhalt in der DB geleert.
 */
export async function moveAttachmentsToTrip(
  supabase: Supabase,
  householdId: string,
  tripId: string,
  choices: AttachmentChoice[],
  dayItemId: string | null = null,
): Promise<{ ok: true; count: number } | { ok: false; message: string }> {
  if (!choices.length) return { ok: true, count: 0 };
  const folder = await ensureTripFolder(supabase, householdId, tripId);
  if (!folder.ok) return { ok: false, message: folder.message };
  const config = await loadKdriveConfig(supabase, householdId);
  if (!config)
    return { ok: false, message: "kDrive ist noch nicht eingerichtet." };

  const { data: rows } = await supabase
    .from("inbound_attachment")
    .select("id, filename, mime_type, content_b64, document_link_id")
    .in(
      "id",
      choices.map((c) => c.id),
    )
    .eq("household_id", householdId);
  let count = 0;
  for (const choice of choices) {
    const row = rows?.find((r) => r.id === choice.id);
    if (!row || row.document_link_id || !row.content_b64) continue;
    try {
      const target = await folderForDocument(
        config,
        folder.folderId,
        choice.type,
      );
      const blob = new Blob([Buffer.from(row.content_b64, "base64")], {
        type: row.mime_type,
      });
      const uploaded = await uploadFile(
        config.driveId,
        target,
        blob,
        row.filename,
      );
      const { data: link, error } = await supabase
        .from("document_link")
        .insert({
          household_id: householdId,
          trip_id: tripId,
          day_item_id: dayItemId,
          type: choice.type,
          title: choice.title?.trim() || row.filename,
          kdrive_file_id: String(uploaded.id),
          mime_type: row.mime_type,
        })
        .select("id")
        .single();
      if (error || !link) {
        return {
          ok: false,
          message:
            "In kDrive abgelegt, aber nicht verknüpft. Bitte im Dokumente-Tab zuordnen.",
        };
      }
      await supabase
        .from("inbound_attachment")
        .update({ document_link_id: link.id, content_b64: null })
        .eq("id", row.id);
      count++;
    } catch (e) {
      return { ok: false, message: kdriveMessage(e) };
    }
  }
  return { ok: true, count };
}
