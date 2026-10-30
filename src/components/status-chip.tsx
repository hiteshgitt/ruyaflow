import { Circle, CircleAlert, CircleCheck, CircleDashed, CircleDot, OctagonX } from "lucide-react";
import type { Tone } from "@/lib/display";
import { cn } from "@/lib/utils";

const TONE: Record<Tone, { className: string; Icon: typeof Circle }> = {
  positive: { className: "bg-status-positive-soft text-status-positive", Icon: CircleCheck },
  progress: { className: "bg-status-progress-soft text-status-progress", Icon: CircleDot },
  attention: { className: "bg-status-attention-soft text-status-attention", Icon: CircleAlert },
  negative: { className: "bg-status-negative-soft text-status-negative", Icon: OctagonX },
  neutral: { className: "bg-status-neutral-soft text-status-neutral", Icon: Circle },
  // "We don't know" must never look like "fine": dashed outline, no fill.
  unknown: {
    className: "border border-dashed border-status-unknown-line bg-transparent text-status-unknown",
    Icon: CircleDashed,
  },
};

/** Every status renders as icon + text; color is never the only signal. */
export function StatusChip({
  tone,
  label,
  className,
}: {
  tone: Tone;
  label: string;
  className?: string;
}) {
  const { className: toneClass, Icon } = TONE[tone];
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-semibold whitespace-nowrap",
        toneClass,
        className,
      )}
    >
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {label}
    </span>
  );
}
