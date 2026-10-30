import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { cn } from "@/lib/utils";

/** Black pill CTA with the circular arrow, as in the inspiration. */
export function CtaLink({
  href,
  children,
  className,
  size = "md",
}: {
  href: string;
  children: React.ReactNode;
  className?: string;
  size?: "md" | "lg";
}) {
  return (
    <Link
      href={href}
      className={cn(
        "group inline-flex items-center gap-3 rounded-full bg-ink font-semibold text-ink-inverse transition-colors hover:bg-ink/90",
        size === "lg" ? "py-2 pr-2 pl-6 text-base" : "py-1.5 pr-1.5 pl-4 text-sm",
        className,
      )}
    >
      {children}
      <span
        aria-hidden
        className={cn(
          "grid place-items-center rounded-full bg-ink-inverse text-ink transition-transform duration-200 group-hover:-rotate-12",
          size === "lg" ? "size-9" : "size-7",
        )}
      >
        <ArrowRight className="size-4" />
      </span>
    </Link>
  );
}
