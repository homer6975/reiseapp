import { getMe } from "@/lib/auth";
import { MAX_UPLOAD_BYTES, safeName } from "@/lib/documents";
import { createServiceClient } from "@/lib/supabase/service";
import { digestMail, recognize, storeMail } from "@/server/import/ingest";

// Erkennung kann bei mehrseitigen PDFs etwas dauern.
export const maxDuration = 300;

// Upload einer Buchung als .eml oder .pdf (Ausweichweg zur Weiterleitung). Nur Eltern.
export async function POST(request: Request) {
  const me = await getMe();
  if (!me.isParent) return new Response("Not found", { status: 404 });
  const back = (path: string, params: Record<string, string> = {}) =>
    Response.redirect(
      new URL(`${path}?${new URLSearchParams(params)}`, request.url),
      303,
    );

  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return back("/import", { fehler: "Bitte eine Datei auswählen." });
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return back("/import", {
      fehler: "Die Datei ist zu groß (höchstens 4 MB).",
    });
  }
  const name = file.name || "Upload";
  const bytes = Buffer.from(await file.arrayBuffer());
  const isEml = /\.eml$/i.test(name) || file.type === "message/rfc822";
  const isPdfFile = /\.pdf$/i.test(name) || file.type === "application/pdf";
  if (!isEml && !isPdfFile) {
    return back("/import", {
      fehler: "Bitte eine Mail (.eml) oder ein PDF hochladen.",
    });
  }

  const digest = isEml
    ? await digestMail(bytes).catch(() => null)
    : {
        messageId: null,
        from: null,
        subject: name.replace(/\.pdf$/i, ""),
        date: new Date(),
        text: "",
        jsonLd: [],
        pdfs: [{ filename: safeName(name), content: bytes }],
        otherFiles: [],
      };
  if (!digest)
    return back("/import", { fehler: "Die Mail ließ sich nicht lesen." });

  const db = createServiceClient();
  const stored = await storeMail(db, digest, "upload", {
    householdId: me.householdId,
    personId: me.personId,
  });
  if (!stored.ok) {
    return back("/import", { fehler: "Speichern hat nicht geklappt." });
  }
  if (!stored.duplicate) await recognize(db, stored.id);
  return back(`/import/${stored.id}`);
}
