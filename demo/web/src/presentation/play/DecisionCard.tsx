import type { ReactNode } from 'react';
import type { BoardDecision } from '../../domain/play-bundle';
import { fill, formatDecimal } from '../../domain/play-text';
import { decisionWords, optionWords } from './board-words';
import styles from './PlayShell.module.css';
import { SourceTag } from './SourceTag';
import { usePlay } from './usePlay';

/**
 * One question of the board: who asks and why, the question, its facts with their sources, its
 * options as a native radio group (Tab into it, arrows move and select, Space selects), and a
 * collapsed "Go deeper" with the model input. A greyed D1 is disabled with its reason.
 */
export function DecisionCard({
  decision,
  chosen,
  greyedReason,
  note,
  facts,
  optionValues,
  optionTag,
  onChoose,
}: {
  decision: BoardDecision;
  /** The option to show as chosen, `null` for none. */
  chosen: string | null;
  /** The reason when the decision does not change the day; the radios are disabled then. */
  greyedReason: string | null;
  note: string | null;
  facts: ReactNode;
  /** The values filled into each option's words ({v}, {n}, {cost}, {loss}). */
  optionValues: (optionId: string) => Readonly<Record<string, string | number>>;
  /** A tag drawn on one option (D3's "size set with the researcher"). */
  optionTag?: { readonly option: string; readonly text: string };
  onChoose: (option: string) => void;
}) {
  const { t, money } = usePlay();
  const words = decisionWords(t, decision.labelKey);
  const label = decision.id.toUpperCase();
  const headingId = `play-${decision.id}-question`;
  const greyed = greyedReason !== null;

  return (
    <section
      className={styles.decision}
      data-testid={`decision-${decision.id}`}
      data-greyed={greyed}
      aria-labelledby={headingId}
    >
      <p className={styles.ask}>
        <b>{label}</b>
        {words === null ? null : <> · {fill(t.decisions.askedBy, { role: words.role })}</>}
      </p>
      {words === null ? null : <p className={styles.why}>{words.why}</p>}
      <h2 id={headingId} className={styles.question}>
        {words === null ? label : fill(words.question, optionValues(''))}
      </h2>
      {note === null ? null : <p className={styles.note}>{note}</p>}
      {greyedReason === null ? null : <p className={styles.greyNote}>{greyedReason}</p>}
      <ul className={styles.decisionFacts}>{facts}</ul>
      <fieldset className={styles.options} disabled={greyed} data-count={decision.options.length}>
        <legend className={styles.visuallyHidden}>{label}</legend>
        {decision.options.map((option) => {
          const optionText = optionWords(t, decision, option.id);
          const values = optionValues(option.id);
          return (
            <label key={option.id} className={styles.option}>
              <input
                type="radio"
                name={`play-decision-${decision.id}`}
                value={option.id}
                checked={!greyed && chosen === option.id}
                onChange={() => {
                  onChoose(option.id);
                }}
              />
              <b>{optionText?.label ?? option.id}</b>
              {optionText === null ? null : (
                <>
                  <span className={styles.what}>{fill(optionText.what, values)}</span>
                  <span className={styles.intends}>
                    <i>{t.decisions.intends}</i> {fill(optionText.intends, values)}
                  </span>
                  <span className={styles.intends}>
                    <i>{t.decisions.risks}</i> {fill(optionText.risks, values)}
                  </span>
                </>
              )}
              {optionTag?.option === option.id ? (
                <SourceTag kind="flag" text={optionTag.text} />
              ) : null}
            </label>
          );
        })}
      </fieldset>
      {words === null ? null : (
        <details className={styles.deeper}>
          <summary>{t.decisions.goDeeper}</summary>
          <p>
            {t.decisions.modelInput} <code>{words.input}</code> ={' '}
            {decision.options
              .map((option) => formatDecimal(option.value, money.decimal))
              .join(' · ')}{' '}
            {words.unit}. <SourceTag kind="default" text={t.source.modelDefault} />{' '}
            {words.defaultValue} <SourceTag kind="code" text={words.source} />
          </p>
        </details>
      )}
    </section>
  );
}
