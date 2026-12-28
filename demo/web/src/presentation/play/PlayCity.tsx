import { useState, type ReactNode } from 'react';
import type { Figure, PlayCore } from '../../domain/play-bundle';
import {
  flatDayFacts,
  reckoningPrice,
  workedExample,
  type FlatDayFacts,
  type WorkedExample,
} from '../../domain/play-city';
import { integratedFare } from '../../domain/play-menu';
import { serialisePlayRoute } from '../../domain/play-route';
import { clockTime } from '../../domain/play-states';
import {
  chfOrGap,
  citySentence,
  countOrGap,
  fill,
  formatChf,
  minutesSentence,
  problemSentence,
  workedAnswer,
} from '../../domain/play-text';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { SourceTag } from './SourceTag';
import { usePlay, usePlayPairs } from './usePlay';

const SLIDER_STEP = 0.1;
const HOURLY = 60;
const PERCENT = 100;

function value(figure: Figure | null | undefined): number | null {
  return figure?.value ?? null;
}

/** The flat price's pill names the price it is (UX-SPEC § Labels). */
function flatPriceOption(figure: Figure): { flatPrice?: number } {
  return figure.value === null ? {} : { flatPrice: figure.value };
}

/** S-3 "The city today": the city's facts, the flat day, one traveller's trip (story p3-2). */
export function PlayCity({ core }: { core: PlayCore }) {
  const { t, reach } = usePlay();
  const pairs = usePlayPairs();
  const [open, setOpen] = useState(false);
  const { manifest } = core;
  const facts = flatDayFacts(core.days, manifest);
  const flatId = facts?.dayId ?? null;
  const parking = flatId === null ? undefined : manifest.cityFigures.parkingFee[flatId];
  const example = pairs === null ? null : workedExample(pairs, manifest, flatId, parking);
  const toDecisions = serialisePlayRoute({ kind: 'play', step: 2 });

  return (
    <>
      <p className={styles.sub}>{fill(t.city.intro, { city: manifest.city.cityName })}</p>
      {open ? (
        <Collapsed core={core} facts={facts} example={example} />
      ) : (
        <>
          <CityFacts core={core} facts={facts} example={example} />
          <FlatDay core={core} facts={facts} />
        </>
      )}
      <section className={styles.zone} aria-labelledby="play-traveller-heading">
        <h2 id="play-traveller-heading" className={styles.zoneHeading}>
          <span className={styles.zoneNumber}>3</span>
          {fill(t.city.travellerTitle, { time: example === null ? '—' : clockTime(example.time) })}
        </h2>
        {open ? (
          <Worked core={core} example={example} />
        ) : (
          <>
            <p>
              {fill(t.city.travellerAsk, {
                ...pairNames(core, example),
                time: example === null ? '—' : clockTime(example.time),
              })}
            </p>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => {
                  setOpen(true);
                }}
              >
                {t.city.tryTrip}
              </button>
              <a
                className={styles.linkButton}
                href={toDecisions}
                onClick={() => {
                  reach(2);
                }}
              >
                {t.city.skip}
              </a>
            </div>
          </>
        )}
      </section>
      {open ? (
        <div className={styles.actions}>
          <a
            className={styles.button}
            href={toDecisions}
            onClick={() => {
              reach(2);
            }}
          >
            {t.city.takeDecisions}
          </a>
        </div>
      ) : null}
    </>
  );
}

function pairNames(core: PlayCore, example: WorkedExample | null) {
  const name = (id: string | undefined) => core.city.hubs.find((hub) => hub.id === id)?.name ?? '—';
  return { origin: name(example?.originHub), destination: name(example?.destinationHub) };
}

function CityFacts({
  core,
  facts,
  example,
}: {
  core: PlayCore;
  facts: FlatDayFacts | null;
  example: WorkedExample | null;
}) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const figures = manifest.cityFigures;
  const data = manifest.data;
  const flatId = facts?.dayId ?? null;
  const parking = flatId === null ? undefined : figures.parkingFee[flatId];
  const car = example?.car ?? null;
  const first = manifest.steps[0];
  const demandText =
    manifest.stepMinutes === HOURLY
      ? t.city.demandHourly
      : fill(t.city.demandEveryStep, { m: manifest.stepMinutes });

  return (
    <section className={styles.zone} aria-labelledby="play-facts-heading">
      <h2 id="play-facts-heading" className={styles.zoneHeading}>
        <span className={styles.zoneNumber}>1</span>
        {fill(t.city.factsTitle, { city: manifest.city.cityName })}
      </h2>
      <div className={styles.facts}>
        <Fact label={t.city.bikeLabel} value={chfOrGap(manifest.flatPrice.value, money)}>
          <span className={styles.factDetail}>{t.city.bikeDetail}</span>
          <SourceTag kind="real" text={t.source.donkey} />
          <PlayPill
            figure={manifest.flatPrice}
            data={data}
            options={flatPriceOption(manifest.flatPrice)}
          />
        </Fact>
        <Fact label={t.city.tramLabel} value={chfOrGap(value(figures.ptFare), money)}>
          <span className={styles.factDetail}>{t.city.tramDetail}</span>
          <SourceTag kind="report" text={t.source.modelValue} />
          <PlayPill figure={figures.ptFare} data={data} />
        </Fact>
        <Fact
          label={t.city.carLabel}
          value={fill(t.city.carValue, { c: chfOrGap(value(car?.cost), money, 2) })}
        >
          <span className={styles.factDetail}>
            {fill(t.city.carDetail, {
              fuel: chfOrGap(value(car?.option.costChf), money, 2),
              parking: chfOrGap(value(parking), money, 2),
            })}
          </span>
          <SourceTag kind="calc" text={t.source.carCost} />
          {car === null ? null : <PlayPill figure={car.cost} data={data} />}
        </Fact>
        <Fact label={t.city.rideLabel} value={chfOrGap(value(figures.rideCost), money)}>
          <span className={styles.factDetail}>{t.city.rideDetail}</span>
          <SourceTag kind="report" text={t.source.modelValue} />
          <PlayPill figure={figures.rideCost} data={data} />
        </Fact>
        <Fact
          wide
          label={t.city.networkLabel}
          value={fill(t.city.network, {
            h: countOrGap(value(figures.hubCount), money),
            s: countOrGap(value(figures.stationCount), money),
            d: countOrGap(value(figures.docks), money),
            b: countOrGap(value(figures.bikesAtStart), money),
          })}
        >
          <span className={styles.factDetail}>
            {fill(t.city.networkDetail, { time: first === undefined ? '—' : clockTime(first) })}
          </span>
          <span className={styles.factDetail}>{citySentence(manifest.city, t.city)}</span>
          <SourceTag kind="calc" text={t.source.labSet} />
          <PlayPill figure={figures.hubCount} data={data} />
        </Fact>
        <Fact wide label={t.city.demandLabel}>
          <span className={styles.factDetail}>{demandText}</span>
          <DemandChart core={core} facts={facts} />
          {facts === null ? null : (
            <span className={styles.factDetail}>
              {fill(t.city.travellers, { n: countOrGap(facts.travellers.value, money) })}{' '}
              <PlayPill figure={facts.travellers} data={data} />
            </span>
          )}
          <SourceTag kind="calc" text={t.source.labSet} />
        </Fact>
      </div>
    </section>
  );
}

function Fact({
  label,
  value: shown,
  wide = false,
  children,
}: {
  label: string;
  value?: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={styles.fact} data-wide={wide}>
      <span className={styles.factLabel}>{label}</span>
      {shown === undefined ? null : <span className={styles.factValue}>{shown}</span>}
      {children}
    </div>
  );
}

const CHART_HEIGHT = 36;

/** The demand level of each step as bars; a missing step is a gap, never a zero bar. */
function DemandChart({ core, facts }: { core: PlayCore; facts: FlatDayFacts | null }) {
  const { t } = usePlay();
  const steps = core.manifest.steps;
  const levels = facts?.demand ?? [];
  const highest = Math.max(PERCENT, ...levels.filter((level) => level !== null));
  const width = 100 / Math.max(1, steps.length);
  return (
    <svg
      className={styles.demandChart}
      viewBox={`0 0 100 ${String(CHART_HEIGHT)}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={fill(t.city.demandChart, {
        first: clockTime(steps[0] ?? ''),
        last: clockTime(steps[steps.length - 1] ?? ''),
      })}
    >
      {levels.map((level, at) =>
        level === null ? null : (
          <rect
            key={steps[at] ?? at}
            x={at * width + width * 0.15}
            width={width * 0.7}
            y={CHART_HEIGHT - (level / highest) * CHART_HEIGHT}
            height={(level / highest) * CHART_HEIGHT}
          />
        ),
      )}
      <line
        x1="0"
        x2="100"
        y1={CHART_HEIGHT - (PERCENT / highest) * CHART_HEIGHT}
        y2={CHART_HEIGHT - (PERCENT / highest) * CHART_HEIGHT}
      />
    </svg>
  );
}

function FlatDay({ core, facts }: { core: PlayCore; facts: FlatDayFacts | null }) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const data = manifest.data;
  const f = chfOrGap(manifest.flatPrice.value, money);
  const flatPrice = value(manifest.flatPrice);
  const at = facts?.atTraveller ?? null;
  const evening = facts?.atEvening ?? null;
  const time = at === null ? '—' : clockTime(at.time);
  const stations = value(manifest.cityFigures.stationCount);
  const busiest =
    facts?.busiest === true
      ? manifest.stepMinutes === HOURLY
        ? t.city.stationsBusiestHourly
        : fill(t.city.stationsBusiestEveryStep, { m: manifest.stepMinutes })
      : t.city.stationsLabel;
  const shares = facts?.shares ?? null;
  const segments =
    shares === null
      ? []
      : [
          { key: 'ptBike', label: t.city.modeBike, figure: shares.ptBike },
          { key: 'ptOnly', label: t.city.modePt, figure: shares.ptOnly },
          { key: 'car', label: t.city.modeCar, figure: shares.car },
        ];

  return (
    <section className={styles.zone} aria-labelledby="play-day-heading">
      <h2 id="play-day-heading" className={styles.zoneHeading}>
        <span className={styles.zoneNumber}>2</span>
        {fill(t.city.dayTitle, { f })}
      </h2>
      <p className={styles.problem} data-testid="play-problem">
        {problemSentence(
          {
            flatPrice,
            ptBike: value(shares?.ptBike),
            car: value(shares?.car),
            till: value(facts?.till),
            time: at?.time ?? '',
            emptyOrFull: value(at?.emptyOrFull),
            stations,
          },
          { ...money, problem: t.city.problem },
        )}
      </p>
      <p className={styles.sub}>{t.city.barCaption}</p>
      <div
        className={styles.bar}
        role="img"
        data-testid="play-bar"
        aria-label={fill(t.city.barLabel, {
          x: countOrGap(value(shares?.ptBike), money),
          o: countOrGap(value(shares?.ptOnly), money),
          y: countOrGap(value(shares?.car), money),
        })}
      >
        {segments.map((segment) => (
          <span
            key={segment.key}
            className={styles.barSegment}
            data-mode={segment.key}
            data-share={segment.figure.value ?? ''}
            style={{ flexGrow: segment.figure.value ?? 0 }}
          >
            {segment.figure.value === null || segment.figure.value === 0
              ? null
              : countOrGap(segment.figure.value, money)}
          </span>
        ))}
      </div>
      <ul className={styles.barLegend}>
        {segments.map((segment) => (
          <li key={segment.key}>
            <i className={styles.barSwatch} data-mode={segment.key} />
            {segment.label}
          </li>
        ))}
      </ul>
      <div>
        {shares === null ? null : <PlayPill figure={shares.ptBike} data={data} />}{' '}
        <PlayPill
          figure={manifest.flatPrice}
          data={data}
          options={flatPriceOption(manifest.flatPrice)}
        />
      </div>
      <div className={styles.kpis}>
        <div className={styles.kpi}>
          <div className={styles.kpiValue}>{chfOrGap(value(facts?.till), money, 0)}</div>
          <div className={styles.kpiLabel}>
            {fill(t.city.tillLabel, {
              cost: chfOrGap(value(manifest.cityFigures.rideCost), money),
            })}
          </div>
          {facts === null ? null : <PlayPill figure={facts.till} data={data} />}
        </div>
        <div className={styles.kpi}>
          <div className={styles.kpiValue}>
            {countOrGap(value(at?.emptyOrFull), money)}{' '}
            <small>{fill(t.city.ofN, { n: countOrGap(stations, money) })}</small>
          </div>
          <div className={styles.kpiLabel}>{fill(busiest, { time })}</div>
          {evening === null ? null : (
            <div className={styles.kpiLabel}>
              {fill(t.city.stationsEvening, {
                time: clockTime(evening.time),
                n: countOrGap(evening.emptyOrFull.value, money),
              })}
            </div>
          )}
          {at === null ? null : <PlayPill figure={at.emptyOrFull} data={data} />}
        </div>
      </div>
    </section>
  );
}

/** Once the worked example opens, the first two zones collapse to one ✓ line each. */
function Collapsed({
  core,
  facts,
  example,
}: {
  core: PlayCore;
  facts: FlatDayFacts | null;
  example: WorkedExample | null;
}) {
  const { t, money } = usePlay();
  const { manifest } = core;
  const figures = manifest.cityFigures;
  const f = chfOrGap(manifest.flatPrice.value, money);
  const at = facts?.atTraveller ?? null;
  return (
    <>
      <p className={styles.collapsed}>
        <span className={styles.done}>✓</span>
        <span>
          <b>{fill(t.city.factsTitle, { city: manifest.city.cityName })}</b> ·{' '}
          {fill(t.city.collapsedFacts, {
            f,
            pt: chfOrGap(value(figures.ptFare), money),
            c: chfOrGap(value(example?.car?.cost), money, 2),
            cost: chfOrGap(value(figures.rideCost), money),
            h: countOrGap(value(figures.hubCount), money),
            b: countOrGap(value(figures.bikesAtStart), money),
          })}
        </span>
      </p>
      <p className={styles.collapsed}>
        <span className={styles.done}>✓</span>
        <span>
          <b>{fill(t.city.dayTitle, { f })}</b> ·{' '}
          {fill(t.city.collapsedDay, {
            x: countOrGap(value(facts?.shares.ptBike), money),
            y: countOrGap(value(facts?.shares.car), money),
            till: chfOrGap(value(facts?.till), money, 0),
            e: countOrGap(value(at?.emptyOrFull), money),
            n: countOrGap(value(figures.stationCount), money),
            time: at === null ? '—' : clockTime(at.time),
          })}{' '}
          {facts === null ? null : <PlayPill figure={facts.shares.ptBike} data={manifest.data} />}
        </span>
      </p>
    </>
  );
}

/** The worked example: three ways to go, the slider, and once moved the model's reckoning. */
function Worked({ core, example }: { core: PlayCore; example: WorkedExample | null }) {
  const { t, money } = usePlay();
  const [price, setPrice] = useState<number | null>(null);
  const { manifest } = core;
  const data = manifest.data;
  const flat = value(manifest.flatPrice);
  if (example === null || flat === null) {
    return (
      <p className={styles.failure}>
        {fill(t.state.missingStep, { time: example === null ? '—' : clockTime(example.time) })}
      </p>
    );
  }
  const fare = value(example.ptOnly?.costChf) ?? value(manifest.cityFigures.ptFare);
  // A tram + bike trip pays the integrated fare when the bundle has one (scenario 2).
  const bikeFare = integratedFare(manifest.cityFigures) ?? fare;
  const bike = example.bike;
  const tipping = reckoningPrice(bike);
  const max = flat * 2;
  const shown = price ?? flat;
  const at = (amount: number) => `${String((amount / max) * PERCENT)}%`;
  const minutes = (figure: Figure | undefined) =>
    figure?.value == null ? '—' : fill(t.city.minutes, { n: Math.round(figure.value) });
  const other = (mode: 'pt_only' | 'car') => (mode === 'car' ? t.city.otherCar : t.city.otherPt);
  const minutesText =
    bike === null
      ? null
      : minutesSentence(bike.minutesSaved.value, bike.bestOther, {
          saved: t.city.minutesSaved,
          lost: t.city.minutesLost,
          same: t.city.minutesSame,
          against: { pt_only: t.city.otherPt, car: t.city.otherCar },
        });

  return (
    <>
      <p>
        {fill(t.city.travellerWays, { ...pairNames(core, example), time: clockTime(example.time) })}
      </p>
      <div className={styles.optionRow} data-mode="car">
        <span>{t.city.car}</span>
        <span>{minutes(example.car?.option.minutes)}</span>
        <span>
          {chfOrGap(value(example.car?.cost), money, 2)}
          <br />
          <small>{t.city.carNote}</small>
        </span>
      </div>
      <div className={styles.optionRow} data-mode="ptOnly">
        <span>{t.city.tramAlone}</span>
        <span>{minutes(example.ptOnly?.minutes)}</span>
        <span>{chfOrGap(fare, money, 2)}</span>
      </div>
      <div className={styles.optionRow} data-mode="ptBike" data-testid="play-worked-bike">
        <span>{t.city.tramBike}</span>
        <span>{minutes(bike?.minutes)}</span>
        <span>
          {price === null || bikeFare === null ? (
            fill(t.city.plusBike, { fare: chfOrGap(bikeFare, money, 2) })
          ) : (
            <>
              <b>{formatChf(bikeFare + price, money, 2)}</b>
              <br />
              <small>
                {fill(t.city.withBike, {
                  fare: formatChf(bikeFare, money, 2),
                  bike: formatChf(price, money, 2),
                })}
              </small>
            </>
          )}
        </span>
      </div>
      <div>
        <SourceTag kind="calc" text={t.source.carCost} />{' '}
        <SourceTag kind="report" text={t.source.modelValue} />{' '}
        {example.car === null ? null : <PlayPill figure={example.car.cost} data={data} />}
      </div>
      <div className={styles.priceSlider}>
        <h3>{t.city.sliderQuestion}</h3>
        {price === null ? (
          <span className={styles.sub}>{t.city.sliderPrompt}</span>
        ) : (
          <output className={styles.sliderValue} htmlFor="play-bike-price">
            {formatChf(price, money, 2)}
          </output>
        )}
        <input
          id="play-bike-price"
          type="range"
          className={styles.range}
          min={0}
          max={max}
          step={SLIDER_STEP}
          value={shown}
          aria-label={t.city.sliderLabel}
          aria-valuetext={formatChf(shown, money, 2)}
          onChange={(event) => {
            setPrice(Number(event.currentTarget.value));
          }}
        />
        <div className={styles.scale}>
          <span className={styles.scaleMark} style={{ left: at(flat) }}>
            {fill(t.city.sliderToday, { f: formatChf(flat, money) })}
          </span>
          {price !== null && tipping !== null && tipping <= max ? (
            <span className={styles.scaleMark} data-kind="model" style={{ left: at(tipping) }}>
              {fill(t.city.modelMark, { p: formatChf(tipping, money, 2) })}
            </span>
          ) : null}
        </div>
        <p className={styles.sub}>{t.city.notScored}</p>
      </div>
      {price === null ? null : (
        <div className={styles.reckon} data-testid="play-reckoning">
          {tipping === null || bike?.bestOther == null ? null : (
            <>
              <p>
                {workedAnswer(tipping, flat, bike.bestOther, {
                  ...money,
                  reckoning: t.city.reckoning,
                  other: { pt_only: other('pt_only'), car: other('car') },
                  takesBike: t.city.takesBike,
                  takesOther: { pt_only: t.city.takesPt, car: t.city.takesCar },
                })}
              </p>
              <SourceTag kind="report" text={t.source.reckoning} />{' '}
              <PlayPill figure={bike.tippingPrice} data={data} />
            </>
          )}
          {minutesText === null || bike === null ? null : (
            <p className={styles.sub}>
              {minutesText} <PlayPill figure={bike.minutesSaved} data={data} />
            </p>
          )}
        </div>
      )}
      {price === null ? null : (
        <section className={styles.take} aria-label={t.take.title}>
          <b>{t.take.title}</b>
          <p>{fill(t.city.takeAway, { f: formatChf(flat, money) })}</p>
          <SourceTag kind="code" text={t.source.code} />
        </section>
      )}
    </>
  );
}
