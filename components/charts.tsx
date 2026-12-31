import { useId, type ReactNode } from 'react';
import { FireIcon } from '@phosphor-icons/react/ssr';
import type { Heat } from '@/lib/domain/activity';
import { cn } from '@/lib/cn';

// The new look (mock-ups approved 17 Dec 2026): small charts drawn on the server as SVG, so they cost the browser no
// script. Each says what it shows in its label, and each point names its value on hover. Colours are the chart tokens:
// orange, green and violet, in that order, checked to stay apart for colour-blind readers.

const count = new Intl.NumberFormat('en-IN');
const TONE = {
  brand: 'var(--chart-1)',
  green: 'var(--chart-2)',
  violet: 'var(--chart-3)',
  muted: 'var(--muted-foreground)',
  danger: 'var(--destructive)',
} as const;
type Tone = keyof typeof TONE;

type Point = [number, number];
function points(values: readonly number[], w: number, h: number, hi: number, pad = 4): Point[] {
  const top = hi > 0 ? hi : 1;
  return values.map((v, i) => [
    values.length === 1 ? w : Math.round((i * w * 10) / (values.length - 1)) / 10,
    Math.round((h - pad - (v / top) * (h - 2 * pad)) * 10) / 10,
  ]);
}
// A smooth line through the points: a curve whose handles sit halfway between neighbours, so it never overshoots.
function curve(p: Point[]): string {
  return p.reduce((d, [x, y], i) => {
    if (i === 0) return `M${x} ${y}`;
    const [px, py] = p[i - 1] ?? [x, y];
    const mx = Math.round(((px + x) / 2) * 10) / 10;
    return `${d} C${mx} ${py} ${mx} ${y} ${x} ${y}`;
  }, '');
}

// A trend in a stat tile or a table row: a line, its wash and the last value's dot.
export function Sparkline({
  values,
  label,
  tone = 'brand',
  className,
}: {
  values: readonly number[];
  label: string;
  tone?: Tone;
  className?: string;
}) {
  const W = 96;
  const H = 32;
  if (values.length < 2) return null;
  const p = points(values, W - 6, H, Math.max(...values));
  const [x, y] = p[p.length - 1] ?? [0, 0];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} className={cn('h-8 w-24 overflow-visible', className)}>
      <path d={`${curve(p)} L${x} ${H} L0 ${H}Z`} fill={TONE[tone]} opacity={0.1} />
      <path d={curve(p)} fill="none" stroke={TONE[tone]} strokeWidth={2} strokeLinecap="round" />
      <circle cx={x} cy={y} r={4} fill={TONE[tone]} stroke="var(--card)" strokeWidth={2} />
    </svg>
  );
}

// A line over time with its axis: the ticks on the left, a few dates under it, and the last value written by its dot.
export function AreaChart({
  values,
  labels,
  ticks,
  label,
  unit = '',
  width = 760,
  height = 240,
}: {
  values: readonly number[];
  labels: readonly [number, string][];
  ticks: readonly number[];
  label: string;
  unit?: string;
  width?: number;
  height?: number;
}) {
  const left = 16 + 7.5 * Math.max(...ticks.map((t) => count.format(t).length));
  const [right, top, bottom] = [18, 16, 28];
  const iw = width - left - right;
  const ih = height - top - bottom;
  const hi = ticks[ticks.length - 1] ?? 1;
  const p = points(values, iw, ih, hi, 0).map(([x, y]): Point => [x + left, y + top]);
  const [lx, ly] = p[p.length - 1] ?? [0, 0];
  const yOf = (t: number) => top + ih - (t / hi) * ih;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="block h-auto w-full">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={left} x2={width - right} y1={yOf(t)} y2={yOf(t)} stroke="var(--border)" />
          <text x={left - 10} y={yOf(t) + 4} textAnchor="end" fontSize={12} fill="var(--muted-foreground)">
            {count.format(t)}
          </text>
        </g>
      ))}
      {labels.map(([i, text], n) => (
        <text
          key={i}
          x={p[i]?.[0]}
          y={height - 6}
          fontSize={12}
          fill="var(--muted-foreground)"
          textAnchor={n === 0 ? 'start' : n === labels.length - 1 ? 'end' : 'middle'}
        >
          {text}
        </text>
      ))}
      {p.length > 1 && (
        <>
          <path d={`${curve(p)} L${lx} ${top + ih} L${left} ${top + ih}Z`} fill="var(--chart-1)" opacity={0.12} />
          <path d={curve(p)} fill="none" stroke="var(--chart-1)" strokeWidth={2.5} strokeLinecap="round" />
        </>
      )}
      <circle cx={lx} cy={ly} r={5} fill="var(--chart-1)" stroke="var(--card)" strokeWidth={2} />
      <text x={lx} y={ly - 12} textAnchor="end" fontSize={13} fontWeight={600} fill="var(--foreground)">
        {count.format(values[values.length - 1] ?? 0)}
        {unit}
      </text>
      {p.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={Math.max(6, iw / values.length / 2)} fill="transparent">
          <title>{`${count.format(values[i] ?? 0)}${unit}`}</title>
        </circle>
      ))}
    </svg>
  );
}

// Columns of one measure; `highlight` is the one the story is about (today, the latest), written with its value. A day
// still to come is null: its label is shown, its column is not.
export function ColumnChart({
  values,
  labels,
  max,
  highlight,
  label,
  unit = '',
  width = 480,
  height = 180,
}: {
  values: readonly (number | null)[];
  labels: readonly string[];
  max: number;
  highlight?: number;
  label: string;
  unit?: string;
  width?: number;
  height?: number;
}) {
  const [top, bottom] = [22, 24];
  const ih = height - top - bottom;
  const band = width / values.length;
  const bw = Math.min(24, band * 0.6);
  const hi = max > 0 ? max : 1;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="block h-auto w-full">
      <line x1={0} x2={width} y1={top + ih} y2={top + ih} stroke="var(--input)" />
      {values.map((v, i) => {
        const cx = band * i + band / 2;
        const on = i === highlight;
        const text = (
          <text
            x={cx}
            y={height - 6}
            textAnchor="middle"
            fontSize={12}
            fontWeight={on ? 600 : 400}
            fill={on ? 'var(--foreground)' : 'var(--muted-foreground)'}
          >
            {labels[i]}
          </text>
        );
        if (v === null) return <g key={i}>{text}</g>;
        const bh = Math.max(2, (v / hi) * ih);
        const x = cx - bw / 2;
        const y = top + ih - bh;
        const r = Math.min(5, bh);
        return (
          <g key={i}>
            <path
              d={`M${x} ${top + ih} V${y + r} Q${x} ${y} ${x + r} ${y} H${x + bw - r} Q${x + bw} ${y} ${x + bw} ${y + r} V${top + ih}Z`}
              fill={highlight === undefined || on ? 'var(--chart-1)' : 'var(--heat-2)'}
            >
              <title>{`${labels[i]}: ${count.format(v)}${unit}`}</title>
            </path>
            {on && (
              <text x={cx} y={y - 7} textAnchor="middle" fontSize={13} fontWeight={600} fill="var(--foreground)">
                {count.format(v)}
                {unit}
              </text>
            )}
            {text}
          </g>
        );
      })}
    </svg>
  );
}

const SERIES_FILL = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)'] as const;

// A round figure at or above `most`, for the top of an axis, whose half is round too: 1, 2, 3, 4, 5, 6 or 8 times a
// power of ten.
function roundTop(most: number): number {
  if (most <= 0) return 1;
  const unit = 10 ** Math.floor(Math.log10(most));
  return [1, 2, 3, 4, 5, 6, 8, 10].map((step) => step * unit).find((top) => top >= most) ?? 10 * unit;
}

// Columns of one measure split in up to three parts, stacked (M21: a workspace's share week by week, by where the
// sales came from). The parts keep one colour each, in the order given, and are named in the legend above; each part
// says its own figure when pointed at; a part below nothing is not drawn (the table beside the chart has it).
// `tick` writes a figure of the axis, `format` a part's own.
export function StackedColumns({
  series,
  labels,
  label,
  tick,
  format,
  width = 760,
  height = 230,
}: {
  series: readonly { name: string; values: readonly number[] }[];
  labels: readonly string[];
  label: string;
  tick: (value: number) => string;
  format: (value: number) => string;
  width?: number;
  height?: number;
}) {
  const [left, top, bottom] = [48, 8, 26];
  const [iw, ih] = [width - left, height - top - bottom];
  const totals = labels.map((_, i) => series.reduce((sum, part) => sum + Math.max(0, part.values[i] ?? 0), 0));
  const most = roundTop(Math.max(...totals, 0));
  const band = iw / labels.length;
  const bw = Math.min(26, band * 0.56);
  const y = (value: number) => top + ih - (value / most) * ih;
  return (
    <figure className="grid gap-2.5">
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-[0.8125rem] font-medium">
        {series.map((part, s) => (
          <span key={part.name} className="inline-flex items-center gap-1.5">
            <i aria-hidden="true" className="size-2.5 rounded-[3px]" style={{ background: SERIES_FILL[s] }} />
            {part.name}
          </span>
        ))}
      </figcaption>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="block h-auto w-full">
        {[0, most / 2, most].map((value) => (
          <g key={value}>
            <line
              x1={left}
              x2={width}
              y1={y(value)}
              y2={y(value)}
              stroke="var(--input)"
              strokeWidth={value === 0 ? 1 : 0.75}
            />
            <text x={left - 8} y={y(value) + 4} textAnchor="end" fontSize={12} fill="var(--muted-foreground)">
              {tick(value)}
            </text>
          </g>
        ))}
        {labels.map((name, i) => {
          const x = left + band * i + (band - bw) / 2;
          let from = 0;
          return (
            <g key={name}>
              {series.map((part, s) => {
                const value = Math.max(0, part.values[i] ?? 0);
                if (value === 0) return null;
                const [low, high] = [y(from), y(from + value)];
                from += value;
                // A 2 px gap of the surface between two parts, and round corners on the top one alone.
                const h = Math.max(1, low - high - (s > 0 ? 2 : 0));
                const r = from >= (totals[i] ?? 0) ? Math.min(4, h) : 0;
                return (
                  <path
                    key={part.name}
                    d={`M${x} ${high + h} V${high + r} Q${x} ${high} ${x + r} ${high} H${x + bw - r} Q${x + bw} ${high} ${x + bw} ${high + r} V${high + h}Z`}
                    fill={SERIES_FILL[s]}
                  >
                    <title>{`${name} · ${part.name}: ${format(part.values[i] ?? 0)}`}</title>
                  </path>
                );
              })}
              {(i % 2 === 1 || labels.length <= 6) && (
                <text x={x + bw / 2} y={height - 6} textAnchor="middle" fontSize={12} fill="var(--muted-foreground)">
                  {name}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

// How far along, as a ring with the share written inside (or a word, such as "Done").
export function ProgressRing({
  value,
  size = 56,
  tone = 'brand',
  text,
  label,
}: {
  value: number;
  size?: number;
  tone?: Tone;
  text?: string;
  label: string;
}) {
  const stroke = Math.max(5, Math.round(size / 10));
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const share = Math.min(100, Math.max(0, value));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className="shrink-0">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--heat-0)" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={TONE[tone]}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${(c * share) / 100} ${c}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x="50%"
        y="50%"
        dy="0.35em"
        textAnchor="middle"
        fontSize={Math.round(size * 0.24)}
        fontWeight={600}
        fill="var(--foreground)"
      >
        {text ?? `${Math.round(share)}%`}
      </text>
    </svg>
  );
}

const HEAT = ['var(--heat-0)', 'var(--heat-1)', 'var(--heat-2)', 'var(--heat-3)', 'var(--heat-4)'] as const;
const monthName = new Intl.DateTimeFormat('en-IN', { month: 'short', timeZone: 'UTC' });

// The day-by-day calendar, a square a day, Monday at the top, in five shades; each square names its day on hover.
// M19b (EDG-07): a year is 365 squares, so the square is drawn once and placed by reference, and the squares of one
// shade share a group that holds the colour. The look is the same; the page carries a third of what it did.
export function DayCalendar({
  grid,
  heatOf,
  titleOf,
  label,
  cell = 14,
  gap = 4,
}: {
  grid: { columns: (string | null)[][]; months: { column: number; month: string }[] };
  heatOf: (day: string) => Heat;
  titleOf: (day: string) => string;
  label: string;
  cell?: number;
  gap?: number;
}) {
  const square = useId();
  const step = cell + gap;
  const width = grid.columns.length * step - gap;
  const height = 18 + 7 * step - gap;
  const shades = HEAT.map(() => [] as { day: string; x: number; y: number }[]);
  grid.columns.forEach((days, x) =>
    days.forEach((day, y) => {
      if (day !== null) shades[heatOf(day)]?.push({ day, x: x * step, y: y * step });
    }),
  );
  return (
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="block h-auto w-full">
      <defs>
        <rect id={square} width={cell} height={cell} rx={cell * 0.28} />
      </defs>
      {grid.months.map(({ column, month }) => (
        <text key={month} x={column * step} y={11} fontSize={12} fill="var(--muted-foreground)">
          {monthName.format(new Date(`${month}-01T00:00:00Z`))}
        </text>
      ))}
      <g transform="translate(0 18)">
        {shades.map((squares, heat) => (
          <g key={heat} fill={HEAT[heat]}>
            {squares.map(({ day, x, y }) => (
              <use key={day} href={`#${square}`} x={x} y={y}>
                <title>{titleOf(day)}</title>
              </use>
            ))}
          </g>
        ))}
      </g>
    </svg>
  );
}

export function HeatLegend() {
  return (
    <span className="text-muted-foreground flex items-center gap-1 text-xs">
      Less
      {HEAT.map((fill) => (
        <i key={fill} className="size-3 rounded-[3px]" style={{ background: fill }} />
      ))}
      More
    </span>
  );
}

// A streak: the number of days or weeks, and this week's days, ticked when there was something.
export function Streak({
  value,
  unit,
  note,
  dots,
  compact = false,
}: {
  value: number;
  unit: 'day' | 'week';
  note: string;
  dots: { day: string; done: boolean; today: boolean }[];
  compact?: boolean;
}) {
  const names = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  return (
    <div className="grid gap-4">
      <div className="flex items-center gap-3.5">
        <span
          className={cn('bg-brand-soft grid shrink-0 place-items-center rounded-2xl', compact ? 'size-11' : 'size-15')}
        >
          <FireIcon weight="fill" className={cn('text-brand', compact ? 'size-6' : 'size-8')} />
        </span>
        <div className="grid gap-1">
          <span
            className={cn('leading-none font-semibold tracking-[-0.045em]', compact ? 'text-[1.625rem]' : 'text-4xl')}
          >
            {count.format(value)} {unit}
            {value === 1 ? '' : 's'}
          </span>
          <span className="text-muted-foreground text-[0.8125rem]">{note}</span>
        </div>
      </div>
      <ol className="flex justify-between" aria-label="This week">
        {dots.map((d, i) => (
          <li key={d.day} className="grid justify-items-center gap-1.5">
            <span className={cn('text-xs', d.today ? 'font-semibold' : 'text-muted-foreground')}>{names[i]}</span>
            <span
              aria-label={d.done ? 'Done' : d.today ? 'Today' : 'Not yet'}
              className={cn(
                'grid size-8.5 place-items-center rounded-full',
                d.done ? 'bg-chart-1 text-white' : 'bg-heat-0',
                d.today && 'ring-heat-1 ring-3',
              )}
            >
              {d.done && (
                <svg
                  viewBox="0 0 24 24"
                  className="size-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth={3}
                  aria-hidden="true"
                >
                  <path d="m5 12 5 5 9-10" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// A number with what it means, a change, and a trend beside it.
export function StatTile({
  label,
  value,
  change,
  down = false,
  trend,
}: {
  label: string;
  value: string;
  change?: string;
  down?: boolean;
  trend?: ReactNode;
}) {
  return (
    // On a phone what changed stands beside the label where there is room, so that the page's main button stays on the
    // first screen (UX-21).
    <section className="surface flex flex-wrap items-baseline justify-between gap-x-3 gap-y-3.5 px-5 py-4.5 sm:grid sm:items-stretch sm:justify-normal">
      <h2 className="text-muted-foreground text-sm font-medium max-sm:-order-2">{label}</h2>
      {/* A trend gives way to its number: narrower beside a long one, and left out where a phone has no room for it. */}
      <div
        className={cn(
          'flex min-w-0 items-end justify-between gap-3 max-sm:basis-full [&>svg]:min-w-0',
          value.length > 4 && 'max-sm:[&>svg]:hidden',
        )}
      >
        <span className="text-[2rem] leading-none font-semibold tracking-[-0.045em] tabular-nums">{value}</span>
        {trend}
      </div>
      {change && (
        <span className={cn('text-[0.8125rem] font-semibold max-sm:-order-1', down ? 'text-destructive' : 'text-up')}>
          {change}
        </span>
      )}
    </section>
  );
}
