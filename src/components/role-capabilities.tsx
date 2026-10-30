import { Check } from "lucide-react";
import { roleOption } from "@/lib/roles";

/** Plain-language list of what a role can do, shown wherever someone picks or receives a role. */
export function RoleCapabilities({
  role,
  heading,
}: {
  role: string | null | undefined;
  heading?: string;
}) {
  const r = roleOption(role);
  if (!r) return null;
  return (
    <div className="rounded-xl bg-surface-muted/60 px-4 py-3 text-[13px]">
      <p className="font-semibold">
        {heading ?? `${/^[AEIOU]/.test(r.label) ? "An" : "A"} ${r.label} can:`}
      </p>
      <ul className="mt-1.5 flex flex-col gap-1">
        {r.can.map((c) => (
          <li key={c} className="flex gap-2">
            <Check aria-hidden className="mt-0.5 size-3.5 shrink-0 text-status-positive" />
            {c}
          </li>
        ))}
      </ul>
    </div>
  );
}
