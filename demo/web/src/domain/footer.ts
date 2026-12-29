/** Exact statement from the team folder (knowledge/visual-identity.md § Sources). */
export const FUNDING_STATEMENT = 'Funded by the European Union under Horizon Europe, project SUM.';

/** "Run unmodified." is not shipped until the author accepts it (Q-40). */
export const RUN_UNMODIFIED = 'Run unmodified.';
export const RUN_UNMODIFIED_CONFIRMED = false;

/** The footer's line on where the pricing model comes from. */
export function modelSourceLine(runUnmodified: boolean): string {
  return `Pricing model: Inria INOCS.${runUnmodified ? ` ${RUN_UNMODIFIED}` : ''}`;
}
