// Play's text rules over a dictionary passed as an argument: the domain never imports the
// dictionaries of presentation/play/i18n/, which are typed to satisfy these shapes.
import type { BundleData, Figure, PlayCityFacts } from './play-bundle';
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

export interface CityText {
  /** "The centre of {city}, {r} km around {centre}" */
  readonly city: string;
  readonly decimal: string;
}

const NO_VALUE = '—';

/** Where the numbers come from: the Play city's centre and radius (F-164). */
export function citySentence(city: PlayCityFacts, text: CityText): string {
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
      return figure.rule === null
        ? text.simulationNoRule
        : fill(text.simulation, { rule: ruleName(figure.rule) });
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
