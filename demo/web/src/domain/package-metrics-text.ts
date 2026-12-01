/** The wording of the researchers' metrics on L-3: the package's own names, what each one means and how its value reads. */
import { groupThousands } from './l1-text';
import type { PackageMetric, ResultNumber } from './pricing-result';

export const METRICS_HEADING = "Metrics of the researchers' notebook";
export const METRICS_SOURCE =
  "Computed by the pricing package (optimizer/metrics.py) and shown unchanged, under the notebook's names and in its order.";
export const METRICS_MONEY_NOTE =
  'Revenue, Profit and Approximated Profit multiply the price by the minutes of the ride and use a fixed cost of 0.5, whatever the goals of the version. The model prices each bike ride, so they differ from the amounts above.';
export const METRIC_COLUMNS = ['Metric', 'Value', 'What it is'] as const;
const DASH = '—';

const MEANINGS: Readonly<Record<string, string>> = {
  'Solution Time (s)': 'Seconds the solver took',
  'Obj Value': 'What the solver maximised: ridership, revenue, cost and station balance',
  'Gap (%)': 'How far the value found can be from the best one; 0 is optimal',
  'Approximated Profit': 'Profit with z in place of price × riders',
  Profit: 'Riders × ride minutes × (price − 0.5)',
  Revenue: 'Riders × ride minutes × price',
  'Relaxation Difference max': 'Largest z − price × riders of a bike option',
  'Relaxation Difference min': 'Smallest z − price × riders of a bike option; 0 is exact',
  z_max: "Largest z, the solver's stand-in for price × riders of a bike option",
  z_min: 'Smallest z of a bike option',
  p_max: 'Highest bike price of an offered option, CHF per bike ride',
  p_min: 'Lowest bike price above 0.1 of an offered option, CHF per bike ride',
  'Number of OD Pairs': 'Hub pairs of the model',
  'Total Demand': 'Travellers of the period, over all options',
  'Total Flow (Car)': 'Travellers by car',
  'Total Flow (PT Only)': 'Travellers by public transport alone',
  'Total Flow (Multimodal)':
    'Travellers by public transport + bike, on options with at least 1 rider',
  'Avg Bike Price (for all offered arcs)': 'Mean price of the bike options offered, CHF',
  'Avg Bike Price (Multimodal, Flow ≥ 1)':
    'Mean price of the bike options with at least 1 rider, CHF',
  'Avg Number of Transfers (PT Only)':
    'Minutes of walking and transfer, not a count: mean of the public transport options with at least 1 rider',
  'Avg Number of Transfers (Multimodal)':
    'Minutes of walking and transfer, not a count: mean of the bike options with at least 1 rider',
  'Total PT Only Arcs': 'Public transport options',
  'Used PT Only Arcs (Flow >= 1)': 'Public transport options with at least 1 rider',
  'Total Multimodal Arcs': 'Bike options offered',
  'Used Multimodal Arcs (Flow >= 1)': 'Bike options with at least 1 rider',
  'PT Only Arcs Usage Ratio':
    'Public transport options with at least 1 rider, as a share of all public transport and bike options',
  'Multimodal Arcs Usage Ratio':
    'Bike options with at least 1 rider, as a share of all public transport and bike options',
};

export interface MetricRow {
  readonly name: string;
  readonly value: string;
  readonly meaning: string;
}

/** A value with its thousands grouped and `digits` decimals; never "-0". */
function decimals(value: number, digits: number): string {
  const [whole = '0', fraction] = Math.abs(value).toFixed(digits).split('.');
  const text = groupThousands(Number(whole)) + (fraction === undefined ? '' : `.${fraction}`);
  return value < 0 && Number(value.toFixed(digits)) !== 0 ? `-${text}` : text;
}

const DIGITS: Readonly<Record<string, number>> = {
  hub_pairs: 0,
  options: 0,
  chf_per_bike_leg: 3,
  ratio: 4,
};

const shown = (number: ResultNumber | null): string =>
  number === null ? DASH : decimals(number.value, DIGITS[number.unit] ?? 2);

/** One row per metric, in the order the API gives them. */
export function metricRows(metrics: readonly PackageMetric[]): MetricRow[] {
  return metrics.map(({ name, number }) => ({
    name,
    value: shown(number),
    meaning: MEANINGS[name] ?? '',
  }));
}
