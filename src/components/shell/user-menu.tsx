import Link from "next/link";
import { LogOut } from "lucide-react";

import { Button } from "@/components/ui/button";
import { getMe } from "@/lib/auth";
import { signOut } from "@/server/actions/auth";

export async function UserMenu() {
  const me = await getMe();
  return (
    <form action={signOut} className="flex items-center gap-2">
      <Link
        href="/konto"
        className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        title="Konto und Passwort"
      >
        {me.displayName}
      </Link>
      <Button
        type="submit"
        variant="ghost"
        size="icon"
        aria-label="Abmelden"
        title="Abmelden"
      >
        <LogOut />
      </Button>
    </form>
  );
}
