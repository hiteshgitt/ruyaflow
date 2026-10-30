import Link from "next/link";
import { Logo } from "@/components/logo";
import { CtaLink } from "@/features/marketing/cta-link";
import "./above-1920.css";

const NAV = [
  { href: "/#how", label: "How it works" },
  { href: "/#features", label: "Features" },
  { href: "/#roles", label: "For your team" },
];

export default function MarketingLayout({ children }: LayoutProps<"/">) {
  return (
    <div data-site="marketing" className="flex min-h-screen flex-1 flex-col">
      <div aria-hidden className="pointer-events-none fixed inset-0 z-50 grain" />
      <a
        href="#main"
        className="sr-only rounded-full bg-ink px-4 py-2 text-ink-inverse focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-40 border-b border-border/60 bg-canvas/85 backdrop-blur">
        <div className="flex h-16 w-full items-center gap-6 px-gutter">
          <Link href="/" aria-label="RuyaFlow home" className="group">
            <Logo markClassName="transition-transform group-hover:-rotate-6" />
          </Link>
          <nav aria-label="Main" className="hidden md:block">
            <ul className="flex items-center gap-1 text-sm font-semibold">
              {NAV.map((n) => (
                <li key={n.href}>
                  <Link href={n.href} className="rounded-full px-3 py-2 hover:bg-surface-muted">
                    {n.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <Link
              href="/login"
              className="rounded-full border border-border-strong bg-surface px-4 py-2 text-sm font-semibold hover:bg-surface-muted"
            >
              Log in
            </Link>
            <CtaLink href="/demo" className="hidden sm:inline-flex">
              Book a demo
            </CtaLink>
          </div>
        </div>
      </header>
      <main id="main" className="flex-1">
        {children}
      </main>
      <footer className="border-t bg-surface-muted">
        <div className="grid w-full gap-8 px-gutter py-12 sm:grid-cols-[1.5fr_1fr_1fr]">
          <div>
            <p>
              <Logo />
            </p>
            <p className="mt-3 max-w-xs text-sm text-ink-muted">
              Evidence-driven website delivery for web agencies. Built by RuyaLab.
            </p>
          </div>
          <nav aria-label="Product">
            <p className="text-sm font-bold">Product</p>
            <ul className="mt-3 flex flex-col gap-2 text-sm text-ink-muted">
              {NAV.map((n) => (
                <li key={n.href}>
                  <Link href={n.href} className="hover:text-ink">
                    {n.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <nav aria-label="Get started">
            <p className="text-sm font-bold">Get started</p>
            <ul className="mt-3 flex flex-col gap-2 text-sm text-ink-muted">
              <li>
                <Link href="/demo" className="hover:text-ink">
                  Book a demo
                </Link>
              </li>
              <li>
                <Link href="/login" className="hover:text-ink">
                  Log in
                </Link>
              </li>
            </ul>
          </nav>
        </div>
        <p className="w-full px-gutter pb-8 text-xs text-ink-muted">
          © RuyaLab. All rights reserved.
        </p>
      </footer>
    </div>
  );
}
