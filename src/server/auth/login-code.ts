import "server-only";

import { createClient as createPlainClient } from "@supabase/supabase-js";

import { supabaseAnonKey, supabaseUrl } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/service";

// Selbstregistrierung ist in Supabase abgeschaltet („Allow new users to sign up“ aus).
// Logins für Personen des Haushalts legt deshalb nur der Server an (Service-Role),
// und nur für Adressen, die vorher gegen `person.email` geprüft wurden.
async function ensureAuthUser(email: string): Promise<boolean> {
  const service = createServiceClient();
  const { error } = await service.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  return !error || error.code === "email_exists";
}

export type SendLoginCodeResult = "sent" | "too_soon" | "failed";

// Schickt Link + 6-stelligen Code an eine bereits geprüfte Familienadresse.
// Supabase lässt pro Adresse nur etwa eine Mail pro Minute zu („too_soon“).
export async function sendLoginCode(
  email: string,
): Promise<SendLoginCodeResult> {
  if (!(await ensureAuthUser(email))) return "failed";
  const mailer = createPlainClient(supabaseUrl(), supabaseAnonKey(), {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      flowType: "implicit",
    },
  });
  const { error } = await mailer.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false },
  });
  if (!error) return "sent";
  return error.status === 429 ? "too_soon" : "failed";
}
