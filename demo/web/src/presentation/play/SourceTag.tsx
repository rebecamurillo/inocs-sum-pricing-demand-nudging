import styles from './PlayShell.module.css';

/**
 * Where a figure or a sentence comes from, as drawn (UX-SPEC § Labels added in revision 4): a
 * source line beside the figure's own producer pill, never in its place.
 */
export function SourceTag({
  text,
  kind,
}: {
  text: string;
  kind: 'real' | 'report' | 'calc' | 'code' | 'default' | 'flag';
}) {
  return (
    <span className={styles.source} data-kind={kind}>
      {text}
    </span>
  );
}
