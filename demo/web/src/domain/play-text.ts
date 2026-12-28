// Play's text rules over a dictionary passed as an argument: the domain never imports the
// dictionaries of presentation/play/i18n/, which are typed to satisfy these shapes.
import type { BundleData, Figure, PlayCityFacts, PlayStop } from './play-bundle';
import { clockTime } from './play-states';

const PLACE = /\{(\w+)\}/g;

/** The template with each `{name}` replaced by its value; an unknown name stays as written. */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(PLACE, (whole, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : whole,
  );
}

/** A number with `separator`; without `digits`, as few decimals as it needs (no trailing zero). */
export function formatDecimal(value: number, separator: string, digits?: number): string {
  const text = digits === undefined ? String(Number(value.toFixed(6))) : value.toFixed(digits);
  return text.replace('.', separator);
}

/** A sentence in its form for one and its form for any other count. */
export interface CountForms {
  readonly one: string;
  readonly other: string;
}

/**
 * The form of a sentence for `count`: `one` for 1, and for 0 too in a language that counts zero
 * as singular (`zeroIsOne`, French); `other` for every other count and for a gap.
 */
export function countForm(count: number | null, forms: CountForms, zeroIsOne = false): string {
  if (count === null) return forms.other;
  const whole = Math.round(Math.abs(count));
  return whole === 1 || (zeroIsOne && whole === 0) ? forms.one : forms.other;
}

export interface HourText {
  /** The sentence (b) for 60-minute steps. */
  readonly hourly: string;
  /** The same sentence for steps of `{m}` minutes. */
  readonly everyStep: string;
}

const MINUTES_PER_HOUR = 60;

/** The hour sentence (b), built from `manifest.step_minutes` (PI-6). */
export function hourSentence(stepMinutes: number, text: HourText): string {
  return stepMinutes === MINUTES_PER_HOUR
    ? text.hourly
    : fill(text.everyStep, { m: String(stepMinutes) });
}

export interface StopsText {
  /** "The day stops at {list}." */
  readonly stops: string;
  /** "{time} (one traveller)" */
  readonly traveller: string;
  /** The quiet stop for 60-minute steps, and for steps of `{m}` minutes. */
  readonly quietHourly: string;
  readonly quietEveryStep: string;
  readonly evening: string;
  readonly listSeparator: string;
  readonly lastSeparator: string;
}

/**
 * The last item of S-5's "What you will see": each stop by its clock time and kind, the quiet
 * stop named by the step length (PI-6). `null` for a day without stops.
 */
export function stopsSentence(
  stops: readonly Pick<PlayStop, 'kind' | 'time'>[],
  stepMinutes: number,
  text: StopsText,
): string | null {
  const items = stops.map((stop) => {
    const time = clockTime(stop.time);
    if (stop.kind === 'traveller') return fill(text.traveller, { time });
    if (stop.kind === 'evening') return fill(text.evening, { time });
    const template = stepMinutes === MINUTES_PER_HOUR ? text.quietHourly : text.quietEveryStep;
    return fill(template, { time, m: String(stepMinutes) });
  });
  const last = items.pop();
  if (last === undefined) return null;
  const list =
    items.length === 0 ? last : `${items.join(text.listSeparator)}${text.lastSeparator}${last}`;
  return fill(text.stops, { list });
}

export interface CityText {
  /** "The centre of {city}, {r} km around {centre}" */
  readonly city: string;
  readonly decimal: string;
}

const NO_VALUE = '—';

/** Where the numbers come from: the Play city's centre and radius (F-164). */
export function citySentence(
  city: Pick<PlayCityFacts, 'cityName' | 'centreName' | 'radiusKm'>,
  text: CityText,
): string {
  const radius = city.radiusKm.value;
  return fill(text.city, {
    city: city.cityName,
    r: radius === null ? NO_VALUE : formatDecimal(radius, text.decimal),
    centre: city.centreName,
  });
}

export interface PillText {
  readonly model: string;
  /** "SIMULATION · rule {rule}, provisional" */
  readonly simulation: string;
  /** The shares of 100: the simulation's counts rounded so that they add up to 100. */
  readonly simulationRounded: string;
  readonly simulationNoRule: string;
  readonly demonstrator: string;
  /** "Flat price set in the Lab: CHF {f} per ride" */
  readonly flatPrice: string;
  readonly labInput: string;
  /** "Real cities · source: {source}, read {date}" */
  readonly realCity: string;
  readonly realCityNoSource: string;
  /** "Sample data · {label}" */
  readonly sample: string;
  readonly decimal: string;
}

const VERSION_SUFFIX = /\s+v\d+$/;

/** The rule that rounds a day's shares by mode to whole travellers of 100 adding up to 100. */
const ROUNDING_RULE = 'largest-remainder';

/** The rule as a pill names it: `balanced-score v1` → `balanced-score`. */
export function ruleName(rule: string): string {
  return rule.replace(VERSION_SUFFIX, '');
}

export interface PillOptions {
  /** On a Lab input, the flat price per ride it is. */
  readonly flatPrice?: number;
  /** On a real-world figure, its source and the day it was read. */
  readonly source?: { readonly name: string; readonly date: string };
}

const PRICE_DIGITS = 2;

function producerLabel(figure: Figure, text: PillText, options: PillOptions): string {
  switch (figure.producer) {
    case 'model':
      return text.model;
    case 'simulation':
      if (figure.rule === null) return text.simulationNoRule;
      // The rounding of the shares is said in plain words: its rule id means nothing on screen.
      if (ruleName(figure.rule) === ROUNDING_RULE) return text.simulationRounded;
      return fill(text.simulation, { rule: ruleName(figure.rule) });
    case 'demonstrator':
      return text.demonstrator;
    case 'lab_input':
      return options.flatPrice === undefined
        ? text.labInput
        : fill(text.flatPrice, {
            f: formatDecimal(options.flatPrice, text.decimal, PRICE_DIGITS),
          });
    case 'real_city':
      return options.source === undefined
        ? text.realCityNoSource
        : fill(text.realCity, { source: options.source.name, date: options.source.date });
  }
}

/**
 * The label of a figure from its producer id (PA-15) in the language of `text`; on a sample
 * bundle it is prefixed so that no fake number is called the model's result (PA-13).
 */
export function pillLabel(
  figure: Figure,
  data: BundleData,
  text: PillText,
  options: PillOptions = {},
): string {
  const label = producerLabel(figure, text, options);
  return data === 'sample' ? fill(text.sample, { label }) : label;
}

/** The state of a step with no stored result, named by its clock time. */
export function missingStepText(time: string, text: { readonly missingStep: string }): string {
  return fill(text.missingStep, { time: clockTime(time) });
}

export interface MoneyText {
  readonly decimal: string;
  /** The thousands separator: `,` in English, a narrow space in French. */
  readonly thousands: string;
}

const THOUSANDS = /\B(?=(\d{3})+(?!\d))/g;

/** A count with the thousands separator of `text`: `10110` → `10,110`. */
export function formatCount(value: number, text: MoneyText): string {
  const [whole = '', fraction] = formatDecimal(value, '.').split('.');
  const grouped = whole.replace(THOUSANDS, text.thousands);
  return fraction === undefined ? grouped : `${grouped}${text.decimal}${fraction}`;
}

/**
 * A price: `CHF 2` for a whole number, else two decimals (`CHF 0.60`); `digits` forces 0 or 2
 * (`CHF 1,850` for the day's till, `CHF 2.00` on a price row).
 */
export function formatChf(value: number, text: MoneyText, digits?: 0 | 2): string {
  const places = digits ?? (Number.isInteger(value) ? 0 : PRICE_DIGITS);
  const [whole = '', fraction] = value.toFixed(places).split('.');
  const grouped = whole.replace(THOUSANDS, text.thousands);
  return `CHF ${fraction === undefined ? grouped : `${grouped}${text.decimal}${fraction}`}`;
}

/** A price or the gap mark when the bundle has no value (PI-5). */
export function chfOrGap(value: number | null, text: MoneyText, digits?: 0 | 2): string {
  return value === null ? NO_VALUE : formatChf(value, text, digits);
}

/** A count or the gap mark. */
export function countOrGap(value: number | null, text: MoneyText): string {
  return value === null ? NO_VALUE : formatCount(Math.round(value), text);
}

export interface DifferenceText extends MoneyText {
  /** "{x}, {word}" */
  readonly difference: string;
  readonly less: string;
  readonly more: string;
  readonly same: string;
}

const MINUS = '\u2212';

/**
 * A price difference with its sign and direction word, "−CHF 0.80, less"; a difference that
 * rounds to 0 at display precision takes the "same" word (AC9).
 */
export function signedDifference(difference: number, text: DifferenceText): string {
  const amount = formatChf(Math.abs(difference), text, PRICE_DIGITS);
  const zero = Math.round(Math.abs(difference) * 100) === 0;
  if (zero) return fill(text.difference, { x: amount, word: text.same });
  return fill(text.difference, {
    x: `${difference < 0 ? MINUS : '+'}${amount}`,
    word: difference < 0 ? text.less : text.more,
  });
}

export interface ProblemValues {
  readonly flatPrice: number | null;
  readonly ptBike: number | null;
  readonly car: number | null;
  readonly till: number | null;
  /** The traveller stop's step, `HHMM`. */
  readonly time: string;
  readonly emptyOrFull: number | null;
  readonly stations: number | null;
}

export interface ProblemText extends MoneyText {
  /** "At {f} for everyone, {x} of 100 … {till} … At the end of {time}, {e} of {n} stations …" */
  readonly problem: string;
}

/** S-3's problem sentence: the flat day in one sentence, every value from the bundle. */
export function problemSentence(values: ProblemValues, text: ProblemText): string {
  return fill(text.problem, {
    f: chfOrGap(values.flatPrice, text),
    x: countOrGap(values.ptBike, text),
    y: countOrGap(values.car, text),
    till: chfOrGap(values.till, text, 0),
    time: clockTime(values.time),
    e: countOrGap(values.emptyOrFull, text),
    n: countOrGap(values.stations, text),
  });
}

export type OtherMode = 'pt_only' | 'car';

export interface WorkedText extends MoneyText {
  /** "The model reckons … up to a bike price of {p}; above it, {other} … At today's {f} they take {taken}." */
  readonly reckoning: string;
  /** The other option as the subject of "costs them less". */
  readonly other: Readonly<Record<OtherMode, string>>;
  /** The mode taken: the bike, or the other option. */
  readonly takesBike: string;
  readonly takesOther: Readonly<Record<OtherMode, string>>;
}

/**
 * The model's reckoning of the worked example: up to the tipping price the traveller takes the
 * bike; the mode taken at the flat price follows from the sign of flat − tipping price.
 */
export function workedAnswer(
  tippingPrice: number,
  flatPrice: number,
  bestOther: OtherMode,
  text: WorkedText,
): string {
  return fill(text.reckoning, {
    p: formatChf(tippingPrice, text, 2),
    other: text.other[bestOther],
    f: formatChf(flatPrice, text),
    taken: flatPrice <= tippingPrice ? text.takesBike : text.takesOther[bestOther],
  });
}

export interface MinutesText {
  /** "… tram + bike saves {n} minutes against {other}." */
  readonly saved: string;
  /** "… tram + bike takes {n} minutes more than {other}." */
  readonly lost: string;
  readonly same: string;
  /** The other option after "against". */
  readonly against: Readonly<Record<OtherMode, string>>;
}

/** The minutes sentence of the worked example, by the sign of the minutes saved (whole minutes). */
export function minutesSentence(
  minutesSaved: number | null,
  bestOther: OtherMode | null,
  text: MinutesText,
): string | null {
  if (minutesSaved === null || bestOther === null) return null;
  const minutes = Math.round(minutesSaved);
  const other = text.against[bestOther];
  if (minutes > 0) return fill(text.saved, { n: minutes, other });
  if (minutes < 0) return fill(text.lost, { n: -minutes, other });
  return fill(text.same, { other });
}

export interface P1Text {
  /** One template per direction: "Your answer: {n} of 100 (more than today's {x})". */
  readonly more: string;
  readonly same: string;
  readonly fewer: string;
}

/** P-1's answer line: the direction word comes from the sign of answer − today. */
export function p1Answer(answer: number, today: number, text: P1Text): string {
  const template = answer > today ? text.more : answer < today ? text.fewer : text.same;
  return fill(template, { n: answer, x: today });
}

/** Why D1 is greyed: "With a lowest price of {floor} no ride is sold under its cost, …". */
export function greyedReason(floor: number, text: MoneyText & { readonly greyed: string }): string {
  return fill(text.greyed, { floor: formatChf(floor, text, 2) });
}

const DECISION_NUMBER = /^d(\d+)$/;

/**
 * "Answer D1–D4 and the prediction first": the shown decisions by number, a range when they
 * follow each other, else a list.
 */
export function answerFirst(
  ids: readonly string[],
  text: { readonly answerFirst: string; readonly listSeparator: string },
): string {
  const numbered = ids.map((id) => ({ id, n: Number(DECISION_NUMBER.exec(id)?.[1] ?? NaN) }));
  const known = numbered.every(({ n }) => Number.isInteger(n));
  const sorted = known ? [...numbered].sort((a, b) => a.n - b.n) : numbered;
  const labels = sorted.map(({ id }) => id.toUpperCase());
  const consecutive =
    known && sorted.length > 2 && sorted.every(({ n }, at) => n === (sorted[0]?.n ?? 0) + at);
  const first = labels[0] ?? '';
  const last = labels[labels.length - 1] ?? '';
  return fill(text.answerFirst, {
    ids: consecutive ? `${first}–${last}` : labels.join(text.listSeparator),
  });
}
