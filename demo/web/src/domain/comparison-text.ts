/** Every wording of L-4 (compare versions), verbatim from UX-SPEC.md § L-4, and the table behind it. */
import {
  identicalPair,
  olderRuleOf,
  type Comparison,
  type ComparisonColumn,
  type ComparisonGroup,
  type ComparisonRow,
  type DayLinePoint,
  type FlatReference,
  type GroupName,
  type HubDifference,
  type PairDifference,
} from './comparison';
import { COLUMN_HEADINGS } from './hub-pair-table';
import { groupThousands } from './l1-text';
import { solverStatusText } from './advanced-text';
import { MODES, type ModeCounts, type ResultNumber, type ResultSource } from './pricing-result';
import {
  COMPUTED_LABEL,
  MODEL_TAG,
  SIMULATION_SOURCE,
  SIMULATION_TAG,
  THREE_MODES_SENTENCE,
  formatAmount,
  formatChange,
  toChangeUnits,
} from './result-text';
import { shortDate, slotTime } from './slot-text';

export const COMPARE_BRIEF = 'Versions of one city instance, side by side';
export const COMPARE_VERSIONS = 'Compare versions →';
export const COMPARE_MENU = 'Compare versions';
export const compareBreadcrumb = (instanceName: string, number: number): string =>
  `${instanceName} v${String(number)} › ${COMPARE_MENU}`;
export const COMPARE_OFF = 'Compare needs two pricing versions of this city instance.';
export const TABLE_CAPTION =
  'Small figures: change against the flat-price column the version is simulated with. The pricing model is not run with a flat price: its rows show — there.';
export const EXPORT_CSV = 'Export the table (CSV)';
export const SAME_BASIS_NOTE = 'same hubs, routes, travellers and bikes.';
export const BARS_CAPTION_END = THREE_MODES_SENTENCE;
export const BARS_TITLE = 'Simulated split of the travellers';
export { SIMULATION_SOURCE, SIMULATION_TAG, MODEL_TAG };
const DASH = '—';

export const GROUP_TITLES: Readonly<Record<GroupName, string>> = {
  simulated: 'Simulated travellers',
  model: "Pricing model's result",
  derived: "Computed from the model's flows",
  goals_that_differ: 'Pricing goals that differ',
  solver: 'What the solver maximised and how it ran',
};

/** "Tue 11 Mar": a date without its year. */
export function dateWithoutYear(date: string): string {
  return shortDate(date).replace(/ \d+$/, '');
}

/** "✓ C · Tue 11 Mar 2025" ticked, "C · Tue 11 Mar 2025" not; the letter alone without a date. */
export function pillLabel(letter: string, date: string | null, ticked: boolean): string {
  return `${ticked ? '✓ ' : ''}${date === null ? letter : `${letter} · ${shortDate(date)}`}`;
}

/** "C · Tue 11 Mar": a version's column header, in the table and in the CSV; its day line's label. */
export const versionHeader = (letter: string, date: string | null): string =>
  date === null ? letter : `${letter} · ${dateWithoutYear(date)}`;

/** "Version C · Day, incentive": the CSV's one record naming each version. */
export const versionRecord = (letter: string, name: string): string =>
  `Version ${letter} · ${name}`;

/**
 * "Versions C and D are on different dates: Tue 11 Mar 2025 and Sat 15 Mar 2025. …", when the
 * versions' dates differ; null when they share one. Letters and dates in letter order.
 */
export function differentDatesNote(
  versions: readonly { readonly letter: string; readonly date: string | null }[],
): string | null {
  const dated = [...versions]
    .sort((a, b) => a.letter.localeCompare(b.letter))
    .flatMap((item) => (item.date === null ? [] : [{ letter: item.letter, date: item.date }]));
  if (new Set(versions.map((item) => item.date)).size <= 1 || dated.length < 2) return null;
  return `Versions ${joinAnd(dated.map((item) => item.letter))} are on different dates: ${joinAnd(dated.map((item) => shortDate(item.date)))}. The date changes only the timetable the trip options are queried on, not the demand.`;
}

export const flatPill = (reference: Pick<FlatReference, 'flatPrice'>): string =>
  `Flat price ${formatAmount(reference.flatPrice, 2)} CHF · simulated · always shown`;

const differs = (values: readonly number[]): boolean => new Set(values).size > 1;

/** "Flat price 1.00 CHF", with what differs from another flat column and the letters it serves. */
export function flatColumnHeader(reference: FlatReference, all: readonly FlatReference[]): string {
  const parts = [`Flat price ${formatAmount(reference.flatPrice, 2)} CHF`];
  if (all.length > 1) {
    if (differs(all.map((item) => item.fare)))
      parts.push(`fare ${formatAmount(reference.fare, 2)}`);
    if (differs(all.map((item) => item.parkingFee))) {
      parts.push(`parking fee ${formatAmount(reference.parkingFee, 2)}`);
    }
    if (differs(all.map((item) => item.costBike))) {
      // "cost" alone, beside a price and a fare, reads as the traveller's; it is the operator's.
      parts.push(`cost of one ride ${formatAmount(reference.costBike, 2)}`);
    }
    parts.push(`for ${reference.letters.join(', ')}`);
  }
  return parts.join(' · ');
}

/**
 * "Geneva 3 km v1 · Mon 10 Mar 2025 · 08:30": the instance version and the slot compared, with
 * the versions' one date; "Geneva 3 km v1 · 08:30" when their dates differ (the pills name them).
 */
export function compareScopeLine(
  instanceLabel: string,
  dates: readonly (string | null)[],
  slot: string,
): string {
  const [date = null] = dates;
  const one = new Set(dates).size <= 1 && date !== null;
  return one
    ? `${instanceLabel} · ${shortDate(date)} · ${slotTime(slot)}`
    : `${instanceLabel} · ${slotTime(slot)}`;
}

/** "At 08:00, in the simulation, …": a built insight title read at the slot. */
export function atSlot(slot: string, title: string): string {
  return `At ${slotTime(slot)}, ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
}

// ---- the day lines --------------------------------------------------------------------------

export const DAY_LINES_TITLE = "Mean bike price per slot, each version's day";
export const DAY_LINES_SOURCE = "computed from the model's flows";
export const DAY_LINES_TABLE = 'Table';
export const DAY_LINES_SLOT_HEADER = 'Slot';
const NOT_PRICED = 'not priced';
const NOT_COMPUTED_YET = 'not computed yet';

/** "15 min", "30 min", "1 h", "2 h": the minutes between two slots. */
export function everyText(minutes: number): string {
  return minutes < 60 ? `${String(minutes)} min` : `${String(minutes / 60)} h`;
}

/** "flat price 1.00": the dashed line's label. */
export const flatLineLabel = (price: number): string => `flat price ${formatAmount(price, 2)}`;

export interface DayLinesVersion {
  readonly letter: string;
  readonly date: string | null;
  readonly origin: 'one_period' | 'day';
  readonly every: number;
  readonly dayLine: readonly DayLinePoint[];
}

/** "C every 1 h from 06:00 to 18:00 (09:00 not priced)"; "C · Earlier one-period result · Mon 10 Mar 2025" when migrated. */
function captionPart(version: DayLinesVersion): string {
  if (version.origin === 'one_period') {
    const date = version.date === null ? '' : ` · ${shortDate(version.date)}`;
    return `${version.letter} · Earlier one-period result${date}`;
  }
  const first = version.dayLine[0]?.slot;
  const last = version.dayLine.at(-1)?.slot;
  const range =
    first === undefined || last === undefined
      ? ''
      : ` from ${slotTime(first)} to ${slotTime(last)}`;
  const missing = version.dayLine
    .filter((point) => point.state === 'not_priced')
    .map((point) => slotTime(point.slot));
  const notPriced = missing.length === 0 ? '' : ` (${missing.join(', ')} not priced)`;
  return `${version.letter} every ${everyText(version.every)}${range}${notPriced}`;
}

/** "On clock time: C every 1 h from 06:00 to 18:00 (09:00 not priced), D every 30 min … The green line is the slot compared below." */
export function dayLinesCaption(versions: readonly DayLinesVersion[]): string {
  const parts = [...versions].sort((a, b) => a.letter.localeCompare(b.letter)).map(captionPart);
  return `On clock time: ${parts.join(', ')}. The green line is the slot compared below.`;
}

/** A Table view cell: the mean ("1.25"), "not priced", "not computed yet", or — (no such slot, or no ride). */
export function dayLineCell(point: DayLinePoint | undefined): string {
  if (point === undefined) return DASH;
  if (point.state === 'not_priced') return NOT_PRICED;
  if (point.state === 'not_summarised') return NOT_COMPUTED_YET;
  const value = point.meanBikePrice?.value ?? null;
  return value === null ? DASH : formatAmount(value, 2);
}

/** The Table view: one row per slot time of the union, one column per version. */
export function dayLinesTable(versions: readonly DayLinesVersion[]): {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
} {
  const sorted = [...versions].sort((a, b) => a.letter.localeCompare(b.letter));
  const times = [
    ...new Set(sorted.flatMap((item) => item.dayLine.map((point) => point.slot))),
  ].sort();
  return {
    headers: [
      DAY_LINES_SLOT_HEADER,
      ...sorted.map((item) => versionHeader(item.letter, item.date)),
    ],
    rows: times.map((time) => [
      slotTime(time),
      ...sorted.map((item) => dayLineCell(item.dayLine.find((point) => point.slot === time))),
    ]),
  };
}

// ---- a version without the slot ------------------------------------------------------------

/** "No slot at 07:30 in Version C: it prices every 1 h. Its nearest slots are 07:00 and 08:00." */
export function noSlotSentence(
  slot: string,
  letter: string,
  every: number,
  nearest: { readonly before: string | null; readonly after: string | null },
): string {
  const head = `No slot at ${slotTime(slot)} in Version ${letter}: it prices every ${everyText(every)}.`;
  const times = [nearest.before, nearest.after].flatMap((item) =>
    item === null ? [] : [slotTime(item)],
  );
  if (times.length === 2) return `${head} Its nearest slots are ${joinAnd(times)}.`;
  if (times.length === 1) return `${head} Its nearest slot is ${times.join('')}.`;
  return head;
}

/** "09:00 is not priced in Version C." */
export const notPricedSentence = (slot: string, letter: string): string =>
  `${slotTime(slot)} is not priced in Version ${letter}.`;

/** "Compare at 07:00". */
export const compareAtLabel = (slot: string): string => `Compare at ${slotTime(slot)}`;

/** The link named no slot (ARCHITECTURE.md § 10.1, F-64 as amended 2026-12-05). */
export const compareNoSlotLine = (slot: string): string =>
  `The link names no time slot: this is ${slotTime(slot)}, the earliest priced slot of the versions compared. Choose another in the bar above.`;

function joinAnd(items: readonly string[]): string {
  const last = items[items.length - 1] ?? '';
  return items.length <= 1 ? last : `${items.slice(0, -1).join(', ')} and ${last}`;
}

export const SOURCES_NOTICE_LABEL = "Different versions of the pricing model's sources";

export function sourcesNotice(hashes: readonly string[]): string {
  return `These versions were priced by different versions of the pricing model's sources (source hashes ${joinAnd(hashes)}): a difference can come from the model's code, not only from the goals. The hash covers the model's source files and the repository commit.`;
}

export function olderRuleNotice(letter: string, ruleVersion: number): string {
  return `Version ${letter} was simulated with an older rule (v${String(ruleVersion)}): its simulated numbers are greyed. Simulate it again to compare like with like.`;
}

export const simulateLetterAgain = (letter: string): string => `Simulate ${letter} again`;

export const olderRuleSuffix = (ruleVersion: number): string =>
  ` · older rule (v${String(ruleVersion)})`;

/** "1 pt", "−3 pts", "±0 pts": a change in percentage points. */
export function changePoints(points: number): string {
  return `${formatChange(points, 0)} ${Math.abs(points) === 1 ? 'pt' : 'pts'}`;
}

// ---- the insight title ----------------------------------------------------------------------

const CLAUSES: readonly {
  readonly row: string;
  readonly direction: 'lowest' | 'highest';
  readonly text: string;
}[] = [
  { row: 'share_car', direction: 'lowest', text: 'the lowest car share' },
  { row: 'profit', direction: 'highest', text: 'the highest profit' },
  { row: 'stations_empty_or_full', direction: 'lowest', text: 'the fewest stations empty or full' },
];

const TOLERANCE = 1e-9;
const close = (a: number, b: number): boolean =>
  Math.abs(a - b) <= TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b));

function winners(
  row: ComparisonRow | undefined,
  direction: 'lowest' | 'highest',
): readonly string[] {
  if (row === undefined) return [];
  const found = Object.entries(row.values).flatMap(([letter, item]) =>
    item === null ? [] : [[letter, item.value] as const],
  );
  if (found.length < 2) return [];
  const values = found.map(([, value]) => value);
  const best = direction === 'lowest' ? Math.min(...values) : Math.max(...values);
  if (values.every((value) => close(value, best))) return [];
  return found.filter(([, value]) => close(value, best)).map(([letter]) => letter);
}

const MINUS = '\u2212';

/** "At 08:00, versions B and D have the same prices; against a flat price of 1.50 instead of 1.00, their simulated car share is 6 pts lower instead of 4". */
export function identicalInsightTitle(comparison: Comparison, x: string, y: string): string {
  return atSlot(comparison.slot, identicalTitle(comparison, x, y));
}

function identicalTitle(comparison: Comparison, x: string, y: string): string {
  const flatOf = (letter: string): number | null => {
    const reference = comparison.versions.find((item) => item.letter === letter)?.flatReference;
    return comparison.flatReferences.find((item) => item.id === reference)?.flatPrice ?? null;
  };
  const changeOf = (letter: string): number | null => {
    const row = comparison.groups
      .find((group) => group.name === 'simulated')
      ?.rows.find((item) => item.key === 'share_car');
    const change = row?.changes[letter] ?? null;
    // Rounded as the table's change cell rounds it, so the title and the cell read the same points.
    return change === null ? null : toChangeUnits(change.value, 0);
  };
  const price = (letter: string): string => formatAmount(flatOf(letter) ?? 0, 2);
  const head = `Versions ${x} and ${y} have the same prices; against a flat price of ${price(y)} instead of ${price(x)}`;
  const first = changeOf(x);
  const second = changeOf(y);
  if (first === null || second === null) return head;
  const direction = (points: number): string => (points < 0 ? 'lower' : 'higher');
  const pts = Math.abs(second);
  const earlier =
    direction(first) === direction(second)
      ? String(Math.abs(first))
      : `${String(Math.abs(first))} ${direction(first)}`;
  return `${head}, their simulated car share is ${String(pts)} ${pts === 1 ? 'pt' : 'pts'} ${direction(second)} instead of ${earlier}`;
}

/** "At 08:00, in the simulation, Version B has the lowest car share; Version C has the highest profit and …". */
export function insightTitle(comparison: Comparison): string {
  const identical = identicalPair(comparison);
  if (identical !== null) return identicalInsightTitle(comparison, ...identical.letters);
  return atSlot(comparison.slot, simulationTitle(comparison));
}

function simulationTitle(comparison: Comparison): string {
  const simulated = comparison.groups.find((group) => group.name === 'simulated');
  const subjects: { letters: readonly string[]; texts: string[] }[] = [];
  for (const clause of CLAUSES) {
    const letters = winners(
      simulated?.rows.find((row) => row.key === clause.row),
      clause.direction,
    );
    if (letters.length === 0) continue;
    const same = subjects.find((item) => item.letters.join() === letters.join());
    if (same === undefined) subjects.push({ letters, texts: [clause.text] });
    else same.texts.push(clause.text);
  }
  if (subjects.length === 0) {
    return 'In the simulation, the versions are level on car share, profit and stations empty or full';
  }
  const sentences = subjects.map(({ letters, texts }) => {
    const who =
      letters.length === 1 ? `Version ${letters.join()} has` : `Versions ${joinAnd(letters)} have`;
    return `${who} ${joinAnd(texts)}`;
  });
  return `In the simulation, ${sentences.join('; ')}`;
}

// ---- the bars -------------------------------------------------------------------------------

/** The simulated shares (0 to 1) of a column's three modes; null when the column has none. */
export function columnShares(comparison: Comparison, column: ComparisonColumn): ModeCounts | null {
  const simulated = comparison.groups.find((group) => group.name === 'simulated');
  const keys = { car: 'share_car', ptOnly: 'share_pt_only', ptBike: 'share_pt_bike' } as const;
  const found: Partial<Record<keyof typeof keys, number>> = {};
  for (const [mode, key] of Object.entries(keys) as [keyof typeof keys, string][]) {
    const row = simulated?.rows.find((item) => item.key === key);
    const cell =
      row === undefined
        ? null
        : column.kind === 'flat'
          ? (row.flats[column.reference.id] ?? null)
          : (row.values[column.version.letter] ?? null);
    if (cell === null) return null;
    found[mode] = cell.value;
  }
  return { car: found.car ?? 0, ptOnly: found.ptOnly ?? 0, ptBike: found.ptBike ?? 0 };
}

/** The bar's accessible name: the three modes with their shares. */
export function sharesSummary(shares: ModeCounts): string {
  return MODES.map((mode) => `${mode.label} ${String(Math.round(100 * shares[mode.key]))} %`).join(
    ', ',
  );
}

export function columnLabel(column: ComparisonColumn, all: readonly FlatReference[]): string {
  return column.kind === 'flat'
    ? flatColumnHeader(column.reference, all)
    : versionHeader(column.version.letter, column.version.date);
}

// ---- the table ------------------------------------------------------------------------------

export interface TableCell {
  readonly text: string;
  /** The plain figure of the CSV export: "." decimal mark, no grouping, ASCII minus, no unit. */
  readonly csv: string;
  /** The small figure: the change against the version's flat column. */
  readonly change: string | null;
  readonly best: boolean;
  readonly bold: boolean;
  /** Drawn at 60 % opacity: a simulated figure of an older rule. */
  readonly stale: boolean;
}

export interface TableRow {
  readonly key: string;
  readonly label: string;
  readonly note: string | null;
  readonly tag: 'model' | null;
  /** The unit the CSV export adds to the label; null when the row has none. */
  readonly unit: string | null;
  /** The source of the row's numbers, which the CSV export writes in its `source` column. */
  readonly source: ResultSource;
  readonly cells: readonly TableCell[];
}

export interface TableGroup {
  readonly name: GroupName;
  readonly title: string;
  readonly tag: 'simulation' | 'model' | null;
  readonly source: string | null;
  readonly rows: readonly TableRow[];
}

const ROW_LABELS: Readonly<Record<string, string>> = {
  share_car: 'Car',
  share_pt_only: 'Public transport',
  share_pt_bike: 'Public transport + shared bike',
  ridership: 'Ridership',
  profit: 'Profit',
  revenue: 'Revenue',
  cost: 'Cost',
  mean_bike_price: 'Mean price paid per bike ride',
  stations_empty_or_full: 'Stations empty or full at the end of the slot',
  displaced: 'Travellers who did not get their first choice',
  bike_price_range: 'Range of the prices offered',
  rides_under_cost: 'Rides under the cost',
  cost_bike_chf: 'Cost of one ride',
  lowest_price_chf: 'Lowest price of a ride',
  ridership_weight: 'Ridership weight',
  station_balance_weight: 'Station balance weight',
  pt_fare_chf: 'Public transport fare',
  car_parking_fee_chf: 'Car parking fee',
  max_displayed_options: 'Bike options shown per hub pair',
  flat_price_per_ride_chf: 'Flat price per ride',
  objective_term_ridership: 'Ridership term',
  objective_term_revenue: '+ Revenue',
  objective_term_cost: '− Cost',
  objective_term_station_balance: '+ Station balance term',
  objective_value: '= Objective value',
  solution_time_s: 'Solution time',
  gap_pct: 'Optimality gap',
  solver_status: 'Status',
  hub_pairs_with_bike_option: 'Hub pairs · bike options offered',
  slot_level: 'Demand level of the slot',
};

const SHARE_KEYS = ['share_car', 'share_pt_only', 'share_pt_bike'];
const CHF_ROWS = ['profit', 'revenue', 'cost', 'bike_price_min', 'bike_price_max'];

function digitsOf(key: string): number {
  return key === 'mean_bike_price' ? 2 : 0;
}

function formatValue(key: string, item: ResultNumber): string {
  if (SHARE_KEYS.includes(key) || item.unit === 'share') {
    return `${formatAmount(100 * item.value, 0)} %`;
  }
  switch (key) {
    case 'mean_bike_price':
      return `${formatAmount(item.value, 2)} CHF`;
    case 'cost_bike_chf':
    case 'lowest_price_chf':
    case 'pt_fare_chf':
    case 'car_parking_fee_chf':
    case 'flat_price_per_ride_chf':
      return `${formatAmount(item.value, 2)} CHF`;
    case 'ridership_weight':
    case 'station_balance_weight':
    case 'max_displayed_options':
      return String(item.value);
    case 'solution_time_s':
      return `${item.value.toFixed(1)} s`;
    case 'gap_pct':
      return `${item.value.toFixed(2)} %`;
    case 'solver_status':
      return solverStatusText(statusName(item.value));
    default:
      return CHF_ROWS.includes(key)
        ? `${formatAmount(item.value, 0)} CHF`
        : formatAmount(item.value, 0);
  }
}

/** Gurobi's status codes, named as the API names them (`solve_reading.STATUS_NAMES`); 0 is unknown. */
const STATUS_NAMES: readonly string[] = [
  'UNKNOWN',
  'LOADED',
  'OPTIMAL',
  'INFEASIBLE',
  'INF_OR_UNBD',
  'UNBOUNDED',
  'CUTOFF',
  'ITERATION_LIMIT',
  'NODE_LIMIT',
  'TIME_LIMIT',
  'SOLUTION_LIMIT',
  'INTERRUPTED',
  'NUMERIC',
  'SUBOPTIMAL',
  'INPROGRESS',
  'USER_OBJ_LIMIT',
  'WORK_LIMIT',
  'MEM_LIMIT',
];

function statusName(code: number): string {
  return STATUS_NAMES[code] ?? 'UNKNOWN';
}

function formatChangeCell(key: string, change: ResultNumber | null): string | null {
  if (change === null) return null;
  if (SHARE_KEYS.includes(key)) return changePoints(toChangeUnits(change.value, 0));
  const digits = digitsOf(key);
  return formatChange(toChangeUnits(change.value, digits), digits);
}

/** The unit of each row in the CSV export, moved from the cell into the label. */
const CSV_UNITS: Readonly<Record<string, string>> = {
  share_car: '%',
  share_pt_only: '%',
  share_pt_bike: '%',
  gap_pct: '%',
  profit: 'CHF',
  revenue: 'CHF',
  cost: 'CHF',
  mean_bike_price: 'CHF',
  bike_price_range: 'CHF',
  cost_bike_chf: 'CHF',
  lowest_price_chf: 'CHF',
  pt_fare_chf: 'CHF',
  car_parking_fee_chf: 'CHF',
  flat_price_per_ride_chf: 'CHF',
  ridership: 'rides',
  rides_under_cost: 'rides',
  stations_empty_or_full: 'stations',
  displaced: 'travellers',
  solution_time_s: 's',
  slot_level: '%',
};

const GROUP_SOURCES: Readonly<Record<GroupName, ResultSource>> = {
  simulated: 'simulation',
  model: 'model',
  derived: 'derived',
  goals_that_differ: 'input',
  solver: 'model',
};

/** A figure as the screen writes it, without its unit text, grouping or U+2212. */
function plainFigure(text: string): string {
  if (text === DASH) return DASH;
  return text
    .replace(/ (%|CHF|s)$/, '')
    .replace(/(?<=\d)[ \u00a0\u202f](?=\d)/g, '')
    .replace(/\u2212/g, '-');
}

/** The source of a row's numbers: its first value, then its flat values; the group's when it has none. */
function sourceOf(group: ComparisonGroup, row: ComparisonRow): ResultSource {
  const found = [...Object.values(row.values), ...Object.values(row.flats)].find(
    (item) => item !== null,
  );
  return found?.source ?? GROUP_SOURCES[group.name];
}

const NO_CELL: TableCell = {
  text: DASH,
  csv: DASH,
  change: null,
  best: false,
  bold: false,
  stale: false,
};

/** The values of a row that differ from the most common one: all of them when none is more common. */
function differingLetters(row: ComparisonRow): ReadonlySet<string> {
  const entries = Object.entries(row.values).flatMap(([letter, item]) =>
    item === null ? [] : [[letter, item.value] as const],
  );
  const counts = new Map<number, number>();
  for (const [, value] of entries) counts.set(value, (counts.get(value) ?? 0) + 1);
  const top = Math.max(0, ...counts.values());
  const common = [...counts].filter(([, count]) => count === top);
  const mode = common.length === 1 ? common[0]?.[0] : undefined;
  return new Set(entries.filter(([, value]) => value !== mode).map(([letter]) => letter));
}

function cellsOf(
  group: ComparisonGroup,
  row: ComparisonRow,
  columns: readonly ComparisonColumn[],
  comparison: Comparison,
  render: (item: ResultNumber | null) => string,
): TableCell[] {
  const bold = group.name === 'goals_that_differ' ? differingLetters(row) : new Set<string>();
  return columns.map((column) => {
    if (column.kind === 'flat') {
      if (group.name !== 'simulated') return NO_CELL;
      const item = row.flats[column.reference.id] ?? null;
      const text = render(item);
      return {
        ...NO_CELL,
        text,
        csv: plainFigure(text),
        stale: !column.reference.ruleCurrent,
      };
    }
    const { letter } = column.version;
    const version = comparison.versions.find((item) => item.letter === letter);
    const stale =
      group.name === 'simulated' && version !== undefined && olderRuleOf(version) !== null;
    const text = render(row.values[letter] ?? null);
    return {
      text,
      csv: plainFigure(text),
      change:
        group.name === 'simulated' ? formatChangeCell(row.key, row.changes[letter] ?? null) : null,
      best: row.best.includes(letter),
      bold: bold.has(letter),
      stale,
    };
  });
}

function rowOf(
  group: ComparisonGroup,
  row: ComparisonRow,
  columns: readonly ComparisonColumn[],
  comparison: Comparison,
): TableRow {
  const noteFor =
    row.key === 'stations_empty_or_full' && group.name === 'derived'
      ? 'provisional'
      : row.key === 'objective_term_station_balance'
        ? COMPUTED_LABEL
        : null;
  return {
    key: row.key,
    label:
      group.name === 'derived' && row.key === 'mean_bike_price'
        ? 'Mean bike price'
        : (ROW_LABELS[row.key] ?? row.key),
    note: noteFor,
    tag: row.key === 'objective_value' ? 'model' : null,
    unit: CSV_UNITS[row.key] ?? null,
    source: sourceOf(group, row),
    cells: cellsOf(group, row, columns, comparison, (item) =>
      item === null ? DASH : formatValue(row.key, item),
    ),
  };
}

/** The price range row joins the two price rows of the model group. */
function rangeRow(group: ComparisonGroup, columns: readonly ComparisonColumn[]): TableRow | null {
  const low = group.rows.find((row) => row.key === 'bike_price_min');
  const high = group.rows.find((row) => row.key === 'bike_price_max');
  if (low === undefined || high === undefined) return null;
  const cells = columns.map((column): TableCell => {
    if (column.kind === 'flat') return NO_CELL;
    const min = low.values[column.version.letter] ?? null;
    const max = high.values[column.version.letter] ?? null;
    const text =
      min === null || max === null
        ? DASH
        : `${formatAmount(min.value, 2)} – ${formatAmount(max.value, 2)} CHF`;
    return { ...NO_CELL, text, csv: plainFigure(text) };
  });
  return {
    key: 'bike_price_range',
    label: ROW_LABELS.bike_price_range ?? '',
    note: null,
    tag: null,
    unit: 'CHF',
    source: sourceOf(group, low),
    cells,
  };
}

/** The solver's two last rows read as one: "{hub pairs} · {bike options}". */
function pairsRow(group: ComparisonGroup, columns: readonly ComparisonColumn[]): TableRow | null {
  const pairs = group.rows.find((row) => row.key === 'hub_pairs_with_bike_option');
  const options = group.rows.find((row) => row.key === 'bike_options_offered');
  if (pairs === undefined || options === undefined) return null;
  const cells = columns.map((column): TableCell => {
    if (column.kind === 'flat') return NO_CELL;
    const a = pairs.values[column.version.letter] ?? null;
    const b = options.values[column.version.letter] ?? null;
    const text =
      a === null || b === null ? DASH : `${formatAmount(a.value, 0)} · ${formatAmount(b.value, 0)}`;
    return { ...NO_CELL, text, csv: plainFigure(text) };
  });
  return {
    key: 'hub_pairs_with_bike_option',
    label: ROW_LABELS.hub_pairs_with_bike_option ?? '',
    note: null,
    tag: null,
    unit: null,
    source: sourceOf(group, pairs),
    cells,
  };
}

/** "Demand level of the slot": "{level}%" per version, — in the flat-price columns. */
function levelRow(columns: readonly ComparisonColumn[]): TableRow {
  const cells = columns.map((column): TableCell => {
    const level = column.kind === 'flat' ? null : column.version.levelPercent;
    const text = level === null ? DASH : `${String(level)}%`;
    return { ...NO_CELL, text, csv: level === null ? DASH : String(level) };
  });
  return {
    key: 'slot_level',
    label: ROW_LABELS.slot_level ?? '',
    note: null,
    tag: null,
    unit: CSV_UNITS.slot_level ?? null,
    source: 'input',
    cells,
  };
}

/** The groups of the table, in the API's order; the solver's only with the Advanced view on. */
export function tableGroups(
  comparison: Comparison,
  columns: readonly ComparisonColumn[],
  advancedView: boolean,
): readonly TableGroup[] {
  const shown = comparison.groups.filter(
    (group) => group.rows.length > 0 && (advancedView || group.name !== 'solver'),
  );
  return shown.map((group) => {
    const rows: TableRow[] = [];
    for (const row of group.rows) {
      if (
        group.name === 'model' &&
        (row.key === 'bike_price_min' || row.key === 'bike_price_max')
      ) {
        if (row.key === 'bike_price_min') {
          const range = rangeRow(group, columns);
          if (range !== null) rows.push(range);
        }
        continue;
      }
      if (group.name === 'solver' && row.key === 'bike_options_offered') continue;
      if (group.name === 'solver' && row.key === 'hub_pairs_with_bike_option') {
        const joined = pairsRow(group, columns);
        if (joined !== null) rows.push(joined);
        continue;
      }
      rows.push(rowOf(group, row, columns, comparison));
    }
    if (group.name === 'simulated') rows.push(levelRow(columns));
    return {
      name: group.name,
      title: GROUP_TITLES[group.name],
      tag: group.name === 'simulated' ? 'simulation' : group.name === 'model' ? 'model' : null,
      source: group.name === 'simulated' ? SIMULATION_SOURCE : null,
      rows,
    };
  });
}

// ---- where prices differ: the table and the map ----------------------------------------------

export const differencesHeading = (a: string, b: string): string =>
  `Hub pairs where the mean bike price differs most: Version ${b} ${MINUS} Version ${a}`;
export const DIFFERENCES_CAPTION =
  "Mean price per bike ride on the pair, weighted by the model's bike rides: a difference mixes a change of price with a change of who rides. Computed from the model's flows.";
export const identicalResultSentence = (x: string, y: string): string =>
  `Versions ${x} and ${y} have the same pricing model result: no hub pair price differs.`;

export const differenceHeaders = (a: string, b: string) =>
  ({
    fromTo: COLUMN_HEADINGS.fromTo,
    priceA: `Mean bike price in ${a} (CHF per ride)`,
    priceB: `Mean bike price in ${b} (CHF per ride)`,
    difference: 'Difference',
    travellers: 'Travellers on bike options',
  }) as const;

export interface DifferenceRow {
  readonly key: string;
  readonly fromTo: string;
  readonly priceA: string;
  readonly priceB: string;
  /** "▲ 0.12", "▼ 0.12" or "0.12". */
  readonly difference: string;
  readonly travellers: string;
}

const whole = (value: number): string => groupThousands(Math.round(value));

export function differenceRow(
  pair: PairDifference,
  hubLabels: ReadonlyMap<string, string>,
): DifferenceRow {
  const label = (hub: string): string => hubLabels.get(hub) ?? hub;
  const change = pair.priceDifference.value;
  const amount = formatAmount(Math.abs(change), 2);
  return {
    key: `${pair.originHub}>${pair.destinationHub}`,
    fromTo: `${label(pair.originHub)} → ${label(pair.destinationHub)}`,
    priceA: formatAmount(pair.meanPriceA.value, 2),
    priceB: formatAmount(pair.meanPriceB.value, 2),
    difference: change > 0 ? `▲ ${amount}` : change < 0 ? `▼ ${amount}` : amount,
    travellers: `${whole(pair.travellersA.value)} → ${whole(pair.travellersB.value)}`,
  };
}

export type CompareMeasure = 'priceDifference' | 'priceBMinusFlat' | 'ridesStartingDifference';
export const COMPARE_MAP_MEASURES: readonly CompareMeasure[] = [
  'priceDifference',
  'priceBMinusFlat',
  'ridesStartingDifference',
];

/** "Mean bike price: C − B"; the letters only. */
export function compareMeasureLabel(key: CompareMeasure, a: string, b: string): string {
  if (key === 'priceDifference') return `Mean bike price: ${b} ${MINUS} ${a}`;
  if (key === 'priceBMinusFlat') return `Mean bike price: ${b} ${MINUS} flat price`;
  return `Bike rides starting: ${b} ${MINUS} ${a}`;
}

export function compareMeasureValue(hub: HubDifference, key: CompareMeasure): number | null {
  return hub[key]?.value ?? null;
}

export interface LegendAnchors {
  readonly lower: string;
  readonly none: string;
  readonly higher: string;
}

/** The three anchor values of the legend: −m, 0 and +m with the unit of the measure. */
export function compareLegendAnchors(key: CompareMeasure, m: number): LegendAnchors {
  const rides = key === 'ridesStartingDifference';
  const unit = rides ? 'rides' : 'CHF per ride';
  const figure = rides ? whole(m) : formatAmount(m, 2);
  return {
    lower: `${MINUS}${figure} ${unit}`,
    none: `0 ${unit}`,
    higher: `+${figure} ${unit}`,
  };
}
