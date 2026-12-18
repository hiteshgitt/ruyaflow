import Link from "next/link";
import { Suspense } from "react";
import { Logo } from "@/components/logo";
import { Skeleton } from "@/components/ui/skeleton";
import { NotificationBell } from "@/features/notifications/notification-bell";
import { NavLinks } from "@/features/shell/nav-links";
import { RunningTaskChip } from "@/features/shell/running-task-chip";
import { UserMenu } from "@/features/shell/user-menu";
import { humanize } from "@/lib/display";
import { getCtx } from "@/server/auth/session";
import { listMyNotifications } from "@/server/services/notifications";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex min-h-screen flex-1 flex-col">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-ink-inverse"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-border/70 bg-canvas/80 backdrop-blur-md backdrop-saturate-150 print:hidden">
        <div className="flex h-14 items-center gap-4 px-4 sm:gap-6 sm:px-6">
          <Link href="/projects" aria-label="RuyaFlow projects" className="group">
            <Logo
              className="text-base"
              markClassName="transition-transform group-hover:-rotate-6"
              wordmarkClassName="hidden sm:inline"
            />
          </Link>
          <Suspense fallback={<Skeleton className="h-9 w-56 rounded-full" />}>
            <RoleNav />
          </Suspense>
          <div className="ml-auto flex items-center gap-2">
            <RunningTaskChip />
            <Suspense fallback={<Skeleton className="size-9 rounded-full" />}>
              <Notifications />
            </Suspense>
            <Suspense fallback={<Skeleton className="h-8 w-40 rounded-full" />}>
              <Account />
            </Suspense>
          </div>
        </div>
      </header>
      <main id="main" className="flex flex-1 flex-col">
        {children}
      </main>
    </div>
  );
}

async function RoleNav() {
  const { ctx } = await getCtx();
  return <NavLinks client={ctx.role === "client_reviewer"} />;
}

async function Account() {
  const { user, org, ctx } = await getCtx();
  return <UserMenu user={user} orgName={org.name} roleLabel={humanize(ctx.role)} />;
}

async function Notifications() {
  const { ctx } = await getCtx();
  return <NotificationBell initial={await listMyNotifications(ctx)} />;
}
