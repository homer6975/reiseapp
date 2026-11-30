import type { Metadata } from "next";

import { ActionForm } from "@/components/forms/action-form";
import { Field } from "@/components/forms/field";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { getMe } from "@/lib/auth";
import { PASSWORD_MIN_LENGTH } from "@/lib/schemas/password";
import { createClient } from "@/lib/supabase/server";
import { changePassword } from "@/server/actions/auth";

export const metadata: Metadata = { title: "Konto" };

// Für alle Rollen: eigenes Passwort festlegen oder ändern.
export default async function AccountPage() {
  const me = await getMe();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <div className="mx-auto max-w-md space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">Konto</h1>
        <p className="text-muted-foreground">
          {me.displayName}
          {user?.email ? ` · ${user.email}` : ""}
        </p>
      </div>
      <Card className="space-y-3">
        <div className="space-y-1">
          <h2 className="font-semibold">Passwort</h2>
          <p className="text-sm text-muted-foreground">
            Mit Passwort meldest du dich ohne Mail an. Mindestens{" "}
            {PASSWORD_MIN_LENGTH} Zeichen, am besten ein Satz oder mehrere
            Wörter, die du sonst nirgends benutzt. Vergessen? Auf der
            Anmeldeseite einen Code per Mail anfordern und hier ein neues
            festlegen.
          </p>
        </div>
        <ActionForm
          action={changePassword}
          submitLabel="Passwort speichern"
          aria-label="Passwort ändern"
          resetOnSuccess
        >
          {/* Für Passwort-Manager: zu welchem Konto das Passwort gehört. */}
          <input
            type="email"
            name="username"
            autoComplete="username"
            defaultValue={user?.email ?? ""}
            hidden
            readOnly
          />
          <Field label="Neues Passwort" htmlFor="password">
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={72}
              required
            />
          </Field>
          <Field label="Passwort wiederholen" htmlFor="confirm">
            <Input
              id="confirm"
              name="confirm"
              type="password"
              autoComplete="new-password"
              minLength={PASSWORD_MIN_LENGTH}
              maxLength={72}
              required
            />
          </Field>
        </ActionForm>
      </Card>
    </div>
  );
}
