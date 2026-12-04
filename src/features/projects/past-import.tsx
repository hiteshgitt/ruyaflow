"use client";

import { Download, FileUp, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useId, useState, useTransition } from "react";
import { Field } from "@/components/field";
import { FormAlert } from "@/components/form-alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { csvCell } from "@/lib/time-report";
import {
  type ParseResult,
  type PastRow,
  TEMPLATE_EXAMPLE,
  TEMPLATE_HEADER,
  parseCsv,
  rowsFromJson,
  rowsFromTable,
} from "@/lib/past-import";
import type { ImportPreview } from "@/server/services/past-import";
import { previewPastImport, runPastImport } from "./import-actions";

type Source = "csv" | "json" | "manual";
type Person = { name: string; email: string };

function hours(min: number) {
  const h = min / 60;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

function downloadTemplate() {
  const csv = `﻿${[TEMPLATE_HEADER, TEMPLATE_EXAMPLE].map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "ruyaflow-past-projects.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export function PastImport({ people }: { people: Person[] }) {
  const [rows, setRows] = useState<PastRow[] | null>(null);
  const [source, setSource] = useState<Source>("csv");
  const [parsed, setParsed] = useState<ParseResult | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [done, setDone] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function check(next: PastRow[], src: Source, info?: ParseResult) {
    setRows(next);
    setSource(src);
    setParsed(info ?? null);
    setPreview(null);
    setDone(null);
    setError(null);
    if (next.length === 0) return;
    start(async () => {
      const r = await previewPastImport({ rows: next, source: src });
      if (!r.ok) return setError(r.error);
      setPreview(r.data);
    });
  }

  if (done)
    return (
      <section role="status" className="rounded-2xl border bg-status-positive-soft p-5">
        <h2 className="text-base font-bold">Imported</h2>
        <p className="mt-1 text-sm">
          {done.projects.length} {done.projects.length === 1 ? "project" : "projects"} ·{" "}
          {done.pages} pages · {hours(done.minutes)} of past hours. They&rsquo;re marked
          &ldquo;Imported&rdquo; so they never count as verified timer time.
        </p>
        <div className="mt-3 flex gap-2">
          <Button asChild>
            <Link href="/projects">Go to projects</Link>
          </Button>
          <Button type="button" variant="outline" onClick={() => setDone(null)}>
            Import more
          </Button>
        </div>
      </section>
    );

  return (
    <div className="flex flex-col gap-6">
      <Tabs defaultValue="file">
        <TabsList>
          <TabsTrigger value="file">From a file</TabsTrigger>
          <TabsTrigger value="manual">Type it in</TabsTrigger>
        </TabsList>
        <TabsContent value="file" className="mt-4">
          <FileStep onRows={check} />
        </TabsContent>
        <TabsContent value="manual" className="mt-4">
          <ManualStep people={people} onRows={(r) => check(r, "manual")} />
        </TabsContent>
      </Tabs>

      {error && <FormAlert>{error}</FormAlert>}
      {pending && !preview && <p className="text-sm text-ink-muted">Checking…</p>}

      {parsed && (parsed.problems.length > 0 || parsed.unknownColumns.length > 0) && (
        <div className="rounded-2xl border bg-status-attention-soft p-4 text-sm">
          {parsed.problems.map((p) => (
            <p key={p} className="font-semibold">
              {p}
            </p>
          ))}
          {parsed.unknownColumns.length > 0 && (
            <p>
              Ignored columns (not recognised): {parsed.unknownColumns.join(", ")}. Rename them to
              match the template if they matter.
            </p>
          )}
        </div>
      )}

      {preview && rows && (
        <PreviewPanel
          preview={preview}
          pending={pending}
          onImport={() =>
            start(async () => {
              const r = await runPastImport({ rows, source });
              if (!r.ok) return setError(r.error);
              setDone(r.data);
              setPreview(null);
              setRows(null);
            })
          }
        />
      )}
    </div>
  );
}

function FileStep({
  onRows,
}: {
  onRows: (rows: PastRow[], src: Source, info: ParseResult) => void;
}) {
  const id = useId();
  const [paste, setPaste] = useState("");
  const [tooBig, setTooBig] = useState(false);

  function read(text: string, name: string) {
    const trimmed = text.trim();
    const json = name.toLowerCase().endsWith(".json") || /^[[{]/.test(trimmed);
    const info = json ? rowsFromJson(trimmed) : rowsFromTable(parseCsv(text));
    onRows(info.rows, json ? "json" : "csv", info);
  }

  return (
    <div className="flex flex-col gap-4 rounded-2xl border bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl text-sm">
          <p className="font-semibold">One row per page. Columns are matched by name.</p>
          <p className="mt-1 text-ink-muted">
            <strong>Excel:</strong> File → Save as → CSV. <strong>Google Sheets:</strong> File →
            Download → CSV. JSON works too. People are matched by email (or exact name); dates are
            day-first, like 31/12/2025.
          </p>
        </div>
        <Button type="button" variant="outline" onClick={downloadTemplate}>
          <Download aria-hidden className="size-4" />
          Download template
        </Button>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-file`}>Choose a CSV or JSON file</Label>
        <div className="flex items-center gap-2">
          <FileUp aria-hidden className="size-4 text-ink-muted" />
          <input
            id={`${id}-file`}
            type="file"
            accept=".csv,.json,.txt,text/csv,application/json"
            className="text-sm file:mr-3 file:rounded-full file:border file:bg-surface file:px-3 file:py-1 file:text-sm file:font-semibold"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setTooBig(f.size > 5 * 1024 * 1024);
              if (f.size > 5 * 1024 * 1024) return;
              read(await f.text(), f.name);
            }}
          />
        </div>
        {tooBig && <FormAlert>That file is over 5 MB. Split it into smaller files.</FormAlert>}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-paste`}>…or paste rows copied from a spreadsheet, or JSON</Label>
        <textarea
          id={`${id}-paste`}
          rows={5}
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          className="rounded-lg border bg-surface p-3 font-mono text-xs"
          placeholder={TEMPLATE_HEADER.join("\t")}
        />
        <Button
          type="button"
          variant="outline"
          className="w-fit"
          disabled={!paste.trim()}
          onClick={() => read(paste, "")}
        >
          Check pasted rows
        </Button>
      </div>
    </div>
  );
}

type ManualPage = {
  name: string;
  url: string;
  designer: string;
  developer: string;
  qa: string;
  designHours: string;
  devHours: string;
  qaHours: string;
};
const emptyPage = (): ManualPage => ({
  name: "",
  url: "",
  designer: "",
  developer: "",
  qa: "",
  designHours: "",
  devHours: "",
  qaHours: "",
});

function ManualStep({ people, onRows }: { people: Person[]; onRows: (r: PastRow[]) => void }) {
  const id = useId();
  const [name, setName] = useState("");
  const [client, setClient] = useState("");
  const [category, setCategory] = useState("Website");
  const [status, setStatus] = useState("Completed");
  const [startOn, setStartOn] = useState("");
  const [finishOn, setFinishOn] = useState("");
  const [pages, setPages] = useState<ManualPage[]>([emptyPage()]);
  const set = (i: number, k: keyof ManualPage, v: string) =>
    setPages((ps) => ps.map((p, j) => (j === i ? { ...p, [k]: v } : p)));

  const listId = `${id}-people`;
  const personInput = (i: number, k: "designer" | "developer" | "qa", label: string) => (
    <Input
      aria-label={`${label}, page ${i + 1}`}
      list={listId}
      value={pages[i]?.[k] ?? ""}
      onChange={(e) => set(i, k, e.target.value)}
      placeholder={label}
      className="h-8 text-xs"
    />
  );

  return (
    <form
      className="flex flex-col gap-5 rounded-2xl border bg-surface p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        const base: PastRow = {
          project: name,
          client,
          category,
          status,
          projectStart: startOn,
          projectFinish: finishOn,
        };
        const filled = pages.filter((p) => p.name.trim());
        onRows(
          filled.length === 0
            ? [base]
            : filled.map((p) => ({
                ...base,
                page: p.name,
                url: p.url,
                stage: "Done",
                designer: p.designer,
                developer: p.developer,
                qa: p.qa,
                designHours: p.designHours,
                devHours: p.devHours,
                qaHours: p.qaHours,
              })),
        );
      }}
    >
      <datalist id={listId}>
        {people.map((p) => (
          <option key={p.email} value={p.email}>
            {p.name}
          </option>
        ))}
      </datalist>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={`${id}-name`} label="Project name">
          <Input
            id={`${id}-name`}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </Field>
        <Field id={`${id}-client`} label="Client (optional)">
          <Input id={`${id}-client`} value={client} onChange={(e) => setClient(e.target.value)} />
        </Field>
        <Field id={`${id}-cat`} label="Category">
          <select
            id={`${id}-cat`}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="h-9 rounded-lg border bg-surface px-3 text-sm"
          >
            <option>Website</option>
            <option>Landing page</option>
            <option>Daily changes</option>
          </select>
        </Field>
        <Field id={`${id}-status`} label="Status">
          <select
            id={`${id}-status`}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="h-9 rounded-lg border bg-surface px-3 text-sm"
          >
            <option>Completed</option>
            <option>Archived</option>
            <option>On hold</option>
            <option>Active</option>
          </select>
        </Field>
        <Field id={`${id}-start`} label="Started">
          <Input
            id={`${id}-start`}
            type="date"
            value={startOn}
            onChange={(e) => setStartOn(e.target.value)}
          />
        </Field>
        <Field id={`${id}-finish`} label="Finished / went live">
          <Input
            id={`${id}-finish`}
            type="date"
            value={finishOn}
            onChange={(e) => setFinishOn(e.target.value)}
          />
        </Field>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-sm font-bold">Pages (marked Done)</legend>
        <p className="text-xs text-ink-muted">
          People: pick from your team or type an email. Hours: 6, 2.5 or 2h 30m.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-xs">
            <thead>
              <tr className="text-left text-ink-muted">
                <th className="py-1 pr-2 font-semibold">Page</th>
                <th className="py-1 pr-2 font-semibold">URL</th>
                <th className="py-1 pr-2 font-semibold">Designer</th>
                <th className="py-1 pr-2 font-semibold">Developer</th>
                <th className="py-1 pr-2 font-semibold">QA</th>
                <th className="py-1 pr-2 font-semibold">Design h</th>
                <th className="py-1 pr-2 font-semibold">Dev h</th>
                <th className="py-1 pr-2 font-semibold">QA h</th>
                <th className="py-1">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {pages.map((p, i) => (
                <tr key={i}>
                  <td className="py-1 pr-2">
                    <Input
                      aria-label={`Page ${i + 1} name`}
                      value={p.name}
                      onChange={(e) => set(i, "name", e.target.value)}
                      placeholder="Home"
                      className="h-8 text-xs"
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <Input
                      aria-label={`Page ${i + 1} URL`}
                      value={p.url}
                      onChange={(e) => set(i, "url", e.target.value)}
                      placeholder="https://…"
                      className="h-8 text-xs"
                    />
                  </td>
                  <td className="py-1 pr-2">{personInput(i, "designer", "Designer")}</td>
                  <td className="py-1 pr-2">{personInput(i, "developer", "Developer")}</td>
                  <td className="py-1 pr-2">{personInput(i, "qa", "QA")}</td>
                  {(["designHours", "devHours", "qaHours"] as const).map((k) => (
                    <td key={k} className="w-20 py-1 pr-2">
                      <Input
                        aria-label={`${k.replace("Hours", "")} hours, page ${i + 1}`}
                        value={p[k]}
                        onChange={(e) => set(i, k, e.target.value)}
                        inputMode="decimal"
                        className="h-8 text-xs"
                      />
                    </td>
                  ))}
                  <td className="py-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8"
                      aria-label={`Remove page ${i + 1}`}
                      disabled={pages.length === 1}
                      onClick={() => setPages((ps) => ps.filter((_, j) => j !== i))}
                    >
                      <Trash2 aria-hidden className="size-4" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => setPages((ps) => [...ps, emptyPage()])}
        >
          <Plus aria-hidden className="size-4" />
          Add page
        </Button>
      </fieldset>
      <Button type="submit" className="w-fit" disabled={!name.trim()}>
        Check
      </Button>
    </form>
  );
}

function PreviewPanel({
  preview,
  pending,
  onImport,
}: {
  preview: ImportPreview;
  pending: boolean;
  onImport: () => void;
}) {
  const blocked = preview.problems.length > 0;
  return (
    <section aria-labelledby="preview-title" className="rounded-2xl border bg-surface p-5">
      <h2 id="preview-title" className="text-base font-bold">
        Check before importing
      </h2>
      <p className="mt-0.5 text-sm text-ink-muted">
        {preview.projects.length} {preview.projects.length === 1 ? "project" : "projects"} ·{" "}
        {preview.pages} new pages · {hours(preview.minutes)} of past hours
      </p>

      {blocked && (
        <div role="alert" className="mt-4 rounded-xl bg-status-negative-soft p-3 text-sm">
          <p className="font-bold">Fix these rows in your file, then check again:</p>
          <ul className="mt-1 list-disc pl-5">
            {preview.problems.slice(0, 30).map((p, i) => (
              <li key={i}>
                Row {p.row}: {p.message}
              </li>
            ))}
            {preview.problems.length > 30 && <li>…and {preview.problems.length - 30} more</li>}
          </ul>
        </div>
      )}

      {preview.unmatchedPeople.length > 0 && (
        <div className="mt-4 rounded-xl bg-status-attention-soft p-3 text-sm">
          <p className="font-bold">Not found in your team (kept as written, not linked):</p>
          <p className="mt-1">{preview.unmatchedPeople.join(", ")}</p>
          <p className="mt-1 text-xs">
            Use their RuyaFlow email to link pages and hours to them, or invite them first.
          </p>
        </div>
      )}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-ink-muted">
              <th className="py-2 pr-3 font-semibold">Project</th>
              <th className="py-2 pr-3 font-semibold">What happens</th>
              <th className="py-2 pr-3 font-semibold">New pages</th>
              <th className="py-2 font-semibold">Past hours</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {preview.projects.map((p) => (
              <tr key={p.name}>
                <td className="py-2 pr-3 font-semibold">{p.name}</td>
                <td className="py-2 pr-3 text-ink-muted">
                  {p.existing
                    ? "Adds to the existing project"
                    : `New project (${p.status.replace("_", " ")})`}
                  {p.skippedPages.length > 0 && (
                    <span className="block text-xs">
                      Skips {p.skippedPages.length} already there:{" "}
                      {p.skippedPages.slice(0, 5).join(", ")}
                      {p.skippedPages.length > 5 ? "…" : ""}
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3 tabular-nums">{p.newPages}</td>
                <td className="py-2 tabular-nums">{hours(p.minutes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button type="button" className="mt-4" disabled={blocked || pending} onClick={onImport}>
        {pending ? "Importing…" : "Import"}
      </Button>
    </section>
  );
}
