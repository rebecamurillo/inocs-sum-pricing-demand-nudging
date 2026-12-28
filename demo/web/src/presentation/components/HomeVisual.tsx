import {
  PROVISIONAL_LINE,
  showcaseFigure,
  showcaseLine,
  showcaseScope,
  showcaseSourceLine,
} from '../../domain/home-text';
import type { Showcase } from '../../domain/showcase';
import { slotLabel } from '../../domain/slot-text';
import { useShowcase } from '../hooks/useShowcase';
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
  readonly noShowcase: string;
  readonly error: string;
  readonly legend: string;
}

/**
 * Home's visual. With a showcase: the non-interactive map of the priced trips in the 5:4 box and
 * its legend under the box; the stat tile is hidden (D-4). Without one, or while it loads: a tile
 * on the map ground colour that says so.
 */
export function HomeVisual({ text }: { readonly text: HomeVisualText }) {
  const showcase = useShowcase();
  const data = showcase.data ?? null;
  if (data !== null) {
    return (
      <div className={styles.visualColumn}>
        <div className={styles.visual} data-testid="home-visual">
          <HomeMap showcase={data} />
        </div>
        <p className={styles.legend} data-testid="home-legend">
          {text.legend}
        </p>
      </div>
    );
  }
  let content = null;
  if (showcase.isPending) {
    content = (
      <div className={styles.skeleton} data-testid="home-skeleton" aria-busy="true">
        <i />
        <i />
      </div>
    );
  } else if (showcase.isError) {
    content = <p className={styles.tileText}>{text.error}</p>;
  } else {
    content = <p className={styles.tileText}>{text.noShowcase}</p>;
  }
  return (
    <div className={styles.visual} data-testid="home-visual">
      <div className={styles.tile}>{content}</div>
    </div>
  );
}
