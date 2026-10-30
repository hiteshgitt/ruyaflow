"use server";

import { z } from "zod";
import { type ActionResult, parse, run } from "@/server/action-utils";
import { getCtx } from "@/server/auth/session";
import { ROLES } from "@/server/db/schema/enums";
import {
  cancelInvitation as cancelInvitationSvc,
  changeMemberRole as changeMemberRoleSvc,
  inviteMember as inviteMemberSvc,
  removeMember as removeMemberSvc,
  setTeamLead as setTeamLeadSvc,
} from "@/server/services/team";

const id = z.string().min(1).max(64);
const reason = z.string().trim().max(2000).optional();

const inviteInput = z.object({
  email: z.email("Enter a valid email").max(254),
  role: z.enum(ROLES),
  isLead: z.boolean().optional(),
});

export async function inviteMember(
  input: z.input<typeof inviteInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await inviteMemberSvc(ctx, parse(inviteInput, input));
    return null;
  });
}

export async function cancelInvitation(invitationId: string): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    await cancelInvitationSvc(ctx, parse(id, invitationId));
    return null;
  });
}

const roleInput = z.object({ memberId: id, role: z.enum(ROLES), reason });

export async function changeMemberRole(
  input: z.input<typeof roleInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(roleInput, input);
    await changeMemberRoleSvc(ctx, v.memberId, v.role, v.reason);
    return null;
  });
}

const removeInput = z.object({ memberId: id, reason });

export async function removeMember(
  input: z.input<typeof removeInput>,
): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(removeInput, input);
    await removeMemberSvc(ctx, v.memberId, v.reason);
    return null;
  });
}

const leadInput = z.object({ memberId: id, isLead: z.boolean() });

export async function setTeamLead(input: z.input<typeof leadInput>): Promise<ActionResult<null>> {
  return run(async () => {
    const { ctx } = await getCtx();
    const v = parse(leadInput, input);
    await setTeamLeadSvc(ctx, v.memberId, v.isLead);
    return null;
  });
}
