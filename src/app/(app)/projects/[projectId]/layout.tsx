import { notFound } from "next/navigation";
import { Suspense } from "react";
import { getCtx } from "@/server/auth/session";
import { projectCtx } from "@/server/services/access";
import { NotFoundError } from "@/server/services/errors";

/**
 * Every project route checks the project exists and the viewer is on it before anything else
 * renders, so an unknown or foreign project id is a 404, never "This page couldn't load".
 */
export default function ProjectLayout({ children, params }: LayoutProps<"/projects/[projectId]">) {
  return (
    <Suspense>
      <ProjectGuard params={params}>{children}</ProjectGuard>
    </Suspense>
  );
}

async function ProjectGuard({
  params,
  children,
}: {
  params: Promise<{ projectId: string }>;
  children: React.ReactNode;
}) {
  const { projectId } = await params;
  const { ctx } = await getCtx();
  try {
    await projectCtx(ctx, projectId);
  } catch (e) {
    if (e instanceof NotFoundError) notFound();
    throw e;
  }
  return children;
}
