import {
  PROVISIONAL_LINE,
  showcaseFigure,
  showcaseLine,
  showcaseScope,
  showcaseSourceLine,
} from '../../domain/home-text';
import type { Showcase } from '../../domain/showcase';
import { slotLabel } from '../../domain/slot-text';
import styles from './Home.module.css';
import { HomeMap } from './HomeMap';
import { SourceTag } from './SourceTag';

/**
 * The stat tile of the showcase. Hidden from Home, not removed (D-4): exported so that it stays
 * type-checked and tested until Home shows it again.
 */
export function ShowcaseTile({ showcase }: { readonly showcase: Showcase }) {
  const figure = showcaseFigure(showcase.carShareDifference.value);
  return (
    <div className={styles.stat} data-testid="home-tile">
      <p className={styles.figure} data-testid="home-figure">
        {String(figure)}
      </p>
      <p className={styles.statLine}>{showcaseLine(figure, showcase.flatPrice.value)}</p>
      <p className={styles.statSource}>
        <SourceTag kind="simulation" />{' '}
        {showcaseSourceLine(showcase.rule.current, showcase.rule.version)}
      </p>
      <p className={styles.statMeta}>
        {showcaseScope(
          showcase.city,
          showcase.radiusKm.value,
          slotLabel(showcase.date, showcase.slot),
          showcase.letter,
          showcase.instanceVersionName,
        )}
      </p>
      <p className={styles.statMeta}>{PROVISIONAL_LINE}</p>
    </div>
  );
}

/** The visual's words, in the language of Home. */
export interface HomeVisualText {
  readonly error: string;
  readonly legend: string;
}

/**
 * Home's visual, drawn only when there is something to show. With a showcase: the
 * non-interactive map of the priced trips in its box and the legend under the box; the stat tile
 * is hidden (D-4). With `null`, the showcase could not be read: a tile on the map ground colour
 * says so. While the showcase loads and when none is set, Home draws no visual at all.
 */
export function HomeVisual({
  showcase,
  text,
}: {
  readonly showcase: Showcase | null;
  readonly text: HomeVisualText;
}) {
  if (showcase === null) {
    return (
      <div className={styles.visual} data-testid="home-visual">
        <div className={styles.tile}>
          <p className={styles.tileText}>{text.error}</p>
        </div>
      </div>
    );
  }
  return (
    <div className={styles.visualColumn}>
      <div className={styles.visual} data-testid="home-visual">
        <HomeMap showcase={showcase} />
      </div>
      <p className={styles.legend} data-testid="home-legend">
        {text.legend}
      </p>
    </div>
  );
}
