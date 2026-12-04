"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";
import { z } from "zod";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { OwnerCell } from "@/components/owner-cell";
import { StatusChip } from "@/components/status-chip";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatDate, lowerLabel, relativeTime } from "@/lib/display";
import { ROLE_OPTIONS, roleLabel } from "@/lib/roles";
import { LEAD_LABEL, isPageRoleSlot } from "@/lib/team";
import { RoleCapabilities } from "@/components/role-capabilities";
import type { Role } from "@/server/db/schema/enums";
import type { Team } from "@/server/services/team";
import {
  cancelInvitation,
  changeMemberRole,
  inviteMember,
  removeMember,
  setTeamLead,
} from "./actions";

type Member = Team["members"][number];

export function TeamView({ team, currentUserId }: { team: Team; currentUserId: string }) {
  return (
    <div className="mt-6 flex flex-col gap-8">
      {team.can.invite && (
        <InviteForm
          roles={team.can.inviteRoles}
          isAdmin={team.can.manage}
          canSetLead={team.can.setLead}
        />
      )}
      <section aria-labelledby="members-heading">
        <h2 id="members-heading" className="text-base font-bold">
          Members{" "}
          <span className="font-semibold text-ink-muted tabular-nums">· {team.members.length}</span>
        </h2>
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
                  Role
                </th>
                <th scope="col" className="px-4 py-2.5">
                  Team lead
                </th>
                <th scope="col" className="px-4 py-2.5">
                  Joined
                </th>
                {team.can.manage && (
                  <th scope="col" className="px-4 py-2.5">
                    <span className="sr-only">Actions</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {team.members.map((m) => (
                <MemberRow
                  key={m.id}
                  m={m}
                  manage={team.can.manage}
                  setLead={team.can.setLead}
                  self={m.userId === currentUserId}
                />
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-sm text-ink-muted">
          Team leads invite people of their own discipline and add them to projects. They start as
          lead on every project they join.
        </p>
      </section>
      <Invitations
        invitations={team.invitations}
        canCancel={team.can.invite}
        roles={team.can.inviteRoles}
      />
    </div>
  );
}

function MemberRow({
  m,
  manage,
  setLead,
  self,
}: {
  m: Member;
  manage: boolean;
  setLead: boolean;
  self: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function setRole(role: string) {
    setError(null);
    start(async () => {
      const res = await changeMemberRole({ memberId: m.id, role: role as Role });
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  }

  function lead(isLead: boolean) {
    setError(null);
    start(async () => {
      const res = await setTeamLead({ memberId: m.id, isLead });
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  }

  const slot = isPageRoleSlot(m.role) ? m.role : null;
  const roleEditable = manage && !self;

  return (
    <tr className="border-t align-middle">
      <td className="px-4 py-2">
        <OwnerCell owner={{ id: m.userId, name: m.name, image: m.image }} />
        {self && <span className="ml-2 text-xs font-semibold text-ink-muted">(you)</span>}
      </td>
      <td className="px-4 py-2 text-ink-muted">{m.email}</td>
      <td className="px-4 py-2">
        {roleEditable ? (
          <div className="flex flex-col gap-1">
            <Label htmlFor={`role-${m.id}`} className="sr-only">
              Role for {m.name}
            </Label>
            <Select value={m.role} onValueChange={setRole} disabled={pending}>
              <SelectTrigger id={`role-${m.id}`} size="sm" className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLE_OPTIONS.map((r) => (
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
        ) : setLead ? (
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
        {!roleEditable && error && <FormAlert>{error}</FormAlert>}
      </td>
      <td className="px-4 py-2 text-ink-muted tabular-nums">{formatDate(m.joinedAt)}</td>
      {manage && <td className="px-4 py-2 text-right">{!self && <RemoveMember m={m} />}</td>}
    </tr>
  );
}

function RemoveMember({ m }: { m: Member }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit() {
    setError(null);
    start(async () => {
      const res = await removeMember({ memberId: m.id, reason: reason || undefined });
      if (!res.ok) return setError(res.error);
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <Button variant="destructive" size="xs" onClick={() => setOpen(true)}>
        Remove
      </Button>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remove {m.name}?</DialogTitle>
          <DialogDescription>
            They lose access to every project. Pages they own keep them as owner and show the gap
            until you reassign.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="remove-reason">Reason (recorded in the audit log)</Label>
          <textarea
            id="remove-reason"
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="rounded-lg border border-border bg-surface px-3 py-2 text-sm focus-visible:ring-2 focus-visible:ring-brand-blue focus-visible:outline-none"
          />
        </div>
        {error && <FormAlert>{error}</FormAlert>}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline">Keep</Button>
          </DialogClose>
          <Button variant="destructive" onClick={submit} disabled={pending}>
            Remove member
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const inviteSchema = z.object({
  email: z.email("Enter a valid email").max(254),
  role: z.string().min(1, "Pick a role"),
  isLead: z.boolean(),
});
type InviteValues = z.infer<typeof inviteSchema>;

function InviteForm({
  roles: allowed,
  isAdmin,
  canSetLead,
}: {
  roles: Role[];
  isAdmin: boolean;
  canSetLead: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const roles = ROLE_OPTIONS.filter((r) => allowed.includes(r.value));
  const leadOnly = roles.length === 1;
  const form = useForm<InviteValues>({
    resolver: zodResolver(inviteSchema),
    defaultValues: {
      email: "",
      role: allowed.includes("developer") ? "developer" : (allowed[0] ?? ""),
      isLead: false,
    },
  });

  async function onSubmit(v: InviteValues) {
    setError(null);
    setSent(null);
    const asLead = canSetLead && isPageRoleSlot(v.role) && v.isLead;
    const res = await inviteMember({ email: v.email, role: v.role as Role, isLead: asLead });
    if (!res.ok) return setError(res.error);
    setSent(v.email);
    form.reset({ email: "", role: v.role, isLead: false });
    router.refresh();
  }

  const errors = form.formState.errors;
  const pickedRole = useWatch({ control: form.control, name: "role" });
  return (
    <section aria-labelledby="invite-heading" className="rounded-2xl border bg-surface p-5">
      <h2 id="invite-heading" className="text-base font-bold">
        Invite someone
      </h2>
      <p className="mt-1 text-sm text-ink-muted">
        They get an email link, create their own login and join with the role you pick.
        {leadOnly
          ? ` As ${roleLabel(roles[0]?.value)} lead you can invite people of your own discipline.`
          : !isAdmin && " Only org admins can invite admins and project managers."}
      </p>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        noValidate
        className="mt-4 grid gap-4 sm:grid-cols-[1fr_14rem_auto] sm:items-end"
      >
        <Field id="invite-email" label="Email" error={errors.email?.message}>
          <Input
            id="invite-email"
            type="email"
            autoComplete="off"
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? "invite-email-error" : undefined}
            {...form.register("email")}
          />
        </Field>
        <Field id="invite-role" label="Role" error={errors.role?.message}>
          <Controller
            control={form.control}
            name="role"
            render={({ field }) => (
              <Select value={field.value} onValueChange={field.onChange}>
                <SelectTrigger id="invite-role" className="w-full">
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
            )}
          />
        </Field>
        <Button type="submit" disabled={form.formState.isSubmitting}>
          Send invite
        </Button>
      </form>
      {canSetLead && isPageRoleSlot(pickedRole) && (
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-ink"
            {...form.register("isLead")}
          />
          <span>
            <span className="font-semibold">
              Make them the {lowerLabel(LEAD_LABEL[pickedRole])}
            </span>
            <span className="block text-ink-muted">
              Leads assign people of their discipline to pages and can invite their own team.
            </span>
          </span>
        </label>
      )}
      <div className="mt-3">
        <RoleCapabilities role={pickedRole} />
      </div>
      <div className="mt-3" aria-live="polite">
        {error && <FormAlert>{error}</FormAlert>}
        {sent && (
          <p className="text-sm font-semibold text-status-positive">Invitation sent to {sent}.</p>
        )}
      </div>
    </section>
  );
}

function Invitations({
  invitations,
  canCancel,
  roles,
}: {
  invitations: Team["invitations"];
  canCancel: boolean;
  roles: Role[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const grantable = new Set<string>(roles);

  function cancel(id: string) {
    setError(null);
    start(async () => {
      const res = await cancelInvitation(id);
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  }

  return (
    <section aria-labelledby="invites-heading">
      <h2 id="invites-heading" className="text-base font-bold">
        Pending invitations{" "}
        <span className="font-semibold text-ink-muted tabular-nums">· {invitations.length}</span>
      </h2>
      {invitations.length === 0 ? (
        <p className="mt-2 text-sm text-ink-muted">No pending invitations.</p>
      ) : (
        <ul className="mt-3 flex flex-col divide-y rounded-2xl border bg-surface">
          {invitations.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
              <span className="min-w-0 flex-1 truncate font-semibold">{i.email}</span>
              <span className="text-ink-muted">
                {i.isLead && i.role && isPageRoleSlot(i.role)
                  ? LEAD_LABEL[i.role]
                  : roleLabel(i.role)}
              </span>
              {i.expired ? (
                <StatusChip tone="attention" label="Expired — invite again" />
              ) : (
                <StatusChip tone="progress" label={`Sent ${relativeTime(i.createdAt)}`} />
              )}
              {canCancel && grantable.has(i.role ?? "") && (
                <Button variant="outline" size="xs" onClick={() => cancel(i.id)} disabled={pending}>
                  Cancel
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <div className="mt-2">
          <FormAlert>{error}</FormAlert>
        </div>
      )}
    </section>
  );
}
