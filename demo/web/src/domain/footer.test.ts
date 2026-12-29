import { describe, expect, it } from 'vitest';
import * as footer from './footer';
import { FUNDING_STATEMENT, RUN_UNMODIFIED_CONFIRMED, modelSourceLine } from './footer';

describe('the footer constants', () => {
  it('states the funding', () => {
    expect(FUNDING_STATEMENT).toBe(
      'Funded by the European Union under Horizon Europe, project SUM.',
    );
  });

  it('keeps "Run unmodified." off until it is confirmed', () => {
    expect(RUN_UNMODIFIED_CONFIRMED).toBe(false);
    expect(modelSourceLine(RUN_UNMODIFIED_CONFIRMED)).toBe('Pricing model: Inria INOCS.');
  });

  it('adds "Run unmodified." when asked', () => {
    expect(modelSourceLine(true)).toBe('Pricing model: Inria INOCS. Run unmodified.');
  });

  it('credits no author by name: there is no author constant', () => {
    expect(Object.keys(footer).filter((name) => /author/i.test(name))).toEqual([]);
  });
});
