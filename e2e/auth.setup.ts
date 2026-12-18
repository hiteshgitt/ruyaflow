import { mkdirSync } from "node:fs";
import path from "node:path";
import { test as setup, expect } from "@playwright/test";
import { STATE, seedPassword } from "./helpers";

const ROLES = { pm: "pm@ruyaflow.local", client: "client@ruyaflow.local" };

for (const [role, email] of Object.entries(ROLES)) {
  setup(`sign in as ${role}`, async ({ request, baseURL }) => {
    mkdirSync(path.dirname(STATE(role)), { recursive: true });
    const res = await request.post("/api/auth/sign-in/email", {
      data: { email, password: seedPassword() },
      headers: { Origin: baseURL ?? "" },
    });
    expect(res.ok(), `sign-in for ${email}: ${res.status()}`).toBe(true);
    await request.storageState({ path: STATE(role) });
  });
}
