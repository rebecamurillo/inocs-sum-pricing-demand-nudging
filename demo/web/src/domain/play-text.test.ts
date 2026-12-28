import { describe, expect, it } from 'vitest';
import type { Figure } from './play-bundle';
import {
  answerFirst,
  chfOrGap,
  citySentence,
  countOrGap,
  fill,
  formatChf,
  formatCount,
  formatDecimal,
  greyedReason,
  minutesSentence,
  p1Answer,
  problemSentence,
  workedAnswer,
  hourSentence,
  missingStepText,
  pillLabel,
  ruleName,
  signedDifference,
  stopsSentence,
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
  simulationRounded: 'SIMULATION · shares rounded to add up to 100',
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
  simulationRounded: 'SIMULATION · parts arrondies pour totaliser 100',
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

const moneyEn = { decimal: '.', thousands: ',' };
const moneyFr = { decimal: ',', thousands: '\u00a0' };

describe('formatChf and formatCount', () => {
  it('writes whole prices without decimals, others with two, and groups thousands', () => {
    expect(formatChf(2, moneyEn)).toBe('CHF 2');
    expect(formatChf(0.6, moneyEn)).toBe('CHF 0.60');
    expect(formatChf(2, moneyEn, 2)).toBe('CHF 2.00');
    expect(formatChf(1850.4, moneyEn, 0)).toBe('CHF 1,850');
    expect(formatChf(4326, moneyFr)).toBe('CHF 4\u00a0326');
    expect(formatChf(1073.6, moneyFr)).toBe('CHF 1\u00a0073,60');
    expect(formatCount(10110, moneyEn)).toBe('10,110');
    expect(formatCount(12.5, moneyFr)).toBe('12,5');
  });

  it('gives the gap mark for a missing value', () => {
    expect(chfOrGap(null, moneyEn)).toBe('—');
    expect(chfOrGap(0.6, moneyEn)).toBe('CHF 0.60');
    expect(countOrGap(null, moneyEn)).toBe('—');
    expect(countOrGap(30.6, moneyEn)).toBe('31');
  });
});

describe('problemSentence', () => {
  const values = {
    flatPrice: 2,
    ptBike: 18,
    car: 35,
    till: 1850,
    time: '0800',
    emptyOrFull: 11,
    stations: 48,
  };

  it('fills the flat day in English and French', () => {
    expect(
      problemSentence(values, {
        ...moneyEn,
        problem:
          'At {f} for everyone, {x} of 100 travellers take a bike with public transport, {y} drive. The operator makes {till} over the day. At the end of {time}, {e} of {n} stations are empty or full.',
      }),
    ).toBe(
      'At CHF 2 for everyone, 18 of 100 travellers take a bike with public transport, 35 drive. The operator makes CHF 1,850 over the day. At the end of 08:00, 11 of 48 stations are empty or full.',
    );
    expect(
      problemSentence(
        { ...values, till: null },
        { ...moneyFr, problem: "À {f}, l'opérateur gagne {till} ; {e} sur {n} à {time}." },
      ),
    ).toBe("À CHF 2, l'opérateur gagne — ; 11 sur 48 à 08:00.");
  });
});

const workedEn = {
  ...moneyEn,
  reckoning:
    "The model reckons this traveller takes tram + bike up to a bike price of {p}; above it, {other} costs them less, minutes counted. At today's {f} they take {taken}.",
  other: { pt_only: 'the tram alone', car: 'the car' },
  takesBike: 'tram + bike',
  takesOther: { pt_only: 'the tram', car: 'the car' },
};

describe('workedAnswer', () => {
  it('takes the other option when the flat price is above the tipping price', () => {
    expect(workedAnswer(1.25, 2, 'pt_only', workedEn)).toBe(
      "The model reckons this traveller takes tram + bike up to a bike price of CHF 1.25; above it, the tram alone costs them less, minutes counted. At today's CHF 2 they take the tram.",
    );
  });

  it('takes the bike when the flat price is not above it, in French too', () => {
    expect(workedAnswer(2.5, 2, 'car', workedEn)).toContain('they take tram + bike.');
    expect(
      workedAnswer(1.25, 2, 'car', {
        ...moneyFr,
        reckoning: '{p} · {other} · {f} · {taken}',
        other: { pt_only: 'le tram seul', car: 'la voiture' },
        takesBike: 'tram + vélo',
        takesOther: { pt_only: 'le tram', car: 'la voiture' },
      }),
    ).toBe('CHF 1,25 · la voiture · CHF 2 · la voiture');
  });
});

describe('minutesSentence', () => {
  const text = {
    saved: 'Minutes count like money: tram + bike saves {n} minutes against {other}.',
    lost: 'Minutes count like money: tram + bike takes {n} minutes more than {other}.',
    same: 'Minutes count like money: tram + bike takes about as long as {other}.',
    against: { pt_only: 'the tram alone', car: 'the car' },
  };

  it('chooses the sentence from the sign of the minutes saved', () => {
    expect(minutesSentence(10.6, 'pt_only', text)).toBe(
      'Minutes count like money: tram + bike saves 11 minutes against the tram alone.',
    );
    expect(minutesSentence(-3.2, 'car', text)).toBe(
      'Minutes count like money: tram + bike takes 3 minutes more than the car.',
    );
    expect(minutesSentence(0.03, 'pt_only', text)).toBe(
      'Minutes count like money: tram + bike takes about as long as the tram alone.',
    );
  });

  it('is null without the minutes or the other option', () => {
    expect(minutesSentence(null, 'car', text)).toBeNull();
    expect(minutesSentence(3, null, text)).toBeNull();
  });
});

describe('p1Answer', () => {
  const en = {
    more: "Your answer: {n} of 100 (more than today's {x})",
    same: "Your answer: {n} of 100 (the same as today's {x})",
    fewer: "Your answer: {n} of 100 (fewer than today's {x})",
  };
  const fr = {
    more: "Votre réponse : {n} sur 100 (plus que les {x} d'aujourd'hui)",
    same: "Votre réponse : {n} sur 100 (autant que les {x} d'aujourd'hui)",
    fewer: "Votre réponse : {n} sur 100 (moins que les {x} d'aujourd'hui)",
  };

  it('words the direction from the sign of the answer against today, in EN and FR', () => {
    expect(p1Answer(25, 18, en)).toBe("Your answer: 25 of 100 (more than today's 18)");
    expect(p1Answer(18, 18, en)).toBe("Your answer: 18 of 100 (the same as today's 18)");
    expect(p1Answer(3, 18, en)).toBe("Your answer: 3 of 100 (fewer than today's 18)");
    expect(p1Answer(40, 31, fr)).toBe("Votre réponse : 40 sur 100 (plus que les 31 d'aujourd'hui)");
  });
});

describe('greyedReason', () => {
  it('names the floor chosen at D2', () => {
    expect(
      greyedReason(1, {
        ...moneyEn,
        greyed:
          'With a lowest price of {floor} no ride is sold under its cost, so this question does not change your day.',
      }),
    ).toBe(
      'With a lowest price of CHF 1.00 no ride is sold under its cost, so this question does not change your day.',
    );
    expect(greyedReason(1, { ...moneyFr, greyed: 'Avec un prix le plus bas de {floor}' })).toBe(
      'Avec un prix le plus bas de CHF 1,00',
    );
  });
});

describe('answerFirst', () => {
  const en = { answerFirst: 'Answer {ids} and the prediction first', listSeparator: ', ' };

  it('names a run of decisions as a range and others as a list', () => {
    expect(answerFirst(['d2', 'd1', 'd3', 'd4'], en)).toBe('Answer D1–D4 and the prediction first');
    expect(answerFirst(['d2', 'd1', 'd4'], en)).toBe('Answer D1, D2, D4 and the prediction first');
    expect(answerFirst(['d2', 'd1'], en)).toBe('Answer D1, D2 and the prediction first');
    expect(answerFirst(['dx', 'd1'], en)).toBe('Answer DX, D1 and the prediction first');
    expect(
      answerFirst(['d1', 'd2', 'd3'], {
        answerFirst: "Répondez à {ids} et à la prédiction d'abord",
        listSeparator: ', ',
      }),
    ).toBe("Répondez à D1–D3 et à la prédiction d'abord");
  });
});

describe('stopsSentence', () => {
  const stopsEn = {
    stops: 'The day stops at {list}.',
    traveller: '{time} (one traveller)',
    quietHourly: '{time} (a quiet hour)',
    quietEveryStep: '{time} (a quiet {m}-minute step)',
    evening: '{time} (the evening)',
    listSeparator: ', ',
    lastSeparator: ' and ',
  };
  const stopsFr = {
    stops: "La journée s'arrête à {list}.",
    traveller: '{time} (un voyageur)',
    quietHourly: '{time} (une heure creuse)',
    quietEveryStep: '{time} (un pas de {m} minutes creux)',
    evening: '{time} (le soir)',
    listSeparator: ', ',
    lastSeparator: ' et ',
  };
  const stops = [
    { kind: 'traveller', time: '0800' },
    { kind: 'quiet', time: '1100' },
    { kind: 'evening', time: '1700' },
  ] as const;

  it('names each stop by its clock time and kind, "hour" only for 60-minute steps', () => {
    expect(stopsSentence(stops, 60, stopsEn)).toBe(
      'The day stops at 08:00 (one traveller), 11:00 (a quiet hour) and 17:00 (the evening).',
    );
    expect(stopsSentence(stops, 60, stopsFr)).toBe(
      "La journée s'arrête à 08:00 (un voyageur), 11:00 (une heure creuse) et 17:00 (le soir).",
    );
  });

  it('names the step length for 30-minute steps', () => {
    expect(stopsSentence(stops, 30, stopsEn)).toBe(
      'The day stops at 08:00 (one traveller), 11:00 (a quiet 30-minute step) and 17:00 (the evening).',
    );
    expect(stopsSentence(stops, 30, stopsFr)).toBe(
      "La journée s'arrête à 08:00 (un voyageur), 11:00 (un pas de 30 minutes creux) et 17:00 (le soir).",
    );
  });

  it('joins one or two stops without a list separator, and is null without a stop', () => {
    expect(stopsSentence([{ kind: 'evening', time: '1700' }], 60, stopsEn)).toBe(
      'The day stops at 17:00 (the evening).',
    );
    expect(stopsSentence(stops.slice(0, 2), 60, stopsEn)).toBe(
      'The day stops at 08:00 (one traveller) and 11:00 (a quiet hour).',
    );
    expect(stopsSentence([], 60, stopsEn)).toBeNull();
  });

  describe('signedDifference', () => {
    const en = {
      decimal: '.',
      thousands: ',',
      difference: '{x}, {word}',
      less: 'less',
      more: 'more',
      same: 'same',
    };
    const fr = { ...en, decimal: ',', thousands: ' ', less: 'moins', more: 'plus', same: 'pareil' };

    it('writes the sign, the amount at display precision and the direction word', () => {
      expect(signedDifference(-0.8, en)).toBe('−CHF 0.80, less');
      expect(signedDifference(0.25, en)).toBe('+CHF 0.25, more');
      expect(signedDifference(-1.4, fr)).toBe('−CHF 1,40, moins');
    });

    it('uses the same key when the difference rounds to 0 at display precision (AC9)', () => {
      expect(signedDifference(0.004, en)).toBe('CHF 0.00, same');
      expect(signedDifference(-0.004, fr)).toBe('CHF 0,00, pareil');
    });
  });

  it('words a step by its length with the hour rule, also for 30-minute steps', () => {
    const words = { hourly: 'this hour', everyStep: 'this {m}-minute step' };
    expect(hourSentence(60, words)).toBe('this hour');
    expect(hourSentence(30, words)).toBe('this 30-minute step');
  });
});
