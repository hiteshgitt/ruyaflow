import type { Role } from "@/server/db/schema/enums";

/** Session-derived context passed explicitly to every service. Never built from client input. */
export type Ctx = {
  userId: string;
  organizationId: string;
  role: Role;
};

export const CAPABILITIES = [
  "project:read",
  "project:manage",
  "page:add",
  "document:write",
  "change:write",
  "change:authorize",
  "client:share",
  "team:assign",
  "page:edit",
  "page:transition",
  "artifact:design",
  "artifact:build",
  "checklist:handoff",
  "checklist:implementation",
  "checklist:qa",
  "checklist:seo",
  "blocker:write",
  "defect:write",
  "defect:triage",
  "exception:request",
  "exception:approve",
  "approval:design",
  "approval:qa",
  "approval:client",
  "approval:release",
  "approval:internal",
  "approval:seo",
  "comment:internal",
  "comment:client",
  "member:manage",
  "audit:read",
] as const;
export type Capability = (typeof CAPABILITIES)[number];

const internal: Capability[] = ["project:read", "comment:internal", "comment:client", "audit:read"];

const GRANTS: Record<Role, ReadonlySet<Capability>> = {
  org_admin: new Set(CAPABILITIES),
  project_manager: new Set(CAPABILITIES.filter((c) => c !== "member:manage")),
  // Owns scope: builds the sitemap, uploads plans, appoints team leads and approves designs
  // before development starts. Never signs off QA, internal review or release.
  business_analyst: new Set<Capability>([
    ...internal,
    "page:add",
    "document:write",
    "change:write",
    "client:share",
    "team:assign",
    "page:edit",
    "page:transition",
    "approval:design",
    "checklist:handoff",
    "blocker:write",
    "exception:request",
  ]),
  designer: new Set<Capability>([
    ...internal,
    "page:edit",
    "page:transition",
    "artifact:design",
    "checklist:handoff",
    "blocker:write",
    "exception:request",
  ]),
  developer: new Set<Capability>([
    ...internal,
    "page:edit",
    "page:transition",
    "artifact:build",
    "checklist:implementation",
    "blocker:write",
    "defect:write",
    "exception:request",
  ]),
  qa: new Set<Capability>([
    ...internal,
    "page:transition",
    "checklist:qa",
    "blocker:write",
    "defect:write",
    "defect:triage",
    "exception:request",
    "approval:qa",
  ]),
  // Optional per project: fills in each page's SEO details and signs them off before go-live.
  seo: new Set<Capability>([
    ...internal,
    "checklist:seo",
    "approval:seo",
    "blocker:write",
    "exception:request",
  ]),
  client_reviewer: new Set<Capability>(["project:read", "comment:client", "approval:client"]),
  viewer: new Set<Capability>(["project:read"]),
};

export function can(ctx: Pick<Ctx, "role">, capability: Capability): boolean {
  return GRANTS[ctx.role].has(capability);
}

export class ForbiddenError extends Error {
  constructor(
    public capability: Capability,
    message = `Missing capability: ${capability}`,
  ) {
    super(message);
    this.name = "ForbiddenError";
  }
}

export function assertCan(ctx: Pick<Ctx, "role">, capability: Capability): void {
  if (!can(ctx, capability)) throw new ForbiddenError(capability);
}

/** Client reviewers only ever see client-visible material. */
export function isInternal(ctx: Pick<Ctx, "role">): boolean {
  return can(ctx, "comment:internal");
}
