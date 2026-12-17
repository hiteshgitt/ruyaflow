import { ChevronLeft } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { ClientReviewView } from "@/features/client-review/client-review-view";
import { getCtx } from "@/server/auth/session";
import { getClientReview } from "@/server/services/client-reviews";
import { NotFoundError } from "@/server/services/errors";

export const metadata: Metadata = { title: "Review · RuyaFlow" };

export default function ReviewPage({ params }: PageProps<"/review/[reviewId]">) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Review params={params} />
      </Suspense>
    </div>
  );
}

async function Review({ params }: { params: Promise<{ reviewId: string }> }) {
  const { reviewId } = await params;
  const { ctx } = await getCtx();
  let review;
  try {
    review = await getClientReview(ctx, reviewId);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  return (
    <>
      <Link
        href="/review"
        className="inline-flex w-fit items-center gap-1 rounded-full text-sm font-semibold text-ink-muted hover:text-ink"
      >
        <ChevronLeft aria-hidden className="size-4" />
        All reviews
      </Link>
      <h1 className="mt-2 text-xl font-extrabold tracking-tight">{review.pageName}</h1>
      <p className="mt-1 text-sm text-ink-muted">{review.projectName}</p>
      <ClientReviewView review={review} />
    </>
  );
}
