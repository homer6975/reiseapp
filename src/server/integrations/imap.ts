import "server-only";

import { ImapFlow } from "imapflow";

// Abruf des Import-Postfachs (Infomaniak, RP-07). Nur serverseitig.
// IMAP_USER/IMAP_PASSWORD = eigenes Postfach für Buchungsmails (nicht das private).
// IMAP_FOLDER optional, z. B. ein Ordner, in den eine Filterregel die Mails verschiebt.

export const DEFAULT_IMAP_HOST = "mail.infomaniak.com";
/** Pro Abruf höchstens so viele Mails, damit die Funktion nicht in den Zeitablauf läuft. */
const MAX_PER_RUN = 20;
/** Mails über dieser Größe (z. B. riesige Anhänge) werden übersprungen. */
const MAX_MESSAGE_BYTES = 15 * 1024 * 1024;

export class ImapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImapError";
  }
}

export function imapConfig() {
  const user = process.env.IMAP_USER;
  const pass = process.env.IMAP_PASSWORD;
  if (!user || !pass) return null;
  return {
    host: process.env.IMAP_HOST || DEFAULT_IMAP_HOST,
    port: Number(process.env.IMAP_PORT || 993),
    user,
    pass,
    folder: process.env.IMAP_FOLDER || "INBOX",
  };
}

export type RawMessage = { uid: number; source: Buffer };

/**
 * Liest ungelesene Mails und übergibt sie einzeln an `handle`. Nur wenn `handle`
 * ohne Fehler durchläuft, wird die Mail als gelesen markiert; sonst kommt sie beim
 * nächsten Abruf wieder.
 */
export async function processUnseen(
  handle: (message: RawMessage) => Promise<void>,
): Promise<{ seen: number; skipped: number }> {
  const config = imapConfig();
  if (!config) {
    throw new ImapError(
      "Das Import-Postfach ist auf dem Server noch nicht eingerichtet (IMAP_USER, IMAP_PASSWORD).",
    );
  }
  const client = new ImapFlow({
    host: config.host,
    port: config.port,
    secure: true,
    auth: { user: config.user, pass: config.pass },
    logger: false,
  });
  try {
    await client.connect();
  } catch (e) {
    console.error("[import] imap connect", e);
    throw new ImapError(
      "Anmeldung am Import-Postfach fehlgeschlagen. Bitte Adresse und Passwort prüfen.",
    );
  }
  let seen = 0;
  let skipped = 0;
  try {
    const lock = await client.getMailboxLock(config.folder);
    try {
      const uids = (await client.search({ seen: false }, { uid: true })) || [];
      for (const uid of uids.slice(0, MAX_PER_RUN)) {
        const msg = await client.fetchOne(
          String(uid),
          { source: true, size: true },
          { uid: true },
        );
        if (!msg || !msg.source) continue;
        if ((msg.size ?? msg.source.length) > MAX_MESSAGE_BYTES) {
          skipped++;
        } else {
          try {
            await handle({ uid, source: msg.source });
          } catch (e) {
            console.error("[import] handle message", uid, e);
            continue;
          }
          seen++;
        }
        await client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true });
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => undefined);
  }
  return { seen, skipped };
}
