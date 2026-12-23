import { expect, test, type Page } from "@playwright/test";

import { loginWithCode, TEST_CHILD, TEST_PARENT } from "./support";

async function createTrip(page: Page, title: string) {
  await page.goto("/reisen/neu");
  const form = page.getByRole("form", { name: "Neue Reise" });
  await form.getByLabel("Titel").fill(title);
  await form.getByLabel("Von").fill("2027-07-30");
  await form.getByLabel("Bis").fill("2027-08-01");
  await form.getByLabel("Reiseart").selectOption("flight");
  await form.getByRole("button", { name: "Reise anlegen" }).click();
  await expect(page).toHaveURL(/\/reisen\/[0-9a-f-]{36}\/plan$/);
}

async function addItem(
  page: Page,
  day: string,
  fill: (dialog: ReturnType<Page["getByRole"]>) => Promise<void>,
) {
  await page
    .getByRole("listitem", { name: day })
    .getByRole("button", { name: "Eintrag" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Neuer Eintrag" });
  await fill(dialog);
  await dialog.getByRole("button", { name: "Eintragen" }).click();
  await expect(dialog).toBeHidden();
}

const day = (name: string, page: Page) => page.getByRole("listitem", { name });

test("Flug FRA→JFK zeigt beide Ortszeiten, Idee wandert auf einen Tag", async ({
  page,
}) => {
  const title = `New York ${Date.now().toString().slice(-6)}`;
  await loginWithCode(page, TEST_PARENT.email);
  await createTrip(page, title);

  await addItem(page, "Fr., 30.07.", async (d) => {
    await d.getByLabel("Art").selectOption("flight");
    await d.getByLabel("Titel").fill("Hinflug");
    await d.getByLabel("Von (Flughafen)").fill("FRA");
    await d.getByLabel("Nach (Flughafen)").fill("JFK");
    await d.getByLabel("Abfahrt/Abflug").fill("10:05");
    await d.getByLabel("Ankunft", { exact: true }).fill("12:55");
    await d
      .getByLabel("Online-Check-in ab (Ortszeit Abflug)")
      .fill("2027-07-29T10:05");
  });
  await expect(
    day("Fr., 30.07.", page).getByText(/Check-in ab Do\., 29\.07\., 10:05/),
  ).toBeVisible();
  await expect(
    day("Fr., 30.07.", page).getByText("FRA 10:05 → JFK 12:55 (Ortszeit)"),
  ).toBeVisible();

  // Hotel über 2 Nächte erscheint als Band an den Folgetagen
  await addItem(page, "Fr., 30.07.", async (d) => {
    await d.getByLabel("Art").selectOption("lodging");
    await d.getByLabel("Titel").fill("Hotel Midtown");
    await d.getByLabel("Nächte").fill("2");
    await d.getByLabel("Check-out").fill("11:00");
  });
  await expect(
    day("Sa., 31.07.", page).getByText("Nacht 2 von 2"),
  ).toBeVisible();
  await expect(
    day("So., 01.08.", page).getByText("Check-out 11:00"),
  ).toBeVisible();

  // Idee anlegen und per Menü verschieben
  await page.getByRole("button", { name: "Idee" }).click();
  const dialog = page.getByRole("dialog", { name: "Neuer Eintrag" });
  await dialog.getByLabel("Titel").fill("Central Park");
  await dialog.getByRole("button", { name: "Eintragen" }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: "Aktionen für Central Park" }).click();
  await page.getByRole("menuitem", { name: "Sa., 31.07." }).click();
  await expect(
    day("Sa., 31.07.", page).getByRole("button", {
      name: "Central Park bearbeiten",
    }),
  ).toBeVisible();

  // Flug auf einen anderen Tag kopieren: gleiche Ortszeiten, Check-in wandert mit
  await page.getByRole("button", { name: "Aktionen für Hinflug" }).click();
  await page.getByRole("menuitem", { name: "Kopieren …" }).click();
  const copy = page.getByRole("dialog", { name: "Eintrag kopieren" });
  await copy.getByLabel("Tag").selectOption("2027-08-01");
  await copy.getByRole("button", { name: "Kopieren" }).click();
  await expect(copy).toBeHidden();
  await expect(
    day("So., 01.08.", page).getByText("FRA 10:05 → JFK 12:55 (Ortszeit)"),
  ).toBeVisible();
  await expect(
    day("So., 01.08.", page).getByText(/Check-in ab Sa\., 31\.07\., 10:05/),
  ).toBeVisible();
  await expect(
    day("Fr., 30.07.", page).getByText("FRA 10:05 → JFK 12:55 (Ortszeit)"),
  ).toBeVisible();

  // Verschieben nimmt die Zeiten mit: Check-in steht danach einen Tag vor dem neuen Flugtag
  await day("So., 01.08.", page)
    .getByRole("button", { name: "Aktionen für Hinflug" })
    .click();
  await page.getByRole("menuitem", { name: "Sa., 31.07." }).click();
  await expect(
    day("Sa., 31.07.", page).getByText(/Check-in ab Fr\., 30\.07\., 10:05/),
  ).toBeVisible();
  await page.reload();
  await expect(
    day("Sa., 31.07.", page).getByText(/Check-in ab Fr\., 30\.07\., 10:05/),
  ).toBeVisible();

  // Nach dem Neuladen bleibt alles an seinem Platz
  await page.reload();
  await expect(
    day("Sa., 31.07.", page).getByRole("button", {
      name: "Central Park bearbeiten",
    }),
  ).toBeVisible();
  await expect(
    day("So., 01.08.", page).getByText("Noch nichts geplant"),
  ).toHaveCount(0);
});

test("Verschieben in Browser A erscheint in Browser B ohne Reload", async ({
  browser,
}) => {
  const a = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const b = await browser.newContext({
    viewport: { width: 1280, height: 900 },
  });
  const pageA = await a.newPage();
  const pageB = await b.newPage();
  const title = `Camp ${Date.now().toString().slice(-6)}`;

  await loginWithCode(pageA, TEST_PARENT.email);
  await createTrip(pageA, title);
  await addItem(pageA, "Fr., 30.07.", async (d) => {
    await d.getByLabel("Titel").fill("Training");
  });
  const planUrl = pageA.url();

  await loginWithCode(pageB, TEST_CHILD.email);
  await pageB.goto(planUrl);
  await expect(day("Fr., 30.07.", pageB).getByText("Training")).toBeVisible();
  // Kinder sehen den Plan, können aber nichts ändern
  await expect(pageB.getByRole("button", { name: "Eintrag" })).toHaveCount(0);
  // Realtime-Kanal ist verbunden, bevor A verschiebt
  await pageB.waitForTimeout(1500);

  // Ziehen per Maus in Browser A
  const handle = pageA.getByRole("button", { name: "Training ziehen" });
  const target = day("So., 01.08.", pageA).locator("ul[data-container]");
  const from = (await handle.boundingBox())!;
  const to = (await target.boundingBox())!;
  await pageA.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await pageA.mouse.down();
  await pageA.mouse.move(from.x + 20, from.y + 20, { steps: 5 });
  await pageA.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
    steps: 15,
  });
  await pageA.mouse.up();
  await expect(day("So., 01.08.", pageA).getByText("Training")).toBeVisible();

  await expect(day("So., 01.08.", pageB).getByText("Training")).toBeVisible({
    timeout: 2000,
  });
  await expect(day("Fr., 30.07.", pageB).getByText("Training")).toHaveCount(0);

  await a.close();
  await b.close();
});

test("Kind kann keine Reise anlegen", async ({ page }) => {
  await loginWithCode(page, TEST_CHILD.email);
  const res = await page.goto("/reisen/neu");
  expect(res?.status()).toBe(404);
});

test("Reisebild: Stadtfoto zum Reiseziel, eigenes Bild, Kind sieht nur das Bild", async ({
  browser,
}) => {
  const parentCtx = await browser.newContext();
  const page = await parentCtx.newPage();
  const title = `Städtetrip ${Date.now().toString().slice(-6)}`;
  await loginWithCode(page, TEST_PARENT.email);

  // kDrive (Fake) für den eigenen Upload
  await page.goto("/einstellungen/kdrive");
  const kdrive = page.getByRole("form", { name: "kDrive" });
  await kdrive
    .getByLabel("kDrive-ID (Zahl aus der kDrive-Adresse)")
    .fill("4242");
  await kdrive.getByLabel("ID des Ordners „Reisen“").fill("100");
  await kdrive.getByRole("button", { name: "Speichern" }).click();
  await expect(kdrive.getByRole("status")).toBeVisible();

  await page.goto("/reisen/neu");
  const form = page.getByRole("form", { name: "Neue Reise" });
  await form.getByLabel("Titel").fill(title);
  await form.getByLabel("Reiseziel").fill("Kopenhagen");
  await form.getByLabel("Von").fill("2027-05-01");
  await form.getByLabel("Bis").fill("2027-05-04");
  await form.getByRole("button", { name: "Reise anlegen" }).click();
  await expect(page).toHaveURL(/\/reisen\/[0-9a-f-]{36}\/plan$/);
  const tripUrl = page.url().replace(/\/plan$/, "");

  // Kopfbild mit Bildnachweis (Wikidata-Foto statt Wappen)
  const credit = page.getByRole("link", {
    name: "Foto: Jane Doe · CC BY-SA 4.0 · Wikimedia Commons",
  });
  await expect(credit).toBeVisible();
  const cover = page.locator(`img[src^="/api/trip-cover/"]`).first();
  await expect
    .poll(() => cover.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBe(2);

  // Vorschaubild in der Reiseliste
  await page.goto("/reisen");
  await expect(
    page
      .getByRole("link", { name: new RegExp(title) })
      .locator(`img[src^="/api/trip-cover/"]`),
  ).toHaveCount(1);

  // Eigenes Bild hochladen → ersetzt das Stadtfoto, ohne Bildnachweis
  await page.goto(tripUrl);
  await page.waitForLoadState("networkidle"); // Upload-Knopf erst nach dem Hydrieren aktiv
  await page.getByLabel("Eigenes Reisebild wählen").setInputFiles({
    name: "urlaub.png",
    mimeType: "image/png",
    buffer: await (
      await fetch("http://127.0.0.1:3199/upload/nyhavn.png")
    )
      .arrayBuffer()
      .then(Buffer.from),
  });
  await expect(page.getByText("Eigenes Bild", { exact: true })).toBeVisible();
  await expect(credit).toHaveCount(0);
  const files = (await (await fetch("http://127.0.0.1:3199/__files")).json())
    .data as { name: string }[];
  expect(files.some((f) => f.name === "Reisebild.jpg")).toBe(true);

  // Kind sieht das Bild, kann es aber nicht ändern
  const childCtx = await browser.newContext();
  const child = await childCtx.newPage();
  await loginWithCode(child, TEST_CHILD.email);
  await child.goto(tripUrl);
  await expect
    .poll(() =>
      child
        .locator(`img[src^="/api/trip-cover/"]`)
        .first()
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(2);
  await expect(child.getByLabel("Eigenes Reisebild wählen")).toHaveCount(0);

  // Kein Bild → Kopf ohne Foto
  await page
    .getByRole("form", { name: "Reisebild entfernen" })
    .getByRole("button", { name: "Kein Bild" })
    .click();
  await expect(page.locator(`img[src^="/api/trip-cover/"]`)).toHaveCount(0);

  await parentCtx.close();
  await childCtx.close();
});

test("Reise ohne Termin erscheint im Jahresplaner", async ({ page }) => {
  const title = `Sommerreise ${Date.now().toString().slice(-6)}`;
  await loginWithCode(page, TEST_PARENT.email);
  await createTrip(page, title);

  await page.goto("/jahr?jahr=2027&ansicht=jahr");
  const grid = page.getByLabel("Jahresraster");
  await expect(grid.getByRole("link", { name: title }).first()).toBeVisible();
  await page.getByRole("heading", { name: "Reisen ohne Termin" }).waitFor();
  await page
    .getByRole("link", { name: new RegExp(title) })
    .last()
    .click();
  await expect(page).toHaveURL(/\/reisen\/[0-9a-f-]{36}/);

  // Termin nachträglich aus der Reise anlegen
  const form = page.getByRole("form", { name: "Termin aus Reise anlegen" });
  await form.getByLabel("Art des Termins").selectOption("vacation");
  await form.getByRole("button", { name: "Termin anlegen" }).click();
  // Die Karte zeigt danach den verknüpften Termin statt des Formulars.
  await page.getByRole("link", { name: title, exact: true }).click();
  await expect(page).toHaveURL(/\/jahr\/termin\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await expect(page.getByText(/Verknüpft mit/)).toBeVisible();
});

test("Reise verschieben nimmt den Tagesplan mit, Ideen stehen nicht im Kalender", async ({
  page,
}) => {
  const title = `Umzug ${Date.now().toString().slice(-6)}`;
  await loginWithCode(page, TEST_PARENT.email);
  await createTrip(page, title);
  const tripUrl = page.url().replace(/\/plan$/, "");
  const activity = `Museum ${title}`;
  await addItem(page, "Sa., 31.07.", async (d) => {
    await d.getByLabel("Titel").fill(activity);
    await d.getByLabel("Beginn").fill("10:00");
  });
  await page.goto("/einstellungen");
  const feed = new URL(
    await page.getByLabel("Abo-Link", { exact: true }).inputValue(),
  ).pathname;
  const calendar = async () => (await page.request.get(feed)).text();

  // Gleich lang, eine Woche später: Häkchen ist vorausgewählt
  await page.goto(tripUrl);
  const edit = page.getByRole("form", { name: "Reise bearbeiten" });
  await expect(edit.getByLabel("Tagesplan mitverschieben")).toHaveCount(0);
  await edit.getByLabel("Von").fill("2027-08-06");
  await edit.getByLabel("Bis").fill("2027-08-08");
  await expect(edit.getByLabel("Tagesplan mitverschieben")).toBeChecked();
  await edit.getByRole("button", { name: "Speichern" }).click();
  await expect(edit.getByText("Gespeichert.")).toBeVisible();
  await page.goto(`${tripUrl}/plan`);
  await expect(day("Sa., 07.08.", page).getByText(activity)).toBeVisible();
  let ics = await calendar();
  expect(ics).toContain(`SUMMARY:${activity}`);
  expect(ics).toContain("DTSTART:20270807T080000Z");

  // Ohne Häkchen: Eintrag landet in der Ideen-Ablage und verschwindet aus dem Kalender
  await page.goto(tripUrl);
  await edit.getByLabel("Von").fill("2027-08-20");
  await edit.getByLabel("Bis").fill("2027-08-22");
  await edit.getByLabel("Tagesplan mitverschieben").uncheck();
  await edit.getByRole("button", { name: "Speichern" }).click();
  await expect(edit.getByText("Gespeichert.")).toBeVisible();
  ics = await calendar();
  expect(ics).toContain(`SUMMARY:Reise: ${title}`);
  expect(ics).not.toContain(`SUMMARY:${activity}`);
});

test("Status oben ändern, Speichern bleibt auf dem Handy erreichbar", async ({
  page,
}) => {
  const title = `Statusreise ${Date.now().toString().slice(-6)}`;
  await loginWithCode(page, TEST_PARENT.email);
  await createTrip(page, title);
  await page.goto(page.url().replace(/\/plan$/, ""));

  const status = page.getByRole("form", { name: "Status ändern" });
  await status.getByLabel("Status").selectOption("booked");
  await status.getByRole("button", { name: "Status speichern" }).click();
  await expect(status.getByText("Status gespeichert.")).toBeVisible();
  await expect(page.getByText(/· gebucht$/)).toBeVisible();

  // Mitten im langen Formular ist „Speichern“ schon sichtbar (klebt unten).
  const edit = page.getByRole("form", { name: "Reise bearbeiten" });
  await edit.getByLabel("Titel").scrollIntoViewIfNeeded();
  await expect(
    edit.getByRole("button", { name: "Speichern" }),
  ).toBeInViewport();
  await edit.getByRole("button", { name: "Speichern" }).click();
  await expect(edit.getByText("Gespeichert.")).toBeVisible();
  // Bearbeiten ohne Statusfeld lässt den Status unverändert.
  await expect(page.getByText(/· gebucht$/)).toBeVisible();
});
