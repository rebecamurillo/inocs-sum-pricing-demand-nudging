/** The steps of Play: 0 is the entry (S-2), 1 … 5 the step cards of S-3 … S-7. */
export type PlayStep = 0 | 1 | 2 | 3 | 4 | 5;

export interface PlayRoute {
  readonly kind: 'play';
  readonly step: PlayStep;
}

export const STEP_COUNT = 5;

export const PLAY_STEPS: readonly (1 | 2 | 3 | 4 | 5)[] = [1, 2, 3, 4, 5];

const PLAY_HASH = /^#\/play(?:\/([1-5]))?$/;

/** `#/play` and `#/play/1` … `#/play/5` exactly; any other hash is not Play (`null`). */
export function parsePlayHash(hash: string): PlayRoute | null {
  const match = PLAY_HASH.exec(hash);
  if (match === null) return null;
  const step = match[1] === undefined ? 0 : Number(match[1]);
  return { kind: 'play', step: step as PlayStep };
}

export function serialisePlayRoute(route: PlayRoute): string {
  return route.step === 0 ? '#/play' : `#/play/${String(route.step)}`;
}

/** The highest step a visitor may open: step 1 always, else the furthest step reached. */
export function allowedMax(furthest: number): number {
  return Math.max(1, furthest);
}

/** Where a link to `requested` lands: S-2 and allowed steps stay, a later one goes back. */
export function landingStep(requested: PlayStep, furthest: number): PlayStep {
  if (requested === 0) return 0;
  return Math.min(requested, allowedMax(furthest)) as PlayStep;
}

export type StepState = 'done' | 'current' | 'open' | 'locked';

/** The tracker state of step `n` while step `current` is open (0 on S-2). */
export function stepState(n: number, current: number, furthest: number): StepState {
  if (n === current) return 'current';
  if (n < furthest) return 'done';
  if (n <= allowedMax(furthest)) return 'open';
  return 'locked';
}
