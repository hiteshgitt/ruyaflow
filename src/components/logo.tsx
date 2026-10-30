import { cn } from "@/lib/utils";

/*
 * RuyaFlow mark: work starts in progress (blue dot), flows through the stages and
 * resolves into a verified check (green). Colours come from tokens, so it inverts in dark mode.
 * Keep in sync with src/app/icon.svg (the favicon, which can't use tokens).
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={cn("size-8 shrink-0", className)}>
      <rect width="48" height="48" rx="14" className="fill-ink" />
      <circle cx="11" cy="31" r="3.8" className="fill-brand-blue" />
      <path
        d="M15.5 31c3.5 0 4.5-12 9.5-12s4.5 8 6.5 8"
        fill="none"
        strokeWidth="4.2"
        strokeLinecap="round"
        className="stroke-canvas"
      />
      <path
        d="M27.5 27l4.5 4.5 8-11.5"
        fill="none"
        strokeWidth="4.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-brand-green"
      />
    </svg>
  );
}

/** Mark + wordmark. Pass `wordmarkClassName` to hide the text responsively (e.g. "hidden sm:inline"). */
export function Logo({
  className,
  markClassName,
  wordmarkClassName,
}: {
  className?: string;
  markClassName?: string;
  wordmarkClassName?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 text-lg font-extrabold tracking-tight",
        className,
      )}
    >
      <LogoMark className={markClassName} />
      <span className={wordmarkClassName}>
        Ruya<span className="text-ink-muted">Flow</span>
      </span>
    </span>
  );
}
