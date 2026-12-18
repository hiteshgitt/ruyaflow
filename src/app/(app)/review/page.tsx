import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { StatusChip } from "@/components/status-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { REVIEW_CHIP } from "@/lib/client-review";
import { getCtx } from "@/server/auth/session";
import { listMyReviews } from "@/server/services/client-reviews";
import { listMyStatusReports } from "@/server/services/status-reports";
import { formatDay } from "@/features/status-report/report-view";

export const metadata: Metadata = { title: "Reviews · RuyaFlow" };

export default function ReviewsPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-64 rounded-2xl" />}>
        <Reviews />
      </Suspense>
    </div>
  );
}

async function Reviews() {
  const { ctx, user } = await getCtx();
  const [reviews, updates] = await Promise.all([listMyReviews(ctx), listMyStatusReports(ctx)]);
  const open = reviews.filter((r) => r.status === "open");
  const firstName = user.name.trim().split(/\s+/)[0] || "there";
  return (
    <>
      <h1 className="text-xl font-extrabold tracking-tight">Pages to review</h1>
      <p className="mt-1 text-sm text-ink-muted">
        Hi {firstName} —{" "}
        {open.length === 0
          ? "nothing is waiting for you right now."
          : `${open.length} ${open.length === 1 ? "page is" : "pages are"} waiting for your review.`}
      </p>
      {reviews.length === 0 ? (
        <p className="mt-6 rounded-2xl border-2 border-dashed px-5 py-8 text-center text-sm text-ink-muted">
          When the team shares a page with you, it shows up here and you get a notification.
        </p>
      ) : (
        <ul className="mt-6 flex flex-col gap-3">
          {reviews.map((r) => (
            <li key={r.id}>
              <Link
                href={`/review/${r.id}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border bg-surface px-4 py-3 hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{r.pageName}</span>
                  <span className="block text-xs text-ink-muted">
                    {r.projectName} · version {r.buildVersion}
                  </span>
                </span>
                <StatusChip {...REVIEW_CHIP[r.status]} />
              </Link>
            </li>
          ))}
        </ul>
      )}
      {updates.length > 0 && (
        <section aria-labelledby="updates" className="mt-10">
          <h2 id="updates" className="text-base font-bold">
            Weekly updates
          </h2>
          <ul className="mt-3 flex flex-col divide-y rounded-2xl border bg-surface text-sm">
            {updates.map((u) => (
              <li key={u.id}>
                <Link
                  href={`/review/reports/${u.id}`}
                  className="flex flex-wrap items-center gap-x-3 px-4 py-3 hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
                >
                  <span className="font-semibold">{u.projectName}</span>
                  <span className="text-ink-muted">week of {formatDay(u.weekStart)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
