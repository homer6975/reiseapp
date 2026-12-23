import { expect, test } from "@playwright/test";

import { loginWithCode, TEST_CHILD, TEST_PARENT } from "./support";

const FAKE = "http://127.0.0.1:3199";
type FakeFile = { id: number; name: string; type: string; parent_id: number };

async function fakeFiles(): Promise<FakeFile[]> {
  return (await (await fetch(`${FAKE}/__files`)).json()).data;
}

const pdf = (text: string) => ({
  name: `${text}.pdf`,
  mimeType: "application/pdf",
  buffer: Buffer.from(`%PDF-1.4\n% ${text}\n`),
});

test("Reiseordner, Upload und Kinder-Filter mit kDrive", async ({
  browser,
}) => {
  const parentCtx = await browser.newContext();
  const page = await parentCtx.newPage();
  const title = `Rom ${Date.now().toString().slice(-6)}`;

  await loginWithCode(page, TEST_PARENT.email);
  await page.goto("/einstellungen/kdrive");
  const form = page.getByRole("form", { name: "kDrive" });
  await form.getByLabel("kDrive-ID (Zahl aus der kDrive-Adresse)").fill("4242");
  await form.getByLabel("ID des Ordners „Reisen“").fill("100");
  await form.getByRole("button", { name: "Speichern" }).click();
  await expect(form.getByRole("status")).toBeVisible();
  await page.getByRole("button", { name: "Verbindung testen" }).click();
  await expect(page.getByText(/Verbunden mit „Test-kDrive“/)).toBeVisible();

  // Neue Reise → Ordner Reisen/2027/2027-09-10 {Titel} mit Unterordnern
  await page.goto("/reisen/neu");
  const tripForm = page.getByRole("form", { name: "Neue Reise" });
  await tripForm.getByLabel("Titel").fill(title);
  await tripForm.getByLabel("Von").fill("2027-09-10");
  await tripForm.getByLabel("Bis").fill("2027-09-12");
  await tripForm.getByRole("button", { name: "Reise anlegen" }).click();
  await expect(page).toHaveURL(/\/plan$/);

  // Der Ordner entsteht erst nach der Antwort im Hintergrund.
  await expect
    .poll(
      async () =>
        (await fakeFiles()).filter((f) => f.name === "Belege").length > 0,
    )
    .toBe(true);
  let files = await fakeFiles();
  const year = files.find((f) => f.name === "2027" && f.parent_id === 100);
  const tripDir = files.find(
    (f) => f.name === `2027-09-10 ${title}` && f.parent_id === year?.id,
  );
  expect(tripDir).toBeTruthy();
  expect(
    files
      .filter((f) => f.parent_id === tripDir!.id)
      .map((f) => f.name)
      .sort(),
  ).toEqual(["Belege", "Tickets", "Unterkunft", "Versicherung"]);

  // Upload
  await page.getByRole("link", { name: "Dokumente" }).click();
  const upload = page.getByRole("form", { name: "Dokument hochladen" });
  await upload.getByLabel("Datei").setInputFiles(pdf("police"));
  await upload.getByLabel("Typ").selectOption("insurance");
  await upload.getByLabel("Titel (optional)").fill("Reiseversicherung");
  await upload.getByRole("button", { name: "Hochladen" }).click();
  await expect(page.getByRole("status")).toHaveText("Hochgeladen.");
  await upload.getByLabel("Datei").setInputFiles(pdf("bordkarte"));
  await upload.getByLabel("Typ").selectOption("ticket");
  await upload.getByLabel("Titel (optional)").fill("Bordkarte");
  await upload.getByRole("button", { name: "Hochladen" }).click();
  await expect(page.getByRole("link", { name: "Bordkarte" })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Reiseversicherung" }),
  ).toBeVisible();

  files = await fakeFiles();
  const versicherung = files.find(
    (f) => f.name === "Versicherung" && f.parent_id === tripDir!.id,
  )!;
  const police = files.find(
    (f) => f.name === "police.pdf" && f.parent_id === versicherung.id,
  );
  expect(police).toBeTruthy();
  const ticket = files.find((f) => f.name === "bordkarte.pdf")!;

  const download = await page.request.get(`/api/kdrive/file/${police!.id}`);
  expect(download.status()).toBe(200);
  expect(download.headers()["content-type"]).toBe("application/pdf");
  expect((await download.body()).toString()).toContain("police");
  const docsUrl = page.url();

  // Kind: sieht das Ticket, aber keine Versicherung
  const childCtx = await browser.newContext();
  const child = await childCtx.newPage();
  await loginWithCode(child, TEST_CHILD.email);
  await child.goto(docsUrl);
  await expect(child.getByRole("link", { name: "Bordkarte" })).toBeVisible();
  await expect(
    child.getByRole("link", { name: "Reiseversicherung" }),
  ).toHaveCount(0);
  await expect(
    child.getByRole("form", { name: "Dokument hochladen" }),
  ).toHaveCount(0);
  expect(
    (await child.request.get(`/api/kdrive/file/${police!.id}`)).status(),
  ).toBe(404);
  expect(
    (await child.request.get(`/api/kdrive/file/${ticket.id}`)).status(),
  ).toBe(200);

  // Buchungsimport: Mail mit PDF hochladen → Vorschlag prüfen → Eintrag + Dokument
  await page.goto("/import");
  const importForm = page.getByRole("form", { name: "Buchung hochladen" });
  await importForm
    .getByLabel(/Mail \(\.eml\) oder PDF/)
    .setInputFiles(bookingMail("hotel.pdf"));
  await importForm
    .getByRole("button", { name: "Hochladen und erkennen" })
    .click();
  await expect(page).toHaveURL(/\/import\/[0-9a-f-]+$/);
  // Passende Reise ist vorgewählt; frühere Testläufe haben gleich datierte Reisen.
  await expect(page.getByLabel("Gehört zu")).toHaveValue(/.+/);
  const tripOption = await page
    .getByRole("option", { name: new RegExp(title) })
    .getAttribute("value");
  await page.getByLabel("Gehört zu").selectOption(tripOption!);
  await expect(page.getByText("Hotelbuchung in Rom.")).toBeVisible();
  await page.getByRole("button", { name: "Prüfen und übernehmen" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Titel")).toHaveValue("Hotel Fontana");
  await expect(dialog.getByLabel("Nächte")).toHaveValue("2");
  await expect(dialog.getByLabel("Buchungsnummer")).toHaveValue("HF-4711");
  await dialog.getByRole("button", { name: "Übernehmen" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("übernommen")).toBeVisible();

  files = await fakeFiles();
  const unterkunft = files.find(
    (f) => f.name === "Unterkunft" && f.parent_id === tripDir!.id,
  )!;
  expect(
    files.find((f) => f.name === "hotel.pdf" && f.parent_id === unterkunft.id),
  ).toBeTruthy();
  await page.goto(docsUrl);
  await expect(page.getByRole("link", { name: "hotel.pdf" })).toBeVisible();
  await page.goto(docsUrl.replace(/dokumente.*$/, "plan"));
  await expect(page.getByText("Hotel Fontana").first()).toBeVisible();

  // Kind sieht den Import nicht
  expect((await child.goto("/import"))?.status()).toBe(404);

  await parentCtx.close();
  await childCtx.close();
});

/** Weitergeleitete Buchungsmail (.eml) mit PDF-Anhang. */
function bookingMail(filename: string) {
  const boundary = "b1";
  const pdfB64 = Buffer.from("%PDF-1.4\n% hotel\n").toString("base64");
  const eml = [
    `From: ${TEST_PARENT.email}`,
    "To: buchung@example.test",
    "Subject: WG: Ihre Buchung im Hotel Fontana",
    `Message-ID: <${Date.now()}@example.test>`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Buchung HF-4711, 10.-12.09.2027, Hotel Fontana, Rom.",
    `--${boundary}`,
    `Content-Type: application/pdf; name="${filename}"`,
    `Content-Disposition: attachment; filename="${filename}"`,
    "Content-Transfer-Encoding: base64",
    "",
    pdfB64,
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return {
    name: "buchung.eml",
    mimeType: "message/rfc822",
    buffer: Buffer.from(eml),
  };
}
