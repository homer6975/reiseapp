"use server";

import { redirect } from "next/navigation";
import { z } from "zod";

import { fail, ok, zodMessage, type FormState } from "@/lib/form-state";
import { passwordChangeSchema } from "@/lib/schemas/password";
import { createClient } from "@/lib/supabase/server";
import { isKnownEmail, linkPersonToUser } from "@/server/auth/link-person";
import { sendLoginCode } from "@/server/auth/login-code";

export type LoginState =
  | { step: "password"; email?: string; error?: string }
  | { step: "code"; email: string; error?: string };

const emailSchema = z.email().transform((v) => v.trim().toLowerCase());
const codeSchema = z.string().regex(/^\d{6}$/);

const WRONG_PASSWORD =
  "E-Mail oder Passwort stimmt nicht. Noch kein Passwort oder vergessen? Lass dir einen Code schicken.";

async function signInWithPassword(formData: FormData): Promise<LoginState> {
  const rawEmail = String(formData.get("email") ?? "");
  const parsed = emailSchema.safeParse(rawEmail);
  const password = String(formData.get("password") ?? "");
  if (!parsed.success) {
    return {
      step: "password",
      email: rawEmail,
      error: "Bitte eine gültige E-Mail-Adresse eingeben.",
    };
  }
  const email = parsed.data;
  if (!password) {
    return { step: "password", email, error: "Bitte das Passwort eingeben." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  if (error || !data.user) {
    const tooMany = error?.status === 429;
    return {
      step: "password",
      email,
      error: tooMany
        ? "Zu viele Versuche. Bitte ein paar Minuten warten oder einen Code per Mail anfordern."
        : WRONG_PASSWORD,
    };
  }

  if (!(await linkPersonToUser(data.user))) {
    await supabase.auth.signOut();
    redirect("/login?fehler=unbekannt");
  }
  redirect("/");
}

// Schickt Link + Code per Mail, aber nur an Adressen von Personen im Haushalt.
// Unbekannte Adressen bekommen dieselbe Antwort, damit niemand Adressen ausprobieren kann.
async function requestLoginCode(formData: FormData): Promise<LoginState> {
  const rawEmail = String(formData.get("email") ?? "");
  const parsed = emailSchema.safeParse(rawEmail);
  if (!parsed.success) {
    return {
      step: "password",
      email: rawEmail,
      error: "Bitte zuerst eine gültige E-Mail-Adresse eingeben.",
    };
  }
  const email = parsed.data;

  if (await isKnownEmail(email)) {
    const result = await sendLoginCode(email);
    if (result === "too_soon") {
      return {
        step: "password",
        email,
        error:
          "Gerade wurde schon ein Code verschickt. Bitte in die Mail schauen oder in einer Minute nochmal versuchen.",
      };
    }
    if (result === "failed") {
      return {
        step: "password",
        email,
        error:
          "Die Mail konnte gerade nicht verschickt werden. Bitte gleich nochmal versuchen.",
      };
    }
  }

  return { step: "code", email };
}

async function verifyLoginCode(
  prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = prev.step === "code" ? prev.email : "";
  const code = codeSchema.safeParse(String(formData.get("code") ?? "").trim());
  if (!email || !code.success) {
    return {
      step: "code",
      email,
      error: "Bitte den 6-stelligen Code aus der Mail eingeben.",
    };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.verifyOtp({
    email,
    token: code.data,
    type: "email",
  });
  if (error || !data.user) {
    return {
      step: "code",
      email,
      error: "Der Code stimmt nicht oder ist abgelaufen.",
    };
  }

  if (!(await linkPersonToUser(data.user))) {
    await supabase.auth.signOut();
    redirect("/login?fehler=unbekannt");
  }
  redirect("/");
}

// Ein Formular: E-Mail + Passwort (Hauptweg) oder Code per Mail (Ausweichweg).
export async function login(
  prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const intent = formData.get("intent");
  if (intent === "password") return signInWithPassword(formData);
  if (intent === "send-code") return requestLoginCode(formData);
  if (intent === "code") return verifyLoginCode(prev, formData);
  if (intent === "restart") {
    return { step: "password", email: prev.email };
  }
  return { step: "password" };
}

// Konto: eigenes Passwort festlegen oder ändern (alle Rollen).
export async function changePassword(
  _: FormState,
  formData: FormData,
): Promise<FormState> {
  const parsed = passwordChangeSchema.safeParse({
    password: formData.get("password"),
    confirm: formData.get("confirm"),
  });
  if (!parsed.success) return fail(zodMessage(parsed.error));

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });
  if (error) {
    switch (error.code) {
      case "same_password":
        return fail("Das ist schon dein aktuelles Passwort.");
      case "weak_password":
        return fail(
          "Das Passwort ist zu schwach. Bitte ein längeres oder weniger bekanntes wählen.",
        );
      case "reauthentication_needed":
        return fail(
          "Bitte melde dich einmal neu mit Code per Mail an und ändere das Passwort danach.",
        );
      default:
        return fail("Das Passwort konnte nicht gespeichert werden.");
    }
  }
  return ok("Passwort gespeichert. Ab jetzt kannst du dich damit anmelden.");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
