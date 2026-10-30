import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { TeamView } from "@/features/team/team-view";
import { getCtx } from "@/server/auth/session";
import { isInternal } from "@/server/auth/permissions";
import { listTeam } from "@/server/services/team";

export const metadata: Metadata = { title: "Team · RuyaFlow" };

export default function TeamPage() {
  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
      <h1 className="text-xl font-extrabold tracking-tight">Team</h1>
      <p className="mt-1 text-sm text-ink-muted">
        Everyone in your organization and their role. Project access is set per project under
        Members.
      </p>
      <Suspense fallback={<Skeleton className="mt-6 h-64 rounded-2xl" />}>
        <Team />
      </Suspense>
    </div>
  );
}

async function Team() {
  const { ctx, user } = await getCtx();
  if (!isInternal(ctx)) {
    return (
      <p className="mt-6 text-sm text-ink-muted">
        The team list is only visible to your agency&rsquo;s staff.
      </p>
    );
  }
  return <TeamView team={await listTeam(ctx)} currentUserId={user.id} />;
}
