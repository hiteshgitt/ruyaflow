import type { ReactNode } from "react";

export function FormAlert({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-lg bg-status-negative-soft px-3 py-2 text-sm font-semibold text-status-negative"
    >
      {children}
    </p>
  );
}
