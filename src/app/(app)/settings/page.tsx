import { Upload } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { OwnerCell } from "@/components/owner-cell";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DesktopAlertsSetting,
  GoogleLink,
  PasswordForm,
  ProfileForm,
} from "@/features/settings/settings-forms";
import { humanize } from "@/lib/display";
import { googleConfigured } from "@/server/auth";
import { can } from "@/server/auth/permissions";
import { getCtx } from "@/server/auth/session";
import { getMyAccountSettings } from "@/server/services/account-settings";

export const metadata: Metadata = { title: "Profile & settings · RuyaFlow" };

export default function SettingsPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-6">
      <Suspense fallback={<Skeleton className="h-96 rounded-2xl" />}>
        <Settings />
      </Suspense>
    </div>
  );
}

function Section({
  id,
  title,
  hint,
  children,
}: {
  id: string;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="rounded-2xl border bg-surface p-5">
      <h2 id={id} className="text-base font-bold">
        {title}
      </h2>
      {hint && <p className="mt-0.5 text-sm text-ink-muted">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

async function Settings() {
  await connection();
  const { ctx, user, org } = await getCtx();
  const s = await getMyAccountSettings(ctx);
  const admin = can(ctx, "project:manage");

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-4">
        <span className="[&_*]:text-base">
          <OwnerCell owner={user} />
        </span>
        <div className="min-w-0">
          <h1 className="text-2xl font-extrabold tracking-tight">Profile &amp; settings</h1>
          <p className="text-sm text-ink-muted">
            {user.email} · {org.name} · {humanize(ctx.role)}
          </p>
        </div>
      </div>

      <Section id="profile" title="Profile" hint="How you appear on pages, timers and reports.">
        <ProfileForm name={user.name} />
      </Section>

      <Section id="signin" title="Signing in">
        <div className="flex flex-col gap-6">
          <div>
            <h3 className="text-sm font-bold">Google</h3>
            <div className="mt-2">
              <GoogleLink linked={s.hasGoogle} available={googleConfigured()} />
            </div>
          </div>
          <div>
            <h3 className="text-sm font-bold">Password</h3>
            <div className="mt-2">
              {s.hasPassword ? (
                <PasswordForm />
              ) : (
                <p className="text-sm text-ink-muted">
                  You sign in with Google and have no RuyaFlow password. To add one, sign out and
                  use &ldquo;Forgot password?&rdquo; with your email.
                </p>
              )}
            </div>
          </div>
        </div>
      </Section>

      <Section
        id="alerts"
        title="Desktop alerts"
        hint="Per browser: set it on each computer you use."
      >
        <DesktopAlertsSetting />
      </Section>

      <Section id="timer" title="Timers">
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm">
          {s.idleWarnMinutes !== null && (
            <li>
              After <strong>{s.idleWarnMinutes} min</strong> with no activity you get &ldquo;Are you
              still working?&rdquo;
            </li>
          )}
          <li>
            After <strong>{s.idleStopMinutes} min</strong> the timer stops by itself and the session
            ends at your last activity.
          </li>
          <li>
            Turn on <strong>Activity check</strong> in the timer bar so time in your editor or
            design tool counts as verified (Chrome and Edge).
          </li>
        </ul>
      </Section>

      {admin && (
        <Section id="org" title={`Organization · ${org.name}`}>
          <div className="flex flex-wrap gap-2">
            <Link
              href="/team"
              className="inline-flex h-9 items-center rounded-full border px-4 text-sm font-semibold hover:bg-surface-muted"
            >
              People &amp; roles
            </Link>
            <Link
              href="/reports"
              className="inline-flex h-9 items-center rounded-full border px-4 text-sm font-semibold hover:bg-surface-muted"
            >
              Reports
            </Link>
            <Link
              href="/projects/import"
              className="inline-flex h-9 items-center gap-2 rounded-full border px-4 text-sm font-semibold hover:bg-surface-muted"
            >
              <Upload aria-hidden className="size-4" />
              Import past projects
            </Link>
          </div>
        </Section>
      )}
    </div>
  );
}
