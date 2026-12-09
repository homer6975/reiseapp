// Anzeige-Texte für den Buchungsimport.

export const INBOUND_STATUS = {
  received: "Wird erkannt",
  parsed: "Zu prüfen",
  applied: "Erledigt",
  rejected: "Verworfen",
  failed: "Erkennung fehlgeschlagen",
} as const;
export type InboundStatus = keyof typeof INBOUND_STATUS;

export const OPEN_STATUSES: InboundStatus[] = ["received", "parsed", "failed"];
