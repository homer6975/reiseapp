import { expect, test } from "@playwright/test";

import {
  deleteMails,
  HOUSEHOLD_ID,
  serviceDb,
  extractLink,
  loginWithCode,
  loginWithPassword,
  TEST_CHILD,
  TEST_PARENT,
  TEST_PASSWORD_USER,
  waitForMail,
} from "./support";

test("ohne Anmeldung landet man beim Login", async ({ page }) => {
  await page.goto("/reisen");
  await expect(page).toHaveURL(/\/login$/);
});

test("unbekannte Adresse bekommt keine Mail", async ({ page }) => {
  const stranger = "fremd@example.test";
  await deleteMails(stranger);
  await page.goto("/login");
  await page.getByLabel("E-Mail-Adresse").fill(stranger);
  await page.getByRole("button", { name: "Code per Mail schicken" }).click();
  await expect(page.getByLabel("Code aus der Mail")).toBeVisible();
  await page.waitForTimeout(1000);
  const res = await fetch(
    `http://127.0.0.1:54324/api/v1/search?query=${encodeURIComponent(`to:"${stranger}"`)}`,
  );
  expect(((await res.json()) as { messages: unknown[] }).messages).toHaveLength(
    0,
  );
});

test("Elternteil meldet sich per Code an und sieht Einstellungen", async ({
  page,
}) => {
  await loginWithCode(page, TEST_PARENT.email);
  await expect(
    page.getByRole("heading", { name: `Hallo ${TEST_PARENT.name}!` }),
  ).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Hauptnavigation" });
  await nav.getByRole("link", { name: "Einstellungen" }).click();
  await expect(
    page.getByRole("heading", { name: "Einstellungen" }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test("Kind meldet sich per Link an, Einstellungen sind 404", async ({
  page,
}) => {
  await deleteMails(TEST_CHILD.email);
  await page.goto("/login");
  await page.getByLabel("E-Mail-Adresse").fill(TEST_CHILD.email);
  await page.getByRole("button", { name: "Code per Mail schicken" }).click();
  await expect(page.getByLabel("Code aus der Mail")).toBeVisible();
  const link = new URL(extractLink(await waitForMail(TEST_CHILD.email)));
  await page.goto(link.pathname + link.search);
  await expect(
    page.getByRole("heading", { name: `Hallo ${TEST_CHILD.name}!` }),
  ).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Hauptnavigation" });
  await expect(nav.getByRole("link", { name: "Reisen" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Einstellungen" })).toHaveCount(0);

  const res = await page.goto("/einstellungen");
  expect(res?.status()).toBe(404);
  const res2 = await page.goto("/einstellungen/personen");
  expect(res2?.status()).toBe(404);
});

test("Passwort festlegen und damit anmelden, falsches Passwort scheitert", async ({
  page,
}) => {
  const db = serviceDb();
  await db.from("person").delete().eq("email", TEST_PASSWORD_USER.email);
  const { error } = await db.from("person").insert({
    household_id: HOUSEHOLD_ID,
    display_name: TEST_PASSWORD_USER.name,
    kind: "child",
    email: TEST_PASSWORD_USER.email,
  });
  if (error) throw error;

  try {
    const password = `Ostsee-${Date.now()}`;
    await loginWithCode(page, TEST_PASSWORD_USER.email);
    await page
      .getByRole("link", { name: TEST_PASSWORD_USER.name, exact: true })
      .click();
    await expect(page.getByRole("heading", { name: "Konto" })).toBeVisible();

    await page.getByLabel("Neues Passwort").fill("zu-kurz");
    await page.getByLabel("Passwort wiederholen").fill("zu-kurz");
    await page
      .getByLabel("Neues Passwort")
      .evaluate((el) => el.removeAttribute("minlength"));
    await page
      .getByLabel("Passwort wiederholen")
      .evaluate((el) => el.removeAttribute("minlength"));
    await page.getByRole("button", { name: "Passwort speichern" }).click();
    await expect(
      page.getByRole("alert").filter({ hasText: "mindestens 10 Zeichen" }),
    ).toBeVisible();

    await page.getByLabel("Neues Passwort").fill(password);
    await page.getByLabel("Passwort wiederholen").fill(password);
    await page.getByRole("button", { name: "Passwort speichern" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Passwort gespeichert" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Abmelden" }).click();
    await expect(
      page.getByRole("button", { name: "Code per Mail schicken" }),
    ).toBeVisible();

    await page.getByLabel("E-Mail-Adresse").fill(TEST_PASSWORD_USER.email);
    await page
      .getByLabel("Passwort", { exact: true })
      .fill("Falsches-Passwort-1");
    await page.getByRole("button", { name: "Anmelden", exact: true }).click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: "E-Mail oder Passwort stimmt nicht" }),
    ).toBeVisible();

    await loginWithPassword(page, TEST_PASSWORD_USER.email, password);
    await expect(
      page.getByRole("heading", { name: `Hallo ${TEST_PASSWORD_USER.name}!` }),
    ).toBeVisible();
  } finally {
    await db.from("person").delete().eq("email", TEST_PASSWORD_USER.email);
  }
});

test("Selbstregistrierung über die Supabase-API ist gesperrt", async () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  test.skip(!anonKey, "NEXT_PUBLIC_SUPABASE_ANON_KEY fehlt");
  const res = await fetch(`${url}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: anonKey!, "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "fremd-signup@example.test",
      password: "Fremdes-Passwort-123",
    }),
  });
  expect(res.ok).toBe(false);
});
