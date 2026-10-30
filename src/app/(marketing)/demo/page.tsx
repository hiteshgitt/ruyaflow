import { CircleCheck, Clock, Map as MapIcon, Users } from "lucide-react";
import type { Metadata } from "next";
import { Scribble } from "@/components/scribble";
import { DemoForm } from "@/features/marketing/demo-form";
import { Eyebrow } from "@/features/marketing/eyebrow";

export const metadata: Metadata = {
  title: "Book a demo",
  description:
    "See RuyaFlow with your own sitemap: a 30-minute walkthrough of gated stages, the bug sheet, QA sign-off and version-bound approvals.",
};

const FACTS = [
  { icon: Clock, label: "30 minutes" },
  { icon: MapIcon, label: "Your own sitemap" },
  { icon: Users, label: "Bring your team" },
];

const AGENDA = [
  "Your sitemap loaded as a page register",
  "A page walked through design → development → QA → review → done",
  "Bug sheet, QA sign-off and client approvals on real versions",
  "How your PM, BA, designers, developers and QA would each use it",
];

const NEXT = [
  {
    title: "You send the form",
    detail: "Two minutes. Tell us how your agency delivers sites today.",
  },
  {
    title: "We reply within a working day",
    detail: "A RuyaLab person, not a drip campaign, proposes a time.",
  },
  {
    title: "We walk through your pages",
    detail: "Live, on your sitemap, gate by gate. No slides.",
  },
];

export default function DemoPage() {
  return (
    <section className="relative overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-0 hero-glow" />
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-grid" />
      <div className="relative grid w-full grid-cols-1 gap-12 px-gutter py-section lg:grid-cols-12 lg:gap-x-8">
        <div className="animate-rise lg:col-span-5">
          <Eyebrow n="01">Book a demo</Eyebrow>
          <h1 className="mt-6 text-hero leading-[1.05] font-extrabold tracking-tight">
            See your next launch, <Scribble>gate by gate</Scribble>.
          </h1>
          <p className="mt-6 max-w-xl text-lg text-ink-muted">
            Tell us a little about your agency and we’ll set up a walkthrough on your real pages.
          </p>
          <ul aria-label="About the demo" className="mt-8 flex flex-wrap gap-2">
            {FACTS.map(({ icon: Icon, label }) => (
              <li
                key={label}
                className="inline-flex items-center gap-2 rounded-full border bg-surface px-3.5 py-1.5 text-sm font-semibold"
              >
                <Icon aria-hidden className="size-4 text-brand-blue" />
                {label}
              </li>
            ))}
          </ul>

          <div className="mt-10 rounded-3xl border bg-surface/80 p-6 backdrop-blur sm:p-8">
            <h2 className="text-sm font-bold tracking-wide text-ink-muted uppercase">
              In the demo
            </h2>
            <ul className="mt-4 flex flex-col gap-3">
              {AGENDA.map((a) => (
                <li key={a} className="flex items-start gap-3">
                  <CircleCheck
                    aria-hidden
                    className="mt-0.5 size-5 shrink-0 text-status-positive"
                  />
                  <span>{a}</span>
                </li>
              ))}
            </ul>
          </div>

          <h2 className="mt-10 text-sm font-bold tracking-wide text-ink-muted uppercase">
            What happens next
          </h2>
          <ol className="mt-5 flex flex-col">
            {NEXT.map((s, i) => (
              <li key={s.title} className="relative flex gap-4 pb-6 last:pb-0">
                {i < NEXT.length - 1 && (
                  <span
                    aria-hidden
                    className="absolute top-9 bottom-0 left-4 border-l-2 border-dashed border-border-strong"
                  />
                )}
                <span
                  aria-hidden
                  className="relative grid size-8 shrink-0 place-items-center rounded-full bg-ink text-sm font-bold text-ink-inverse tabular-nums"
                >
                  {i + 1}
                </span>
                <div className="pt-1">
                  <p className="font-bold">{s.title}</p>
                  <p className="mt-1 text-sm text-ink-muted">{s.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>

        <div
          className="relative animate-rise lg:sticky lg:top-24 lg:col-span-6 lg:col-start-7 lg:self-start"
          style={{ "--i": 2 } as React.CSSProperties}
        >
          <DemoForm />
        </div>
      </div>
    </section>
  );
}
