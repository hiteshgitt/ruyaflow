"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { FormAlert } from "@/components/form-alert";
import { OwnerCell } from "@/components/owner-cell";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RoleCapabilities } from "@/components/role-capabilities";
import { StatusChip } from "@/components/status-chip";
import { relativeTime } from "@/lib/display";
import { ROLE_OPTIONS, roleLabel } from "@/lib/roles";
import { LEAD_LABEL, type PageRoleSlot, isPageRoleSlot } from "@/lib/team";
import { DOCUMENT_ACCEPT, MAX_DOCUMENT_BYTES, formatBytes } from "@/lib/uploads";
import type { Role, SeoOwner } from "@/server/db/schema/enums";
import type { ProjectDocumentRow } from "@/server/services/documents";
import type { Kickoff, ProjectMembers } from "@/server/services/projects";
import {
  addProjectMember,
  clearKickoff,
  recordKickoff,
  setProjectLead,
  setProjectSeoOwner,
  updateProjectMember,
  uploadProjectDocuments,
} from "./actions";

const PROJECT_ROLES = ROLE_OPTIONS.filter((r) => r.value !== "org_admin");
type ProjectRole = Exclude<Role, "org_admin">;

const SEO_OPTIONS: { value: SeoOwner; label: string; hint: string }[] = [
  {
    value: "not_in_scope",
    label: "Not in scope",
    hint: "No SEO work on this website. Pages can finish without SEO details.",
  },
  {
    value: "client_team",
    label: "Client's own SEO team",
    hint: "The client's team supplies the SEO details; add them to the project in the SEO role or record their values yourself.",
  },
  {
    value: "our_team",
    label: "Our SEO team",
    hint: "Our SEO specialist fills in and signs off every page's SEO details.",
  },
];

export function ProjectMembersView({
  projectId,
  seoOwner,
  data,
  documents,
  kickoff,
}: {
  projectId: string;
  seoOwner: SeoOwner;
  data: ProjectMembers;
  documents: ProjectDocumentRow[];
  kickoff: Kickoff;
}) {
  const manage = data.can.manage;
  // PMs staff every role, a BA the delivery disciplines, a team lead only their own discipline.
  const roles = PROJECT_ROLES.filter((r) => data.can.staffRoles.includes(r.value));
  const staff = roles.length > 0;
  return (
    <div className="mt-6 flex flex-col gap-8">
      <Documents projectId={projectId} documents={documents} canUpload={data.can.documents} />
      <KickoffCard projectId={projectId} kickoff={kickoff} />
      <SeoScope projectId={projectId} seoOwner={seoOwner} manage={manage} />
      {staff && <AddMember projectId={projectId} candidates={data.candidates} roles={roles} />}
      <section aria-labelledby="pm-heading">
        <h2 id="pm-heading" className="text-base font-bold">
          On this project{" "}
          <span className="font-semibold text-ink-muted tabular-nums">· {data.members.length}</span>
        </h2>
        <p className="mt-1 text-sm text-ink-muted">
          Team leads assign the person for their discipline on each page; the PM and BA can assign
          anyone.
        </p>
        {data.members.length === 0 ? (
          <p className="mt-2 text-sm text-ink-muted">
            Nobody added yet — pages here can only be owned by admins and PMs.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto rounded-2xl border bg-surface">
            <table className="w-full text-[13px]">
              <thead className="bg-surface-muted text-left text-xs font-semibold text-ink-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5">
                    Person
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    Email
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    Project role
                  </th>
                  <th scope="col" className="px-4 py-2.5">
                    Team lead
                  </th>
                  {staff && (
                    <th scope="col" className="px-4 py-2.5">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {data.members.map((m) => (
                  <MemberRow
                    key={m.id}
                    m={m}
                    staff={staff}
                    canLead={data.can.assignTeam}
                    roles={roles}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {data.orgWide.length > 0 && (
        <section aria-labelledby="ow-heading">
          <h2 id="ow-heading" className="text-base font-bold">
            Access through their organization role
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            Org admins and project managers reach every project. To have one of them also design,
            develop or test here, add them above with that role.
          </p>
          <ul className="mt-3 flex flex-col divide-y rounded-2xl border bg-surface">
            {data.orgWide.map((m) => (
              <li
                key={m.userId}
                className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-[13px]"
              >
                <OwnerCell owner={{ id: m.userId, name: m.name, image: m.image }} />
                <span className="min-w-0 flex-1 truncate text-ink-muted">{m.email}</span>
                <span>{roleLabel(m.role)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

const KICKOFF_LEADS: { slot: PageRoleSlot; required: boolean }[] = [
  { slot: "designer", required: true },
  { slot: "developer", required: true },
  { slot: "qa", required: false },
  { slot: "seo", required: false },
];

/**
 * Kickoff: before anyone is assigned to pages, the BA records that the client approved the plan
 * and sitemap (and how they confirmed), and the PM names the team leads.
 */
function KickoffCard({ projectId, kickoff }: { projectId: string; kickoff: Kickoff }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [withdrawing, setWithdrawing] = useState(false);
  const [reason, setReason] = useState("");
  const recorded = kickoff.approvedAt !== null;

  function record(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await recordKickoff({ projectId, note });
      if (!res.ok) return setError(res.error);
      setNote("");
      router.refresh();
    });
  }

  function withdraw(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const res = await clearKickoff({ projectId, reason });
      if (!res.ok) return setError(res.error);
      setReason("");
      setWithdrawing(false);
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="kickoff-heading" className="rounded-2xl border bg-surface p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="kickoff-heading" className="text-base font-bold">
          Kickoff
        </h2>
        {recorded ? (
          <StatusChip tone="positive" label="Client approved the plan" />
        ) : (
          <StatusChip tone="attention" label="Client plan approval pending" />
        )}
      </div>
      <p className="mt-1 text-sm text-ink-muted">
        The BA confirms the plan and sitemap with the client and records it here. Until then nobody
        can be assigned to pages. Team leads then assign the designer and developer on each page.
      </p>

      {recorded ? (
        <div className="mt-3 text-sm">
          <p>
            <span className="font-semibold">{kickoff.approvedBy ?? "Someone"}</span> recorded it{" "}
            {kickoff.approvedAt && (
              <time dateTime={new Date(kickoff.approvedAt).toISOString()}>
                {relativeTime(kickoff.approvedAt)}
              </time>
            )}
          </p>
          {kickoff.note && (
            <p className="mt-1 whitespace-pre-wrap text-ink-muted">“{kickoff.note}”</p>
          )}
          {kickoff.canRecord &&
            (withdrawing ? (
              <form onSubmit={withdraw} className="mt-3 flex flex-col gap-1.5 sm:max-w-md">
                <Label htmlFor="kickoff-reason">Why withdraw it?</Label>
                <textarea
                  id="kickoff-reason"
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
                />
                <div className="flex gap-2">
                  <Button
                    type="submit"
                    variant="outline"
                    size="sm"
                    disabled={pending || !reason.trim()}
                  >
                    Withdraw approval
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setWithdrawing(false)}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mt-2"
                onClick={() => setWithdrawing(true)}
              >
                Withdraw…
              </Button>
            ))}
        </div>
      ) : kickoff.canRecord ? (
        <form onSubmit={record} className="mt-3 flex flex-col gap-1.5 sm:max-w-md">
          <Label htmlFor="kickoff-note">How did the client approve? (call, email, meeting…)</Label>
          <textarea
            id="kickoff-note"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Email from the client on 28 Oct approving the sitemap v2"
            className="rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
          />
          <Button type="submit" size="sm" className="w-fit" disabled={pending || !note.trim()}>
            Record client approval
          </Button>
        </form>
      ) : (
        <p className="mt-3 text-sm text-ink-muted">
          Waiting for the BA to record the client&apos;s approval.
        </p>
      )}

      <h3 className="mt-5 text-sm font-semibold">Team leads</h3>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2">
        {KICKOFF_LEADS.map(({ slot, required }) => {
          const names = kickoff.leads[slot];
          return (
            <li key={slot} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="w-24 font-semibold">{LEAD_LABEL[slot]}</span>
              {names.length > 0 ? (
                <span>{names.join(", ")}</span>
              ) : (
                <StatusChip
                  tone={required ? "attention" : "neutral"}
                  label={required ? "Not set" : "Not set · optional"}
                />
              )}
            </li>
          );
        })}
      </ul>
      <div className="mt-3" aria-live="polite">
        {error && <FormAlert>{error}</FormAlert>}
      </div>
    </section>
  );
}

function SeoScope({
  projectId,
  seoOwner,
  manage,
}: {
  projectId: string;
  seoOwner: SeoOwner;
  manage: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const current = SEO_OPTIONS.find((o) => o.value === seoOwner) ?? SEO_OPTIONS[0];

  function change(owner: SeoOwner) {
    setError(null);
    setNotice(null);
    start(async () => {
      const res = await setProjectSeoOwner({ projectId, owner });
      if (!res.ok) return setError(res.error);
      if (res.data.addedChecks > 0)
        setNotice(
          `Added ${res.data.addedChecks} SEO details to fill in across this project's pages.`,
        );
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="seo-heading" className="rounded-2xl border bg-surface p-5">
      <h2 id="seo-heading" className="text-base font-bold">
        SEO
      </h2>
      <p className="mt-1 text-sm text-ink-muted">
        When SEO is in scope, every page needs its SEO details done and an SEO sign-off before it
        can be marked done.
      </p>
      {manage ? (
        <div className="mt-4 flex flex-col gap-1.5 sm:max-w-sm">
          <Label htmlFor="seo-owner">Who handles SEO</Label>
          <Select value={seoOwner} onValueChange={(v) => change(v as SeoOwner)} disabled={pending}>
            <SelectTrigger id="seo-owner" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SEO_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <p className="mt-3 text-sm font-semibold">{current.label}</p>
      )}
      <p className="mt-2 text-sm text-ink-muted">{current.hint}</p>
      <div className="mt-3" aria-live="polite">
        {error && <FormAlert>{error}</FormAlert>}
        {notice && <p className="text-sm font-semibold">{notice}</p>}
      </div>
    </section>
  );
}

function MemberRow({
  m,
  staff,
  canLead,
  roles,
}: {
  m: ProjectMembers["members"][number];
  staff: boolean;
  canLead: boolean;
  roles: typeof PROJECT_ROLES;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function update(role: ProjectRole | null) {
    setError(null);
    start(async () => {
      const res = await updateProjectMember({ projectMemberId: m.id, role });
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  }

  function lead(isLead: boolean) {
    setError(null);
    start(async () => {
      const res = await setProjectLead({ projectMemberId: m.id, isLead });
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  }

  // Rows outside the roles you staff (a BA on a PM row, a lead on another discipline) are read-only.
  const editable = staff && roles.some((r) => r.value === m.role);
  const slot = isPageRoleSlot(m.role) ? m.role : null;

  return (
    <tr className="border-t align-middle">
      <td className="px-4 py-2">
        <OwnerCell owner={{ id: m.userId, name: m.name, image: m.image }} />
      </td>
      <td className="px-4 py-2 text-ink-muted">{m.email}</td>
      <td className="px-4 py-2">
        {editable ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`prole-${m.id}`} className="sr-only">
              Project role for {m.name}
            </Label>
            <Select
              value={m.role}
              onValueChange={(v) => update(v as ProjectRole)}
              disabled={pending}
            >
              <SelectTrigger id={`prole-${m.id}`} size="sm" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {error && <FormAlert>{error}</FormAlert>}
          </div>
        ) : (
          roleLabel(m.role)
        )}
      </td>
      <td className="px-4 py-2">
        {!slot ? (
          <span className="text-ink-muted">—</span>
        ) : canLead ? (
          <Button
            variant={m.isLead ? "default" : "outline"}
            size="xs"
            aria-pressed={m.isLead}
            onClick={() => lead(!m.isLead)}
            disabled={pending}
          >
            {m.isLead ? LEAD_LABEL[slot] : "Make lead"}
            <span className="sr-only"> ({m.name})</span>
          </Button>
        ) : m.isLead ? (
          <span className="font-semibold">{LEAD_LABEL[slot]}</span>
        ) : (
          <span className="text-ink-muted">No</span>
        )}
        {!editable && error && <FormAlert>{error}</FormAlert>}
      </td>
      {staff && (
        <td className="px-4 py-2 text-right">
          {editable && (
            <Button variant="destructive" size="xs" onClick={() => update(null)} disabled={pending}>
              Remove<span className="sr-only"> {m.name} from project</span>
            </Button>
          )}
        </td>
      )}
    </tr>
  );
}

function AddMember({
  projectId,
  candidates,
  roles,
}: {
  projectId: string;
  candidates: ProjectMembers["candidates"];
  roles: typeof PROJECT_ROLES;
}) {
  const router = useRouter();
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<ProjectRole | "">("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function pick(id: string) {
    setUserId(id);
    // Default the project role to the person's org role — usually what you want.
    const org = candidates.find((c) => c.userId === id)?.role;
    if (org && roles.some((r) => r.value === org)) setRole(org as ProjectRole);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!userId || !role) return setError("Pick a person and a role");
    setError(null);
    start(async () => {
      const res = await addProjectMember({ projectId, userId, role });
      if (!res.ok) return setError(res.error);
      setUserId("");
      setRole("");
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="add-heading" className="rounded-2xl border bg-surface p-5">
      <h2 id="add-heading" className="text-base font-bold">
        Add someone to this project
      </h2>
      <p className="mt-1 text-sm text-ink-muted">
        {candidates.length === 0
          ? `Everyone in your organization who can join as ${roles.map((r) => r.label).join(", ")} is already here. `
          : "Not in the list yet? "}
        <a href="/team" className="font-semibold underline underline-offset-4">
          Invite them from Team
        </a>
        , then add them here.
      </p>
      {candidates.length > 0 && (
        <form
          onSubmit={submit}
          className="mt-4 grid gap-4 sm:grid-cols-[1fr_14rem_auto] sm:items-end"
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="add-person">Person</Label>
            <Select value={userId} onValueChange={pick}>
              <SelectTrigger id="add-person" className="w-full">
                <SelectValue placeholder="Choose a team member" />
              </SelectTrigger>
              <SelectContent>
                {candidates.map((c) => (
                  <SelectItem key={c.userId} value={c.userId}>
                    {c.name} · {roleLabel(c.role)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="add-role">Project role</Label>
            <Select value={role} onValueChange={(v) => setRole(v as ProjectRole)}>
              <SelectTrigger id="add-role" className="w-full">
                <SelectValue placeholder="Choose a role" />
              </SelectTrigger>
              <SelectContent>
                {roles.map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    {r.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" disabled={pending}>
            Add to project
          </Button>
        </form>
      )}
      {role && (
        <div className="mt-3">
          <RoleCapabilities role={role} heading={`On this project, a ${roleLabel(role)} can:`} />
        </div>
      )}
      <div className="mt-3" aria-live="polite">
        {error && <FormAlert>{error}</FormAlert>}
      </div>
    </section>
  );
}

/** Sitemap, scope, plan and brief files the BA shares with the team before design starts. */
function Documents({
  projectId,
  documents,
  canUpload,
}: {
  projectId: string;
  documents: ProjectDocumentRow[];
  canUpload: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const files = fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
    setNotice(null);
    if (files.length === 0) return setError("Choose at least one file");
    const big = files.find((f) => f.size > MAX_DOCUMENT_BYTES);
    if (big) return setError(`${big.name} is over ${formatBytes(MAX_DOCUMENT_BYTES)}`);
    setError(null);
    start(async () => {
      const res = await uploadProjectDocuments(fd);
      if (!res.ok) return setError(res.error);
      form.reset();
      setNotice(`Uploaded ${res.data.count} ${res.data.count === 1 ? "file" : "files"}.`);
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="docs-heading" className="rounded-2xl border bg-surface p-5">
      <h2 id="docs-heading" className="text-base font-bold">
        Plan &amp; documents{" "}
        <span className="font-semibold text-ink-muted tabular-nums">· {documents.length}</span>
      </h2>
      <p className="mt-1 text-sm text-ink-muted">
        Sitemap, scope, project plan and content briefs. Visible to the internal team only, never to
        the client.
      </p>
      {canUpload && (
        <form onSubmit={submit} className="mt-4 flex flex-wrap items-end gap-3">
          <input type="hidden" name="projectId" value={projectId} />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Label htmlFor="doc-files">Files</Label>
            <input
              id="doc-files"
              name="files"
              type="file"
              multiple
              accept={DOCUMENT_ACCEPT}
              aria-describedby="doc-files-hint"
              className="text-sm file:mr-3 file:rounded-full file:border file:bg-surface file:px-3 file:py-1 file:text-sm file:font-semibold"
            />
            <p id="doc-files-hint" className="text-xs text-ink-muted">
              PDF, images, Word, Excel or PowerPoint · up to {formatBytes(MAX_DOCUMENT_BYTES)} each
            </p>
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? "Uploading…" : "Upload"}
          </Button>
        </form>
      )}
      <div className="mt-3" aria-live="polite">
        {error && <FormAlert>{error}</FormAlert>}
        {notice && <p className="text-sm font-semibold">{notice}</p>}
      </div>
      {documents.length === 0 ? (
        <p className="mt-3 text-sm text-ink-muted">
          No documents yet.{canUpload ? " Start with the sitemap and project plan." : ""}
        </p>
      ) : (
        <ul className="mt-3 flex flex-col divide-y rounded-xl border">
          {documents.map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-[13px]"
            >
              <a
                href={`/api/documents/${d.id}`}
                target="_blank"
                rel="noopener"
                className="min-w-0 flex-1 truncate font-semibold underline underline-offset-4"
              >
                {d.fileName}
              </a>
              <span className="text-ink-muted tabular-nums">{formatBytes(d.size)}</span>
              <span className="text-ink-muted">
                {d.uploadedBy ?? "Former member"} ·{" "}
                <time dateTime={new Date(d.createdAt).toISOString()}>
                  {new Date(d.createdAt).toLocaleDateString(undefined, {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </time>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
