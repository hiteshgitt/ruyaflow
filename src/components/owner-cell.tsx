import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { initials } from "@/lib/display";
import { cn } from "@/lib/utils";

type Owner = { id: string; name: string; image: string | null } | null;

/** Unassigned is a problem state, so it stays visible (dashed circle + label). */
export function OwnerCell({ owner, size = "sm" }: { owner: Owner; size?: "sm" | "lg" }) {
  const dim = size === "sm" ? "size-6 text-[10px]" : "size-10 text-sm";
  if (!owner) {
    return (
      <span className="inline-flex items-center gap-2 text-ink-muted">
        <span
          aria-hidden
          className={cn("rounded-full border-2 border-dashed border-status-unknown-line", dim)}
        />
        Unassigned
      </span>
    );
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Avatar className={dim}>
        {owner.image ? <AvatarImage src={owner.image} alt="" /> : null}
        <AvatarFallback className="bg-surface-muted font-semibold text-ink">
          {initials(owner.name)}
        </AvatarFallback>
      </Avatar>
      <span className="truncate">{owner.name}</span>
    </span>
  );
}
