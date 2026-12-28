import { useRef } from 'react';
import { RUN_UNMODIFIED_CONFIRMED } from '../../domain/footer';
import { limitsLine } from '../../domain/home-text';
import { fill } from '../../domain/play-text';
import type { PlayText } from '../play/i18n/en';
import { useHashRoute } from '../hooks/useHashRoute';
import { useHomePlay } from '../hooks/useHomePlay';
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
  const { t, lang, setLang, sample } = useHomePlay();
  const home = t.home;
  const section2 = useRef<HTMLElement>(null);
  // The author and whether it is a placeholder come from the domain; the words from the keys.
  const limits = limitsLine(RUN_UNMODIFIED_CONFIRMED);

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
        <section className={styles.hero} aria-label={home.hero.label}>
          <div className={[styles.wrap, styles.heroGrid].join(' ')}>
            <div>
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
            </div>
            <HomeVisual text={home.visual} />
          </div>
        </section>
        <section ref={section2} className={styles.try} aria-labelledby="home-try">
          <div className={styles.wrap}>
            <h2 id="home-try" className={styles.eyebrow}>
              {home.try.title}
            </h2>
            <p className={styles.sectionTitle}>{home.try.section}</p>
            <div className={styles.cards}>
              <article className={[styles.card, styles.play].join(' ')}>
                <div className={styles.cardHead}>
                  <p className={styles.who}>{home.play.who}</p>
                  {sample ? <span className={styles.chip}>{t.top.sample}</span> : null}
                </div>
                <h3>{home.play.title}</h3>
                <p className={styles.cardText}>{t.claim.home}</p>
                <button
                  type="button"
                  className={styles.secondary}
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
                  Prepare a city instance, set the pricing goals, run the model live for one morning
                  hour, then compare versions and the price of any trip.
                </p>
                <button
                  type="button"
                  className={styles.primary}
                  data-primary="true"
                  onClick={() => {
                    navigate({ kind: 'lab', period: null });
                  }}
                >
                  Open the Lab →
                </button>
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
