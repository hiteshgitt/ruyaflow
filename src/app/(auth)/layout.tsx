import { Logo } from "@/components/logo";
import { Scribble } from "@/components/scribble";

const TILES = [
  {
    value: "6",
    label: "separate readiness signals — never one %",
    className: "bg-brand-blue text-ink-inverse",
  },
  {
    value: "0",
    label: "silent failures: unrun stays unrun",
    className: "bg-brand-yellow text-on-brand",
  },
  {
    value: "1:1",
    label: "approvals bound to the version reviewed",
    className: "bg-brand-green text-on-brand",
  },
  {
    value: "100%",
    label: "of gate decisions in the audit log",
    className: "bg-brand-orange text-on-brand",
  },
];

export default function AuthLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="grid min-h-screen flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <main className="flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <p className="mb-10">
            <Logo />
          </p>
          {children}
        </div>
      </main>
      <aside
        aria-label="About RuyaFlow"
        className="hidden flex-col justify-center gap-10 bg-surface-muted p-12 lg:flex"
      >
        <h2 className="max-w-lg text-5xl leading-[1.05] font-extrabold tracking-tight">
          Ship websites on <Scribble>evidence</Scribble>, not on &ldquo;nearly done&rdquo;.
        </h2>
        <ul className="grid max-w-lg grid-cols-2 gap-4">
          {TILES.map((t) => (
            <li key={t.value} className={`rounded-3xl p-6 pt-8 scalloped ${t.className}`}>
              <p className="text-5xl font-extrabold tracking-tight tabular-nums">{t.value}</p>
              <p className="mt-2 text-sm font-semibold">{t.label}</p>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
