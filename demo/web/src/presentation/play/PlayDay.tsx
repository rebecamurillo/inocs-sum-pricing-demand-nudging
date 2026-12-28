import { useCallback, useEffect, useRef, useState } from 'react';
import { boardState } from '../../domain/play-board';
import type {
  Figure,
  PlayCore,
  PlayDayFileRecord,
  PlayDayRecord,
  PlayFileName,
  PlayLazyFile,
  PlayRoute,
  PlayStopRecord,
} from '../../domain/play-bundle';
import { clockLabel } from '../../domain/play-clock';
import {
  dayCounters,
  drawerSeries,
  nowLine,
  playedIndices,
  type CounterValues,
} from '../../domain/play-counters';
import type { PlayLoadState } from '../../domain/play-states';
import {
  chfOrGap,
  countOrGap,
  fill,
  formatChf,
  formatCount,
  missingStepText,
  stopsSentence,
} from '../../domain/play-text';
import { consequence, modesAt, stopPick } from '../../domain/play-menu';
import { DayCharts } from './DayCharts';
import { PlayDayEnd } from './PlayDayEnd';
import { PlayDayMap, type DayView } from './PlayDayMap';
import { PlayDayStop, travellerMenu } from './PlayDayStop';
import { PlayPill } from './PlayPill';
import { PlayPlayer } from './PlayPlayer';
import styles from './PlayShell.module.css';
import { PlayStepCard } from './PlayStepCard';
import { ScenarioSwitch } from './ScenarioSwitch';
import { usePlay, usePlayFile, usePlayGeometry, usePlayPairs } from './usePlay';
import { usePlayClock } from './usePlayClock';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
/** "Side by side" is offered from this viewport width (UX-SPEC § S-5). */
const SIDE_BY_SIDE_PX = 1440;
/** Below this width S-5 is stacked: the map on top, the card under it (the CSS breakpoint). */
const STACKED_PX = 980;
const DAY_STEP = 4;
/** The flat day `day-flat.json` holds, read with the core. */
const CORE_FLAT_DAY = 'flat';

type Counter = keyof CounterValues;
const COUNTERS: readonly Counter[] = ['ptBike', 'ptOnly', 'car', 'till'];

function dayOf(state: PlayLoadState<PlayLazyFile>): PlayDayFileRecord | null {
  return state.kind === 'ready' && 'day' in state.value ? state.value.day : null;
}

function dayRecord(core: PlayCore, id: string | null): PlayDayRecord | null {
  return id !== null && Object.hasOwn(core.days.days, id) ? (core.days.days[id] ?? null) : null;
}

/** The producer of a counter's figures: its first stored step's figure. */
function counterFigure(day: PlayDayRecord, counter: Counter): Figure | null {
  const step = day.steps.find((item) => item !== null) ?? null;
  if (step === null) return null;
  return counter === 'till' ? step.tillChf : step.travellers[counter];
}

function useWide(): boolean {
  const [wide, setWide] = useState(() => window.innerWidth >= SIDE_BY_SIDE_PX);
  useEffect(() => {
    const onResize = () => {
      setWide(window.innerWidth >= SIDE_BY_SIDE_PX);
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
    };
  }, []);
  return wide;
}

/**
 * S-5 The day (story p3-3): the day's map in about two thirds of the width with the player on its
 * lower edge, and the step card as the side panel. "▶ Start the day" loads the visitor's day file
 * and its flat day's file, then plays every step of `manifest.steps`; the counters, the "Now"
 * line, the map and the drawer all read the one player state.
 */
export function PlayDayStage({ core }: { core: PlayCore }) {
  const { t, money, progress, reach } = usePlay();
  const { manifest } = core;
  const board = boardState(
    manifest.board,
    progress.decisions,
    progress.predictions.p1,
    manifest.cityFigures.rideCost.value,
  );
  const dayId = board.kind === 'ready' ? board.dayId : null;
  const yours = dayRecord(core, dayId);
  const flatId = yours?.flatDayId ?? null;
  const flat = dayRecord(core, flatId);
  const [requested, setRequested] = useState(false);
  const [reduced] = useState(() => window.matchMedia(REDUCED_MOTION).matches);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [view, setView] = useState<DayView>('yours');
  const [sideBySide, setSideBySide] = useState(false);
  const wide = useWide();
  // The legend starts closed where the map is small (below 980 px, the stacked layout).
  const [legendOpen, setLegendOpen] = useState(() => window.innerWidth >= STACKED_PX);
  // The legend's height is kept free under the maps, so it never lies over a hub or a station.
  const [legendHeight, setLegendHeight] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  // After "Start the day" and "Continue the day" the button pressed is gone: the focus goes to
  // the player's play / pause button, and the map is brought back into view.
  const toPlayer = useRef(false);

  const yoursName: PlayFileName = `day-${dayId ?? ''}.json`;
  const flatName: PlayFileName = `day-${flatId ?? CORE_FLAT_DAY}.json`;
  const yoursFile = dayOf(usePlayFile(yoursName, requested && yours !== null));
  const loadedFlat = dayOf(
    usePlayFile(flatName, requested && flat !== null && flatId !== CORE_FLAT_DAY),
  );
  const flatFile = flatId === CORE_FLAT_DAY ? core.dayFlat : loadedFlat;
  // The stops read pairs.json and the picked trip's route geometry.json (the shell loads both).
  const pairs = usePlayPairs(requested);
  const geometry = usePlayGeometry(requested);
  const filesReady = yoursFile !== null && flatFile !== null && pairs !== null && geometry !== null;

  const onEnd = useCallback(() => {
    reach(DAY_STEP);
    setDrawerOpen(true);
  }, [reach, setDrawerOpen]);
  const clock = usePlayClock(manifest, { reduced, onEnd });
  const { start } = clock;
  const stop: PlayStopRecord | null = manifest.stops.find((item) => item === clock.stop) ?? null;
  const ended = clock.position.ended;

  // The trip the visitor took at the traveller stop, drawn from its step's route for the rest of
  // S-5 once it is picked.
  const menu =
    pairs === null || dayId === null || yours === null
      ? null
      : travellerMenu(core, pairs, dayId, yours);
  const pick = menu === null ? null : stopPick(menu, progress.pick0800);
  // The way taken instead of the bike is the stop's own: the fastest of its mode at that step.
  const others =
    pairs === null || menu === null
      ? null
      : consequence({ bikePrice: manifest.flatPrice }, modesAt(pairs, menu.time), undefined, null);
  const pickedArc =
    pick === null
      ? null
      : pick.kind === 'bike'
        ? pick.offer.arcId
        : pick.mode === 'pt_only'
          ? (others?.ptOnly?.arcId ?? null)
          : (others?.car?.option.arcId ?? null);
  const pickedKey = menu === null || pickedArc === null ? null : `${menu.time}/${pickedArc}`;
  const pickedRoute: PlayRoute | null =
    pickedKey === null || geometry === null || !Object.hasOwn(geometry.routes, pickedKey)
      ? null
      : (geometry.routes[pickedKey] ?? null);
  const travellerTime = manifest.stops.find((item) => item.kind === 'traveller')?.time ?? null;
  const travellerPassed =
    clock.started &&
    travellerTime !== null &&
    manifest.steps.includes(travellerTime) &&
    clock.position.furthest >= manifest.steps.indexOf(travellerTime) * manifest.stepMinutes;

  useEffect(() => {
    if (requested && filesReady) start();
  }, [requested, filesReady, start]);

  const playing = clock.started && clock.stop === null;
  useEffect(() => {
    const root = stage.current;
    if (!toPlayer.current || !playing || root === null) return;
    toPlayer.current = false;
    if (typeof root.scrollTo === 'function') root.scrollTo({ top: 0 });
    root.querySelector<HTMLButtonElement>('[data-play-toggle]')?.focus({ preventScroll: true });
  }, [playing]);

  const f = chfOrGap(manifest.flatPrice.value, money);
  const cityName = manifest.city.cityName;
  const index = clock.index;
  const two = sideBySide && wide;
  const shownView: DayView = two ? 'yours' : view;

  const panel =
    yours === null || flat === null ? (
      <p className={styles.note} data-testid="play-day-missing">
        {t.day.missingCell}
      </p>
    ) : (
      <>
        {stop !== null && dayId !== null && pairs !== null ? (
          <PlayDayStop
            key={`${stop.kind}-${stop.time}`}
            context={{ core, stop, dayId, yours, pairs }}
            onContinue={() => {
              toPlayer.current = true;
              clock.resume();
            }}
          />
        ) : clock.started ? (
          <DayPanel
            core={core}
            yours={yours}
            flat={flat}
            index={index}
            furthestIndex={clock.furthestIndex}
            // The counters add whole steps: their label ends where the last step counted ends.
            now={clockLabel(((clock.furthestIndex ?? 0) + 1) * manifest.stepMinutes, manifest)}
            ended={ended}
          />
        ) : (
          <BeforeStart
            core={core}
            loading={requested}
            onStart={() => {
              toPlayer.current = true;
              setRequested(true);
            }}
          />
        )}
        <DayCharts
          manifest={manifest}
          data={manifest.data}
          open={drawerOpen}
          onToggle={() => {
            setDrawerOpen((open) => !open);
          }}
          yours={drawerSeries(yours, manifest.steps, index)}
          flat={drawerSeries(flat, manifest.steps, index)}
          pill={counterFigure(yours, 'ptBike')}
        />
      </>
    );

  const maps = (two ? (['yours', 'flat'] as const) : [shownView]).map((item) => (
    <PlayDayMap
      key={item}
      core={core}
      view={item}
      yoursFile={yoursFile}
      flatFile={flatFile}
      index={index}
      fraction={stop === null ? clock.fraction : 0}
      reduced={reduced}
      stop={stop}
      dayId={dayId}
      pickedRoute={pickedRoute}
      bottomInset={legendHeight}
      label={
        item === 'yours'
          ? fill(t.day.mapYours, { city: cityName })
          : fill(t.day.mapFlat, { city: cityName, f })
      }
      caption={item === 'yours' ? t.day.viewYours : fill(t.day.viewFlat, { f })}
    />
  ));

  return (
    <div className={styles.dayStage} ref={stage}>
      <PlayStepCard step={3} core={core} ticket={{ travellerPassed, ended }}>
        <ScenarioSwitch step={3} />
        {panel}
      </PlayStepCard>
      <section className={styles.dayMapColumn} aria-label={fill(t.map.label, { city: cityName })}>
        <div className={styles.dayMaps} data-two={two}>
          {maps}
          <div className={styles.mapSwitch}>
            <span className={styles.segment} role="group" aria-label={t.day.view}>
              {(['yours', 'flat'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={!two && view === item}
                  onClick={() => {
                    setView(item);
                    setSideBySide(false);
                  }}
                >
                  {item === 'yours' ? t.day.viewYours : fill(t.day.viewFlat, { f })}
                </button>
              ))}
            </span>
            {wide ? (
              <button
                type="button"
                className={styles.sideBySide}
                aria-pressed={two}
                onClick={() => {
                  setSideBySide((current) => !current);
                }}
              >
                {t.day.sideBySide}
              </button>
            ) : null}
          </div>
          <Legend
            data={core.manifest.data}
            open={legendOpen}
            onOpen={setLegendOpen}
            onHeight={setLegendHeight}
          />
        </div>
        <PlayPlayer
          manifest={manifest}
          clock={clock}
          demand={manifest.steps.map((_, at) => yours?.steps[at]?.demandLevel ?? null)}
        />
      </section>
    </div>
  );
}

/** The room kept between the legend and the lowest thing drawn on the map, px. */
const LEGEND_GAP_PX = 16;

function Legend({
  data,
  open,
  onOpen,
  onHeight,
}: {
  data: PlayCore['manifest']['data'];
  open: boolean;
  onOpen: (open: boolean) => void;
  /** The height the maps keep free for the legend, as it opens, closes or wraps. */
  onHeight: (px: number) => void;
}) {
  const { t } = usePlay();
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const element = box.current;
    if (element === null) return undefined;
    const report = () => {
      onHeight(element.offsetHeight + LEGEND_GAP_PX);
    };
    const observer = new ResizeObserver(report);
    observer.observe(element);
    report();
    return () => {
      observer.disconnect();
    };
  }, [onHeight]);
  const pill =
    data === 'sample' ? fill(t.pill.sample, { label: t.day.legendPill }) : t.day.legendPill;
  const items = [
    ['ptBike', t.day.legendPtBike],
    ['ptOnly', t.day.legendPtOnly],
    ['car', t.day.legendCar],
    ['station', t.day.legendStation],
    ['empty', t.day.legendEmpty],
    ['full', t.day.legendFull],
  ] as const;
  return (
    <details
      ref={box}
      className={styles.dayLegend}
      data-testid="play-legend"
      open={open}
      onToggle={(event) => {
        onOpen(event.currentTarget.open);
      }}
    >
      <summary>{t.day.legend}</summary>
      <ul>
        {items.map(([key, text]) => (
          <li key={key}>
            <i className={styles.legendKey} data-key={key} />
            {text}
          </li>
        ))}
      </ul>
      <p>{t.day.legendText}</p>
      <span className={styles.pill} data-producer="simulation">
        {pill}
      </span>
    </details>
  );
}

function BeforeStart({
  core,
  loading,
  onStart,
}: {
  core: PlayCore;
  loading: boolean;
  onStart: () => void;
}) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const span = manifest.steps.length * manifest.stepMinutes;
  const stops = stopsSentence(manifest.stops, manifest.stepMinutes, t.day.stops);
  return (
    <section className={styles.daySee} aria-labelledby="play-day-see">
      <p>
        {fill(t.day.intro, {
          from: clockLabel(0, manifest),
          to: clockLabel(span, manifest),
          n: manifest.steps.length,
          m: manifest.stepMinutes,
        })}
      </p>
      <h2 id="play-day-see">{t.day.seeTitle}</h2>
      <ul>
        <li>{t.day.seeMoves}</li>
        <li>{t.day.seeGauges}</li>
        <li>{fill(t.day.seeCounters, { f: chfOrGap(manifest.flatPrice.value, money) })}</li>
        {stops === null ? null : <li>{stops}</li>}
      </ul>
      <p className={styles.sub}>{t.day.keys}</p>
      <button type="button" className={styles.button} disabled={loading} onClick={onStart}>
        {t.day.start}
      </button>
      {loading ? <p aria-live="polite">{t.day.loading}</p> : null}
    </section>
  );
}

function DayPanel({
  core,
  yours,
  flat,
  index,
  furthestIndex,
  now,
  ended,
}: {
  core: PlayCore;
  yours: PlayDayRecord;
  flat: PlayDayRecord;
  index: number | null;
  furthestIndex: number | null;
  now: string;
  ended: boolean;
}) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const counters = dayCounters(
    yours,
    flat,
    yours.totals.stepsPresent,
    playedIndices(furthestIndex),
  );
  const line = nowLine(yours, flat, manifest.steps, index);
  const f = chfOrGap(manifest.flatPrice.value, money);
  const labels: Record<Counter, { badge: string; text: string }> = {
    ptBike: { badge: t.day.badgePtBike, text: t.day.counterPtBike },
    ptOnly: { badge: t.day.badgePtOnly, text: t.day.counterPtOnly },
    car: { badge: t.day.badgeCar, text: t.day.counterCar },
    till: { badge: t.day.badgeTill, text: t.day.counterTill },
  };
  const written = (counter: Counter, value: number) =>
    counter === 'till'
      ? formatChf(Math.round(value), money, 0)
      : formatCount(Math.round(value), money);
  const step = index === null ? null : (yours.steps[index] ?? null);
  const stationsFigure = step?.stationsEmptyEnd ?? null;
  const from = index === null ? 0 : index * manifest.stepMinutes;

  return (
    <>
      <section className={styles.counters} aria-labelledby="play-so-far">
        <h2 id="play-so-far" className={styles.countersHeading}>
          {t.day.soFar}{' '}
          <span className={styles.sub} data-testid="play-so-far-span">
            {fill(t.day.soFarSpan, { from: clockLabel(0, manifest), to: now })}
          </span>
        </h2>
        {COUNTERS.map((counter) => {
          const figure = counterFigure(yours, counter);
          return (
            <div key={counter} className={styles.counter} data-counter={counter}>
              <span className={styles.modeBadge} data-mode={counter} aria-hidden="true">
                {labels[counter].badge}
              </span>
              <div>
                <b className={styles.counterValue} data-testid={`play-counter-${counter}`}>
                  {written(counter, counters.yours[counter])}
                </b>
                <span className={styles.counterLabel}>{labels[counter].text}</span>
              </div>
              <div className={styles.counterFlat}>
                <span>{fill(t.day.atFlat, { f })}</span>
                <b data-testid={`play-counter-${counter}-flat`}>
                  {written(counter, counters.flat[counter])}
                </b>
              </div>
              {figure === null ? null : <PlayPill figure={figure} data={manifest.data} />}
            </div>
          );
        })}
      </section>
      {ended ? <PlayDayEnd core={core} yours={yours} flat={flat} counters={counters} /> : null}
      {ended ? null : (
        <section className={styles.now} data-testid="play-now" aria-labelledby="play-now-title">
          <h3 id="play-now-title">
            {fill(t.day.nowTitle, {
              from: clockLabel(from, manifest),
              to: clockLabel(from + manifest.stepMinutes, manifest),
            })}
          </h3>
          {step === null && line.time !== null ? (
            <p data-testid="play-missing-step">{missingStepText(line.time, t.state)}</p>
          ) : null}
          <p>
            {fill(t.day.demand, { d: countOrGap(line.demandLevel, money) })}{' '}
            <PlayPill
              figure={{ value: line.demandLevel, producer: 'lab_input', rule: null }}
              data={manifest.data}
            />
          </p>
          <p>
            {fill(t.day.stationsNow, {
              y: countOrGap(line.yours, money),
              flat: countOrGap(line.flat, money),
              f,
            })}{' '}
            {stationsFigure === null ? null : (
              <PlayPill figure={stationsFigure} data={manifest.data} />
            )}
          </p>
        </section>
      )}
    </>
  );
}
