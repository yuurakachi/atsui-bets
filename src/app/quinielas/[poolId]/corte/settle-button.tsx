"use client";

import { useTransition } from "react";
import { markPeriodSettled } from "./actions";

export function SettleButton({
  poolId,
  periodId,
  meeting,
  meetingLabel,
  warning,
}: {
  poolId: string;
  periodId: string;
  /** YYYY-MM-DD */
  meeting: string;
  meetingLabel: string;
  /** Shown in the confirmation, e.g. when closing before the meeting date. */
  warning: string | null;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        const message = [
          `Reunión del ${meetingLabel}.`,
          warning,
          "¿Ya se cobró y se pagó todo? Esto cierra el corte.",
        ]
          .filter(Boolean)
          .join("\n\n");
        if (!confirm(message)) return;
        startTransition(() => markPeriodSettled(poolId, periodId, meeting));
      }}
      className="w-full rounded-xl bg-accent px-4 py-3 font-semibold text-accent-foreground transition disabled:opacity-60"
    >
      {pending ? "Cerrando…" : "Marcar corte como liquidado"}
    </button>
  );
}
