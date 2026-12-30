import { formatINR, monthLabel } from "@/lib/format";
import type { StatementReview } from "@/lib/cardReviewData";

// Small inline charts for the card review. Plain SVG on a fixed viewBox,
// so they scale to the card's width; colours are the theme's variables.
// The shared Summary charts stack categories and draw no budget line, so
// these are separate.

const W = 320;
const H = 140;
const PAD = { top: 10, right: 6, bottom: 22, left: 6 };
const INNER_W = W - PAD.left - PAD.right;
const INNER_H = H - PAD.top - PAD.bottom;

const PERSONAL = "rgb(var(--c-primary))";
const GROUPS = "var(--cat-2)";
const NOT_ADDED = "var(--cat-other)";
const NOT_MINE = "rgb(var(--c-muted))";
const MUTED = "rgb(var(--c-muted))";
const INK = "rgb(var(--c-ink))";
const GRID = "rgb(var(--c-ink) / 0.1)";

const shortMonth = (period: string) => monthLabel(period).split(" ")[0];

/** Last six, oldest left. */
const lastSix = (statements: StatementReview[]) => [...statements].sort((a, b) => a.period.localeCompare(b.period)).slice(-6);

function slots(n: number) {
  const step = INNER_W / Math.max(n, 1);
  const bar = Math.min(36, step * 0.6);
  return { step, bar, x: (i: number) => PAD.left + i * step + (step - bar) / 2, mid: (i: number) => PAD.left + i * step + step / 2 };
}

function MonthLabels({ periods }: { periods: string[] }) {
  const s = slots(periods.length);
  return (
    <>
      {periods.map((p, i) => (
        <text key={p} x={s.mid(i)} y={H - 6} textAnchor="middle" fontSize={11} fill={MUTED}>
          {shortMonth(p)}
        </text>
      ))}
    </>
  );
}

/** One stacked bar per statement: Personal, Groups, Not added, then Not mine muted on top, against its budget. */
export function SpendBars({ statements }: { statements: StatementReview[] }) {
  const data = lastSix(statements);
  if (data.length === 0) return null;
  const top = Math.max(1, ...data.map((d) => d.parts.personal + d.parts.groups + d.parts.notAdded + d.parts.notMine), ...data.map((d) => d.budget ?? 0));
  const y = (v: number) => (v / top) * INNER_H;
  const s = slots(data.length);
  const base = PAD.top + INNER_H;
  return (
    <figure className="space-y-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Spent on each of the last statements, split into Personal, Groups, Not added and Not mine, against the budget">
        <line x1={PAD.left} x2={W - PAD.right} y1={base} y2={base} stroke={GRID} />
        {data.map((d, i) => {
          let at = base;
          const seg = (value: number, fill: string, opacity = 1, key: string) => {
            const h = y(value);
            at -= h;
            return h > 0 ? <rect key={key} x={s.x(i)} y={at} width={s.bar} height={h} fill={fill} fillOpacity={opacity} /> : null;
          };
          if (!d.rowsKept) {
            return (
              <g key={d.statementId}>
                <title>{`${monthLabel(d.period)}: rows not kept for this statement`}</title>
                {d.budget !== null ? (
                  <line x1={s.x(i) - 4} x2={s.x(i) + s.bar + 4} y1={base - y(d.budget)} y2={base - y(d.budget)} stroke={INK} strokeDasharray="3 2" strokeWidth={1.5} />
                ) : null}
              </g>
            );
          }
          const title = `${monthLabel(d.period)}: spent ${formatINR(d.spent)}${d.budget !== null ? ` of ${formatINR(d.budget)}` : ""}. Personal ${formatINR(d.parts.personal)}, Groups ${formatINR(d.parts.groups)}, Not added ${formatINR(d.parts.notAdded)}, Not mine ${formatINR(d.parts.notMine)}.`;
          return (
            <g key={d.statementId}>
              <title>{title}</title>
              {seg(d.parts.personal, PERSONAL, 1, "p")}
              {seg(d.parts.groups, GROUPS, 1, "g")}
              {seg(d.parts.notAdded, NOT_ADDED, 1, "a")}
              {seg(d.parts.notMine, NOT_MINE, 0.3, "m")}
              {d.budget !== null ? (
                <line x1={s.x(i) - 4} x2={s.x(i) + s.bar + 4} y1={base - y(d.budget)} y2={base - y(d.budget)} stroke={INK} strokeDasharray="3 2" strokeWidth={1.5} />
              ) : null}
            </g>
          );
        })}
        <MonthLabels periods={data.map((d) => d.period)} />
      </svg>
      <figcaption className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
        <Key colour={PERSONAL} label="Personal" />
        <Key colour={GROUPS} label="Groups" />
        <Key colour={NOT_ADDED} label="Not added" />
        <Key colour={NOT_MINE} label="Not mine" faint />
        <span className="inline-flex items-center gap-1">
          <span className="inline-block w-3 border-t-2 border-dashed" style={{ borderColor: INK }} aria-hidden /> Budget
        </span>
      </figcaption>
    </figure>
  );
}

function Key({ colour, label, faint = false }: { colour: string; label: string; faint?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: colour, opacity: faint ? 0.3 : 1 }} aria-hidden />
      {label}
    </span>
  );
}

/** Limit used per statement, with faint guides at 30% and 50%. Gaps where it is not known. */
export function LimitLine({ statements }: { statements: StatementReview[] }) {
  const data = lastSix(statements);
  const known = data.filter((d) => d.limit.kind !== "na");
  if (known.length === 0) return null;
  const pctOf = (d: StatementReview) => (d.limit.kind === "na" ? null : d.limit.pct);
  const top = Math.max(60, ...known.map((d) => pctOf(d) ?? 0));
  const y = (v: number) => PAD.top + INNER_H - (v / top) * INNER_H;
  const s = slots(data.length);
  // Runs of consecutive known points, so a missing figure leaves a gap.
  const runs: { x: number; y: number }[][] = [];
  data.forEach((d, i) => {
    const p = pctOf(d);
    if (p === null) runs.push([]);
    else {
      if (runs.length === 0) runs.push([]);
      runs[runs.length - 1].push({ x: s.mid(i), y: y(p) });
    }
  });
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Share of the credit limit used on each of the last statements, with guides at 30% and 50%">
      {[30, 50].map((g) => (
        <g key={g}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(g)} y2={y(g)} stroke={GRID} strokeDasharray="2 3" />
          <text x={W - PAD.right} y={y(g) - 3} textAnchor="end" fontSize={11} fill={MUTED}>
            {g}%
          </text>
        </g>
      ))}
      {runs.filter((r) => r.length > 0).map((r, k) => (
        <polyline key={k} points={r.map((p) => `${p.x},${p.y}`).join(" ")} fill="none" stroke={PERSONAL} strokeWidth={2} />
      ))}
      {data.map((d, i) =>
        pctOf(d) === null ? null : (
          <circle key={d.statementId} cx={s.mid(i)} cy={y(pctOf(d)!)} r={3} fill={PERSONAL}>
            <title>{`${monthLabel(d.period)}: ${pctOf(d)}% of the limit used`}</title>
          </circle>
        ),
      )}
      <MonthLabels periods={data.map((d) => d.period)} />
    </svg>
  );
}

/** EMI total per statement month. */
export function EmiBars({ points }: { points: { period: string; total: number }[] }) {
  const data = [...points].sort((a, b) => a.period.localeCompare(b.period)).slice(-6);
  if (data.every((d) => d.total <= 0)) return null;
  const top = Math.max(1, ...data.map((d) => d.total));
  const s = slots(data.length);
  const base = PAD.top + INNER_H;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="EMIs billed in each of the last statement months">
      <line x1={PAD.left} x2={W - PAD.right} y1={base} y2={base} stroke={GRID} />
      {data.map((d, i) => {
        const h = (d.total / top) * INNER_H;
        return (
          <rect key={d.period} x={s.x(i)} y={base - h} width={s.bar} height={h} fill={PERSONAL}>
            <title>{`${monthLabel(d.period)}: ${formatINR(d.total)} in EMIs`}</title>
          </rect>
        );
      })}
      <MonthLabels periods={data.map((d) => d.period)} />
    </svg>
  );
}
