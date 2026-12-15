import { useState } from 'react';
import {
  COMMANDS_FROM,
  COPIED_LABEL,
  COPY_LABEL,
  HOW_TO_FIX,
  NOT_COPIED_LABEL,
  type DatesRefusal,
} from '../../domain/day-text';
import styles from './DatesFix.module.css';

type Copy = 'idle' | 'copied' | 'refused';

/** A command as code, with a button that puts it on the clipboard and says whether it did. */
function CopyCommand({ command }: { readonly command: string }) {
  const [copy, setCopy] = useState<Copy>('idle');
  const onCopy = () => {
    // Started inside a promise: without a clipboard (an insecure origin) the call itself throws.
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(command))
      .then(
        () => {
          setCopy('copied');
        },
        () => {
          setCopy('refused');
        },
      );
  };
  return (
    <span className={styles.command}>
      <code className={styles.code}>{command}</code>
      <button
        type="button"
        className={styles.copy}
        aria-label={`${COPY_LABEL} ${command}`}
        onClick={onCopy}
      >
        {COPY_LABEL}
      </button>
      <span role="status" className={styles.copied}>
        {copy === 'copied' ? COPIED_LABEL : copy === 'refused' ? NOT_COPIED_LABEL : ''}
      </span>
    </span>
  );
}

/** "How to fix", under the date field when the dates cannot be offered: the steps, in order. */
export function DatesFix({ refusal }: { readonly refusal: DatesRefusal }) {
  return (
    <section className={styles.fix} aria-labelledby="dates-fix-heading">
      <h4 id="dates-fix-heading" className={styles.heading}>
        {HOW_TO_FIX}
      </h4>
      <p className={styles.note}>{COMMANDS_FROM}</p>
      {refusal.note !== null && <p className={styles.note}>{refusal.note}</p>}
      <ol className={styles.steps}>
        {refusal.steps.map((step) => (
          <li key={step.text}>
            {step.text}
            {step.command !== null && <CopyCommand command={step.command} />}
          </li>
        ))}
      </ol>
    </section>
  );
}
