import {
  FUNDING_STATEMENT,
  RUN_UNMODIFIED_CONFIRMED,
  modelSourceLine,
  type ModelSourceLine,
} from '../../domain/footer';
import markUrl from '../assets/eu-co-funding-mark-placeholder.svg?url';
import styles from './Footer.module.css';

/** The footer's words in another language (Home in French); the Lab passes none. */
export interface FooterText {
  readonly statement: string;
  readonly markAlt: string;
  readonly sourceBefore: string;
  readonly sourceAfter: string;
  readonly runUnmodified: string;
  readonly placeholder: string;
}

const ENGLISH = {
  markAlt: 'Co-funded by the European Union (placeholder)',
  placeholder: "The author's name is not supplied yet",
};

/** The words after the author: the domain's English, or `text`'s. */
function sourceAfter(line: ModelSourceLine, runUnmodified: boolean, text?: FooterText): string {
  if (text === undefined) return line.after;
  return `${text.sourceAfter}${runUnmodified ? ` ${text.runUnmodified}` : ''}`;
}

export function Footer({ text }: { readonly text?: FooterText } = {}) {
  const line = modelSourceLine(RUN_UNMODIFIED_CONFIRMED);
  const before = text?.sourceBefore ?? line.before;
  const after = sourceAfter(line, RUN_UNMODIFIED_CONFIRMED, text);
  return (
    <footer className={styles.footer}>
      <img
        className={styles.mark}
        src={markUrl}
        alt={text?.markAlt ?? ENGLISH.markAlt}
        height="24"
      />
      <span>{text?.statement ?? FUNDING_STATEMENT}</span>
      <span>
        {before}
        {line.authorIsPlaceholder ? (
          <mark className={styles.placeholder} title={text?.placeholder ?? ENGLISH.placeholder}>
            {line.author}
          </mark>
        ) : (
          line.author
        )}
        {after}
      </span>
    </footer>
  );
}
