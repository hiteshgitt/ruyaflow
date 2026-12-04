import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { PastImport } from "@/features/projects/past-import";
import { can } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { listOrgPeople } from "@/server/services/past-import";

export const metadata: Metadata = { title: "Import past projects · RuyaFlow" };

export default function ImportPage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <Link
        href="/projects"
        className="inline-flex items-center gap-1 text-sm font-semibold text-ink-muted hover:text-ink"
      >
        <ChevronLeft aria-hidden className="size-4" />
        Projects
      </Link>
      <h1 className="mt-3 text-2xl font-extrabold tracking-tight">Import past projects</h1>
      <p className="mt-1 max-w-2xl text-sm text-ink-muted">
        Bring finished work in for a track record: projects, their pages, who worked on them, dates
        and hours. Imported pages and hours are labelled &ldquo;Imported&rdquo; and never count as
        verified timer time. A project with the same name gets the new pages added to it.
      </p>
      <div className="mt-6">
        <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
          <Importer />
        </Suspense>
      </div>
    </div>
  );
}

async function Importer() {
  const { ctx } = await getCtx();
  if (!can(ctx, "project:manage"))
    return (
      <p className="rounded-2xl border-2 border-dashed px-6 py-12 text-center text-sm text-ink-muted">
        Only org admins and project managers can import projects.
      </p>
    );
  return <PastImport people={await listOrgPeople(ctx)} />;
}
