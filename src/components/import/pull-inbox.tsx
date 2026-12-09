"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { FormState } from "@/lib/form-state";
import { pullInbox } from "@/server/actions/import";

// Ruft das Import-Postfach beim Öffnen der Seite ab und auf Knopfdruck.
export function PullInbox({ auto }: { auto: boolean }) {
  const router = useRouter();
  const [state, setState] = useState<FormState>(null);
  const [pending, startTransition] = useTransition();
  const started = useRef(false);

  function pull() {
    startTransition(async () => {
      const result = await pullInbox();
      setState(result);
      router.refresh();
    });
  }

  useEffect(() => {
    if (auto && !started.current) {
      started.current = true;
      pull();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={pull} disabled={pending}>
        <RefreshCw aria-hidden className={pending ? "animate-spin" : ""} />
        {pending ? "Postfach wird abgerufen …" : "Postfach abrufen"}
      </Button>
      {state?.message && !pending && (
        <p
          role={state.ok ? "status" : "alert"}
          className={
            state.ok
              ? "text-sm text-muted-foreground"
              : "text-sm text-destructive"
          }
        >
          {state.message}
        </p>
      )}
    </div>
  );
}
