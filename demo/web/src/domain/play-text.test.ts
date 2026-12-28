import { describe, expect, it } from 'vitest';
import type { Figure } from './play-bundle';
import {
  citySentence,
  fill,
  formatDecimal,
  hourSentence,
  missingStepText,
  pillLabel,
  ruleName,
  type PillText,
} from './play-text';

// The dictionaries are arguments: the domain never imports presentation/play/i18n.
const hourEn = {
  hourly:
    "Each hour is priced on its own; the stations start each hour as the last one left them (demonstrator's simulation).",
  everyStep:
    "Each {m}-minute step is priced on its own; the stations start each step as the last one left them (demonstrator's simulation).",
};
const hourFr = {
  hourly:
    'Chaque heure est tarifée seule ; les stations commencent chaque heure comme la précédente les a laissées (simulation du démonstrateur).',
  everyStep:
    'Chaque pas de {m} minutes est tarifé seul ; les stations commencent chaque pas comme le précédent les a laissées (simulation du démonstrateur).',
};

const pillEn: PillText = {
  model: "Pricing model's result",
  simulation: 'SIMULATION · rule {rule}, provisional',
  simulationNoRule: 'SIMULATION',
  demonstrator: 'Computed by the demonstrator',
  flatPrice: 'Flat price set in the Lab: CHF {f} per ride',
  labInput: 'Set in the Lab',
  realCity: 'Real cities · source: {source}, read {date}',
  realCityNoSource: 'Real cities',
  sample: 'Sample data · {label}',
  decimal: '.',
};
const pillFr: PillText = {
  model: 'Résultat du modèle de tarification',
  simulation: 'SIMULATION · règle {rule}, provisoire',
  simulationNoRule: 'SIMULATION',
  demonstrator: 'Calculé par le démonstrateur',
  flatPrice: 'Prix fixe défini dans le Lab : CHF {f} par trajet',
  labInput: 'Défini dans le Lab',
  realCity: 'Villes réelles · source : {source}, lu le {date}',
  realCityNoSource: 'Villes réelles',
  sample: "Données d'exemple · {label}",
  decimal: ',',
};

const figure = (producer: Figure['producer'], rule: string | null = null): Figure => ({
  value: 1,
  producer,
  rule,
});

describe('fill', () => {
  it('replaces every named place, and leaves an unknown one as written', () => {
    expect(fill('{a} and {b}, {a}', { a: 'x', b: 2 })).toBe('x and 2, x');
    expect(fill('{c}', {})).toBe('{c}');
  });
});

describe('hourSentence', () => {
  it('says "hour" for 60-minute steps', () => {
    expect(hourSentence(60, hourEn)).toBe(hourEn.hourly);
    expect(hourSentence(60, hourFr)).toBe(hourFr.hourly);
  });

  it('names the step length for any other step', () => {
    expect(hourSentence(30, hourEn)).toBe(
      "Each 30-minute step is priced on its own; the stations start each step as the last one left them (demonstrator's simulation).",
    );
    expect(hourSentence(30, hourFr)).toBe(
      'Chaque pas de 30 minutes est tarifé seul ; les stations commencent chaque pas comme le précédent les a laissées (simulation du démonstrateur).',
    );
  });
});

describe('citySentence', () => {
  const template = { city: 'The centre of {city}, {r} km around {centre}', decimal: '.' };

  it('names the city, the radius without trailing zeros and the centre', () => {
    const city = {
      cityName: 'Geneva',
      centreName: 'Cornavin',
      radiusKm: { value: 1.0, producer: 'lab_input', rule: null },
    } as const;
    expect(citySentence(city, template)).toBe('The centre of Geneva, 1 km around Cornavin');
    expect(
      citySentence(
        { ...city, radiusKm: { ...city.radiusKm, value: 1.5 } },
        { city: 'Le centre de {city}, {r} km autour de {centre}', decimal: ',' },
      ),
    ).toBe('Le centre de Geneva, 1,5 km autour de Cornavin');
  });

  it('writes a dash for a radius the bundle does not give', () => {
    const city = {
      cityName: 'Geneva',
      centreName: 'Cornavin',
      radiusKm: { value: null, producer: 'lab_input', rule: null },
    } as const;
    expect(citySentence(city, template)).toBe('The centre of Geneva, — km around Cornavin');
  });
});

describe('formatDecimal', () => {
  it('drops trailing zeros and uses the separator', () => {
    expect(formatDecimal(3, '.')).toBe('3');
    expect(formatDecimal(0.25, ',')).toBe('0,25');
    expect(formatDecimal(2.5, '.', 2)).toBe('2.50');
  });
});

describe('ruleName', () => {
  it('drops the version suffix', () => {
    expect(ruleName('balanced-score v1')).toBe('balanced-score');
    expect(ruleName('chained-stock v12')).toBe('chained-stock');
    expect(ruleName('largest-remainder')).toBe('largest-remainder');
  });
});

describe('pillLabel', () => {
  it.each([
    ['model', null, pillEn, "Pricing model's result"],
    ['model', null, pillFr, 'Résultat du modèle de tarification'],
    ['simulation', 'balanced-score v1', pillEn, 'SIMULATION · rule balanced-score, provisional'],
    ['simulation', 'balanced-score v1', pillFr, 'SIMULATION · règle balanced-score, provisoire'],
    ['simulation', null, pillEn, 'SIMULATION'],
    ['demonstrator', 'car-cost-per-km v1', pillEn, 'Computed by the demonstrator'],
    ['demonstrator', null, pillFr, 'Calculé par le démonstrateur'],
    ['lab_input', null, pillEn, 'Set in the Lab'],
    ['lab_input', null, pillFr, 'Défini dans le Lab'],
    ['real_city', null, pillEn, 'Real cities'],
    ['real_city', null, pillFr, 'Villes réelles'],
  ] as const)('words %s (rule %j) as the computed label', (producer, rule, text, label) => {
    expect(pillLabel(figure(producer, rule), 'computed', text)).toBe(label);
  });

  it('prefixes every label with "Sample data" on a sample bundle', () => {
    expect(pillLabel(figure('model'), 'sample', pillEn)).toBe(
      "Sample data · Pricing model's result",
    );
    expect(pillLabel(figure('simulation', 'balanced-score v1'), 'sample', pillFr)).toBe(
      "Données d'exemple · SIMULATION · règle balanced-score, provisoire",
    );
    expect(pillLabel(figure('lab_input'), 'sample', pillEn)).toBe('Sample data · Set in the Lab');
    expect(pillLabel(figure('demonstrator'), 'sample', pillEn)).toBe(
      'Sample data · Computed by the demonstrator',
    );
    expect(pillLabel(figure('real_city'), 'sample', pillFr)).toBe(
      "Données d'exemple · Villes réelles",
    );
  });

  it('names the flat price set in the Lab', () => {
    expect(pillLabel(figure('lab_input'), 'computed', pillEn, { flatPrice: 2 })).toBe(
      'Flat price set in the Lab: CHF 2.00 per ride',
    );
    expect(pillLabel(figure('lab_input'), 'sample', pillFr, { flatPrice: 2.5 })).toBe(
      "Données d'exemple · Prix fixe défini dans le Lab : CHF 2,50 par trajet",
    );
  });

  it('names a real-world source and the day it was read', () => {
    expect(
      pillLabel(figure('real_city'), 'computed', pillEn, {
        source: { name: 'Vélib', date: '2026-12-01' },
      }),
    ).toBe('Real cities · source: Vélib, read 2026-12-01');
  });
});

describe('missingStepText', () => {
  it('names the clock time of the step', () => {
    expect(missingStepText('0800', { missingStep: 'No stored result for {time}.' })).toBe(
      'No stored result for 08:00.',
    );
    expect(missingStepText('1730', { missingStep: 'Aucun résultat enregistré pour {time}.' })).toBe(
      'Aucun résultat enregistré pour 17:30.',
    );
  });
});
