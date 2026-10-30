import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/organization/access";

/**
 * Better Auth only governs org membership (members, invitations). Delivery capabilities
 * (gates, approvals, exceptions…) live in ./permissions.ts.
 */
export const ac = createAccessControl(defaultStatements);

const memberOnly = ac.newRole({});

export const roles = {
  org_admin: ac.newRole({
    organization: ["update", "delete"],
    member: ["create", "update", "delete"],
    invitation: ["create", "cancel"],
    team: ["create", "update", "delete"],
    ac: ["create", "read", "update", "delete"],
  }),
  project_manager: ac.newRole({ invitation: ["create", "cancel"] }),
  business_analyst: memberOnly,
  designer: memberOnly,
  developer: memberOnly,
  qa: memberOnly,
  client_reviewer: memberOnly,
  viewer: memberOnly,
};
