"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense } from "react";
import { cn } from "@/lib/utils";

type NavLink = { href: string; label: string };

const TEAM_LINKS: NavLink[] = [
  { href: "/projects", label: "Projects" },
  { href: "/team", label: "Team" },
  { href: "/reports", label: "Reports" },
];
/** Client reviewers: their review inbox first; no team or reports pages. */
const CLIENT_LINKS: NavLink[] = [
  { href: "/review", label: "Reviews" },
  { href: "/projects", label: "Projects" },
];

// usePathname suspends under routes with an unknown dynamic param (e.g. /projects/[id]),
// so the links prerender without an active state and highlight once the path resolves.
export function NavLinks({ client = false }: { client?: boolean }) {
  const links = client ? CLIENT_LINKS : TEAM_LINKS;
  return (
    <Suspense fallback={<NavList links={links} pathname={null} />}>
      <ActiveNavList links={links} />
    </Suspense>
  );
}

function ActiveNavList({ links }: { links: NavLink[] }) {
  return <NavList links={links} pathname={usePathname()} />;
}

function NavList({ links, pathname }: { links: NavLink[]; pathname: string | null }) {
  return (
    <nav
      aria-label="Workspace"
      className="flex gap-1 rounded-full border bg-surface/70 p-1 text-sm font-semibold"
    >
      {links.map((l) => {
        const active =
          pathname !== null && (pathname === l.href || pathname.startsWith(`${l.href}/`));
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-full px-3.5 py-1 transition-colors",
              active
                ? "bg-ink text-ink-inverse"
                : "text-ink-muted hover:bg-surface-muted hover:text-ink",
            )}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}
