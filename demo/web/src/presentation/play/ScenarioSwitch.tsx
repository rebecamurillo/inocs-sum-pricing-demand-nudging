import { useId } from 'react';
import { canSwitch } from '../../domain/play-progress';
import styles from './PlayShell.module.css';
import { usePartnerCore, usePlay } from './usePlay';

/**
 * The scenario switch of S-5 and S-6 (story p5-2, AC-10): "A working day | An integrated ticket",
 * two native radios. Drawn only when the index pairs a bundle of the other scenario with the one
 * on screen and its board has the visitor's cell; choosing the other option keeps the decisions
 * and the step and puts the other bundle's stored results on screen.
 */
export function ScenarioSwitch({ step }: { step: 3 | 4 }) {
  const { t, core, progress, partner, switchScenario } = usePlay();
  const partnerCore = usePartnerCore();
  const name = useId();
  if (core.kind !== 'ready' || partner === null || partnerCore === null) return null;
  const { manifest } = partnerCore;
  if (!canSwitch(progress, manifest.board, manifest.cityFigures.rideCost.value)) return null;
  const integrated = core.value.indexEntry.scenario === 2;
  const options = [
    { key: 'working', label: t.scenario.working, checked: !integrated },
    { key: 'integrated', label: t.scenario.integrated, checked: integrated },
  ];

  return (
    <div
      role="radiogroup"
      aria-label={t.scenario.label}
      className={styles.scenarioSwitch}
      data-testid="play-scenario-switch"
      data-bundle={core.value.indexEntry.id}
    >
      {options.map((option) => (
        <label key={option.key} className={styles.choice}>
          <input
            type="radio"
            name={name}
            value={option.key}
            checked={option.checked}
            onChange={() => {
              if (!option.checked) switchScenario(step);
            }}
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}
