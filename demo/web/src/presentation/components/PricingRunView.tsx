import { versionTag } from '../../domain/l1-text';
import { pricingVersionId } from '../../domain/pricing-version';
import type { LabRoute } from '../../domain/route';
import { missingPricingVersionLabel, nothingAtThisLink } from '../../domain/unknown-link';
import { useInstanceView } from '../hooks/useCityInstances';
import { usePricingVersion } from '../hooks/usePricingVersions';
import { DayRunView } from './DayRunView';
import { LoadingCard } from './LoadingCard';
import styles from './BuildingView.module.css';

interface PricingRunViewProps {
  readonly instanceVersionId: string;
  readonly instanceId: string;
  readonly number: number;
  readonly letter: string;
  readonly advancedView: boolean;
  readonly onNavigate: (route: LabRoute) => void;
}

/**
 * L-2 of a pricing version that was run: S-2 (`DayRunView`) in every state, the day running or
 * queued, one slot running again, the ended day and the failed or cancelled cards. The end of a
 * run never navigates by itself.
 */
export function PricingRunView(props: PricingRunViewProps) {
  const id = pricingVersionId(props.instanceVersionId, props.letter);
  const query = usePricingVersion(id);
  const view = useInstanceView(props.instanceVersionId);
  if (query.isPending || view.isPending) return <LoadingCard />;
  if (query.isError || view.isError) {
    const message = query.error?.message ?? view.error?.message ?? '';
    return <p className={styles.error}>The pricing version could not be read: {message}</p>;
  }
  const instanceName = view.data?.instanceName ?? props.instanceId;
  const label = `${instanceName} ${versionTag(props.number)}`;
  if (query.data === null) {
    return <p>{nothingAtThisLink(label, missingPricingVersionLabel(props.letter))}</p>;
  }
  return (
    <DayRunView
      key={query.data.id}
      version={query.data}
      instanceVersionId={props.instanceVersionId}
      instanceId={props.instanceId}
      number={props.number}
      instanceName={instanceName}
      lastSlotDurationS={view.data?.version.lastSlotDurationS ?? null}
      advancedView={props.advancedView}
      onNavigate={props.onNavigate}
    />
  );
}
