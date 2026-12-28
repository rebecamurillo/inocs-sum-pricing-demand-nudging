import { describe, expect, it } from 'vitest';
import {
  STEP_COUNT,
  allowedMax,
  landingStep,
  parsePlayHash,
  serialisePlayRoute,
  stepState,
} from './play-route';

describe('the Play route', () => {
  it.each([
    ['#/play', 0],
    ['#/play/1', 1],
    ['#/play/2', 2],
    ['#/play/3', 3],
    ['#/play/4', 4],
    ['#/play/5', 5],
  ] as const)('reads %j as step %i and writes it back', (hash, step) => {
    const route = parsePlayHash(hash);
    expect(route).toEqual({ kind: 'play', step });
    expect(route === null ? null : serialisePlayRoute(route)).toBe(hash);
  });

  it.each([
    '#/play/0',
    '#/play/6',
    '#/play/later',
    '#/play?x',
    '#/play/',
    '#/play/1/2',
    '#/play/01',
    '#/playx',
    '#/plays',
    '#/',
    '',
  ])('reads %j as no Play route', (hash) => {
    expect(parsePlayHash(hash)).toBeNull();
  });

  it('has five steps', () => {
    expect(STEP_COUNT).toBe(5);
  });
});

describe('the landing rule', () => {
  it('allows step 1 at least, and up to the furthest step reached', () => {
    expect(allowedMax(0)).toBe(1);
    expect(allowedMax(1)).toBe(1);
    expect(allowedMax(3)).toBe(3);
    expect(allowedMax(5)).toBe(5);
  });

  it('keeps S-2 and every allowed step, and sends a step above the range to the furthest one', () => {
    expect(landingStep(0, 0)).toBe(0);
    expect(landingStep(0, 4)).toBe(0);
    expect(landingStep(1, 0)).toBe(1);
    expect(landingStep(5, 0)).toBe(1);
    expect(landingStep(2, 3)).toBe(2);
    expect(landingStep(3, 3)).toBe(3);
    expect(landingStep(5, 3)).toBe(3);
    expect(landingStep(5, 5)).toBe(5);
  });
});

describe('the step states of the tracker', () => {
  it('marks done, current, open and locked steps', () => {
    // On step 2 with step 3 reached: 1 done, 2 current, 3 open, 4 and 5 locked.
    expect([1, 2, 3, 4, 5].map((n) => stepState(n, 2, 3))).toEqual([
      'done',
      'current',
      'open',
      'locked',
      'locked',
    ]);
  });

  it('opens step 1 on a first visit and locks the others', () => {
    expect([1, 2, 3, 4, 5].map((n) => stepState(n, 0, 0))).toEqual([
      'open',
      'locked',
      'locked',
      'locked',
      'locked',
    ]);
  });

  it('keeps the current step current even when it is the furthest one', () => {
    expect([1, 2, 3, 4, 5].map((n) => stepState(n, 5, 5))).toEqual([
      'done',
      'done',
      'done',
      'done',
      'current',
    ]);
  });
});
