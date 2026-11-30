import { describe, expect, it } from "vitest";

import { passwordChangeSchema } from "./password";

describe("passwordChangeSchema", () => {
  it("nimmt ein langes, wiederholtes Passwort an", () => {
    const r = passwordChangeSchema.safeParse({
      password: "Ostsee-Urlaub-2027",
      confirm: "Ostsee-Urlaub-2027",
    });
    expect(r.success).toBe(true);
  });

  it("lehnt zu kurze Passwörter ab", () => {
    const r = passwordChangeSchema.safeParse({
      password: "kurz12345",
      confirm: "kurz12345",
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/mindestens 10 Zeichen/);
  });

  it("lehnt abweichende Wiederholung ab", () => {
    const r = passwordChangeSchema.safeParse({
      password: "Ostsee-Urlaub-2027",
      confirm: "Ostsee-Urlaub-2028",
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0]?.message).toMatch(/stimmen nicht überein/);
  });

  it("lehnt Passwörter über 72 Zeichen ab", () => {
    const long = "a".repeat(73);
    expect(
      passwordChangeSchema.safeParse({ password: long, confirm: long }).success,
    ).toBe(false);
  });
});
