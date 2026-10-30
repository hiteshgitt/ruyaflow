import { cn } from "@/lib/utils";

/** Expressive only (login, projects hero, empty states): hand-drawn underline under one word. */
export function Scribble({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className="relative whitespace-nowrap">
      {children}
      <svg
        aria-hidden
        viewBox="0 0 200 12"
        preserveAspectRatio="none"
        className={cn("absolute -bottom-2 left-0 h-3 w-full text-brand-orange", className)}
      >
        <path
          d="M2 9C40 3 90 2 198 7"
          fill="none"
          stroke="currentColor"
          strokeWidth="4"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}
