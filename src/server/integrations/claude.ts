import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

import { extractionSchema, type Extraction } from "@/lib/booking-import";

// Buchungserkennung über die Claude API (RP-07). Nur serverseitig; der Schlüssel
// ANTHROPIC_API_KEY bleibt auf dem Server. Kosten grob 5–15 Cent pro Mail.

export const IMPORT_MODEL = "claude-opus-5-5";
/** Höchstens so viele PDFs gehen pro Mail an die Erkennung. */
const MAX_PDFS = 5;

export class ClaudeImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClaudeImportError";
  }
}

export function claudeConfigured() {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

const SYSTEM = `Du liest Buchungsbestätigungen (E-Mails und PDF-Anhänge) für die Reiseplanung einer Familie aus Deutschland und gibst strukturierte Einträge für ihren Tagesplan zurück.

Regeln:
- Ein Eintrag je Flugsegment (Hin- und Rückflug, Umstiege getrennt), je Unterkunft, je Zug-/Bus-/Fährfahrt, je Mietwagen und je gebuchter Aktivität (Tickets, Führungen, Eintritte).
- kind: flight = Flug; transport = Zug, Bus, Fähre, Mietwagen (transportMode setzen); lodging = Hotel, Ferienwohnung; campsite = Campingplatz; activity = alles andere Gebuchte.
- Daten als YYYY-MM-DD, Uhrzeiten als HH:mm in Ortszeit des jeweiligen Orts. timeZone = IANA-Zeitzone am Start (z. B. Europe/Berlin), endTimeZone = am Ziel. Bei Flügen fromIata/toIata als dreistellige Codes.
- Unterkünfte: startDate = Anreise, endDate = Abreise, checkIn/checkOut als Uhrzeit, wenn angegeben.
- title kurz und auf Deutsch, z. B. "Flug LH 400 FRA → JFK", "Hotel Seeblick", "ICE Karlsruhe → Hamburg", "Mietwagen Sixt".
- placeName: Name und Adresse der Unterkunft bzw. des Startorts; endPlaceName nur bei transport.
- bookingRef: Buchungs- bzw. Bestätigungsnummer (PNR). url: Link zur Buchung, falls vorhanden.
- Keine Preise in title oder notes. Nichts erfinden: unbekannte Felder null, seats leer.
- Ist die Mail keine Buchung (Werbung, Newsletter, Rechnung ohne Reisedaten), isBooking = false und items leer.
- summary: ein deutscher Satz, worum es geht.
- attachments: für jede angehängte Datei (Dateiname wie angegeben) einen Dokumenttyp: ticket (Bordkarte, Fahrkarte, Eintrittskarte), booking (Buchungs-/Reservierungsbestätigung), insurance (Versicherung), receipt (Rechnung, Quittung), other.`;

export type ExtractInput = {
  subject: string | null;
  from: string | null;
  date: string | null;
  text: string;
  jsonLd: string[];
  pdfs: { filename: string; base64: string }[];
  otherFiles: string[];
};

export async function extractBooking(
  input: ExtractInput,
): Promise<{ extraction: Extraction; model: string }> {
  if (!claudeConfigured()) {
    throw new ClaudeImportError(
      "Auf dem Server ist noch kein Schlüssel für die Claude API hinterlegt (ANTHROPIC_API_KEY).",
    );
  }
  const client = new Anthropic();
  const pdfs = input.pdfs.slice(0, MAX_PDFS);
  const header = [
    `Betreff: ${input.subject ?? "(ohne)"}`,
    `Von: ${input.from ?? "(unbekannt)"}`,
    `Datum: ${input.date ?? "(unbekannt)"}`,
    pdfs.length
      ? `Angehängte PDFs (in dieser Reihenfolge): ${pdfs.map((p) => p.filename).join(", ")}`
      : null,
    input.otherFiles.length
      ? `Weitere Anhänge: ${input.otherFiles.join(", ")}`
      : null,
  ]
    .filter(Boolean)
    .join("\n");
  const ld = input.jsonLd.length
    ? `\n\nStrukturierte Daten aus der Mail (schema.org JSON-LD):\n${input.jsonLd.join("\n\n")}`
    : "";

  const content: Anthropic.ContentBlockParam[] = [
    ...pdfs.map((p): Anthropic.ContentBlockParam => ({
      type: "document",
      title: p.filename,
      source: { type: "base64", media_type: "application/pdf", data: p.base64 },
    })),
    {
      type: "text",
      text: `${header}\n\n--- Mailtext ---\n${input.text || "(leer)"}${ld}`,
    },
  ];

  let response;
  try {
    response = await client.messages.parse({
      model: IMPORT_MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      output_config: {
        effort: "medium",
        format: zodOutputFormat(extractionSchema),
      },
      messages: [{ role: "user", content }],
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) {
      throw new ClaudeImportError("Die Claude API lehnt den Schlüssel ab.");
    }
    if (e instanceof Anthropic.RateLimitError) {
      throw new ClaudeImportError(
        "Die Claude API ist gerade ausgelastet. Bitte später erneut erkennen.",
      );
    }
    if (e instanceof Anthropic.BadRequestError) {
      console.error("[import] claude bad request", e.message);
      throw new ClaudeImportError(
        "Die Claude API konnte die Mail nicht verarbeiten (z. B. PDF zu groß oder Guthaben leer).",
      );
    }
    if (e instanceof Anthropic.APIError) {
      console.error("[import] claude error", e.status, e.message);
      throw new ClaudeImportError(
        "Die Claude API ist gerade nicht erreichbar.",
      );
    }
    throw e;
  }
  if (response.stop_reason === "refusal") {
    throw new ClaudeImportError("Die Claude API hat die Mail abgelehnt.");
  }
  if (!response.parsed_output) {
    throw new ClaudeImportError(
      "Die Antwort der Claude API war unvollständig.",
    );
  }
  return { extraction: response.parsed_output, model: response.model };
}
