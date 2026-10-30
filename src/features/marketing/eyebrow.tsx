import { cn } from "@/lib/utils";

/** Numbered section label: "01 — How it works". */
export function Eyebrow({
  n,
  children,
  className,
}: {
  n: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "flex items-center gap-3 text-sm font-bold tracking-wide text-ink-muted uppercase",
        className,
      )}
    >
      <span className="tabular-nums">{n}</span>
      <span aria-hidden className="h-px w-8 bg-current opacity-60" />
      {children}
    </p>
  );
}
