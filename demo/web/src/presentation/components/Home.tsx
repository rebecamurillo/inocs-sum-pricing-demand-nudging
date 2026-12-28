import { useRef } from 'react';
import { RUN_UNMODIFIED_CONFIRMED } from '../../domain/footer';
import { limitsLine } from '../../domain/home-text';
import { fill } from '../../domain/play-text';
import { LAB_GUIDE_LINK, LAB_STATIC_NOTICE } from '../../domain/site';
import type { PlayText } from '../play/i18n/en';
import { SourceTag as ReportTag } from '../play/SourceTag';
import { useHashRoute } from '../hooks/useHashRoute';
import { useHomePlay } from '../hooks/useHomePlay';
import { useShowcase } from '../hooks/useShowcase';
import { useSite } from '../hooks/site';
import { Footer } from './Footer';
import styles from './Home.module.css';
import { HomeVisual } from './HomeVisual';

/** The words after the author on the limits line, in Home's language. */
function limitsAfter(text: PlayText['home']['limits'], runUnmodified: boolean): string {
  return fill(text.after, { run: runUnmodified ? text.runUnmodified : text.run });
}

/** Home (S-1): in English and French from Play's keys and preference; the Lab card in English. */
export function Home() {
  const { navigate } = useHashRoute();
  const { t, lang, setLang, sample, index } = useHomePlay();
  const home = t.home;
  const section2 = useRef<HTMLElement>(null);
  // The author and whether it is a placeholder come from the domain; the words from the keys.
  const limits = limitsLine(RUN_UNMODIFIED_CONFIRMED);
  // The box beside the title exists only for a showcase or a failed read of it. While it loads
  // and when none is set (also a page served with no API) section 1 takes the whole width.
  // A static site serves no API: the showcase is not asked for, and none is set.
  const { staticSite, labGuideUrl } = useSite();
  const showcase = useShowcase(!staticSite);
  const shown = showcase.data ?? null;
  const showcaseState = staticSite
    ? 'none'
    : shown !== null
      ? 'set'
      : showcase.isPending
        ? 'loading'
        : showcase.isError
          ? 'error'
          : 'none';
  const boxed = showcaseState === 'set' || showcaseState === 'error';

  const tryIt = () => {
    // The hash stays: the router owns it. Smooth scrolling is off under reduced motion.
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    section2.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={[styles.wrap, styles.headerRow].join(' ')}>
          <span className={styles.logo} aria-hidden="true" />
          <span className={styles.logoName}>SUM</span>
          <b className={styles.headerTitle}>{home.header.title}</b>
          <span className={styles.spacer} />
          <span className={styles.segment} role="group" aria-label={t.top.language}>
            {(['en', 'fr'] as const).map((option) => (
              <button
                key={option}
                type="button"
                lang={option}
                aria-pressed={lang === option}
                onClick={() => {
                  setLang(option);
                }}
              >
                {option.toUpperCase()}
              </button>
            ))}
          </span>
          <button type="button" className={styles.tryIt} onClick={tryIt}>
            {home.header.tryIt}
          </button>
        </div>
      </header>
      <main>
        <section className={styles.hero} aria-label={home.hero.label} data-showcase={showcaseState}>
          <div
            className={[styles.wrap, styles.heroGrid, boxed ? '' : styles.heroAlone]
              .filter((name) => name !== '')
              .join(' ')}
          >
            <div className={styles.heroText}>
              <p className={styles.eyebrow}>{home.hero.eyebrow}</p>
              <h1 className={styles.title}>{home.hero.title}</h1>
              <p className={styles.lead}>{home.hero.lead}</p>
              <ol className={styles.points}>
                {home.hero.points.map((point, at) => (
                  <li key={point.title}>
                    <span className={styles.number} aria-hidden="true">
                      {at + 1}
                    </span>
                    <div>
                      <b>{point.title}</b>
                      <span>{point.text}</span>
                    </div>
                  </li>
                ))}
              </ol>
              <p className={styles.source} data-testid="home-source">
                <span>{home.hero.source.note}</span>{' '}
                <ReportTag
                  kind="report"
                  text={fill(t.source.report, { n: home.hero.source.page })}
                />
              </p>
            </div>
            {boxed ? <HomeVisual showcase={shown} text={home.visual} /> : null}
          </div>
        </section>
        <section ref={section2} className={styles.try} aria-labelledby="home-try">
          <div className={styles.wrap}>
            <h2 id="home-try" className={styles.eyebrow}>
              {home.try.title}
            </h2>
            <p className={styles.sectionTitle}>{home.try.section}</p>
            <div className={styles.cards}>
              {/* `data-index` says how the read of Play's index stands: "no chip" is read after it. */}
              <article className={[styles.card, styles.play].join(' ')} data-index={index}>
                <div className={styles.cardHead}>
                  <p className={styles.who}>{home.play.who}</p>
                  {sample ? <span className={styles.chip}>{t.top.sample}</span> : null}
                </div>
                <h3>{home.play.title}</h3>
                <p className={styles.cardText}>{t.claim.home}</p>
                {/* Play is the way in for most visitors: the page's one primary button. */}
                <button
                  type="button"
                  className={styles.primary}
                  data-primary="true"
                  onClick={() => {
                    navigate({ kind: 'play', step: 0 });
                  }}
                >
                  {home.play.button}
                </button>
              </article>
              {/* The Lab is English only (BR-13): its card keeps its strings here. */}
              <article className={[styles.card, styles.lab].join(' ')} lang="en">
                <p className={styles.who}>For analysts and researchers</p>
                <h3>Lab: run the model yourself</h3>
                <p className={styles.cardText}>
                  Prepare a city instance, set the pricing goals, run the model live for the time
                  slots of a day, each slot priced on its own, then compare versions and the price
                  of any trip.
                </p>
                {staticSite ? (
                  <>
                    <p className={styles.cardText}>{LAB_STATIC_NOTICE}</p>
                    <a className={styles.secondary} href={labGuideUrl}>
                      {LAB_GUIDE_LINK}
                    </a>
                  </>
                ) : (
                  <button
                    type="button"
                    className={styles.secondary}
                    onClick={() => {
                      navigate({ kind: 'lab', period: null });
                    }}
                  >
                    Open the Lab →
                  </button>
                )}
              </article>
            </div>
            <p className={styles.fine} data-testid="limits-line">
              {home.limits.before}
              {limits.authorIsPlaceholder ? (
                <mark className={styles.placeholder} title={home.limits.placeholder}>
                  {limits.author}
                </mark>
              ) : (
                limits.author
              )}
              {limitsAfter(home.limits, RUN_UNMODIFIED_CONFIRMED)}
            </p>
          </div>
        </section>
      </main>
      <Footer text={home.footer} />
    </div>
  );
}
