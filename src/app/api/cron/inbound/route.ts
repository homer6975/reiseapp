import { isAuthorizedCron } from "@/lib/cron";
import { createServiceClient } from "@/lib/supabase/service";
import { pullMailbox } from "@/server/import/ingest";
import { imapConfig } from "@/server/integrations/imap";

export const maxDuration = 300;

// Täglicher Abruf des Import-Postfachs (RP-07). Zusätzlich ruft die Import-Seite beim Öffnen ab.
export async function GET(request: Request) {
  if (!isAuthorizedCron(request)) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!imapConfig()) return Response.json({ ok: true, skipped: "no imap" });
  try {
    const result = await pullMailbox(createServiceClient());
    return Response.json({ ok: true, ...result });
  } catch (e) {
    console.error("[import] cron", e);
    return Response.json({ ok: false }, { status: 502 });
  }
}
