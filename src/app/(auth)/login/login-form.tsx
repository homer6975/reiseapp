"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { login, type LoginState } from "@/server/actions/auth";

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {
    step: "password",
  });

  if (state.step === "code") {
    return (
      <form action={action} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Wenn <strong>{state.email}</strong> zu unserer Familie gehört, ist
          jetzt eine Mail unterwegs. Tippe auf den Link darin oder gib hier den
          Code ein. Ein neues Passwort legst du danach unter „Konto“ fest.
        </p>
        <div className="space-y-2">
          <Label htmlFor="code">Code aus der Mail</Label>
          <Input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            required
            autoFocus
          />
        </div>
        {state.error && (
          <p role="alert" className="text-sm text-destructive">
            {state.error}
          </p>
        )}
        <Button
          type="submit"
          name="intent"
          value="code"
          className="w-full"
          disabled={pending}
        >
          Anmelden
        </Button>
        <Button
          type="submit"
          name="intent"
          value="restart"
          variant="link"
          className="w-full"
          formNoValidate
        >
          Zurück zur Anmeldung mit Passwort
        </Button>
      </form>
    );
  }

  return (
    <form action={action} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="email">E-Mail-Adresse</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          defaultValue={state.email}
          key={state.email ?? ""}
          required
          autoFocus={!state.email}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="password">Passwort</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          autoFocus={!!state.email}
        />
      </div>
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      )}
      <Button
        type="submit"
        name="intent"
        value="password"
        className="w-full"
        disabled={pending}
      >
        Anmelden
      </Button>
      <div className="space-y-1 border-t pt-4 text-center">
        <p className="text-sm text-muted-foreground">
          Noch kein Passwort oder vergessen?
        </p>
        <Button
          type="submit"
          name="intent"
          value="send-code"
          variant="outline"
          className="w-full"
          disabled={pending}
        >
          Code per Mail schicken
        </Button>
      </div>
    </form>
  );
}
