import { FUNDING_STATEMENT, RUN_UNMODIFIED_CONFIRMED, modelSourceLine } from '../../domain/footer';
import markUrl from '../assets/eu-co-funding-mark-placeholder.svg?url';
import styles from './Footer.module.css';

/** The footer's words in another language (Home in French); the Lab passes none. */
export interface FooterText {
  readonly statement: string;
  readonly markAlt: string;
  readonly source: string;
  readonly runUnmodified: string;
}

const ENGLISH = {
  markAlt: 'Funded by the European Union (placeholder)',
};

/** The line on the model's source: the domain's English, or `text`'s. */
function sourceLine(runUnmodified: boolean, text?: FooterText): string {
  if (text === undefined) return modelSourceLine(runUnmodified);
  return `${text.source}${runUnmodified ? ` ${text.runUnmodified}` : ''}`;
}

export function Footer({ text }: { readonly text?: FooterText } = {}) {
  return (
    <footer className={styles.footer}>
      <img
        className={styles.mark}
        src={markUrl}
        alt={text?.markAlt ?? ENGLISH.markAlt}
        height="24"
      />
      <span>{text?.statement ?? FUNDING_STATEMENT}</span>
      <span>{sourceLine(RUN_UNMODIFIED_CONFIRMED, text)}</span>
    </footer>
  );
}
