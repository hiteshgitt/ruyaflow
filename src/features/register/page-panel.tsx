"use client";

import { Bot, ExternalLink, Sparkles, User, X } from "lucide-react";
import Link from "next/link";
import { useQueryState } from "nuqs";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState, useTransition, type ReactNode } from "react";
import { OwnerCell } from "@/components/owner-cell";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  STAGE_LABEL,
  STAGE_OPTIONS,
  approvalChip,
  designChip,
  formatDate,
  implementationChip,
  humanize,
  qaChip,
  relativeTime,
  releaseChip,
  stageChip,
  type Chip,
  type Tone,
  lowerLabel,
} from "@/lib/display";
import { type ChecklistProgress, NOTE_REQUIRED } from "@/lib/checklists";
import type { Criterion, CriterionCode } from "@/lib/gates";
import type { ApprovalStatus } from "@/lib/readiness";
import { DECISION_STAGES, type DecisionScope, decisionTiming } from "@/lib/workflow";
import {
  CHECK_STATUSES,
  WORK_ITEM_TYPES,
  type ApprovalDecision,
  type ApprovalScope,
  type CheckStatus,
  type SeoOwner,
  type Stage,
  type WorkItemType,
} from "@/server/db/schema/enums";
import type { ActionResult } from "@/server/action-utils";
import type { ChecklistRow, PageDetail } from "@/server/services/pages";
import type { getPageTime } from "@/server/services/time";
import {
  assignOwner,
  loadPageDetail,
  loadPageTime,
  recordApproval,
  requestException,
  addWorkItem,
  adjustWorkItemSession,
  pauseWorkItem,
  removeWorkItem,
  setPageLink,
  setWorkItemEstimate,
  setWorkItemState,
  startWorkItem,
  transition,
  updateChecklistItem,
} from "./actions";
import {
  ADJUST_WINDOW_MS,
  TIMED_STAGES,
  formatActive,
  formatDuration,
  formatEstimateMinutes,
  segmentMs,
  taskTiming,
  verifiedSegmentMs,
} from "@/lib/time";
import { TASK_CHANGED_EVENT } from "@/features/shell/running-task-chip";
import { addMissed, pauseWork, startWork } from "@/features/timer/actions";
import { addPageAssignee, assignPageRole, removePageAssignee } from "@/features/projects/actions";
import { LEAD_LABEL, PAGE_ROLE_SLOTS, type PageRoleSlot, SLOT_LABEL, stageSlot } from "@/lib/team";
import { PageBriefSection } from "@/features/ai/page-brief";
import { PageDocumentsSection } from "@/features/documents/page-documents";
import { PageClientReviewSection } from "@/features/client-review/page-client-review";
import { AutomatedChecks } from "./automated-checks";
import { SourceTip } from "./cells";
import { selectedPageParam } from "./search-params";

type Evidence = NonNullable<PageDetail["evidence"]>;

const CHECK_TONE: Record<string, Tone> = {
  passed: "positive",
  failed: "negative",
  skipped: "unknown",
  unrun: "unknown",
  unavailable: "unknown",
  excluded: "neutral",
};
const CHECK_LABEL: Record<string, string> = {
  passed: "Passed",
  failed: "Failed",
  skipped: "Skipped",
  unrun: "Not run",
  unavailable: "Check unavailable",
  excluded: "Excluded",
};
const DECISION_LABEL: Record<ApprovalDecision, string> = {
  approved: "Approved",
  rejected: "Rejected",
  changes_requested: "Changes requested",
};
const SCOPE_LABEL: Record<ApprovalScope, string> = {
  design: "Client design approval",
  qa: "QA sign-off",
  internal: "Internal review",
  client: "Client",
  release: "Release",
  seo: "SEO sign-off",
};
const SEO_OWNER_LABEL: Record<SeoOwner, string> = {
  not_in_scope: "SEO not in scope for this project",
  client_team: "SEO is handled by the client's own team",
  our_team: "SEO is handled by our team",
};

export function PagePanel() {
  const [pageId, setPageId] = useQueryState("page", selectedPageParam);
  // Keyed by page id so a result for a previously selected page is never shown for the current one.
  const [loaded, setLoaded] = useState<{
    id: string;
    res: Awaited<ReturnType<typeof loadPageDetail>>;
  } | null>(null);
  const router = useRouter();

  useEffect(() => {
    if (!pageId) return;
    let stale = false;
    loadPageDetail(pageId).then((res) => {
      if (!stale) setLoaded({ id: pageId, res });
    });
    return () => {
      stale = true;
    };
  }, [pageId]);

  const afterChange = useCallback(async () => {
    if (pageId) setLoaded({ id: pageId, res: await loadPageDetail(pageId) });
    router.refresh();
  }, [pageId, router]);

  const current = loaded && loaded.id === pageId ? loaded.res : null;
  const showing = current?.ok ? current.data : null;
  const error = current && !current.ok ? current.error : null;

  return (
    <Sheet open={!!pageId} onOpenChange={(open) => !open && void setPageId(null)}>
      <SheetContent className="w-full gap-0 overflow-y-auto rounded-l-2xl bg-surface p-0 sm:max-w-[600px]">
        {showing ? (
          <PanelBody detail={showing} onChanged={afterChange} />
        ) : (
          <>
            <SheetHeader className="p-6">
              <SheetTitle>{error ? "Page unavailable" : "Loading page…"}</SheetTitle>
              <SheetDescription className="sr-only">Page details</SheetDescription>
            </SheetHeader>
            <div className="px-6">
              {error ? (
                <p
                  role="alert"
                  className="rounded-lg bg-status-negative-soft px-3 py-2 text-sm font-semibold text-status-negative"
                >
                  {error}
                </p>
              ) : (
                <div aria-hidden className="flex flex-col gap-3">
                  <Skeleton className="h-6 w-2/3" />
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-40 w-full" />
                </div>
              )}
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

const WORKFLOW_SCOPES: readonly ApprovalScope[] = ["design", "qa", "internal", "seo"];
const isDecisionScope = (s: ApprovalScope): s is DecisionScope => WORKFLOW_SCOPES.includes(s);

/** Where a sign-off happens, e.g. "QA" or "QA or Internal review". */
function decisionStages(scope: DecisionScope) {
  return DECISION_STAGES[scope].map((st) => STAGE_LABEL[st]).join(" or ");
}

/** A sign-off still ahead of the page reads "Not yet", not "Not reviewed". */
function signoffChip(scope: DecisionScope, status: ApprovalStatus, stage: Stage): Chip {
  if (status.state === "pending" && decisionTiming(scope, stage) === "upcoming")
    return { tone: "neutral", label: `Not yet · at ${decisionStages(scope)}` };
  return approvalChip(status);
}

function PanelBody({ detail, onChanged }: { detail: PageDetail; onChanged: () => Promise<void> }) {
  const { page, measures, evidence, can } = detail;
  const stage = stageChip(page.stage);
  const bugsHref = `/projects/${page.projectId}/bugs?page=${page.id}`;
  const seoInScope = measures.seo.owner !== "not_in_scope";
  const approve = can.approve.filter(isDecisionScope).filter((s) => s !== "seo" || seoInScope);
  // Each decision is made at its own stage; earlier ones show as recorded, later ones wait.
  const due = approve.filter((s) => decisionTiming(s, page.stage) === "open");
  const upcoming = approve.filter((s) => decisionTiming(s, page.stage) === "upcoming");
  const qa = qaChip(measures.qa);

  return (
    <>
      <SheetHeader className="gap-3 border-b border-border p-6 pr-12">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-bold tabular-nums">
            {page.key}
          </span>
          <StatusChip {...stage} />
          {page.path && <span className="truncate text-xs text-ink-muted">{page.path}</span>}
        </div>
        <SheetTitle className="text-xl font-extrabold tracking-tight text-ink">
          {page.name}
        </SheetTitle>
        <SheetDescription className="sr-only">
          Workflow, links, sign-offs and activity for {page.name}
        </SheetDescription>
        {can.assign ? (
          <OwnerPicker
            pageId={page.id}
            owner={page.owner}
            owners={detail.owners}
            onChanged={onChanged}
          />
        ) : (
          <OwnerCell owner={page.owner} size="lg" />
        )}
        {detail.team && detail.teamCandidates && (
          <TeamSlots
            pageId={page.id}
            projectId={page.projectId}
            stage={page.stage}
            team={detail.team}
            also={detail.alsoOnPage}
            candidates={detail.teamCandidates}
            assignable={can.assignSlots}
            slots={PAGE_ROLE_SLOTS.filter((s) => s !== "seo" || seoInScope)}
            onChanged={onChanged}
          />
        )}
        {page.nextAction && (
          <p className="text-sm">
            <span className="font-semibold">Next action: </span>
            {page.nextAction}
          </p>
        )}
      </SheetHeader>

      {can.transition && <StageActions detail={detail} onChanged={onChanged} />}
      {detail.stageWork && (
        <StageWorkBar
          pageId={page.id}
          work={detail.stageWork}
          viewerId={detail.viewerId}
          onChanged={onChanged}
        />
      )}

      <Tabs defaultValue="overview" className="gap-0 px-6 pt-4 pb-8">
        <div className="-mx-6 overflow-x-auto px-6">
          <TabsList variant="line" className="w-max border-b border-border">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="design">Design</TabsTrigger>
            <TabsTrigger value="development">Development</TabsTrigger>
            <TabsTrigger value="qa">QA</TabsTrigger>
            <TabsTrigger value="seo">SEO</TabsTrigger>
            <TabsTrigger value="approvals">Approvals</TabsTrigger>
            <TabsTrigger value="dependencies">Dependencies</TabsTrigger>
            <TabsTrigger value="activity">Activity</TabsTrigger>
          </TabsList>
        </div>

        <TabsContent value="overview" className="pt-5">
          <Stepper current={page.stage} />

          {detail.nextSteps.length > 0 && (
            <Section title="What's needed next">
              <ul className="flex flex-col gap-2">
                {detail.nextSteps.map((s) => (
                  <li
                    key={s.code}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm"
                  >
                    <span className="font-semibold">{s.label}</span>
                    <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold">
                      {s.role}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {detail.evidence && (
            <Section title="Readiness brief">
              <PageBriefSection pageId={page.id} />
            </Section>
          )}

          <Section title="Links">
            <dl className="divide-y divide-border rounded-2xl border border-border">
              <PageLink
                pageId={page.id}
                kind="design"
                label="Figma design"
                viewLabel="View design"
                url={page.designUrl}
                editable={can.editDesignLink}
                onChanged={onChanged}
              />
              <PageLink
                pageId={page.id}
                kind="build"
                label="Staging"
                viewLabel="View staging"
                url={page.buildUrl}
                editable={can.editBuildLink}
                onChanged={onChanged}
              />
            </dl>
          </Section>

          <Section title="Documents">
            <PageDocumentsSection pageId={page.id} projectId={page.projectId} />
          </Section>

          <Section title="Sign-offs">
            <dl className="divide-y divide-border rounded-2xl border border-border">
              <Measure label="Client design approval" source={measures.designApproval}>
                <StatusChip {...approvalChip(measures.designApproval)} />
              </Measure>
              <Measure label="Development tasks" source={measures.implementation}>
                <StatusChip {...implementationChip(measures.implementation)} />
              </Measure>
              <Measure label="Bugs" source={measures.qa}>
                {evidence ? (
                  <Link
                    href={bugsHref}
                    className="rounded-full focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:ring-offset-2 focus-visible:outline-none"
                    aria-label={`${qa.label} — open the bug sheet for ${page.key}`}
                  >
                    <StatusChip {...qa} className="underline-offset-2 hover:underline" />
                  </Link>
                ) : (
                  <StatusChip {...qa} />
                )}
              </Measure>
              <Measure label="QA checklist">
                <StatusChip {...checklistChip(measures.qaChecklist)} />
              </Measure>
              <Measure label="QA sign-off" source={measures.qaSignoff}>
                <StatusChip {...signoffChip("qa", measures.qaSignoff, page.stage)} />
              </Measure>
              <Measure label="Internal review" source={measures.internalSignoff}>
                <StatusChip {...signoffChip("internal", measures.internalSignoff, page.stage)} />
              </Measure>
              {seoInScope ? (
                <>
                  <Measure label="SEO details">
                    <StatusChip {...checklistChip(measures.seo.checklist)} />
                  </Measure>
                  <Measure label="SEO sign-off">
                    <StatusChip {...signoffChip("seo", measures.seo.signoff, page.stage)} />
                  </Measure>
                </>
              ) : (
                <Measure label="SEO">
                  <StatusChip tone="neutral" label="Not in scope" />
                </Measure>
              )}
              <Measure label="Open blockers">
                <StatusChip
                  tone={measures.openBlockers > 0 ? "negative" : "positive"}
                  label={measures.openBlockers > 0 ? `${measures.openBlockers} open` : "None"}
                />
              </Measure>
              <Measure label="Ready to finish" source={measures.release}>
                <StatusChip {...releaseChip(measures.release)} />
              </Measure>
            </dl>
          </Section>

          {measures.release.failing.length > 0 && (
            <Section title="What blocks Done">
              <CriteriaList items={measures.release.failing} />
            </Section>
          )}
          <Section title="Acceptance criteria">
            {page.acceptanceCriteria ? (
              <p className="text-sm whitespace-pre-wrap">{page.acceptanceCriteria}</p>
            ) : (
              <StatusChip tone="unknown" label="Not defined" />
            )}
          </Section>
          <ApprovalForms pageId={page.id} scopes={due} onChanged={onChanged} />
          <Comments comments={detail.comments} />
        </TabsContent>

        <TabsContent value="design" className="pt-5">
          <Section title="Design status">
            <StatusChip
              {...designChip(page.stage, !!page.designUrl, measures.designApproval.state)}
            />
          </Section>
          <Section title="Figma design">
            <LinkOrMissing
              url={page.designUrl}
              viewLabel="View design"
              missing="No Figma link yet"
            />
          </Section>
          <Section title="Client design approval (recorded by BA)">
            <StatusChip {...approvalChip(measures.designApproval)} />
          </Section>
          <Internal evidence={evidence}>
            {(e) => (
              <Section title="Handoff checklist">
                <CheckList checks={e.handoffChecks} empty="No handoff checks defined" />
              </Section>
            )}
          </Internal>
        </TabsContent>

        <TabsContent value="development" className="pt-5">
          <Section title="Staging">
            <LinkOrMissing
              url={page.buildUrl}
              viewLabel="View staging"
              missing="No staging link yet"
            />
          </Section>
          <Internal evidence={evidence}>
            {(e) => (
              <Section title="Development tasks">
                <WorkItemList
                  pageId={page.id}
                  items={e.workItems}
                  progress={measures.implementation}
                  editable={can.workItems}
                  viewerId={detail.viewerId}
                  onChanged={onChanged}
                />
              </Section>
            )}
          </Internal>
        </TabsContent>

        <TabsContent value="qa" className="pt-5">
          <Internal evidence={evidence}>
            {(e) => (
              <>
                <Section title="Bugs">
                  <DefectSummary defects={e.defects} />
                  <Link
                    href={bugsHref}
                    className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-blue underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
                  >
                    Open bug sheet for {page.key}
                  </Link>
                </Section>
                <Section title="Automated checks">
                  <AutomatedChecks pageId={page.id} buildUrl={page.buildUrl} />
                </Section>
                <Section title="QA sign-off checklist">
                  <ChecklistEditor
                    rows={detail.checklists.qa}
                    progress={measures.qaChecklist}
                    editable={can.qaChecklist}
                    kind="qa"
                    onChanged={onChanged}
                  />
                </Section>
                <Section title="QA sign-off">
                  <StatusChip {...approvalChip(measures.qaSignoff)} />
                  {!measures.qaChecklist.complete && (
                    <p className="mt-2 text-sm text-ink-muted">
                      QA can sign off once every check above is passed, or excluded with a reason.
                    </p>
                  )}
                </Section>
                {due.includes("qa") && (
                  <ApprovalForm pageId={page.id} scope="qa" onChanged={onChanged} />
                )}
                {upcoming.includes("qa") && <OpensLater scope="qa" />}
              </>
            )}
          </Internal>
        </TabsContent>

        <TabsContent value="seo" className="pt-5">
          <Internal evidence={evidence}>
            {() => (
              <>
                <Section title="Who does SEO">
                  <StatusChip
                    tone={seoInScope ? "progress" : "neutral"}
                    label={SEO_OWNER_LABEL[measures.seo.owner]}
                  />
                  {!seoInScope && (
                    <p className="mt-2 text-sm text-ink-muted">
                      A project manager can bring SEO into scope on the project&apos;s Members page.
                    </p>
                  )}
                </Section>
                {seoInScope && (
                  <>
                    <Section title="SEO details for go-live">
                      <ChecklistEditor
                        rows={detail.checklists.seo}
                        progress={measures.seo.checklist}
                        editable={can.seoChecklist}
                        kind="seo"
                        onChanged={onChanged}
                      />
                    </Section>
                    <Section title="SEO sign-off">
                      <StatusChip {...approvalChip(measures.seo.signoff)} />
                      {!measures.seo.checklist.complete && (
                        <p className="mt-2 text-sm text-ink-muted">
                          SEO can be signed off once every detail above is done, or excluded with a
                          reason.
                        </p>
                      )}
                    </Section>
                    {due.includes("seo") && (
                      <ApprovalForm pageId={page.id} scope="seo" onChanged={onChanged} />
                    )}
                    {upcoming.includes("seo") && <OpensLater scope="seo" />}
                  </>
                )}
              </>
            )}
          </Internal>
        </TabsContent>

        <TabsContent value="approvals" className="pt-5">
          <Internal evidence={evidence}>
            {(e) => (
              <>
                <Section title="Client design approval · on the Figma version">
                  <ApprovalList approvals={e.designApprovals} current={e.designVersionId} />
                </Section>
                <Section title="QA sign-off · on the staging version">
                  <ApprovalList approvals={e.qaApprovals} current={e.buildVersionId} />
                </Section>
                <Section title="Internal review · on the staging version">
                  <ApprovalList approvals={e.internalApprovals} current={e.buildVersionId} />
                </Section>
                <Section title="Client review · on the staging version">
                  <PageClientReviewSection
                    pageId={page.id}
                    projectId={page.projectId}
                    buildUrl={page.buildUrl}
                    onChanged={onChanged}
                  />
                </Section>
                {seoInScope && (
                  <Section title="SEO sign-off · on the staging version">
                    <ApprovalList approvals={e.seoApprovals} current={e.buildVersionId} />
                  </Section>
                )}
              </>
            )}
          </Internal>
          {approve.length === 0 ? (
            <p className="mt-6 text-sm text-ink-muted">
              You can&apos;t record approvals on this page.
            </p>
          ) : due.length > 0 ? (
            <ApprovalForms pageId={page.id} scopes={due} onChanged={onChanged} />
          ) : (
            <p className="mt-6 text-sm text-ink-muted">
              Nothing for you to decide while the page is in {STAGE_LABEL[page.stage]}.
            </p>
          )}
          {upcoming.map((s) => (
            <OpensLater key={s} scope={s} />
          ))}
        </TabsContent>

        <TabsContent value="dependencies" className="pt-5">
          <Internal evidence={evidence}>
            {(e) => (
              <>
                <Section title="Blockers">
                  {e.blockers.length === 0 ? (
                    <p className="text-sm text-ink-muted">No blockers recorded.</p>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {e.blockers.map((b, i) => (
                        <li key={i} className="flex items-start justify-between gap-3 text-sm">
                          <span>
                            {b.reason ?? "Blocker"}
                            {b.mandatory && (
                              <span className="ml-2 text-xs font-semibold text-ink-muted">
                                Mandatory
                              </span>
                            )}
                          </span>
                          <StatusChip
                            {...(b.resolvedAt
                              ? { tone: "positive", label: "Resolved" }
                              : { tone: "negative", label: "Open" })}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section title="Gate exceptions">
                  {e.exceptions.length === 0 ? (
                    <p className="text-sm text-ink-muted">No exceptions requested.</p>
                  ) : (
                    <ul className="flex flex-col gap-3">
                      {e.exceptions.map((x, i) => (
                        <li key={i} className="rounded-xl border border-border p-3 text-sm">
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-semibold">Gate: {STAGE_LABEL[x.gate]}</span>
                            <StatusChip {...exceptionChip(x.status, x.expiresAt)} />
                          </div>
                          <p className="mt-1 text-ink-muted">
                            Covers: {x.scope.map(humanize).join(", ")}
                          </p>
                          {x.expiresAt && (
                            <p className="mt-1 text-xs text-ink-muted">
                              Expires {formatDate(x.expiresAt)}
                            </p>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              </>
            )}
          </Internal>
        </TabsContent>

        <TabsContent value="activity" className="pt-5">
          {evidence && (
            <Section title="Time on page">
              <PageTime pageId={page.id} stage={page.stage} />
            </Section>
          )}
          <Section title="Activity">
            <ActivityList activity={detail.activity} />
          </Section>
        </TabsContent>
      </Tabs>
    </>
  );
}

/* ---------- Stage actions ---------- */

function StageActions({
  detail,
  onChanged,
}: {
  detail: PageDetail;
  onChanged: () => Promise<void>;
}) {
  const { page, can } = detail;
  const idx = STAGE_OPTIONS.indexOf(page.stage);
  const next: Stage | undefined = STAGE_OPTIONS[idx + 1];
  const earlier = STAGE_OPTIONS.slice(0, idx);

  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failing, setFailing] = useState<Criterion[] | null>(null);
  const [mode, setMode] = useState<"none" | "exception" | "back">("none");

  function reset() {
    setError(null);
    setNotice(null);
  }

  function advance() {
    if (!next) return;
    reset();
    start(async () => {
      const res = await transition({ pageId: page.id, to: next });
      if (!res.ok) return setError(res.error);
      if (!res.data.ok) {
        setFailing(res.data.failing);
        return;
      }
      setFailing(null);
      setMode("none");
      setNotice(
        res.data.excepted.length > 0
          ? `Moved to ${STAGE_LABEL[res.data.to]} under an approved exception.`
          : `Moved to ${STAGE_LABEL[res.data.to]}.`,
      );
      await onChanged();
    });
  }

  return (
    <section
      aria-label="Stage actions"
      className="flex flex-col gap-3 border-b border-border px-6 py-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        {next && (
          <Button size="sm" onClick={advance} disabled={pending}>
            Move to {STAGE_LABEL[next]}
          </Button>
        )}
        {earlier.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            aria-expanded={mode === "back"}
            onClick={() => {
              reset();
              setMode(mode === "back" ? "none" : "back");
            }}
          >
            Send back
          </Button>
        )}
      </div>

      <div aria-live="polite">
        {notice && <p className="text-sm font-semibold text-status-positive">{notice}</p>}
      </div>
      {error && <Alert>{error}</Alert>}

      {failing && next && (
        <div className="rounded-xl bg-status-negative-soft p-4">
          <p role="alert" className="text-sm font-bold text-status-negative">
            Gate to {STAGE_LABEL[next]} failed — {failing.length} criterion
            {failing.length === 1 ? "" : "a"} not met
          </p>
          <div className="mt-2">
            <CriteriaList items={failing} />
          </div>
          {can.requestException && mode !== "exception" && (
            <Button
              size="sm"
              variant="outline"
              className="mt-3 bg-surface"
              onClick={() => setMode("exception")}
            >
              Request exception
            </Button>
          )}
        </div>
      )}

      {mode === "exception" && failing && next && (
        <ExceptionForm
          pageId={page.id}
          gate={next}
          failing={failing}
          onCancel={() => setMode("none")}
          onDone={async () => {
            setMode("none");
            setNotice("Exception requested. Someone else with approval rights must decide it.");
            await onChanged();
          }}
        />
      )}

      {mode === "back" && (
        <SendBackForm
          pageId={page.id}
          options={earlier}
          onCancel={() => setMode("none")}
          onDone={async (to) => {
            setMode("none");
            setFailing(null);
            setNotice(`Sent back to ${STAGE_LABEL[to]}.`);
            await onChanged();
          }}
        />
      )}
    </section>
  );
}

function ExceptionForm({
  pageId,
  gate,
  failing,
  onCancel,
  onDone,
}: {
  pageId: string;
  gate: Stage;
  failing: Criterion[];
  onCancel: () => void;
  onDone: () => Promise<void>;
}) {
  const [scope, setScope] = useState<CriterionCode[]>(failing.map((f) => f.code));
  const [reason, setReason] = useState("");
  const [condition, setCondition] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setError(null);
    if (scope.length === 0) return setError("Pick at least one criterion.");
    if (!reason.trim()) return setError("A reason is required.");
    if (!condition.trim() && !expiresAt) return setError("Add an expiry date or a condition.");
    start(async () => {
      const res = await requestException({
        pageId,
        gate,
        scope,
        reason,
        condition: condition.trim() || undefined,
        expiresAt: expiresAt || undefined,
      });
      if (!res.ok) return setError(res.error);
      await onDone();
    });
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-4 rounded-xl border border-border p-4"
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-semibold">Criteria to except</legend>
        {failing.map((f) => (
          <label key={f.code} className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-ink"
              checked={scope.includes(f.code)}
              onChange={(e) =>
                setScope((s) => (e.target.checked ? [...s, f.code] : s.filter((c) => c !== f.code)))
              }
            />
            {f.label}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="exc-reason">Reason (required)</Label>
        <textarea
          id="exc-reason"
          required
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="exc-expiry">Expires on</Label>
          <Input
            id="exc-expiry"
            type="date"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="exc-condition">Or until condition</Label>
          <Input
            id="exc-condition"
            value={condition}
            placeholder="e.g. Final copy delivered"
            onChange={(e) => setCondition(e.target.value)}
          />
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          Request exception
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function SendBackForm({
  pageId,
  options,
  onCancel,
  onDone,
}: {
  pageId: string;
  options: Stage[];
  onCancel: () => void;
  onDone: (to: Stage) => Promise<void>;
}) {
  const [to, setTo] = useState<Stage>(options[options.length - 1] ?? "design");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setError(null);
    if (!reason.trim()) return setError("Say why this page needs rework.");
    start(async () => {
      const res = await transition({ pageId, to, reason });
      if (!res.ok) return setError(res.error);
      if (!res.data.ok) return setError("The move was refused.");
      await onDone(to);
    });
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-4 rounded-xl border border-border p-4"
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="back-stage">Send back to</Label>
        <Select value={to} onValueChange={(v) => setTo(v as Stage)}>
          <SelectTrigger id="back-stage" className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((s) => (
              <SelectItem key={s} value={s}>
                {STAGE_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="back-reason">Reason (required)</Label>
        <textarea
          id="back-reason"
          required
          rows={3}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          className="rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
        />
      </div>
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="destructive" disabled={pending}>
          Send back
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/* ---------- Owner ---------- */

const UNASSIGNED = "__unassigned";

function OwnerPicker({
  pageId,
  owner,
  owners,
  onChanged,
}: {
  pageId: string;
  owner: PageDetail["page"]["owner"];
  owners: PageDetail["owners"];
  onChanged: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // A former member can still own the page; keep them listed so the value isn't lost silently.
  const options =
    owner && !owners.some((o) => o.id === owner.id)
      ? [{ ...owner, role: null }, ...owners]
      : owners;

  function change(value: string) {
    setError(null);
    start(async () => {
      const res = await assignOwner({ pageId, ownerId: value === UNASSIGNED ? null : value });
      if (!res.ok) return setError(res.error);
      await onChanged();
    });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-3">
        <OwnerCell owner={owner} size="lg" />
        <Label htmlFor="page-owner" className="sr-only">
          Page owner
        </Label>
        <Select value={owner?.id ?? UNASSIGNED} onValueChange={change} disabled={pending}>
          <SelectTrigger id="page-owner" size="sm" className="ml-auto w-48">
            <SelectValue placeholder="Assign owner" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
            {options.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {o.name}
                {o.role ? <span className="text-ink-muted"> · {humanize(o.role)}</span> : null}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

const ADD_ANOTHER = "__add__";

/** "Name", or "Name (email)" when someone else in the list has the same name. */
function personLabel(
  p: { id: string; name: string; email?: string },
  all: { id: string; name: string }[],
) {
  const twin = all.some((o) => o.id !== p.id && o.name.trim() === p.name.trim());
  return twin && p.email ? `${p.name} (${p.email})` : p.name;
}

/** People added beside a slot's main holder, with remove buttons and an "add another" picker. */
function AlsoOnPage({
  slot,
  extras,
  options,
  canEdit,
  pending,
  onAdd,
  onRemove,
}: {
  slot: PageRoleSlot;
  extras: { id: string; name: string }[];
  options: { id: string; name: string; email?: string }[];
  canEdit: boolean;
  pending: boolean;
  onAdd: (userId: string) => void;
  onRemove: (userId: string) => void;
}) {
  const label = lowerLabel(SLOT_LABEL[slot]);
  if (extras.length === 0 && (!canEdit || options.length === 0)) return null;
  return (
    <div className="mt-1.5 flex flex-col gap-1.5">
      {extras.length > 0 && (
        <ul aria-label={`Also ${label} on this page`} className="flex flex-wrap gap-1.5">
          {extras.map((e) => (
            <li
              key={e.id}
              className="inline-flex items-center gap-1 rounded-full border bg-surface-muted py-0.5 pr-1 pl-2.5 text-xs font-semibold"
            >
              {e.name}
              {canEdit && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => onRemove(e.id)}
                  aria-label={`Remove ${e.name} as ${label}`}
                  className="grid size-5 place-items-center rounded-full text-ink-muted hover:bg-surface hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
                >
                  <X aria-hidden className="size-3" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && options.length > 0 && (
        <Select
          value={ADD_ANOTHER}
          onValueChange={(v) => v !== ADD_ANOTHER && onAdd(v)}
          disabled={pending}
        >
          <SelectTrigger
            size="sm"
            aria-label={`Add another ${label}`}
            className="h-7 w-fit gap-1 rounded-full border-dashed text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ADD_ANOTHER} disabled>
              + Add another {label}
            </SelectItem>
            {options.map((o) => (
              <SelectItem key={o.id} value={o.id}>
                {personLabel(o, options)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  );
}

/** Designer, developer, QA (and SEO) on this page. PM/BA fill any slot; a lead fills their own. */
function TeamSlots({
  pageId,
  projectId,
  stage,
  team,
  also,
  candidates,
  assignable,
  slots,
  onChanged,
}: {
  pageId: string;
  projectId: string;
  stage: Stage;
  team: NonNullable<PageDetail["team"]>;
  also: PageDetail["alsoOnPage"];
  candidates: NonNullable<PageDetail["teamCandidates"]>;
  assignable: PageRoleSlot[];
  slots: PageRoleSlot[];
  onChanged: () => Promise<void>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const now = stageSlot(stage);

  function change(slot: PageRoleSlot, value: string) {
    setError(null);
    start(async () => {
      const res = await assignPageRole({
        pageId,
        slot,
        userId: value === UNASSIGNED ? null : value,
      });
      if (!res.ok) return setError(res.error);
      await onChanged();
    });
  }

  function extra(slot: PageRoleSlot, userId: string, add: boolean) {
    setError(null);
    start(async () => {
      const res = add
        ? await addPageAssignee({ pageId, slot, userId })
        : await removePageAssignee({ pageId, slot, userId });
      if (!res.ok) return setError(res.error);
      await onChanged();
    });
  }

  return (
    <section aria-label="Team on this page" className="flex flex-col gap-2">
      <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
        {slots.map((slot) => {
          const who = team[slot];
          const people = candidates[slot];
          // Keep a former member visible as the current value instead of silently showing "Unassigned".
          const options =
            who && !people.some((c) => c.id === who.id)
              ? [{ ...who, isLead: false }, ...people]
              : people;
          const id = `slot-${slot}`;
          return (
            <div key={slot} className="flex min-w-0 flex-col gap-1">
              <dt className="flex items-center gap-2 text-xs font-semibold text-ink-muted">
                <Label htmlFor={assignable.includes(slot) ? id : undefined}>
                  {SLOT_LABEL[slot]}
                </Label>
                {now === slot && (
                  <span className="rounded-full bg-status-progress-soft px-2 text-[11px] text-ink">
                    On it now
                  </span>
                )}
              </dt>
              <dd className="min-w-0">
                {assignable.includes(slot) && options.length > 0 ? (
                  <>
                    <Select
                      value={who?.id ?? UNASSIGNED}
                      onValueChange={(v) => change(slot, v)}
                      disabled={pending}
                    >
                      <SelectTrigger id={id} size="sm" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={UNASSIGNED}>Unassigned</SelectItem>
                        {options.map((o) => (
                          <SelectItem key={o.id} value={o.id}>
                            {personLabel(o, options)}
                            {o.isLead ? (
                              <span className="text-ink-muted"> · {LEAD_LABEL[slot]}</span>
                            ) : null}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <AlsoOnPage
                      slot={slot}
                      extras={also?.[slot] ?? []}
                      options={people.filter(
                        (c) => c.id !== who?.id && !(also?.[slot] ?? []).some((e) => e.id === c.id),
                      )}
                      canEdit
                      pending={pending}
                      onAdd={(uid) => extra(slot, uid, true)}
                      onRemove={(uid) => extra(slot, uid, false)}
                    />
                    <Link
                      href={`/projects/${projectId}/members`}
                      className="mt-1 inline-block text-xs font-semibold text-ink-muted underline underline-offset-4 hover:text-ink"
                    >
                      Add or invite a {lowerLabel(SLOT_LABEL[slot])}…
                    </Link>
                  </>
                ) : assignable.includes(slot) ? (
                  <p className="text-sm text-ink-muted">
                    No {lowerLabel(SLOT_LABEL[slot])} on this project yet —{" "}
                    <Link
                      href={`/projects/${projectId}/members`}
                      className="font-semibold text-ink underline underline-offset-4"
                    >
                      add or invite one in Plan &amp; team
                    </Link>
                  </p>
                ) : (
                  <>
                    <OwnerCell owner={who} />
                    <AlsoOnPage
                      slot={slot}
                      extras={also?.[slot] ?? []}
                      options={[]}
                      canEdit={false}
                      pending={pending}
                      onAdd={() => {}}
                      onRemove={() => {}}
                    />
                  </>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      <div aria-live="polite">{error && <Alert>{error}</Alert>}</div>
    </section>
  );
}

/* ---------- Workflow ---------- */

const FLOW: readonly Stage[] = ["design", "development", "qa", "internal_review", "done"];

function Stepper({ current }: { current: Stage }) {
  const at = FLOW.indexOf(current);
  return (
    <ol aria-label="Workflow" className="flex flex-wrap items-center gap-1.5 text-xs font-semibold">
      {FLOW.map((s, i) => {
        const state = i < at ? "done" : i === at ? "current" : "todo";
        return (
          <li
            key={s}
            className="flex items-center gap-1.5"
            aria-current={state === "current" ? "step" : undefined}
          >
            <span
              className={
                state === "current"
                  ? "rounded-full bg-ink px-2.5 py-1 text-white"
                  : state === "done"
                    ? "rounded-full bg-status-positive-soft px-2.5 py-1 text-ink"
                    : "rounded-full border border-dashed border-border px-2.5 py-1 text-ink-muted"
              }
            >
              {state === "done" && <span aria-hidden>✓ </span>}
              {STAGE_LABEL[s]}
              <span className="sr-only">
                {state === "done" ? " (finished)" : state === "current" ? " (current)" : ""}
              </span>
            </span>
            {i < FLOW.length - 1 && (
              <span aria-hidden className="text-ink-muted">
                →
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function PageLink({
  pageId,
  kind,
  label,
  viewLabel,
  url,
  editable,
  onChanged,
}: {
  pageId: string;
  kind: "design" | "build";
  label: string;
  viewLabel: string;
  url: string | null;
  editable: boolean;
  onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(url ?? "");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = `link-${kind}`;

  function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setError(null);
    setNotice(null);
    start(async () => {
      const res = await setPageLink({ pageId, kind, url: value });
      if (!res.ok) return setError(res.error);
      setEditing(false);
      const n = res.data.invalidatedApprovals;
      setNotice(
        !res.data.changed
          ? "No change — same link."
          : n > 0
            ? `Saved — ${n} approval${n === 1 ? "" : "s"} went back to review.`
            : "Saved.",
      );
      await onChanged();
    });
  }

  return (
    <div className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center justify-between gap-4">
        <dt className="text-sm font-semibold">{label}</dt>
        <dd className="flex flex-wrap items-center justify-end gap-3">
          <LinkOrMissing url={url} viewLabel={viewLabel} missing="Missing" />
          {editable && !editing && (
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
              {url ? "Change" : "Add link"}
            </Button>
          )}
        </dd>
      </div>
      {editing && (
        <form noValidate onSubmit={submit} className="flex flex-col gap-2">
          <Label htmlFor={id}>{label} link</Label>
          <div className="flex gap-2">
            <Input
              id={id}
              type="url"
              inputMode="url"
              placeholder={
                kind === "design"
                  ? "https://www.figma.com/design/…"
                  : "https://staging.example.com/…"
              }
              value={value}
              onChange={(e) => setValue(e.target.value)}
              aria-invalid={error ? true : undefined}
            />
            <Button type="submit" size="sm" disabled={pending || !value.trim()}>
              Save
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
          {url && (
            <p className="text-xs text-ink-muted">
              Changing the link sends approvals on the old version back to review.
            </p>
          )}
          {error && <Alert>{error}</Alert>}
        </form>
      )}
      <div aria-live="polite">
        {notice && <p className="text-xs font-semibold text-status-positive">{notice}</p>}
      </div>
    </div>
  );
}

/* ---------- Approvals ---------- */

function OpensLater({ scope }: { scope: DecisionScope }) {
  return (
    <p className="mt-4 text-sm text-ink-muted">
      {SCOPE_LABEL[scope]} opens when the page reaches {decisionStages(scope)}.
    </p>
  );
}

function ApprovalForms({
  pageId,
  scopes,
  onChanged,
}: {
  pageId: string;
  scopes: readonly ApprovalScope[];
  onChanged: () => Promise<void>;
}) {
  return (
    <>
      {scopes.map((s) => (
        <ApprovalForm key={s} pageId={pageId} scope={s} onChanged={onChanged} />
      ))}
    </>
  );
}

function ApprovalForm({
  pageId,
  scope,
  onChanged,
}: {
  pageId: string;
  scope: ApprovalScope;
  onChanged: () => Promise<void>;
}) {
  const [decision, setDecision] = useState<ApprovalDecision>("approved");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = `approval-${scope}`;
  // The BA relays the client's design decision, so even an approval says how the client confirmed.
  const clientDecision = scope === "design";

  function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setError(null);
    setNotice(null);
    if (!comment.trim() && (decision !== "approved" || clientDecision))
      return setError(
        decision === "approved" ? "Note how the client approved." : "Explain what needs to change.",
      );
    start(async () => {
      const res = await recordApproval({
        pageId,
        scope,
        decision,
        comment: comment.trim() || undefined,
      });
      if (!res.ok) return setError(res.error);
      setComment("");
      setNotice(`${DECISION_LABEL[decision]} recorded against the current version.`);
      await onChanged();
    });
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      className="mt-6 flex flex-col gap-4 rounded-2xl border border-border p-4"
    >
      <h3 className="text-sm font-bold">{SCOPE_LABEL[scope]} decision</h3>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-decision`}>Decision</Label>
        <Select value={decision} onValueChange={(v) => setDecision(v as ApprovalDecision)}>
          <SelectTrigger id={`${id}-decision`} className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(DECISION_LABEL) as ApprovalDecision[]).map((d) => (
              <SelectItem key={d} value={d}>
                {DECISION_LABEL[d]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-comment`}>
          {clientDecision && decision === "approved"
            ? "How did the client approve? (call, email, meeting…) (required)"
            : `Comment${decision === "approved" ? " (optional)" : " (required)"}`}
        </Label>
        <textarea
          id={`${id}-comment`}
          rows={3}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          className="rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
        />
      </div>
      {error && <Alert>{error}</Alert>}
      <div aria-live="polite">
        {notice && <p className="text-sm font-semibold text-status-positive">{notice}</p>}
      </div>
      <Button type="submit" size="sm" className="self-start" disabled={pending}>
        Record decision
      </Button>
    </form>
  );
}

function ApprovalList({
  approvals,
  current,
}: {
  approvals: Evidence["designApprovals"];
  current: string | null;
}) {
  if (approvals.length === 0)
    return <p className="text-sm text-ink-muted">No decisions recorded.</p>;
  return (
    <ul className="flex flex-col gap-2">
      {approvals.map((a, i) => {
        const stale = !!a.invalidatedAt || (current !== null && a.artifactVersionId !== current);
        return (
          <li key={i} className="flex items-center justify-between gap-3 text-sm">
            <span>
              {DECISION_LABEL[a.decision]}
              <span className="ml-2 text-xs text-ink-muted">{formatDate(a.createdAt)}</span>
            </span>
            <StatusChip
              {...(stale
                ? { tone: "attention", label: "Stale — older version" }
                : { tone: "positive", label: "Current version" })}
            />
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- Evidence pieces ---------- */

function Internal({
  evidence,
  children,
}: {
  evidence: Evidence | null;
  children: (e: Evidence) => ReactNode;
}) {
  if (!evidence)
    return (
      <p className="text-sm text-ink-muted">
        Internal evidence isn&apos;t shared with client reviewers.
      </p>
    );
  return <>{children(evidence)}</>;
}

function Measure({
  label,
  source,
  children,
}: {
  label: string;
  source?: { source: string; evaluatedAt: Date };
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3">
      <dt className="text-sm font-semibold">{label}</dt>
      <dd className="flex flex-wrap items-center justify-end gap-2">
        {source ? (
          <SourceTip source={source.source} evaluatedAt={source.evaluatedAt}>
            <span className="inline-flex items-center gap-2">{children}</span>
          </SourceTip>
        ) : (
          children
        )}
      </dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="mb-2 text-xs font-bold tracking-wide text-ink-muted uppercase">{title}</h3>
      {children}
    </section>
  );
}

function CriteriaList({ items }: { items: Criterion[] }) {
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {items.map((c) => (
        <li key={c.code} className="flex items-start gap-2">
          <StatusChip tone="negative" label="Not met" className="shrink-0" />
          <span>
            {c.label}
            {c.detail && <span className="text-ink-muted"> · {c.detail}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function CheckList({ checks, empty }: { checks: Evidence["qaChecks"]; empty: string }) {
  if (checks.length === 0) return <StatusChip tone="unknown" label={empty} />;
  return (
    <ul className="flex flex-col gap-2">
      {checks.map((c, i) => (
        <li key={i} className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 truncate">
            {c.label ?? `Check ${i + 1}`}
            {c.mandatory && (
              <span className="ml-2 text-xs font-semibold text-ink-muted">Mandatory</span>
            )}
          </span>
          <StatusChip
            tone={CHECK_TONE[c.status] ?? "unknown"}
            label={CHECK_LABEL[c.status] ?? humanize(c.status)}
          />
        </li>
      ))}
    </ul>
  );
}

function checklistChip(p: ChecklistProgress & { complete: boolean }): Chip {
  if (p.total === 0) return { tone: "unknown", label: "No checks defined" };
  if (p.complete) return { tone: "positive", label: `All ${p.total} done` };
  const failed = p.open.filter((o) => o.status === "failed").length;
  if (failed > 0)
    return { tone: "negative", label: `${failed} failed · ${p.done}/${p.total} done` };
  return { tone: p.done > 0 ? "progress" : "unknown", label: `${p.done}/${p.total} done` };
}

function ChecklistEditor({
  rows,
  progress,
  editable,
  kind,
  onChanged,
}: {
  rows: ChecklistRow[];
  progress: ChecklistProgress & { complete: boolean };
  editable: boolean;
  kind: "qa" | "seo";
  onChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  if (rows.length === 0)
    return (
      <StatusChip
        tone="unknown"
        label={kind === "seo" ? "No SEO details defined" : "No QA checks defined"}
      />
    );
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusChip {...checklistChip(progress)} />
        {!progress.complete && progress.open.length > 0 && (
          <span className="text-ink-muted">
            Still open: {progress.open.map((o) => o.label).join(", ")}
          </span>
        )}
      </div>
      <ul className="divide-y divide-border rounded-2xl border border-border">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-col gap-2 px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 text-sm">
                <p className="font-semibold">
                  {r.label}
                  {r.mandatory && (
                    <span className="ml-2 text-xs font-semibold text-ink-muted">Mandatory</span>
                  )}
                </p>
                {r.note && (
                  <p className="mt-0.5 break-words whitespace-pre-wrap text-ink-muted">{r.note}</p>
                )}
                {r.evidenceUrl && (
                  <a
                    href={r.evidenceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-brand-blue underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
                  >
                    Evidence <ExternalLink aria-hidden className="size-3" />
                    <span className="sr-only">(opens in a new tab)</span>
                  </a>
                )}
                {r.checkedAt && (
                  <p className="mt-0.5 text-xs text-ink-muted">
                    {r.checkedBy ?? "Someone"} · {relativeTime(r.checkedAt)}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <StatusChip
                  tone={CHECK_TONE[r.status] ?? "unknown"}
                  label={CHECK_LABEL[r.status] ?? humanize(r.status)}
                />
                {editable && editing !== r.id && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setEditing(r.id)}
                    aria-label={`Update ${r.label}`}
                  >
                    Update
                  </Button>
                )}
              </div>
            </div>
            {editing === r.id && (
              <CheckForm
                row={r}
                kind={kind}
                onCancel={() => setEditing(null)}
                onDone={async () => {
                  setEditing(null);
                  await onChanged();
                }}
              />
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CheckForm({
  row,
  kind,
  onCancel,
  onDone,
}: {
  row: ChecklistRow;
  kind: "qa" | "seo";
  onCancel: () => void;
  onDone: () => Promise<void>;
}) {
  const [status, setStatus] = useState<CheckStatus>(row.status === "unrun" ? "passed" : row.status);
  const [note, setNote] = useState(row.note ?? "");
  const [evidenceUrl, setEvidenceUrl] = useState(row.evidenceUrl ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = `check-${row.id}`;
  const noteRequired = NOTE_REQUIRED.has(status);

  function submit(ev: React.FormEvent) {
    ev.preventDefault();
    setError(null);
    if (noteRequired && !note.trim())
      return setError(`Explain why this is ${lowerLabel(CHECK_LABEL[status] ?? "")}.`);
    start(async () => {
      const res = await updateChecklistItem({
        itemId: row.id,
        status,
        note: note.trim() || undefined,
        evidenceUrl: evidenceUrl.trim() || undefined,
      });
      if (!res.ok) return setError(res.error);
      await onDone();
    });
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-xl bg-surface-muted p-3"
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-status`}>Result</Label>
        <Select value={status} onValueChange={(v) => setStatus(v as CheckStatus)}>
          <SelectTrigger id={`${id}-status`} className="w-full bg-surface">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CHECK_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {CHECK_LABEL[s] ?? humanize(s)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-note`}>
          {kind === "seo" ? "Value or note" : "Note"}
          {noteRequired ? " (required)" : " (optional)"}
        </Label>
        <textarea
          id={`${id}-note`}
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={
            kind === "seo"
              ? "e.g. the meta title text, or why it doesn't apply"
              : "What you checked, or why it failed"
          }
          aria-invalid={error && noteRequired && !note.trim() ? true : undefined}
          className="rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-url`}>Evidence link (optional)</Label>
        <Input
          id={`${id}-url`}
          type="url"
          inputMode="url"
          placeholder="https://… (report, screenshot, Lighthouse run)"
          value={evidenceUrl}
          onChange={(e) => setEvidenceUrl(e.target.value)}
          className="bg-surface"
        />
      </div>
      {status === "excluded" && (
        <p className="text-xs text-ink-muted">
          Excluded counts as done only with a reason; it is never shown as passed.
        </p>
      )}
      {error && <Alert>{error}</Alert>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          Save
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

const WORK_ITEM_LABEL: Record<WorkItemType, string> = {
  frontend: "Frontend",
  backend: "Backend",
  integration: "Integration",
  content: "Content",
  design: "Design",
  qa: "QA",
};

/**
 * The developer's own task list. Progress is done/total of these tasks — nobody types a
 * percentage and nothing is estimated by AI. Out-of-scope tasks need a reason and stay listed.
 * Active time needs an estimate before Start; Pause/Resume keep context switches out of the clock.
 */
function WorkItemList({
  pageId,
  items,
  progress,
  editable,
  viewerId,
  onChanged,
}: {
  pageId: string;
  items: Evidence["workItems"];
  progress: PageDetail["measures"]["implementation"];
  editable: boolean;
  viewerId: string;
  onChanged: () => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [type, setType] = useState<WorkItemType>("frontend");
  const [excluding, setExcluding] = useState<string | null>(null);
  const [estimating, setEstimating] = useState<string | null>(null);
  const [estimateDraft, setEstimateDraft] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function act(fn: () => Promise<ActionResult<null>>, after?: () => void) {
    setError(null);
    start(async () => {
      const res = await fn();
      if (!res.ok) return setError(res.error);
      after?.();
      // Let the header chip pick up Start / Pause / Done right away.
      window.dispatchEvent(new Event(TASK_CHANGED_EVENT));
      await onChanged();
    });
  }

  function add(ev: React.FormEvent) {
    ev.preventDefault();
    if (!title.trim()) return setError("Describe the task.");
    act(
      () => addWorkItem({ pageId, title, type }),
      () => setTitle(""),
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusChip {...implementationChip(progress)} />
        <span className="text-ink-muted">
          Counted from ticked tasks. Active time is Start/Pause sessions — estimate required first.
          Verified time is the part backed by activity checks while the timer ran.
        </span>
      </div>
      {items.length > 0 && (
        <ul className="divide-y divide-border rounded-2xl border border-border">
          {items.map((w) => {
            const boxId = `task-${w.id}`;
            const timing = taskTiming(w);
            const running = timing.state === "running";
            const paused = timing.state === "paused";
            return (
              <li key={w.id} className="flex flex-col gap-2 px-4 py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3 text-sm">
                    {editable && !w.excluded ? (
                      <input
                        id={boxId}
                        type="checkbox"
                        checked={w.done}
                        disabled={pending}
                        onChange={(ev) =>
                          act(() =>
                            setWorkItemState({
                              itemId: w.id,
                              state: ev.target.checked ? "done" : "open",
                            }),
                          )
                        }
                        className="size-4 shrink-0 accent-ink focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
                      />
                    ) : null}
                    <label
                      htmlFor={editable && !w.excluded ? boxId : undefined}
                      className={`min-w-0 break-words ${w.excluded ? "text-ink-muted line-through" : ""}`}
                    >
                      {w.title}
                      <span className="ml-2 text-xs font-semibold text-ink-muted">
                        {WORK_ITEM_LABEL[w.type]}
                      </span>
                      {!w.excluded && <TaskTimingNote item={w} />}
                    </label>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                    <StatusChip
                      {...(w.excluded
                        ? { tone: "neutral", label: "Out of scope" }
                        : w.done
                          ? { tone: "positive", label: "Done" }
                          : running
                            ? { tone: "progress", label: "Running" }
                            : paused
                              ? { tone: "attention", label: "Paused" }
                              : { tone: "progress", label: "Open" })}
                    />
                    {editable && (
                      <>
                        {!w.excluded && !w.done && (
                          <>
                            {!w.estimateMinutes && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={pending}
                                onClick={() => {
                                  setEstimating(w.id);
                                  setEstimateDraft("");
                                }}
                                aria-label={`Set estimate for ${w.title}`}
                              >
                                Estimate
                              </Button>
                            )}
                            {w.estimateMinutes && !running && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={pending}
                                onClick={() => act(() => startWorkItem(w.id))}
                                aria-label={paused ? `Resume ${w.title}` : `Start ${w.title}`}
                              >
                                {paused ? "Resume" : "Start"}
                              </Button>
                            )}
                            {running && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={pending}
                                onClick={() => act(() => pauseWorkItem(w.id))}
                                aria-label={`Pause ${w.title}`}
                              >
                                Pause
                              </Button>
                            )}
                          </>
                        )}
                        {w.excluded ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={pending}
                            onClick={() =>
                              act(() => setWorkItemState({ itemId: w.id, state: "open" }))
                            }
                            aria-label={`Bring ${w.title} back into scope`}
                          >
                            Restore
                          </Button>
                        ) : (
                          excluding !== w.id && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={pending}
                              onClick={() => {
                                setExcluding(w.id);
                                setReason("");
                              }}
                              aria-label={`Mark ${w.title} out of scope`}
                            >
                              Exclude
                            </Button>
                          )
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={pending}
                          onClick={() => act(() => removeWorkItem(w.id))}
                          aria-label={`Remove ${w.title}`}
                        >
                          Remove
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                {estimating === w.id && (
                  <form
                    noValidate
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      const mins = Number.parseInt(estimateDraft, 10);
                      if (!Number.isFinite(mins) || mins < 1) {
                        return setError("Enter estimate in minutes (at least 1).");
                      }
                      act(
                        () => setWorkItemEstimate({ itemId: w.id, estimateMinutes: mins }),
                        () => setEstimating(null),
                      );
                    }}
                    className="flex flex-col gap-2 rounded-xl bg-surface-muted p-3 sm:flex-row sm:items-end"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <Label htmlFor={`${boxId}-estimate`}>Estimate (minutes)</Label>
                      <Input
                        id={`${boxId}-estimate`}
                        type="number"
                        min={1}
                        max={60 * 24 * 14}
                        value={estimateDraft}
                        onChange={(ev) => setEstimateDraft(ev.target.value)}
                        placeholder="e.g. 120"
                        className="bg-surface"
                      />
                    </div>
                    <div className="flex gap-2">
                      <Button type="submit" size="sm" disabled={pending}>
                        Save estimate
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setEstimating(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}
                {editable && !w.excluded && (
                  <MissedTime
                    target={{ kind: "task", workItemId: w.id }}
                    label={w.title}
                    onDone={onChanged}
                  />
                )}
                {w.sessions.length > 0 && (
                  <SessionList
                    title={w.title}
                    sessions={w.sessions}
                    viewerId={viewerId}
                    pending={pending}
                    onAdjust={(input) => act(() => adjustWorkItemSession(input))}
                  />
                )}
                {excluding === w.id && (
                  <form
                    noValidate
                    onSubmit={(ev) => {
                      ev.preventDefault();
                      if (!reason.trim()) return setError("Say why this task is out of scope.");
                      act(
                        () => setWorkItemState({ itemId: w.id, state: "excluded", reason }),
                        () => setExcluding(null),
                      );
                    }}
                    className="flex flex-col gap-2 rounded-xl bg-surface-muted p-3"
                  >
                    <Label htmlFor={`${boxId}-reason`}>Why is this out of scope? (required)</Label>
                    <Input
                      id={`${boxId}-reason`}
                      value={reason}
                      onChange={(ev) => setReason(ev.target.value)}
                      placeholder="e.g. client dropped the newsletter form"
                      className="bg-surface"
                    />
                    <div className="flex gap-2">
                      <Button type="submit" size="sm" disabled={pending}>
                        Exclude
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => setExcluding(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {editable ? (
        <form noValidate onSubmit={add} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Label htmlFor={`${pageId}-task-title`}>New task</Label>
            <Input
              id={`${pageId}-task-title`}
              value={title}
              maxLength={300}
              onChange={(ev) => setTitle(ev.target.value)}
              placeholder="e.g. Build hero section, hook up enquiry form"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${pageId}-task-type`}>Type</Label>
            <Select value={type} onValueChange={(v) => setType(v as WorkItemType)}>
              <SelectTrigger id={`${pageId}-task-type`} className="w-full sm:w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WORK_ITEM_TYPES.map((t) => (
                  <SelectItem key={t} value={t}>
                    {WORK_ITEM_LABEL[t]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" size="sm" disabled={pending}>
            Add task
          </Button>
        </form>
      ) : (
        items.length === 0 && (
          <p className="text-sm text-ink-muted">
            The developer on this page lists and ticks off their tasks here.
          </p>
        )
      )}
      {error && <Alert>{error}</Alert>}
    </div>
  );
}

function TaskTimingNote({ item }: { item: Evidence["workItems"][number] }) {
  const t = taskTiming(item);
  const est = formatEstimateMinutes(item.estimateMinutes);
  const bits: string[] = [];
  if (item.estimateMinutes) bits.push(`Est ${est}`);
  if (t.state === "running" || t.state === "paused" || t.state === "finished") {
    const verified =
      t.verifiedMs === null ? "no activity data" : `verified ${formatActive(t.verifiedMs)}`;
    bits.push(`Active ${formatActive(t.ms)} (${verified})`);
    if (t.state !== "finished") bits.push(t.state);
    if (t.overEstimate) bits.push("over estimate");
  } else if (t.state === "finished_unknown_start") bits.push("Start not recorded");
  else if (!item.estimateMinutes) bits.push("Estimate required to start");
  if (bits.length === 0) return null;
  return <span className="block text-xs text-ink-muted tabular-nums">{bits.join(" · ")}</span>;
}

type SessionItem = Evidence["workItems"][number]["sessions"][number];

const timeFmt = new Intl.DateTimeFormat("en", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

/** Local "YYYY-MM-DDTHH:mm" for a datetime-local input. */
function toLocalInput(d: Date) {
  const off = d.getTimezoneOffset() * 60_000;
  return new Date(d.getTime() - off).toISOString().slice(0, 16);
}

/**
 * Every Start→Pause stretch on a task: who, when, clocked vs verified, and how it ended.
 * Idle stops and corrections are labelled, never hidden. The person who ran a closed session
 * can correct its end (with a reason) within 7 days.
 */
function SessionList({
  title,
  sessions,
  viewerId,
  pending,
  onAdjust,
}: {
  title: string;
  sessions: SessionItem[];
  viewerId: string;
  pending: boolean;
  onAdjust: (input: { sessionId: string; endedAt: string; reason: string }) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [end, setEnd] = useState("");
  const [why, setWhy] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const flagged = sessions.filter((s) => s.adjustedAt || s.endReason === "idle").length;

  return (
    <details className="rounded-xl bg-surface-muted px-3 py-2 text-xs">
      <summary className="cursor-pointer font-semibold text-ink-muted focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none">
        {sessions.length} {sessions.length === 1 ? "session" : "sessions"}
        {flagged > 0 && ` · ${flagged} flagged`}
      </summary>
      <ul className="mt-2 flex flex-col gap-2">
        {sessions.map((s) => {
          const start = new Date(s.startedAt);
          const stop = s.endedAt ? new Date(s.endedAt) : null;
          const seg = { startedAt: start, endedAt: stop };
          const verified = verifiedSegmentMs({ ...s, ...seg });
          const mine = s.userId === viewerId;
          const canAdjust =
            mine && !s.manual && stop !== null && now - start.getTime() <= ADJUST_WINDOW_MS;
          return (
            <li key={s.id} className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="tabular-nums">
                  <span className="font-semibold text-ink">{s.userName ?? "Unknown person"}</span>{" "}
                  {timeFmt.format(start)} → {stop ? timeFmt.format(stop) : "now"} ·{" "}
                  {formatActive(segmentMs(seg))} clocked ·{" "}
                  {verified === null ? "no activity data" : `${formatActive(verified)} verified`}
                  {s.activitySource === "tab" && " (tab only)"}
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  {stop === null && <StatusChip tone="progress" label="Running" />}
                  {s.endReason === "idle" && (
                    <StatusChip tone="attention" label="Stopped: no activity" />
                  )}
                  {s.endReason === "reassign" && <StatusChip tone="neutral" label="Reassigned" />}
                  {s.manual ? (
                    <StatusChip tone="attention" label="Added manually · not verified" />
                  ) : (
                    s.adjustedAt && <StatusChip tone="attention" label="Adjusted" />
                  )}
                  {canAdjust && editing !== s.id && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2"
                      disabled={pending}
                      onClick={() => {
                        setEditing(s.id);
                        setEnd(toLocalInput(stop));
                        setWhy("");
                        setLocalError(null);
                      }}
                      aria-label={`Correct the end of your session on ${title} started ${timeFmt.format(start)}`}
                    >
                      Correct end
                    </Button>
                  )}
                </span>
              </div>
              {s.manual && <p className="text-ink-muted">Reason: {s.adjustReason}</p>}
              {s.adjustedAt && !s.manual && (
                <p className="text-ink-muted">
                  Originally ended{" "}
                  {s.originalEndedAt ? timeFmt.format(new Date(s.originalEndedAt)) : "—"}. Reason:{" "}
                  {s.adjustReason}
                </p>
              )}
              {editing === s.id && (
                <form
                  noValidate
                  className="flex flex-col gap-2 rounded-lg bg-surface p-3 sm:flex-row sm:items-end"
                  onSubmit={(ev) => {
                    ev.preventDefault();
                    const at = new Date(end);
                    if (!end || Number.isNaN(at.getTime()))
                      return setLocalError("Pick when you actually stopped.");
                    if (!why.trim()) return setLocalError("Say why the time is being corrected.");
                    setLocalError(null);
                    onAdjust({ sessionId: s.id, endedAt: at.toISOString(), reason: why });
                    setEditing(null);
                  }}
                >
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor={`${s.id}-end`}>Actually stopped at</Label>
                    <Input
                      id={`${s.id}-end`}
                      type="datetime-local"
                      value={end}
                      min={toLocalInput(start)}
                      onChange={(ev) => setEnd(ev.target.value)}
                    />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Label htmlFor={`${s.id}-why`}>Reason (required, shown to your lead)</Label>
                    <Input
                      id={`${s.id}-why`}
                      value={why}
                      maxLength={500}
                      onChange={(ev) => setWhy(ev.target.value)}
                      placeholder="e.g. forgot to pause before lunch"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button type="submit" size="sm" disabled={pending}>
                      Save
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setEditing(null)}
                    >
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
              {editing === s.id && localError && (
                <p role="alert" className="font-semibold text-status-negative">
                  {localError}
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** "Forgot to start": add a stretch of time by hand, with a reason. Flagged, never verified. */
function MissedTime({
  target,
  label,
  onDone,
}: {
  target: Parameters<typeof addMissed>[0]["target"];
  label: string;
  onDone: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [why, setWhy] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const fid = useId();

  if (!open)
    return (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="h-7 w-fit px-2 text-xs"
        onClick={() => {
          const end = new Date();
          setTo(toLocalInput(end));
          setFrom(toLocalInput(new Date(end.getTime() - 60 * 60_000)));
          setWhy("");
          setError(null);
          setOpen(true);
        }}
        aria-label={`Add missed time for ${label}`}
      >
        + Add missed time
      </Button>
    );

  return (
    <form
      noValidate
      className="flex flex-col gap-2 rounded-xl bg-surface-muted p-3 text-xs"
      onSubmit={(ev) => {
        ev.preventDefault();
        const a = new Date(from);
        const b = new Date(to);
        if (!from || !to || Number.isNaN(a.getTime()) || Number.isNaN(b.getTime()))
          return setError("Pick when you started and stopped.");
        if (!why.trim()) return setError("Say why this time wasn't clocked.");
        setError(null);
        start(async () => {
          const r = await addMissed({
            target,
            startedAt: a.toISOString(),
            endedAt: b.toISOString(),
            reason: why,
          });
          if (!r.ok) return setError(r.error);
          setOpen(false);
          await onDone();
        });
      }}
    >
      <p className="text-ink-muted">
        Added time counts as clocked but is marked “added manually · not verified”, and your lead is
        told.
      </p>
      <div className="flex flex-wrap gap-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${fid}-from`}>Started</Label>
          <Input
            id={`${fid}-from`}
            type="datetime-local"
            value={from}
            onChange={(ev) => setFrom(ev.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${fid}-to`}>Stopped</Label>
          <Input
            id={`${fid}-to`}
            type="datetime-local"
            value={to}
            onChange={(ev) => setTo(ev.target.value)}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${fid}-why`}>Reason (required, shown to your lead)</Label>
        <Input
          id={`${fid}-why`}
          value={why}
          maxLength={500}
          onChange={(ev) => setWhy(ev.target.value)}
          placeholder="e.g. worked offline on the train, forgot to start"
        />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          Add time
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      {error && (
        <p role="alert" className="font-semibold text-status-negative">
          {error}
        </p>
      )}
    </form>
  );
}

/**
 * Timer for the stage work itself — designing, building, testing or reviewing this page —
 * for whoever holds the stage (designer, developer, QA, owner). Tasks and bugs have their own.
 */
function StageWorkBar({
  pageId,
  work,
  viewerId,
  onChanged,
}: {
  pageId: string;
  work: NonNullable<PageDetail["stageWork"]>;
  viewerId: string;
  onChanged: () => Promise<void>;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => Date.now());
  const current = work.sessions.filter((s) => s.stage === work.stage);
  const mineRunning = current.some((s) => s.userId === viewerId && s.endedAt === null);
  const clocked = current.reduce(
    (sum, s) =>
      sum +
      segmentMs(
        { startedAt: new Date(s.startedAt), endedAt: s.endedAt ? new Date(s.endedAt) : null },
        new Date(now),
      ),
    0,
  );
  if (!work.stage && work.sessions.length === 0) return null;

  const act = (fn: () => Promise<ActionResult<null>>) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (!r.ok) return setError(r.error);
      window.dispatchEvent(new Event(TASK_CHANGED_EVENT));
      await onChanged();
    });

  return (
    <section
      aria-label="Page work timer"
      className="flex flex-col gap-2 border-b border-border px-6 py-4 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{work.label ? `${work.label} work` : "Page work"}</span>
          {mineRunning && <StatusChip tone="progress" label="Your timer is running" />}
          {work.stage && (
            <span className="text-ink-muted tabular-nums">
              {current.length === 0
                ? "Nothing clocked in this stage yet"
                : `${formatActive(clocked)} clocked in this stage`}
            </span>
          )}
        </div>
        {work.canTime && work.stage && (
          <Button
            type="button"
            size="sm"
            variant={mineRunning ? "outline" : "default"}
            disabled={pending}
            onClick={() =>
              act(() =>
                mineRunning
                  ? pauseWork({ kind: "stage", pageId })
                  : startWork({ kind: "stage", pageId }),
              )
            }
          >
            {mineRunning ? "Pause" : `Start ${lowerLabel(work.label ?? "")} timer`}
          </Button>
        )}
      </div>
      {!work.canTime && work.stage && (
        <p className="text-xs text-ink-muted">
          {work.holderName
            ? work.holderName.includes(", ")
              ? `Only ${work.holderName.replace(/, ([^,]*)$/, " and $1")}, who are on this stage, can start this timer.`
              : `Only ${work.holderName}, who is on this stage, can start this timer.`
            : `No one is on this stage yet. Assign someone to time ${lowerLabel(work.label ?? "")} work.`}
        </p>
      )}
      {work.canTime && work.stage && (
        <MissedTime
          target={{ kind: "stage", pageId }}
          label={`${work.label} work`}
          onDone={onChanged}
        />
      )}
      {work.sessions.length > 0 && (
        <SessionList
          title={`${work.label ?? "page"} work`}
          sessions={work.sessions}
          viewerId={viewerId}
          pending={pending}
          onAdjust={(input) => act(() => adjustWorkItemSession(input))}
        />
      )}
      {error && <Alert>{error}</Alert>}
    </section>
  );
}

/* ---------- Time on page ---------- */

type PageTimeData = Awaited<ReturnType<typeof getPageTime>>;

function PageTime({ pageId, stage }: { pageId: string; stage: Stage }) {
  const [data, setData] = useState<PageTimeData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    loadPageTime(pageId).then((res) => {
      if (!live) return;
      if (res.ok) setData(res.data);
      else setError(res.error);
    });
    return () => {
      live = false;
    };
  }, [pageId, stage]);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Skeleton className="h-24 w-full rounded-2xl" />;
  const { timeline } = data;

  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-ink-muted">
        Calendar time from the activity log — not hours worked.{" "}
        {timeline.finishedAt
          ? `Done ${formatDate(timeline.finishedAt)} after ${formatDuration(timeline.elapsedMs)}.`
          : `${formatDuration(timeline.elapsedMs)} since the page was added.`}{" "}
        {timeline.reworkRounds > 0
          ? `Sent back ${timeline.reworkRounds} ${timeline.reworkRounds === 1 ? "time" : "times"}.`
          : "No rework so far."}
      </p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {TIMED_STAGES.map((s) => (
          <div key={s} className="rounded-xl bg-surface-muted px-3 py-2">
            <dt className="text-xs font-semibold text-ink-muted">{STAGE_LABEL[s]}</dt>
            <dd className="font-bold tabular-nums">
              {timeline.totals[s].visits ? formatDuration(timeline.totals[s].ms) : "Not reached"}
            </dd>
          </div>
        ))}
      </dl>
      <ol className="divide-y divide-border rounded-2xl border border-border">
        {timeline.spans.map((s) => (
          <li
            key={s.start.toString()}
            className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5"
          >
            <span className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="font-semibold">{STAGE_LABEL[s.stage]}</span>
              {s.viaRework && <StatusChip tone="attention" label="Rework" />}
              <span className="text-ink-muted">
                {s.personName ?? (s.personId ? "Unknown person" : "Unassigned")}
              </span>
            </span>
            <span className="text-ink-muted tabular-nums">
              {formatDate(s.start)} → {s.end ? formatDate(s.end) : "now"} · {formatDuration(s.ms)}
              {s.end ? "" : " so far"}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function DefectSummary({ defects }: { defects: Evidence["defects"] }) {
  if (defects.length === 0) return <p className="text-sm text-ink-muted">No defects logged.</p>;
  const counts = new Map<string, number>();
  for (const d of defects) {
    const key = `${d.severity}|${d.status}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return (
    <ul className="flex flex-col gap-2">
      {[...counts].map(([key, n]) => {
        const [severity = "", status = ""] = key.split("|");
        const closed = status === "closed" || status === "wont_fix";
        const blocking = !closed && (severity === "critical" || severity === "major");
        return (
          <li key={key} className="flex items-center justify-between gap-3 text-sm">
            <span>
              <span className="font-semibold tabular-nums">{n}</span>{" "}
              {humanize(severity).toLowerCase()} · {humanize(status).toLowerCase()}
            </span>
            <StatusChip
              {...(closed
                ? { tone: "positive", label: "Closed" }
                : blocking
                  ? { tone: "negative", label: "Blocking" }
                  : { tone: "attention", label: "Open" })}
            />
          </li>
        );
      })}
    </ul>
  );
}

function LinkOrMissing({
  url,
  viewLabel,
  missing,
}: {
  url: string | null;
  viewLabel: string;
  missing: string;
}) {
  if (!url) return <StatusChip tone="unknown" label={missing} />;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-blue underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
    >
      {viewLabel}
      <ExternalLink aria-hidden className="size-3.5" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

function exceptionChip(status: string, expiresAt: Date | null): Chip {
  if (status === "approved" && expiresAt && new Date(expiresAt) <= new Date())
    return { tone: "neutral", label: "Expired" };
  switch (status) {
    case "approved":
      return { tone: "attention", label: "Exception granted" };
    case "rejected":
      return { tone: "negative", label: "Rejected" };
    case "requested":
    case "pending":
      return { tone: "progress", label: "Awaiting decision" };
    default:
      return { tone: "neutral", label: humanize(status) };
  }
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-lg bg-status-negative-soft px-3 py-2 text-sm font-semibold text-status-negative"
    >
      {children}
    </p>
  );
}

/* ---------- Comments & activity ---------- */

function Comments({ comments }: { comments: PageDetail["comments"] }) {
  if (comments.length === 0) return null;
  return (
    <Section title={`Comments · ${comments.length}`}>
      <ul className="flex flex-col gap-3">
        {comments.map((c) => (
          <li key={c.id} className="rounded-xl bg-surface-muted p-3 text-sm">
            <div className="mb-1 flex items-center justify-between gap-2 text-xs text-ink-muted">
              <span className="font-semibold text-ink">{c.author?.name ?? "Unknown"}</span>
              <span>
                {c.visibility === "internal" && (
                  <span className="mr-2 font-semibold">Internal</span>
                )}
                {relativeTime(c.createdAt)}
              </span>
            </div>
            <p className="whitespace-pre-wrap">{c.body}</p>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function ActivityList({ activity }: { activity: PageDetail["activity"] }) {
  if (activity.length === 0) return <p className="text-sm text-ink-muted">No activity yet.</p>;
  return (
    <ol className="flex flex-col gap-4">
      {activity.map((a) => {
        const Icon = a.actorType === "ai" ? Sparkles : a.actorType === "automation" ? Bot : User;
        return (
          <li key={a.id} className="flex gap-3 text-sm">
            <span
              aria-hidden
              className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-muted text-ink"
            >
              <Icon className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p>
                <span className="font-semibold">
                  {a.actorName ??
                    (a.actorType === "automation"
                      ? "Automation"
                      : a.actorType === "ai"
                        ? "AI"
                        : "Someone")}
                </span>{" "}
                {humanize(a.action).toLowerCase()}
                {a.actorType === "ai" && (
                  <StatusChip
                    tone="attention"
                    label="AI suggestion"
                    className="ml-2 align-middle"
                  />
                )}
                {a.actorType === "automation" && (
                  <span className="ml-2 text-xs text-ink-muted">Automation</span>
                )}
              </p>
              {(a.before != null || a.after != null) && (
                <p className="mt-0.5 text-ink-muted">
                  {formatValue(a.before)} → {formatValue(a.after)}
                </p>
              )}
              {a.reason && <p className="mt-0.5">Reason: {a.reason}</p>}
              <p className="mt-0.5 text-xs text-ink-muted">{relativeTime(a.createdAt)}</p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function formatValue(v: unknown): string {
  if (v == null) return "—";
  if (typeof v !== "object") return humanize(String(v));
  return Object.entries(v as Record<string, unknown>)
    .map(
      ([k, val]) =>
        `${humanize(k)}: ${typeof val === "object" && val !== null ? JSON.stringify(val) : String(val)}`,
    )
    .join(", ");
}
