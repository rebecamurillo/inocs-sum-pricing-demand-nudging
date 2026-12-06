import type { PricingGateway } from '../ports/pricing-gateway';

/** Makes a finished version's result, for one slot, the home page's showcase. */
export function setShowcase(
  gateway: PricingGateway,
  pricingVersionId: string,
  slot: string,
): Promise<void> {
  return gateway.setShowcase(pricingVersionId, slot);
}
