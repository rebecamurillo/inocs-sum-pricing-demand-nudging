/**
 * The wording of Results for full day (S-3), verbatim from UX-SPEC.md § S-3 and ARCHITECTURE.md
 * § 10.1, and the pure rules it reads. Every day figure is read from the API's `day_figures`
 * (ride-weighted, computed by the demonstrator), never averaged here.
 */
import { solverStatusText } from './advanced-text';
import type {
  Day,
  DayComparison,
  DayComputeCell,
  DayComputeRow,
  DayComputeTime,
  DayComputeTotals,
  DayInstanceBuild,
  DayModalSplit,
  DayNumber,
  DayOption,
  DayOptionLeg,
  DaySlot,
  DaySlotSummary,
} from './day';
import { DAY_RUN_NOTE, NOT_COMPUTED_YET } from './day-run-text';
import { dateOption, everyLabel } from './day-text';
import { groupThousands } from './l1-text';
import { pricingBreadcrumb } from './pricing-goals-text';
import type { ModeCounts } from './pricing-result';
import { RESULT_VIEW_TITLE, formatAmount, roundHalfAway } from './result-text';
import { formatDuration } from './run-text';
import { slotTime } from './slot-text';

export { NOT_COMPUTED_YET };

// ---- the head -----------------------------------------------------------------------------------

export const DAY_VIEW_TITLE = 'Results for full day';

export function dayTitle(letter: string, name: string): string {
  return `${DAY_VIEW_TITLE} · Version ${letter} · ${name}`;
}

/** The built pricing crumb followed by " › Results for full day". */
export function dayBreadcrumb(instanceName: string, number: number, versionName: string): string {
  return `${pricingBreadcrumb(instanceName, number, versionName)} › ${DAY_VIEW_TITLE}`;
}

/** The built pricing crumb followed by " › Results per time slot". */
export function resultBreadcrumb(
  instanceName: string,
  number: number,
  versionName: string,
): string {
  return `${pricingBreadcrumb(instanceName, number, versionName)} › ${RESULT_VIEW_TITLE}`;
}

/** A crumb whose version name links to the version's L-2: the text before, the name, the text after. */
export interface LinkedCrumb {
  readonly before: string;
  readonly name: string;
  readonly after: string;
}

/**
 * The crumb of Results for full day (`day`) or Results per time slot (`result`) in three parts;
 * together they read as `dayBreadcrumb` or `resultBreadcrumb`, and the name opens the version's
 * pricing goals and run.
 */
export function linkedBreadcrumb(
  instanceName: string,
  number: number,
  versionName: string,
  view: 'day' | 'result',
): LinkedCrumb {
  return {
    before: pricingBreadcrumb(instanceName, number, ''),
    name: versionName,
    after: ` › ${view === 'day' ? DAY_VIEW_TITLE : RESULT_VIEW_TITLE}`,
  };
}

/** A slot priced by the model, with or without a current summary. */
const isPriced = (item: Pick<DaySlot, 'state'>) =>
  item.state === 'summarised' || item.state === 'not_summarised';

/**
 * "Geneva 3 km v1 · Tue 11 Mar 2025 · 06:00 to 18:00, every 1 h · 12 of 13 slots priced · 09:00
 * not priced"; a migrated version names the moment it was priced at (ARCHITECTURE.md § 10.1).
 */
export function dayScope(
  instanceLabel: string,
  day: Pick<Day, 'origin' | 'day' | 'slots'>,
): string {
  const date = day.day.date === null ? '' : ` · ${dateOption(day.day.date)}`;
  if (day.origin === 'one_period') {
    const at = slotTime(day.slots[0]?.slot ?? day.day.from);
    return `${instanceLabel}${date} · Earlier one-period result · routes asked as arriving by ${at} · travellers drawn by the package`;
  }
  const priced = day.slots.filter(isPriced).length;
  const missing = day.slots.filter((item) => !isPriced(item)).map((item) => slotTime(item.slot));
  const notPriced = missing.length === 0 ? '' : ` · ${missing.join(', ')} not priced`;
  return `${instanceLabel}${date} · ${slotTime(day.day.from)} to ${slotTime(day.day.to)}, every ${everyLabel(day.day.every)} · ${String(priced)} of ${String(day.slots.length)} slots priced${notPriced}`;
}

/** The note box of S-2 item 2, the same sentence (AC-14). */
export const DAY_NOTE = DAY_RUN_NOTE;

export const WHAT_IS_PRICED_LEAD = 'The bike price of a public transport + shared bike trip';
export const WHAT_IS_PRICED_REST =
  ' · the only trips the pricing model prices: a shared-bike trip with no public transport is not among its options, and public transport alone pays the fare. One price per bike ride, whatever its length.';
export const WHAT_IS_PRICED = `${WHAT_IS_PRICED_LEAD}${WHAT_IS_PRICED_REST}`;

// ---- numbers --------------------------------------------------------------------------------------

/** A price per ride with two decimals: "1.02". */
export function priceText(value: number): string {
  return formatAmount(value, 2);
}

/** Metres as kilometres with one decimal: "1.6 km". */
export function kmText(metres: number | null): string {
  return metres === null ? '—' : `${formatAmount(metres / 1000, 1)} km`;
}

const kmNumber = (metres: number | null) =>
  metres === null ? '—' : formatAmount(metres / 1000, 1);

/** A slot's mean bike price, from its stored summary; null without a summary or a bike ride. */
export function slotMean(item: Pick<DaySlot, 'summary'>): number | null {
  return item.summary?.numbers.mean_bike_price?.value ?? null;
}

// ---- the insight sentence ---------------------------------------------------------------------------

/**
 * The least and the greatest slot mean over the summarised slots with a mean (the earliest slot
 * on a tie, equality read at two decimals, as printed); null when no slot has a mean.
 */
export function insightSentence(day: Pick<Day, 'slots' | 'flatPrice'>): string | null {
  let low: { slot: string; units: number } | null = null;
  let high: { slot: string; units: number } | null = null;
  for (const item of day.slots) {
    const mean = item.state === 'summarised' ? slotMean(item) : null;
    if (mean === null) continue;
    const units = roundHalfAway(mean * 100);
    if (low === null || units < low.units) low = { slot: item.slot, units };
    if (high === null || units > high.units) high = { slot: item.slot, units };
  }
  if (low === null || high === null) return null;
  const flat = priceText(day.flatPrice);
  if (low.units === high.units) {
    return `Over this day, the model's mean bike price was ${priceText(low.units / 100)} CHF per ride at every slot, against a flat price of ${flat}.`;
  }
  return `Over this day, the model's mean bike price per slot ranged from ${priceText(low.units / 100)} (${slotTime(low.slot)}) to ${priceText(high.units / 100)} (${slotTime(high.slot)}) CHF per ride, against a flat price of ${flat}.`;
}

export function insightSecondLine(n: number): string {
  return `With the demand levels set for each slot. ${String(n)} independent runs; a slot's price holds until the next slot.`;
}

// ---- signs and inks ---------------------------------------------------------------------------------

/** `favour`: the change is in the operator's favour (green ink); `ink`: against, or none. */
export type ChangeInk = 'favour' | 'ink';

/**
 * A change with its sign always printed ("+", or U+2212), except a change that is zero at its
 * printed precision, printed with no sign in the ink colour. `favour` names the direction that is
 * in the operator's favour: car share `down`, profit `up`.
 */
export function signedChange(
  value: number,
  digits: number,
  favour: 'down' | 'up',
): { readonly text: string; readonly ink: ChangeInk } {
  const units = roundHalfAway(value * 10 ** digits);
  const text = formatAmount(Math.abs(units) / 10 ** digits, digits);
  if (units === 0) return { text, ink: 'ink' };
  const inFavour = favour === 'down' ? units < 0 : units > 0;
  return { text: `${units > 0 ? '+' : '−'}${text}`, ink: inFavour ? 'favour' : 'ink' };
}

// ---- the legs in words --------------------------------------------------------------------------------

const TRANSIT_LABELS: Readonly<Record<string, string>> = {
  TRAM: 'Tram',
  BUS: 'Bus',
  RAIL: 'Train',
};

/** "Tram 12, then bike 2.4 km": each public transport leg by kind and line, each bike leg with its distance. */
export function legsInWords(legs: readonly DayOptionLeg[]): string {
  return legs
    .flatMap((leg) => {
      if (leg.mode === 'WALK' || leg.mode === 'FOOT' || leg.mode === 'CAR') return [];
      if (leg.mode === 'BICYCLE') return [`bike ${kmText(leg.distance.value)}`];
      const lower = leg.mode.toLowerCase();
      const kind = TRANSIT_LABELS[leg.mode] ?? `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
      return [leg.line === null ? kind : `${kind} ${leg.line}`];
    })
    .join(', then ');
}

const bikeRides = (k: number) => `${String(k)} ${k === 1 ? 'bike ride' : 'bike rides'}`;

/** "hub H4 → hub H9". */
export function hubsText(option: Pick<DayOption, 'originHub' | 'destinationHub'>): string {
  return `hub ${option.originHub} → hub ${option.destinationHub}`;
}

/** "Tram 12, then bike 2.4 km · trip 6.8 km · 1 bike ride · 24 min". */
function optionLine(option: DayOption): string {
  const parts = [legsInWords(option.legs), `trip ${kmText(option.tripDistance.value)}`];
  if (option.bikeLegs.value !== null) parts.push(bikeRides(option.bikeLegs.value));
  if (option.duration.value !== null) {
    parts.push(`${String(Math.round(option.duration.value / 60))} min`);
  }
  return parts.join(' · ');
}

// ---- the tiles ------------------------------------------------------------------------------------------

export interface TileLine {
  readonly text: string;
  /** The line carries a change: its ink; null for a plain line. */
  readonly ink: ChangeInk | null;
}

export interface DayTile {
  readonly key: 'mean' | 'lowest' | 'highest' | 'car_share' | 'profit';
  readonly title: string;
  /** The figure; "—" when the day figure is null, "not computed yet" with no summarised slot. */
  readonly figure: string;
  /** Printed small after the figure; null with no figure. */
  readonly unit: string | null;
  /** The figure carries a change: its ink; null otherwise. */
  readonly figureInk: ChangeInk | null;
  readonly lines: readonly TileLine[];
  readonly source: string;
  /** Under the grey tag SIMULATION. */
  readonly simulation: boolean;
}

export const LOWEST_ALLOWED_LINE = 'the lowest price allowed (Pricing goals, step 2)';
export const MODEL_DISTANCES_SOURCE = "Pricing model's result · distances: trip planner";

const plain = (text: string): TileLine => ({ text, ink: null });

export function meanSource(n: number): string {
  return `Weighted by the model's bike rides · computed by the demonstrator from ${String(n)} independent runs · distances: trip planner`;
}

export function carShareSource(n: number): string {
  return `placeholder choice rule · computed by the demonstrator from ${String(n)} independent runs`;
}

export function profitSource(n: number): string {
  return `computed by the demonstrator from ${String(n)} independent runs`;
}

const TITLES = {
  mean: 'Mean bike price over the day',
  lowest: 'Lowest price offered',
  highest: 'Highest price offered',
  car_share: 'Car share over the day',
  profit: 'Profit over the day',
} as const;

/** A tile whose figure cannot be shown: "—" (null figure) or "not computed yet". */
function emptyTile(
  key: DayTile['key'],
  figure: string,
  source: string,
  lines: readonly TileLine[] = [],
): DayTile {
  return {
    key,
    title: TITLES[key],
    figure,
    unit: null,
    figureInk: null,
    lines,
    source,
    simulation: key === 'car_share' || key === 'profit',
  };
}

const percent = (share: number | null) => (share === null ? '—' : formatAmount(share * 100, 1));

function figureTiles(day: Day, figures: NonNullable<Day['dayFigures']>) {
  const flatLine = plain(`flat price ${priceText(day.flatPrice)}`);
  const priceTile = (
    key: 'mean' | 'lowest' | 'highest',
    price: DayNumber,
    source: string,
    lines: readonly TileLine[],
  ): DayTile =>
    price.value === null
      ? emptyTile(key, '—', source, key === 'mean' ? [flatLine] : [])
      : {
          key,
          title: TITLES[key],
          figure: priceText(price.value),
          unit: 'CHF per ride',
          figureInk: null,
          lines,
          source,
          simulation: false,
        };

  const mean = priceTile('mean', figures.meanBikePrice, meanSource(figures.meanBikePrice.runs), [
    flatLine,
    plain(
      `Mean bike leg ${kmText(figures.meanBikeLegDistance.value)} · mean trip ${kmText(figures.meanTripDistance.value)} (public transport + bike)`,
    ),
  ]);

  const { lowest, highest } = figures;
  const lowestLines: TileLine[] = [];
  if (lowest.atLowestAllowed === true) lowestLines.push(plain(LOWEST_ALLOWED_LINE));
  else if (lowest.slot !== null && lowest.option !== null) {
    lowestLines.push(plain(`at ${slotTime(lowest.slot)} · ${hubsText(lowest.option)}`));
  }
  if (lowest.floor !== null && lowest.floor.options.value !== null) {
    const floor = lowest.floor;
    lowestLines.push(
      plain(
        `${groupThousands(lowest.floor.options.value)} options at this price over the day · their bike leg ${kmNumber(floor.bikeLegDistanceMin.value)} to ${kmText(floor.bikeLegDistanceMax.value)}, median ${kmText(floor.bikeLegDistanceMedian.value)} · trip median ${kmText(floor.tripDistanceMedian.value)}`,
      ),
    );
  }

  const highestLines: TileLine[] = [];
  if (highest.slot !== null && highest.option !== null) {
    const option = highest.option;
    highestLines.push(
      plain(
        `at ${slotTime(highest.slot)} · hub ${option.originHub} ${option.originName} → hub ${option.destinationHub} ${option.destinationName}`,
      ),
      plain(optionLine(option)),
    );
  }
  const others = highest.otherOptionsAtPrice?.value ?? null;
  if (others !== null && others > 0) {
    highestLines.push(plain(`and ${groupThousands(others)} other options at this price`));
  }

  const change = figures.carShareChange;
  const carSource = carShareSource(change.runs);
  const shareLine = plain(
    `${percent(figures.modalSplitModel.carShare.value)} % with Version ${day.letter}'s prices · ${percent(figures.modalSplitFlat.carShare.value)} % with the flat price`,
  );
  let carShare: DayTile;
  if (change.value === null) carShare = emptyTile('car_share', '—', carSource);
  else {
    const signed = signedChange(change.value, 1, 'down');
    carShare = {
      key: 'car_share',
      title: TITLES.car_share,
      figure: signed.text,
      unit: 'pts',
      figureInk: signed.ink,
      lines: [shareLine],
      source: carSource,
      simulation: true,
    };
  }

  const { profit } = figures;
  const profitSourceLine = profitSource(profit.change.runs);
  let profitTile: DayTile;
  if (profit.model.value === null) profitTile = emptyTile('profit', '—', profitSourceLine);
  else {
    const lines: TileLine[] = [];
    if (profit.change.value !== null && profit.flat.value !== null) {
      const signed = signedChange(profit.change.value, 0, 'up');
      lines.push({
        text: `${signed.text} against the flat price (${formatAmount(profit.flat.value, 0)})`,
        ink: signed.ink,
      });
    }
    profitTile = {
      key: 'profit',
      title: TITLES.profit,
      figure: formatAmount(profit.model.value, 0),
      unit: 'CHF',
      figureInk: null,
      lines,
      source: profitSourceLine,
      simulation: true,
    };
  }

  return {
    prices: [
      mean,
      priceTile('lowest', lowest.price, MODEL_DISTANCES_SOURCE, lowestLines),
      priceTile('highest', highest.price, MODEL_DISTANCES_SOURCE, highestLines),
    ],
    simulation: [carShare, profitTile],
  };
}

/**
 * Row 1, the three price tiles, and row 2, the two SIMULATION tiles. With no summarised slot
 * (`day_figures` null) every tile reads "not computed yet" and keeps its source line.
 */
export function dayTiles(day: Day): {
  readonly prices: readonly DayTile[];
  readonly simulation: readonly DayTile[];
} {
  if (day.dayFigures !== null) return figureTiles(day, day.dayFigures);
  return {
    prices: [
      emptyTile('mean', NOT_COMPUTED_YET, meanSource(0)),
      emptyTile('lowest', NOT_COMPUTED_YET, MODEL_DISTANCES_SOURCE),
      emptyTile('highest', NOT_COMPUTED_YET, MODEL_DISTANCES_SOURCE),
    ],
    simulation: [
      emptyTile('car_share', NOT_COMPUTED_YET, carShareSource(0)),
      emptyTile('profit', NOT_COMPUTED_YET, profitSource(0)),
    ],
  };
}

// ---- the charts' words --------------------------------------------------------------------------------

export const TABLE = 'Table';
export const CHART = 'Chart';
export const SIMULATION = 'SIMULATION';
export const LEAD_CHART_TITLE = 'Bike price per ride, slot by slot';
export const LEAD_CHART_SOURCE = "computed from the model's flows";
export const LEGEND_MEAN = "Mean, weighted by the model's bike rides";
export const LEGEND_BAND = 'Lowest to highest price offered';
export const LEGEND_NOT_PRICED = 'Not priced';
export const LEGEND_DEMAND = 'Demand level of the slot';
export const NOT_PRICED = 'not priced';
export const WAITING_AGAIN = '○ waiting';
export const RUNNING_AGAIN = '● running again';
export const MEAN_ROW = 'mean';
export const DEMAND_ROW = 'demand';
export const FLAT_PRICE_LABEL = 'flat price';

export function legendFlat(flatPrice: number): string {
  return `Flat price ${priceText(flatPrice)}`;
}

export function modalSplitTitle(letter: string): string {
  return `Modal split per slot, flat price and Version ${letter}'s prices`;
}

export function flatBarText(flatPrice: number): string {
  return `with the flat price ${priceText(flatPrice)}`;
}

export function modelBarText(letter: string): string {
  return `with Version ${letter}'s prices`;
}

export function modalSplitCaption(letter: string): string {
  return `Under each slot: change in car share, Version ${letter}'s prices against the flat price, in points · placeholder choice rule · each slot simulated alone.`;
}

/** The lead chart's Table: its column headers. */
export const LEAD_TABLE_HEADERS = ['Slot', 'Demand', 'Mean', 'Lowest', 'Highest', 'Flat price'];

/** The modal split's Table: its column headers. */
export function modalTableHeaders(letter: string): readonly string[] {
  return [
    'Slot',
    'Flat price: public transport + shared bike',
    'Flat price: public transport',
    'Flat price: car',
    `Version ${letter}: public transport + shared bike`,
    `Version ${letter}: public transport`,
    `Version ${letter}: car`,
    'Change in car share, points',
  ];
}

// ---- level 2 (story h3-4) ---------------------------------------------------------------------------

export const DAY_MODAL_TITLE = 'Modal split over the day';

export function dayFlatBarText(flatPrice: number): string {
  return `With a flat price ${priceText(flatPrice)} CHF`;
}

export function dayModelBarText(letter: string): string {
  return `With Version ${letter}'s prices`;
}

export function dayModalSource(n: number): string {
  return carShareSource(n);
}

/**
 * The day's travellers per mode under one price scheme, summed by the API over the summarised
 * slots, for L-3's stacked bar; null without them.
 */
export function dayModeCounts(split: DayModalSplit): ModeCounts | null {
  const count = (mode: string) => split.travellers?.[mode]?.value ?? null;
  const ptBike = count('pt_bike');
  const ptOnly = count('pt_only');
  const car = count('car');
  if (ptBike === null || ptOnly === null || car === null) return null;
  return { car, ptOnly, ptBike };
}

export const DAY_AGAINST_FLAT_TITLE = 'The day against the flat price';

export function dayAgainstFlatHeaders(letter: string, flatPrice: number): readonly string[] {
  return [
    '',
    `With Version ${letter}'s prices`,
    `With the flat price ${priceText(flatPrice)}`,
    'Change',
  ];
}

export function dayAgainstFlatSource(n: number): string {
  return profitSource(n);
}

export interface AgainstFlatRow {
  readonly label: string;
  readonly model: string;
  readonly flat: string;
  /** The model's figure − the flat figure, signed; null when it cannot be printed. */
  readonly change: { readonly text: string; readonly ink: ChangeInk } | null;
}

const AGAINST_FLAT = [
  {
    label: 'Profit',
    pick: (figures: NonNullable<Day['dayFigures']>) => figures.profit,
    text: (value: number) => `${formatAmount(value, 0)} CHF`,
    digits: 0,
    favour: true,
  },
  {
    label: 'Ridership',
    pick: (figures: NonNullable<Day['dayFigures']>) => figures.ridership,
    text: (value: number) => formatAmount(value, 0),
    digits: 0,
    favour: true,
  },
  {
    label: 'Mean bike price paid',
    pick: (figures: NonNullable<Day['dayFigures']>) => figures.meanPricePaid,
    text: (value: number) => `${priceText(value)} CHF`,
    digits: 2,
    // A higher price paid is no gain in itself: always in the ink colour.
    favour: false,
  },
] as const;

/**
 * Profit, ridership and mean bike price paid: with the model's prices, with the flat price and the
 * change (model − flat, as `day_figures` answers it), signed except a change that is zero as
 * printed; "—" for a figure the answer leaves out; "not computed yet" with no summarised slot.
 */
export function dayAgainstFlatRows(day: Pick<Day, 'dayFigures'>): AgainstFlatRow[] {
  const figures = day.dayFigures;
  return AGAINST_FLAT.map((row) => {
    if (figures === null) {
      return { label: row.label, model: NOT_COMPUTED_YET, flat: NOT_COMPUTED_YET, change: null };
    }
    const comparison: DayComparison | undefined = row.pick(figures);
    const text = (value: number | null | undefined) =>
      value === null || value === undefined ? '—' : row.text(value);
    const change = comparison?.change.value ?? null;
    let signed: AgainstFlatRow['change'] = null;
    if (change !== null) {
      const found = signedChange(change, row.digits, 'up');
      signed = row.favour ? found : { text: found.text, ink: 'ink' };
    }
    return {
      label: row.label,
      model: text(comparison?.model.value),
      flat: text(comparison?.flat.value),
      change: signed,
    };
  });
}

export const STATIONS_TITLE = 'Stations empty or full, per slot';
export const STATIONS_FLAT_TEXT = 'with the flat price';
/** ARCHITECTURE.md § 10.1's wording, in place of UX-SPEC's "… each slot draws its own bikes.". */
export const STATIONS_CAPTION = 'Never added up over the day: each slot is simulated alone.';

export function stationsModelText(letter: string): string {
  return modelBarText(letter);
}

/** The word of a slot that has no figures: "not priced", "not computed yet", "○ waiting", "● running again". */
function slotGapLabel(item: Pick<DaySlot, 'state'>): string | null {
  switch (item.state) {
    case 'summarised':
      return null;
    case 'not_summarised':
      return NOT_COMPUTED_YET;
    case 'not_priced':
      return NOT_PRICED;
    case 'waiting_again':
      return WAITING_AGAIN;
    case 'running_again':
      return RUNNING_AGAIN;
  }
}

const numberOf = (summary: DaySlotSummary | null, name: string): number | null =>
  summary?.numbers[name]?.value ?? null;

const sumOf = (summary: DaySlotSummary | null, names: readonly string[]): number | null => {
  let total = 0;
  for (const name of names) {
    const value = numberOf(summary, name);
    if (value === null) return null;
    total += value;
  }
  return total;
};

const modelStations = (summary: DaySlotSummary | null) =>
  sumOf(summary, ['model_prices_stations_empty', 'model_prices_stations_full']);
const flatStations = (summary: DaySlotSummary | null) =>
  sumOf(summary, ['flat_stations_empty', 'flat_stations_full']);

export interface StationsColumn {
  readonly slot: string;
  readonly time: string;
  readonly gapLabel: string | null;
  /** Stations empty or full at the end of the slot's run with the model's prices; null without. */
  readonly model: number | null;
  readonly flat: number | null;
}

/** One column per slot, each slot alone: the stations are never added up over the day (AC-7). */
export function stationsColumns(day: Pick<Day, 'slots'>): StationsColumn[] {
  return day.slots.map((item) => {
    const gapLabel = slotGapLabel(item);
    const summary = gapLabel === null ? item.summary : null;
    return {
      slot: item.slot,
      time: slotTime(item.slot),
      gapLabel,
      model: modelStations(summary),
      flat: flatStations(summary),
    };
  });
}

export function stationsTableHeaders(letter: string): readonly string[] {
  return ['Slot', stationsModelText(letter), STATIONS_FLAT_TEXT];
}

const countText = (value: number | null) => (value === null ? '—' : groupThousands(value));

export function stationsTableRows(day: Pick<Day, 'slots'>): string[][] {
  return stationsColumns(day).map((column) =>
    column.gapLabel === null
      ? [column.time, countText(column.model), countText(column.flat)]
      : [column.time, column.gapLabel, ''],
  );
}

// ---- the compute time (story h3-4) ------------------------------------------------------------------

export const COMPUTE_TIME_TITLE = 'Compute time, every run';

export function computeTotalLine(seconds: number): string {
  return `total: ${formatDuration(seconds)}`;
}

/** The header groups over the columns, with the number of columns each spans. */
export const COMPUTE_GROUPS: readonly { readonly label: string; readonly span: number }[] = [
  { label: '', span: 1 },
  { label: 'Instance building', span: 3 },
  { label: 'Model run', span: 2 },
  { label: '', span: 1 },
];

/** "Travellers and bikes" is one column (ARCHITECTURE.md § 10.1). */
export const COMPUTE_HEADERS: readonly string[] = [
  'Slot',
  'Routes (trip planner)',
  'Travellers and bikes',
  'Instance building',
  'Pricing model',
  'Simulation',
  'Total',
];

export const REUSED = 'reused';
export const FAILED = 'failed';

/** `done` its time; `reused` "reused"; `failed` its spent time and "failed" ("0 s · failed" when never started); `none` "—". */
export function computeCellText(cell: DayComputeCell): string {
  switch (cell.state) {
    case 'done':
      return formatDuration(cell.seconds);
    case 'reused':
      return REUSED;
    case 'failed':
      return `${formatDuration(cell.seconds)} · ${FAILED}`;
    case 'none':
      return '—';
  }
}

/** The sum of the two instance-building steps: "—" when neither ran, "reused" when both were kept. */
function instanceBuildingText(row: DayComputeRow): string {
  const states = [row.routes.state, row.travellersAndBikes.state];
  if (states.every((state) => state === 'none')) return '—';
  if (states.every((state) => state === 'reused')) return REUSED;
  return formatDuration(row.instanceBuilding);
}

/** One row per (slot, run), labelled by the slot time: a slot run twice has two rows. */
export function computeRows(compute: Pick<DayComputeTime, 'rows'>): string[][] {
  return compute.rows.map((row) => [
    slotTime(row.slot),
    computeCellText(row.routes),
    computeCellText(row.travellersAndBikes),
    instanceBuildingText(row),
    computeCellText(row.pricingModel),
    computeCellText(row.simulation),
    formatDuration(row.total),
  ]);
}

/** "Total, {n} runs" and the sums, a failed attempt counted. */
export function computeTotalsRow(totals: DayComputeTotals): string[] {
  return [
    `Total, ${String(totals.runs)} runs`,
    formatDuration(totals.routes),
    formatDuration(totals.travellersAndBikes),
    formatDuration(totals.instanceBuilding),
    formatDuration(totals.pricingModel),
    formatDuration(totals.simulation),
    formatDuration(totals.total),
  ];
}

/** The note under the table; " on {date} in {t}" only with a city instance build. */
export function computeNote(instanceBuild: DayInstanceBuild | null): string {
  const when =
    instanceBuild === null
      ? ''
      : ` on ${dateOption(instanceBuild.finishedOn)} in ${formatDuration(instanceBuild.seconds)}`;
  return `One run per time slot. Instance building (routes, travellers, bikes for the slot) and the model run are shown apart; a step whose result came from an earlier run reads "reused" in place of its time. The city instance itself (stops, stations, hubs) was built once${when} and is shared by every version: not counted here.`;
}

// ---- the Advanced view (story h3-4) ------------------------------------------------------------------

export const SLOT_BY_SLOT_HEADERS: readonly string[] = [
  'Slot',
  'Demand',
  'Mean bike price',
  'Lowest – highest',
  'Car share change',
  'Empty or full · flat',
];

const priceOrDash = (value: number | null) => (value === null ? '—' : priceText(value));

/**
 * One row per slot; the last slot "· departures at {time} only" (none for a migrated version); a
 * slot with no figures reads its word in every figure cell.
 */
export function slotBySlotRows(day: Pick<Day, 'slots' | 'origin' | 'dayFigures'>): string[][] {
  const changes = new Map(
    (day.dayFigures?.slots ?? []).map((item) => [item.slot, item.carShareChange.value]),
  );
  return day.slots.map((item, index) => {
    const time = slotTime(item.slot);
    const last = index === day.slots.length - 1 && day.origin !== 'one_period';
    const head = [last ? `${time} · departures at ${time} only` : time, `${String(item.level)}%`];
    const gapLabel = slotGapLabel(item);
    if (gapLabel !== null) return [...head, gapLabel, gapLabel, gapLabel, gapLabel];
    const min = numberOf(item.summary, 'bike_price_min');
    const max = numberOf(item.summary, 'bike_price_max');
    const change = changes.get(item.slot) ?? null;
    const model = modelStations(item.summary);
    const flat = flatStations(item.summary);
    return [
      ...head,
      priceOrDash(slotMean(item)),
      min === null || max === null ? '—' : `${priceText(min)} – ${priceText(max)}`,
      change === null ? '—' : `${signedChange(change, 1, 'down').text} pts`,
      model === null && flat === null ? '—' : `${countText(model)} · ${countText(flat)}`,
    ];
  });
}

export const RELIABILITY_HEADING = 'Reliability';

export function reliabilityHeaders(day: Pick<Day, 'slots'>): readonly string[] {
  return [RELIABILITY_HEADING, ...day.slots.map((item) => slotTime(item.slot))];
}

const RELIABILITY_ROWS: readonly (readonly [string, (summary: DaySlotSummary) => string])[] = [
  [
    'Failed trip-planner queries',
    (summary) => countText(numberOf(summary, 'failed_trip_planner_queries')),
  ],
  [
    'Solver status · gap',
    (summary) => {
      const gap = numberOf(summary, 'gap_pct');
      const status =
        summary.solverStatusName === undefined ? '—' : solverStatusText(summary.solverStatusName);
      return `${status} · ${gap === null ? '—' : `${formatAmount(gap, 1)} %`}`;
    },
  ],
  [
    'Rides priced under cost',
    (summary) => {
      const share = numberOf(summary, 'rides_under_cost_share');
      return share === null ? '—' : `${formatAmount(share * 100, 1)} %`;
    },
  ],
  [
    'Displaced · unserved travellers',
    (summary) =>
      `${countText(numberOf(summary, 'model_prices_displaced'))} · ${countText(numberOf(summary, 'model_prices_unserved'))}`,
  ],
  [
    'Hub pairs with a bike option',
    (summary) => countText(numberOf(summary, 'hub_pairs_with_bike_option')),
  ],
];

/** The five rows of PRD § 4.3 E, one column per slot; "—" for a slot with no summary. */
export function reliabilityRows(day: Pick<Day, 'slots'>): string[][] {
  return RELIABILITY_ROWS.map(([label, read]) => [
    label,
    ...day.slots.map((item) =>
      item.state === 'summarised' && item.summary !== null ? read(item.summary) : '—',
    ),
  ]);
}

/** {p}: the hub pairs of the hub pair × slot table, "—" until it is read; {s}: the slots. */
export function hubPairSlotLink(pairs: number | null, slots: number): string {
  const p = pairs === null ? '—' : groupThousands(pairs);
  return `Mean bike price per hub pair and slot (${p} hub pairs × ${groupThousands(slots)} slots) →`;
}

/** The card's one action: open the selected slot in Results per time slot. */
export function openSlotAction(slot: string): string {
  return `Open ${slotTime(slot)} · results per time slot`;
}
