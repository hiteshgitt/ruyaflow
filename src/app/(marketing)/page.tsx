import {
  Bug,
  ClipboardCheck,
  FileCheck2,
  GitBranch,
  History,
  Link2,
  ListChecks,
  Lock,
  Sparkle,
  Search,
  ShieldCheck,
  Timer,
  Users,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Scribble } from "@/components/scribble";
import { StatusChip } from "@/components/status-chip";
import { CtaLink } from "@/features/marketing/cta-link";
import { Eyebrow } from "@/features/marketing/eyebrow";
import type { Tone } from "@/lib/display";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: { absolute: "RuyaFlow — evidence-driven website delivery for agencies" },
  description:
    "Track every website page from design to launch with gated stages, a real bug sheet, QA sign-off and version-bound client approvals. Built by RuyaLab.",
  openGraph: {
    title: "RuyaFlow — ship websites on evidence, not on “nearly done”",
    description:
      "Every page moves design → development → QA → internal review → done, with proof at each gate.",
    type: "website",
  },
};

export default function HomePage() {
  return (
    <>
      <Hero />
      <ProofStrip />
      <Handoff />
      <Problem />
      <HowItWorks />
      <Stats />
      <Features />
      <Roles />
      <CtaBand />
    </>
  );
}

/* ---------------------------------------------------------------- hero */

const REGISTER: {
  key: string;
  name: string;
  stage: string;
  stageTone: Tone;
  dev: string;
  qa: [Tone, string];
  approval: [Tone, string];
}[] = [
  {
    key: "PG-001",
    name: "Home",
    stage: "Done",
    stageTone: "positive",
    dev: "12/12",
    qa: ["positive", "No open bugs"],
    approval: ["positive", "Approved v4"],
  },
  {
    key: "PG-004",
    name: "Admissions",
    stage: "QA",
    stageTone: "progress",
    dev: "9/9",
    qa: ["negative", "1 major bug"],
    approval: ["neutral", "Not requested"],
  },
  {
    key: "PG-007",
    name: "Careers",
    stage: "Development",
    stageTone: "progress",
    dev: "5/8",
    qa: ["unknown", "Not tested"],
    approval: ["neutral", "Not requested"],
  },
  {
    key: "PG-009",
    name: "Contact",
    stage: "Design",
    stageTone: "attention",
    dev: "0/4",
    qa: ["unknown", "Not tested"],
    approval: ["attention", "Waiting on client"],
  },
];

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-0 hero-glow" />
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-grid" />
      <div className="relative grid w-full grid-cols-1 items-center gap-12 px-gutter pt-16 pb-section lg:min-h-[min(calc(100svh-8rem),52rem)] lg:grid-cols-12 lg:gap-x-8 lg:py-16">
        <div className="animate-rise lg:col-span-5">
          <p className="inline-flex items-center gap-2 rounded-full border border-border-strong bg-surface px-3 py-1 text-xs font-bold">
            <span aria-hidden className="size-2 rounded-full bg-brand-green" />
            For web agencies shipping client websites
          </p>
          <h1 className="mt-6 text-hero font-extrabold tracking-tight">
            Ship websites on <Scribble>evidence</Scribble>, not on “nearly done”.
          </h1>
          <p className="mt-6 max-w-xl text-lg text-ink-muted">
            RuyaFlow tracks every page of a client website from design to launch. Each stage has a
            gate, every bug has an owner, and approvals are tied to the exact version the client
            saw.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <CtaLink href="/demo" size="lg">
              Book a demo
            </CtaLink>
            <Link
              href="#how"
              className="rounded-full border border-border-strong bg-surface px-6 py-3 font-semibold hover:bg-surface-muted"
            >
              See how it works
            </Link>
          </div>
        </div>

        <div className="relative lg:col-span-7 lg:pt-12 lg:pb-28 lg:pl-8">
          <figure
            className="animate-rise rounded-3xl border bg-surface p-3 shadow-lift sm:p-4"
            style={{ "--i": 2 } as React.CSSProperties}
          >
            <figcaption className="flex items-center gap-3 px-2 pb-3 text-sm">
              <span className="font-extrabold">Page register · University website</span>
              <span className="text-xs text-ink-muted">Sample data</span>
            </figcaption>
            <div className="overflow-x-auto rounded-2xl border">
              <table className="w-full min-w-[28rem] text-left text-[0.8125rem]">
                <thead className="bg-surface-muted text-xs text-ink-muted">
                  <tr>
                    <th scope="col" className="px-2.5 py-2 font-semibold">
                      Page
                    </th>
                    <th scope="col" className="px-2.5 py-2 font-semibold">
                      Stage
                    </th>
                    <th scope="col" className="px-2.5 py-2 font-semibold">
                      Dev tasks
                    </th>
                    <th scope="col" className="px-2.5 py-2 font-semibold">
                      QA
                    </th>
                    <th scope="col" className="px-2.5 py-2 font-semibold">
                      Approval
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {REGISTER.map((r) => (
                    <tr key={r.key} className="border-t">
                      <th scope="row" className="px-2.5 py-2 font-semibold whitespace-nowrap">
                        <span className="block text-xs font-medium whitespace-nowrap text-ink-muted tabular-nums">
                          {r.key}
                        </span>
                        {r.name}
                      </th>
                      <td className="px-2.5 py-2.5">
                        <StatusChip tone={r.stageTone} label={r.stage} />
                      </td>
                      <td className="px-2.5 py-2.5 font-semibold tabular-nums">{r.dev}</td>
                      <td className="px-2.5 py-2.5">
                        <StatusChip tone={r.qa[0]} label={r.qa[1]} />
                      </td>
                      <td className="px-2.5 py-2.5">
                        <StatusChip tone={r.approval[0]} label={r.approval[1]} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </figure>

          {/* Floating evidence: desktop only, the register above already carries the same facts. */}
          <div
            aria-hidden
            className="absolute bottom-0 -left-4 hidden w-[19rem] animate-rise rounded-2xl border bg-surface p-4 shadow-lift lg:block"
            style={{ "--i": 5 } as React.CSSProperties}
          >
            <p className="flex items-center gap-2 text-xs font-bold text-ink-muted">
              <Lock className="size-3.5" />
              Gate · QA → Internal review
            </p>
            <p className="mt-2 font-extrabold tracking-tight">PG-004 Admissions</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <StatusChip tone="negative" label="Blocked" />
              <span className="text-xs text-ink-muted">1 major bug open</span>
            </div>
          </div>
          <div
            aria-hidden
            className="absolute top-0 right-4 hidden size-28 rotate-[-10deg] animate-rise place-items-center rounded-full border-2 border-dashed border-ink/30 bg-brand-green text-center text-xs leading-tight font-extrabold tracking-wide text-on-brand uppercase shadow-lift lg:grid"
            style={{ "--i": 6 } as React.CSSProperties}
          >
            <span>
              Client
              <br />
              approved
              <span className="mt-1 block text-lg tracking-tight normal-case">v4</span>
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------- proof strip */

// Product capabilities only: no customer logos or testimonials until they are real.
const PROOF = [
  "Gated stages",
  "Version-bound approvals",
  "A real bug sheet",
  "QA sign-off checklist",
  "Figma & staging links",
  "Audit trail on every move",
  "Isolated agency data",
];

function ProofStrip() {
  return (
    <section aria-label="What RuyaFlow covers" className="border-y bg-surface">
      <ul className="flex w-full flex-wrap items-center justify-center gap-x-8 gap-y-3 px-gutter py-6 text-sm font-bold lg:justify-between">
        {PROOF.map((p) => (
          <li key={p} className="flex items-center gap-2 whitespace-nowrap">
            <Sparkle aria-hidden className="size-3.5 text-brand-orange" />
            {p}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------- handoff */

const PIPELINE: {
  role: string;
  action: string;
  detail: string;
  tile: string;
  status: [Tone, string];
}[] = [
  {
    role: "BA",
    action: "Gets client sign-off",
    detail: "Kickoff and design approval recorded",
    tile: "bg-brand-yellow text-on-brand",
    status: ["positive", "Design approved"],
  },
  {
    role: "Designer",
    action: "Links the Figma",
    detail: "Frame attached to the page row",
    tile: "bg-brand-blue text-ink-inverse",
    status: ["positive", "Figma linked"],
  },
  {
    role: "Developer",
    action: "Ships to staging",
    detail: "9 of 9 dev tasks done, staging URL added",
    tile: "bg-brand-orange text-on-brand",
    status: ["positive", "On staging"],
  },
  {
    role: "QA",
    action: "Runs the checks",
    detail: "Checklist run, one bug filed with steps",
    tile: "bg-brand-green text-on-brand",
    status: ["negative", "1 major bug"],
  },
  {
    role: "PM",
    action: "Approves the release",
    detail: "Waits for the QA gate to pass",
    tile: "bg-ink text-ink-inverse",
    status: ["neutral", "Not started"],
  },
];

function Handoff() {
  return (
    <section aria-labelledby="handoff-title" className="w-full px-gutter py-section">
      <div className="grid reveal gap-6 lg:grid-cols-12 lg:items-end lg:gap-8">
        <div className="lg:col-span-6">
          <Eyebrow n="01">The handoff</Eyebrow>
          <h2 id="handoff-title" className="mt-4 text-display font-extrabold tracking-tight">
            One page, five hands, zero guesswork.
          </h2>
        </div>
        <p className="max-w-xl text-lg text-ink-muted lg:col-span-5 lg:col-start-8">
          Follow <span className="font-bold whitespace-nowrap text-ink">PG-004 Admissions</span>.
          Every handoff leaves evidence on the page, so the next person knows exactly what they’re
          getting.
        </p>
      </div>

      {/* Stage tracker: decorative, the cards below carry every fact as text. */}
      <div aria-hidden className="relative mt-14 hidden grid-cols-5 gap-6 lg:grid">
        <span className="absolute inset-x-[10%] top-1/2 border-t-2 border-dashed border-border-strong" />
        {PIPELINE.map((p) => (
          <span
            key={p.role}
            className="relative mx-auto size-3 rounded-full bg-border-strong ring-4 ring-canvas"
          />
        ))}
        <span className="absolute top-1/2 animate-travel flex -translate-x-1/2 -translate-y-1/2 items-center gap-2">
          <span className="size-5 rounded-full bg-brand-orange ring-4 ring-canvas" />
        </span>
      </div>

      <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5 lg:gap-6">
        {PIPELINE.map((p, i) => (
          <li
            key={p.role}
            className="relative flex reveal flex-col rounded-3xl border bg-surface p-5 shadow-lift"
          >
            <div className="flex items-center gap-3">
              <span
                aria-hidden
                className={cn(
                  "grid size-12 place-items-center rounded-full font-extrabold",
                  p.tile,
                )}
              >
                {p.role.slice(0, 2)}
              </span>
              <span className="rounded-full bg-ink px-3 py-1 text-xs font-bold text-ink-inverse">
                {p.role}
              </span>
            </div>
            <p className="mt-5 text-lg font-extrabold tracking-tight">{p.action}</p>
            <p className="mt-1 flex-1 text-sm text-ink-muted">{p.detail}</p>
            <StatusChip tone={p.status[0]} label={p.status[1]} className="mt-5 self-start" />
            {i < PIPELINE.length - 1 && (
              <span
                className={cn(
                  "absolute top-1/2 -right-[1.625rem] z-10 hidden size-7 -translate-y-1/2 place-items-center rounded-full border bg-canvas lg:grid",
                  i === 3 ? "text-status-negative" : "text-status-positive",
                )}
              >
                {i === 3 ? (
                  <Lock aria-hidden className="size-3.5" />
                ) : (
                  <ShieldCheck aria-hidden className="size-3.5" />
                )}
                <span className="sr-only">{i === 3 ? "Gate blocked" : "Gate passed"}</span>
              </span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ------------------------------------------------------------- problem */

function Problem() {
  return (
    <section
      aria-labelledby="problem-title"
      className="grid w-full gap-10 px-gutter pb-section lg:grid-cols-12 lg:gap-8"
    >
      <div className="reveal lg:col-span-5">
        <Eyebrow n="02">The problem</Eyebrow>
        <h2 id="problem-title" className="mt-4 text-display font-extrabold tracking-tight">
          “It’s 90% done” is not a status.
        </h2>
        <p className="mt-4 max-w-xl text-lg text-ink-muted">
          Spreadsheets and task boards let people self-report progress. Launch day then finds the
          placeholder copy, the untested form and the design the client never approved.
        </p>
      </div>
      <div className="grid gap-5 md:grid-cols-2 lg:col-span-7">
        <div className="reveal rounded-3xl border-2 border-dashed border-border-strong bg-surface-muted p-6">
          <p className="text-sm font-bold text-ink-muted">The usual tracker</p>
          <p className="mt-4 text-5xl font-extrabold tracking-tight text-ink-muted">90%</p>
          <ul className="mt-4 flex flex-col gap-2 text-sm text-ink-muted">
            <li>• One number, nobody knows what it means</li>
            <li>• Bugs live in chat threads</li>
            <li>• “Client approved” — which version?</li>
          </ul>
        </div>
        <div className="reveal rounded-3xl border bg-surface p-6 shadow-lift">
          <p className="text-sm font-bold">The same page in RuyaFlow</p>
          <dl className="mt-4 grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-3 text-sm">
            <dt className="text-ink-muted">Dev tasks</dt>
            <dd className="font-bold tabular-nums">9 of 10 done</dd>
            <dt className="text-ink-muted">QA checks</dt>
            <dd>
              <StatusChip tone="unknown" label="Performance not run" />
            </dd>
            <dt className="text-ink-muted">Bugs</dt>
            <dd>
              <StatusChip tone="negative" label="1 major open" />
            </dd>
            <dt className="text-ink-muted">Client approval</dt>
            <dd>
              <StatusChip tone="attention" label="v3 approved · v4 needs review" />
            </dd>
            <dt className="text-ink-muted">Release gate</dt>
            <dd>
              <StatusChip tone="negative" label="Blocked — 2 reasons" />
            </dd>
          </dl>
        </div>
      </div>
    </section>
  );
}

/* --------------------------------------------------------- how it works */

const STAGES = [
  {
    name: "Design",
    gate: "BA records the client’s design approval",
    tone: "bg-brand-yellow text-on-brand",
  },
  {
    name: "Development",
    gate: "Staging link and every dev task accounted for",
    tone: "bg-brand-blue text-ink-inverse",
  },
  {
    name: "QA",
    gate: "No open critical or major bugs, checklist signed",
    tone: "bg-brand-orange text-on-brand",
  },
  {
    name: "Internal review",
    gate: "PM approves the exact build version",
    tone: "bg-brand-green text-on-brand",
  },
  {
    name: "Done",
    gate: "Ready to go live, with the audit trail to prove it",
    tone: "bg-night-ink text-night",
  },
];

function HowItWorks() {
  return (
    <section id="how" aria-labelledby="how-title" className="w-full scroll-mt-20 px-gutter">
      <div className="relative overflow-hidden rounded-[2.5rem] bg-night p-panel text-night-ink">
        <div
          aria-hidden
          className="pointer-events-none absolute -top-[16rem] -right-[10rem] size-[40rem] rounded-full bg-brand-blue/25 blur-3xl"
        />
        <div className="relative grid reveal gap-6 lg:grid-cols-12 lg:items-end lg:gap-8">
          <div className="lg:col-span-6">
            <Eyebrow n="03" className="text-night-muted">
              How it works
            </Eyebrow>
            <h2 id="how-title" className="mt-4 text-display font-extrabold tracking-tight">
              Five stages. A gate at every step.
            </h2>
          </div>
          <p className="max-w-xl text-lg text-night-muted lg:col-span-5 lg:col-start-8">
            A page only moves forward when its gate passes. If it can’t, RuyaFlow lists exactly
            what’s missing. Skipping a gate needs a recorded exception from a manager, with a reason
            and an expiry.
          </p>
        </div>
        <ol className="relative mt-12 grid gap-4 md:grid-cols-5">
          {STAGES.map((s, i) => (
            <li
              key={s.name}
              className="flex reveal flex-col rounded-3xl border border-night-ink/10 bg-night-ink/5 p-5"
            >
              <span
                className={cn(
                  "grid size-9 place-items-center rounded-full text-sm font-extrabold",
                  s.tone,
                )}
              >
                {i + 1}
              </span>
              <p className="mt-6 text-lg font-extrabold tracking-tight">{s.name}</p>
              <p className="mt-2 text-sm text-night-muted">
                <span className="font-semibold text-night-ink">Gate: </span>
                {s.gate}
              </p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* --------------------------------------------------------------- stats */

const STAT_TILES = [
  {
    value: "6",
    label: "separate measures per page, never one blended %",
    className: "bg-brand-blue text-ink-inverse",
  },
  {
    value: "0",
    label: "silent failures — unrun checks stay visible",
    className: "bg-brand-yellow text-on-brand",
  },
  {
    value: "1:1",
    label: "every approval tied to the version reviewed",
    className: "bg-brand-orange text-on-brand",
  },
  {
    value: "100%",
    label: "of gate moves, approvals and exceptions audited",
    className: "bg-brand-green text-on-brand",
  },
];

function Stats() {
  return (
    <section aria-label="RuyaFlow in numbers" className="w-full px-gutter py-section">
      <ul className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {STAT_TILES.map((t) => (
          <li key={t.value} className={cn("reveal rounded-3xl p-6 pt-10 scalloped", t.className)}>
            <p className="text-hero font-extrabold tracking-tight tabular-nums">{t.value}</p>
            <p className="mt-3 text-sm font-semibold">{t.label}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------ features */

const FEATURES = [
  {
    icon: ListChecks,
    title: "Page register",
    body: "One row per page with stage, owner, dev tasks, QA, approval and release gate side by side.",
  },
  {
    icon: Search,
    title: "Sitemap from day one",
    body: "The BA builds the sitemap and uploads plans. Near-duplicate pages are flagged before they’re created.",
  },
  {
    icon: Link2,
    title: "Figma and staging links",
    body: "Designers attach the Figma frame, developers the staging URL. One click from the register.",
  },
  {
    icon: Bug,
    title: "A real bug sheet",
    body: "Severity, section, steps, screenshots, assignee and full history, with reports for QA and developers.",
  },
  {
    icon: ClipboardCheck,
    title: "QA sign-off checklist",
    body: "Functional, responsive, performance, accessibility, SEO. “Not run” never looks like “passed”.",
  },
  {
    icon: FileCheck2,
    title: "Version-bound approvals",
    body: "New design or build version? Earlier approvals drop back to review automatically.",
  },
  {
    icon: Timer,
    title: "Time on page",
    body: "Start and finish stamps on tasks plus stage history show where the days actually went.",
  },
  {
    icon: History,
    title: "Full audit trail",
    body: "Who moved what, when, from which value to which, and why. Written with the change itself.",
  },
  {
    icon: Lock,
    title: "Private by design",
    body: "Each agency’s data is isolated. Clients see only what you share with them — never internal notes.",
  },
];

function Features() {
  return (
    <section
      id="features"
      aria-labelledby="features-title"
      className="grid w-full scroll-mt-20 gap-10 px-gutter pb-section lg:grid-cols-12 lg:gap-8"
    >
      <div className="lg:col-span-4">
        <div className="reveal lg:sticky lg:top-24">
          <Eyebrow n="04">Features</Eyebrow>
          <h2 id="features-title" className="mt-4 text-display font-extrabold tracking-tight">
            Everything a delivery team argues about, in one place.
          </h2>
          <p className="mt-4 max-w-md text-lg text-ink-muted">
            From the first sitemap to the last sign-off, the evidence lives on the page it belongs
            to.
          </p>
        </div>
      </div>
      <ul className="grid gap-4 sm:grid-cols-2 lg:col-span-8 lg:grid-cols-3">
        {FEATURES.map((f) => (
          <li
            key={f.title}
            className="reveal rounded-3xl border bg-surface p-6 transition-shadow hover:shadow-lift"
          >
            <span
              aria-hidden
              className="grid size-11 place-items-center rounded-2xl bg-status-progress-soft text-brand-blue"
            >
              <f.icon className="size-5" />
            </span>
            <p className="mt-5 font-extrabold tracking-tight">{f.title}</p>
            <p className="mt-1.5 text-sm text-ink-muted">{f.body}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* --------------------------------------------------------------- roles */

const ROLES = [
  {
    role: "Project manager",
    does: "Adds team leads, approves gates and exceptions, sees time per page and person.",
    tile: "bg-ink text-ink-inverse",
  },
  {
    role: "Business analyst",
    does: "Builds the sitemap, uploads plans, records client kickoff and design approvals.",
    tile: "bg-brand-yellow text-on-brand",
  },
  {
    role: "Team leads",
    does: "Design and development leads assign the right person to each page.",
    tile: "bg-brand-blue text-ink-inverse",
  },
  {
    role: "Designers & developers",
    does: "Link Figma and staging, tick off tasks with start/finish times, fix assigned bugs.",
    tile: "bg-brand-orange text-on-brand",
  },
  {
    role: "QA",
    does: "Files bugs with screenshots, runs the checklist and gives the QA sign-off.",
    tile: "bg-brand-green text-on-brand",
  },
  {
    role: "SEO (optional)",
    does: "Your team or the client’s — pre-launch SEO checks become part of the gate.",
    tile: "bg-surface-muted text-ink",
  },
];

function Roles() {
  return (
    <section id="roles" aria-labelledby="roles-title" className="w-full scroll-mt-20 px-gutter">
      <div className="grid gap-10 rounded-[2.5rem] border bg-surface p-panel lg:grid-cols-12 lg:gap-8">
        <div className="flex reveal flex-col lg:col-span-5">
          <Eyebrow n="05">For your team</Eyebrow>
          <h2 id="roles-title" className="mt-4 text-display font-extrabold tracking-tight">
            Everyone sees their next step — and only that.
          </h2>
          <p className="mt-4 max-w-xl text-lg text-ink-muted">
            Each role gets a “Your work” list and only the actions it’s allowed to take. Invite
            people by email; leads bring in their own team.
          </p>
          <p className="mt-8 flex max-w-xl items-start gap-2 rounded-2xl bg-surface-muted p-4 text-sm text-ink-muted lg:mt-auto">
            <GitBranch aria-hidden className="mt-0.5 size-4 shrink-0" />
            AI assistance is on the roadmap — it will suggest and cite evidence, but never approve a
            gate, waive a bug or authorize a release. People decide.
          </p>
        </div>
        <ul className="grid gap-x-8 sm:grid-cols-2 lg:col-span-7">
          {ROLES.map((r) => (
            <li key={r.role} className="flex reveal gap-4 border-t py-6">
              <span
                aria-hidden
                className={cn("grid size-11 shrink-0 place-items-center rounded-full", r.tile)}
              >
                <Users className="size-5" />
              </span>
              <div>
                <p className="font-extrabold tracking-tight">{r.role}</p>
                <p className="mt-1 text-sm text-ink-muted">{r.does}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ----------------------------------------------------------------- cta */

function CtaBand() {
  return (
    <section aria-labelledby="cta-title" className="w-full px-gutter py-section">
      <div className="relative reveal overflow-hidden rounded-[2.5rem] bg-brand-blue px-6 pt-16 pb-12 text-ink-inverse scalloped sm:px-12">
        <ShieldCheck aria-hidden className="absolute -right-6 -bottom-8 size-48 opacity-15" />
        <h2 id="cta-title" className="max-w-2xl text-display font-extrabold tracking-tight">
          See your next launch in RuyaFlow.
        </h2>
        <p className="mt-4 max-w-xl text-lg">
          A 30-minute walkthrough with your own sitemap. No slides, no commitment.
        </p>
        <CtaLink href="/demo" size="lg" className="mt-8">
          Book a demo
        </CtaLink>
      </div>
    </section>
  );
}
