"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PdfPasswordError, readPdfPages } from "@/lib/statements/pdf";
import { parseStatement } from "@/lib/statements/parse";
import { parseCsv, parseSheet } from "@/lib/statements/sheet";
import { readXlsx } from "@/lib/statements/xlsx";
import type { ParsedStatement, StatementRow } from "@/lib/statements/types";
import { saveStatementAction } from "@/lib/actions/statements";
import { occurrences } from "@/lib/statements/duplicates";
import { rowToLine, validateStatementHeader, type LoanSummaryPayload } from "@/lib/statements/ledger";
import type { SaveStatementInput } from "@/lib/cards";
import { applyKeys, lineagePayload, lineageWarnings, resolveLineage, type KnownInstalment } from "@/lib/statements/lineage";
import { FileDropzone } from "@/components/FileDropzone";
import { ReceiptIcon, XIcon } from "@/components/Icons";
import { formatINR, monthKey, monthLabel } from "@/lib/format";
import { MonthPicker } from "@/components/MonthPicker";
import { incomeMonthOptions } from "@/lib/incomeMath";
import { SummaryGrid, UnsupportedBankDialog } from "./parts";
import { InfoTip } from "@/components/InfoTip";

type Phase = "pick" | "reading" | "confirm";

const BANK_LABEL: Record<ParsedStatement["bank"], string> = {
  hdfc: "HDFC Bank",
  icici: "ICICI Bank",
  unknown: "Card statement",
};

/** How to read a file: by extension first, then by type. */
function fileKind(f: File): "pdf" | "xlsx" | "csv" | "xls" {
  const name = f.name.toLowerCase();
  if (name.endsWith(".xlsx") || f.type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "xlsx";
  if (name.endsWith(".csv") || f.type === "text/csv") return "csv";
  if (name.endsWith(".xls") || f.type === "application/vnd.ms-excel") return "xls";
  return "pdf";
}

const sum = (rows: StatementRow[]) => rows.reduce((s, r) => s + r.total, 0);

export function ImportStatement({
  loanSalt,
  known,
}: {
  /** Per-user salt for keying loan numbers and references in the browser. */
  loanSalt: string;
  /** EMI instalments on record, to trace GST charges billed later. */
  known: KnownInstalment[];
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("pick");
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [needPassword, setNeedPassword] = useState(false);
  const [wrongPassword, setWrongPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedStatement | null>(null);
  // Asked for only when the file does not say: the card's last four digits
  // and the statement month (YYYY-MM).
  const [last4, setLast4] = useState("");
  const [month, setMonth] = useState("");
  const [saving, startSave] = useTransition();
  const [copied, setCopied] = useState(false);
  // A file the parser could not place with HDFC or ICICI: a popup says which
  // banks are supported before the generic-rules read is shown.
  const [unsupported, setUnsupported] = useState(false);
  // Which read of a file is current. A read, or a save from it, that
  // finishes after the statement was closed or another file picked is dropped.
  const readNo = useRef(0);

  async function run(f: File, pw?: string) {
    const mine = ++readNo.current;
    const current = () => mine === readNo.current;
    setError(null);
    setPhase("reading");
    try {
      // Every format is read on this device; nothing is uploaded.
      const kind = fileKind(f);
      if (kind === "xls") throw new Error("Old .xls files are not supported. Open the file and save it as .xlsx or CSV.");
      const p =
        kind === "xlsx"
          ? parseSheet(await readXlsx(await f.arrayBuffer()), { filename: f.name })
          : kind === "csv"
            ? parseSheet([parseCsv(await f.text())], { filename: f.name })
            : parseStatement(await readPdfPages(f, pw || undefined), { filename: f.name });
      // Loan numbers and references become keyed hashes here; the digits
      // are forgotten before anything is shown or sent.
      await applyKeys(p, loanSalt);
      if (!current()) return;
      p.warnings.push(...lineageWarnings(resolveLineage(p.rows, known)));
      setParsed(p);
      setLast4("");
      setMonth("");
      setNeedPassword(false);
      setWrongPassword(false);
      setPhase("confirm");
      setUnsupported(p.bank === "unknown");
    } catch (e) {
      if (!current()) return;
      setPhase("pick");
      if (e instanceof PdfPasswordError) {
        setNeedPassword(true);
        setWrongPassword(e.wrong);
        return;
      }
      setError(e instanceof Error ? e.message : "Could not read this file.");
    }
  }

  function pick(f: File | null) {
    setFile(f);
    setPassword("");
    setNeedPassword(false);
    setWrongPassword(false);
    setParsed(null);
    if (f) void run(f);
  }

  function reset() {
    readNo.current++;
    setFile(null);
    setParsed(null);
    setUnsupported(false);
    setPhase("pick");
    setPassword("");
    setNeedPassword(false);
    setWrongPassword(false);
    setError(null);
  }

  const rows = parsed?.rows ?? [];
  const spends = rows.filter((r) => !r.credit && (r.kind === "domestic" || r.kind === "international"));
  const emis = rows.filter((r) => !r.credit && r.kind === "emi");
  const credits = rows.filter((r) => r.credit);
  const counts: { label: string; rows: StatementRow[] }[] = [
    { label: "Spends", rows: spends },
    { label: "EMI", rows: emis },
    { label: "Credits", rows: credits },
  ];

  // The card and month: from the file, or typed here when it gave none.
  const header = parsed
    ? {
        bank: parsed.bank,
        last4: parsed.card?.last4 ?? last4.trim(),
        product: parsed.card?.product ?? null,
        period: parsed.period ?? month,
      }
    : null;

  function save() {
    if (!parsed || !header) return;
    const bad = validateStatementHeader(header);
    if (bad) {
      setError(bad);
      return;
    }
    const p = parsed;
    const occ = occurrences(p.rows.map((r) => ({ date: r.date, total: r.total, description: r.description })));
    // Only what rowToLine keeps leaves the browser: no reference tokens, no
    // loan numbers, only their keyed hashes and last four digits.
    const lines = p.rows.map((r, i) => rowToLine(r, i, occ[i]));
    const summary: SaveStatementInput | undefined = p.summary
      ? {
          bank: header.bank,
          last4: header.last4,
          product: header.product,
          period: header.period,
          summary: p.summary,
          totals: {
            domestic: sum(p.rows.filter((r) => r.kind === "domestic" && !r.credit)),
            international: sum(p.rows.filter((r) => r.kind === "international" && !r.credit)),
            emi: sum(p.rows.filter((r) => r.kind === "emi" && !r.credit)),
          },
        }
      : undefined;
    // The month from the file, or the one picked here: instalments and GST
    // matches are filed under it, and the loans are kept from it.
    const lineage = lineagePayload(p.rows, header.period);
    const loans: LoanSummaryPayload[] = p.loans.flatMap((l) =>
      l.last4
        ? [
            {
              last4: l.last4,
              type: l.type,
              bookedOn: l.bookedOn,
              amount: l.amount,
              tenureMonths: l.tenureMonths,
              ratePct: l.ratePct,
              principalOutstanding: l.principalOutstanding,
              remainingMonths: l.remainingMonths,
            },
          ]
        : [],
    );
    const mine = readNo.current;
    setError(null);
    startSave(async () => {
      // A thrown failure (a dropped connection) is said here, not a crashed
      // page. The save is all or nothing, and saving again never doubles a line.
      const res = await saveStatementAction({
        card: { bank: header.bank, last4: header.last4, product: header.product, period: header.period },
        summary,
        lines,
        lineage: lineage ?? undefined,
        loans,
      }).catch(() => ({ ok: false as const, error: "Could not reach the server to save the statement. Try again." }));
      if (mine !== readNo.current) return;
      if (!res.ok) {
        setError(res.error);
        return;
      }
      const already = res.alreadyOnFile > 0 ? `&already=${res.alreadyOnFile}` : "";
      router.push(`/statements?statement=${res.statementId}&status=notAdded${already}`);
    });
  }

  async function copyDebug() {
    if (!parsed) return;
    const text = [
      `bank: ${parsed.bank}`,
      `statement date: ${parsed.statementDate ?? "?"}`,
      ...parsed.warnings.map((w) => `warning: ${w}`),
      "",
      ...parsed.redactedLines,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy. Select the text below and copy it by hand.");
    }
  }

  return (
    <div className="space-y-4">
      {phase !== "confirm" ? (
        <section className="card space-y-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 text-primary-light">
              <ReceiptIcon />
            </span>
            <div className="space-y-1">
              <div className="flex items-center gap-1">
                <h2 className="section-title">Import a credit card statement</h2>
                <InfoTip label="importing a statement">
                  HDFC Bank and ICICI Bank statements as PDF, Excel (.xlsx) or CSV. The file is read on this device: it is never
                  uploaded. Your name, address, card number, phone and email are dropped before anything
                  is read. Only the statement&apos;s rows, its summary and its EMI details are saved.
                </InfoTip>
              </div>
              <p className="text-sm text-muted">HDFC Bank and ICICI Bank only.</p>
            </div>
          </div>

          <FileDropzone
            label="Statement file"
            accept=".pdf,application/pdf,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,.csv,text/csv"
            disabled={phase === "reading"}
            onFiles={(fs) => pick(fs[0] ?? null)}
            onReject={(fs) => setError(`${fs[0].name} is not a PDF, Excel (.xlsx) or CSV file.`)}
            hint="PDF, Excel (.xlsx) or CSV. Never uploaded."
          >
            {file ? (
              <span className="max-w-full truncate rounded-full bg-ink/[0.06] px-3 py-1 text-xs text-ink">
                {phase === "reading" ? "Reading " : ""}
                {file.name}
              </span>
            ) : null}
          </FileDropzone>

          {needPassword && file ? (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(file, password);
              }}
            >
              <div>
                <div className="mb-1 flex items-center gap-1">
                  <label htmlFor="statement-password" className="label mb-0">PDF password</label>
                  <InfoTip label="the PDF password">
                    Bank statements are usually locked. The password is often the first four letters of your
                    name in capitals followed by your date of birth as DDMM. It stays on this device.
                  </InfoTip>
                </div>
                <input
                  id="statement-password"
                  type="password"
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoFocus
                  autoComplete="off"
                />
              </div>
              {wrongPassword ? <div className="alert-error">That password did not open the file.</div> : null}
              <button type="submit" className="btn-primary" disabled={!password || phase === "reading"}>
                Unlock and read
              </button>
            </form>
          ) : null}

          {phase === "reading" ? <div className="alert-info">Reading the statement…</div> : null}
          {error ? <div className="alert-error">{error}</div> : null}
        </section>
      ) : null}

      {phase === "confirm" && parsed && unsupported ? (
        <UnsupportedBankDialog fileName={file?.name ?? "This file"} rows={parsed.rows.length} onPickAnother={reset} onReviewAnyway={() => setUnsupported(false)} />
      ) : null}

      {phase === "confirm" && parsed && header ? (
        <>
          <section className="card space-y-3" data-confirm>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="section-title">
                  {BANK_LABEL[parsed.bank]}
                  {parsed.card ? ` •••• ${parsed.card.last4}` : ""}
                  {parsed.card?.product ? ` · ${parsed.card.product}` : ""}
                  {parsed.period ? <span className="font-normal text-muted"> · {monthLabel(parsed.period)}</span> : null}
                </h2>
                <p className="truncate text-sm text-muted">{file?.name}</p>
              </div>
              {/* Not while a save is on its way: its answer belongs to this statement. */}
              <button
                type="button"
                className="icon-btn"
                aria-label="Close statement"
                title={saving ? "Saving…" : "Close"}
                disabled={saving}
                onClick={reset}
              >
                <XIcon />
              </button>
            </div>

            {!parsed.card || !parsed.period ? (
              <div className="space-y-2">
                <p className="text-sm text-muted">
                  {!parsed.card && !parsed.period
                    ? "This file does not name the card or the month. Enter them to save the statement."
                    : !parsed.card
                      ? "This file does not name the card. Enter its last four digits to save the statement."
                      : "This file does not name the month. Pick it to save the statement."}
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {!parsed.card ? (
                    <label className="block">
                      <span className="label">Last four digits of the card</span>
                      <input
                        className="input"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={4}
                        placeholder="1234"
                        value={last4}
                        disabled={saving}
                        onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
                      />
                    </label>
                  ) : null}
                  {!parsed.period ? (
                    <div>
                      <span className="label">Statement month</span>
                      {/* The last five years, up to this month. */}
                      <MonthPicker
                        label="Statement month"
                        months={incomeMonthOptions(monthKey(new Date()), 60)}
                        value={month}
                        placeholder="Pick a month"
                        disabled={saving}
                        onChange={setMonth}
                      />
                    </div>
                  ) : null}
                </div>
              </div>
            ) : null}

            {parsed.summary ? (
              <div className="space-y-2">
                <h3 className="eyebrow">Statement summary</h3>
                <SummaryGrid summary={parsed.summary} />
              </div>
            ) : null}

            <div className="grid grid-cols-3 gap-2 text-sm">
              {counts.map((c) => (
                <div key={c.label} className="rounded-lg bg-ink/5 p-3" data-count={c.label}>
                  <div className="truncate text-xs text-muted">{c.label}</div>
                  <div className="font-semibold">{formatINR(sum(c.rows))}</div>
                  <div className="text-xs text-muted">
                    {c.rows.length} row{c.rows.length === 1 ? "" : "s"}
                  </div>
                </div>
              ))}
            </div>

            {parsed.warnings.map((w) => (
              <div key={w} className="alert-warning">
                {w}
              </div>
            ))}
            {parsed.unparsed.length > 0 ? (
              <div className="alert-warning" data-unread>
                {parsed.unparsed.length === 1 ? "1 line" : `${parsed.unparsed.length} lines`} could not be read. They are listed in the
                anonymised statement text below.
              </div>
            ) : null}

            {parsed.loans.length > 0 ? (
              <div className="rounded-lg border border-ink/10 p-3 text-sm" data-loans>
                <div className="mb-1 eyebrow">Loans on this card, as the statement lists them</div>
                <ul className="space-y-1">
                  {parsed.loans.map((l, i) => (
                    <li key={i}>
                      <span className="font-medium">
                        {l.type ?? "Loan"} …{l.last4 ?? "?"}
                      </span>
                      {l.amount !== null ? <>: {formatINR(l.amount)}</> : null}
                      {l.bookedOn ? <> booked {l.bookedOn}</> : null}
                      {l.tenureMonths !== null ? <> for {l.tenureMonths} months</> : null}
                      {l.ratePct !== null ? <> at {l.ratePct}%</> : null}.
                      {l.remainingMonths !== null ? <> {l.remainingMonths} months left</> : null}
                      {l.principalOutstanding !== null ? <>, {formatINR(l.principalOutstanding)} principal</> : null}
                      {l.interestPayable !== null ? <> and {formatINR(l.interestPayable)} interest outstanding</> : null}.
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {error ? <div className="alert-error">{error}</div> : null}

            <div className="flex flex-col gap-2 border-t border-ink/10 pt-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-1 text-xs text-muted">
                <p>Every line is saved.</p>
                <InfoTip label="saving the statement">You choose what each line is for afterwards, on the Spends tab.</InfoTip>
              </div>
              <button type="button" className="btn-primary" disabled={saving || rows.length === 0} onClick={save}>
                {saving ? "Saving…" : "Save statement"}
              </button>
            </div>
          </section>

          <details className="card">
            <summary className="cursor-pointer select-none text-sm font-semibold text-muted">
              Something look wrong? Anonymised statement text
            </summary>
            <div className="mt-3 space-y-2 text-sm">
              <div className="flex items-center gap-1">
                <button type="button" className="btn-secondary px-3 py-1 text-xs" onClick={copyDebug}>
                  {copied ? "Copied" : "Copy anonymised text"}
                </button>
                <InfoTip label="the anonymised text">
                  These are the only lines the parser saw, after card numbers, references and contact
                  details were removed. Share them to get the parser fixed for your statement layout.
                </InfoTip>
              </div>
              {parsed.unparsed.length > 0 ? (
                <div className="alert-warning">
                  Not read: {parsed.unparsed.map((u) => u.text).join(" | ")}
                </div>
              ) : null}
              <pre className="max-h-64 overflow-auto rounded-lg bg-black/30 p-3 text-xs">
                {parsed.redactedLines.join("\n")}
              </pre>
            </div>
          </details>
        </>
      ) : null}
    </div>
  );
}
