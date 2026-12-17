import type { Role } from "@/server/db/schema/enums";

/**
 * Client-safe role metadata (the enum itself is server-side). Order = privilege, high to low.
 * `can` is the plain-language version of the role's grants in server/auth/permissions.ts —
 * keep the two in step (roles.test.ts checks the key ones).
 */
export const ROLE_OPTIONS: readonly {
  value: Role;
  label: string;
  description: string;
  can: readonly string[];
}[] = [
  {
    value: "org_admin",
    label: "Org admin",
    description: "Everything, including members and settings",
    can: ["Everything a project manager can do", "Invite people, change roles and remove members"],
  },
  {
    value: "project_manager",
    label: "Project manager",
    description: "Scope, assignments, internal review, exceptions",
    can: [
      "Create projects, add pages and assign owners",
      "Name team leads and assign anyone to any page",
      "Do the internal review and mark pages done",
      "Approve or reject gate exceptions",
      "Authorize or reject change requests",
      "Add people to projects and invite team members",
      "See the QA & developer bug report",
    ],
  },
  {
    value: "business_analyst",
    label: "Business analyst",
    description: "Sitemap, plan, staffing and design approval",
    can: [
      "Add the sitemap pages and upload plan documents",
      "Log change requests and estimate their impact",
      "Add designers, developers, QA and SEO to projects and name team leads",
      "Assign the designer, developer, QA and SEO person on each page",
      "Approve designs so pages can go into development",
      "Edit page details and acceptance criteria",
      "Raise blockers and request exceptions",
    ],
  },
  {
    value: "designer",
    label: "Designer",
    description: "Figma links and design handoff",
    can: [
      "Add and update the Figma (design) link on pages",
      "Fill the design handoff checklist",
      "Send designs to the BA for approval",
      "As design lead: assign the designer on each page",
      "Raise blockers and request exceptions",
    ],
  },
  {
    value: "developer",
    label: "Developer",
    description: "Staging links, builds and bug fixes",
    can: [
      "Add and update the staging link on pages",
      "Move pages from development to QA",
      "As dev lead: assign the developer on each page",
      "Work on assigned bugs and mark them fixed",
      "Report bugs and attach screenshots",
      "Raise blockers and request exceptions",
    ],
  },
  {
    value: "qa",
    label: "QA",
    description: "Bug sheet, retests and QA sign-off",
    can: [
      "Report bugs with section and screenshots",
      "Assign bugs to developers",
      "Retest fixed bugs, close them or reopen them",
      "Work through the QA checklist (bugs, frontend, backend, performance…)",
      "Sign off QA so pages go to internal review",
      "As QA lead: assign the tester on each page",
      "See the QA & developer bug report",
    ],
  },
  {
    value: "seo",
    label: "SEO specialist",
    description: "Page SEO details and SEO sign-off",
    can: [
      "Fill each page's SEO details (meta title, description, canonical…)",
      "Sign off SEO so pages can go live",
      "As SEO lead: assign the SEO person on each page",
      "Raise blockers and request exceptions",
    ],
  },
  {
    value: "client_reviewer",
    label: "Client reviewer",
    description: "Shared review scope and approvals only",
    can: [
      "See the pages shared with them",
      "Leave client comments",
      "Approve the versions sent for review",
    ],
  },
  {
    value: "viewer",
    label: "Viewer",
    description: "Read-only access",
    can: ["See projects and pages, without changing anything"],
  },
];

const LABEL = new Map(ROLE_OPTIONS.map((r) => [r.value, r.label]));

export function roleLabel(role: string | null | undefined) {
  return (role && LABEL.get(role as Role)) ?? "Unknown role";
}

/** Roles a non-admin manager may hand out; mirrors server/services/team.ts. */
export function roleOption(role: string | null | undefined) {
  return ROLE_OPTIONS.find((r) => r.value === role);
}
