"use client";

import { usePathname, useRouter } from "next/navigation";
import { useTransition } from "react";

export interface MeetingOption {
  /** YYYY-MM-DD */
  key: string;
  label: string;
}

/** Picks the Saturday of the meeting; rounds finished after it move to the next period. */
export function MeetingPicker({ options, current, note }: { options: MeetingOption[]; current: string; note: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const [loading, startTransition] = useTransition();

  return (
    <label className="mt-4 block rounded-xl border border-border bg-surface px-4 py-3 text-sm">
      <span className="flex items-baseline justify-between gap-3 text-muted">
        Fecha de la reunión
        <span aria-live="polite" className="text-xs">
          {loading && "Cargando…"}
        </span>
      </span>
      <select
        value={current}
        onChange={(e) => {
          const key = e.target.value;
          startTransition(() => router.replace(`${pathname}?reunion=${key}`, { scroll: false }));
        }}
        aria-busy={loading}
        className={`mt-1 w-full rounded-lg border border-border bg-background px-2 py-2 text-base ${loading ? "opacity-60" : ""}`}
      >
        {options.map((o) => (
          <option key={o.key} value={o.key}>
            {o.label}
          </option>
        ))}
      </select>
      {note && <span className="mt-1.5 block text-xs text-muted">{note}</span>}
    </label>
  );
}
