import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type {
  Figure,
  PlayCore,
  PlayDayRecord,
  PlayPairsRecord,
  PlayStopRecord,
} from '../../domain/play-bundle';
import {
  consequence,
  menuAt,
  modesAt,
  pickedOffer,
  r1,
  r3,
  r4,
  sameTripAt,
  simulatedTravellers,
  travellerStop,
  tripName,
  type Menu,
  type MenuOffer,
} from '../../domain/play-menu';
import { clockTime } from '../../domain/play-states';
import {
  chfOrGap,
  countOrGap,
  fill,
  formatChf,
  hourSentence,
  missingStepText,
  signedDifference,
} from '../../domain/play-text';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { SourceTag } from './SourceTag';
import { usePlay } from './usePlay';

const PRICE = 2;
/** The decision and option of the board that reward bikes brought back (D3 "yes"). */
const REWARD_DECISION = 'd3';
const REWARD_OPTION = 'yes';

export interface StopContext {
  readonly core: PlayCore;
  readonly stop: PlayStopRecord;
  readonly dayId: string;
  readonly yours: PlayDayRecord;
  readonly pairs: PlayPairsRecord;
}

function stepIndexOf(core: PlayCore, time: string): number {
  return core.manifest.steps.indexOf(time);
}

function demandAt(core: PlayCore, yours: PlayDayRecord, time: string): number | null {
  const at = stepIndexOf(core, time);
  return at === -1 ? null : (yours.steps[at]?.demandLevel ?? null);
}

/** The traveller stop's menu for the visitor's day; a step with no stored result is missing. */
export function travellerMenu(
  core: PlayCore,
  pairs: PlayPairsRecord,
  dayId: string,
  yours: PlayDayRecord,
): Menu | null {
  const stop = travellerStop(core.manifest);
  if (stop === null) return null;
  const at = stepIndexOf(core, stop.time);
  if (at === -1 || (yours.steps[at] ?? null) === null) return { kind: 'missing', time: stop.time };
  return menuAt(pairs, dayId, stop.time);
}

/**
 * A stop of S-5 in the side panel (story p3-4): the traveller's menu, pick, consequence, D-2 and
 * R-1; the quiet step's R-3; the evening's R-4. Its heading takes the focus when it opens; every
 * figure carries its producer's pill; "Continue the day ▶" plays on.
 */
export function PlayDayStop({
  context,
  onContinue,
}: {
  context: StopContext;
  onContinue: () => void;
}) {
  const { t } = usePlay();
  const { stop, core } = context;
  const heading = useRef<HTMLHeadingElement>(null);
  const time = clockTime(stop.time);
  const { stepMinutes } = core.manifest;

  useEffect(() => {
    heading.current?.focus();
  }, [stop]);

  const head =
    stop.kind === 'traveller'
      ? t.day.stop.travellerHead
      : stop.kind === 'quiet'
        ? hourSentence(stepMinutes, t.day.stop.quietHead)
        : t.day.stop.eveningHead;
  const title =
    stop.kind === 'traveller'
      ? fill(t.day.stop.travellerTitle, {
          origin: stop.pair?.originName ?? '—',
          destination: stop.pair?.destinationName ?? '—',
        })
      : stop.kind === 'quiet'
        ? fill(hourSentence(stepMinutes, t.day.stop.quietTitle), { time })
        : fill(t.day.stop.eveningTitle, { time });

  const cont = (
    <p>
      <button type="button" className={styles.button} onClick={onContinue}>
        {t.day.stop.continue}
      </button>
    </p>
  );

  return (
    <section
      className={styles.stopPanel}
      data-testid="play-stop"
      data-kind={stop.kind}
      aria-labelledby="play-stop-title"
    >
      <p className={styles.stopHead}>
        <span className={styles.stopPin} aria-hidden="true">
          ■
        </span>{' '}
        {fill(t.day.stop.head, { time, what: head })}
      </p>
      <h2 id="play-stop-title" ref={heading} tabIndex={-1}>
        {title}
      </h2>
      {stop.kind === 'traveller' ? (
        <TravellerStop context={context} cont={cont} />
      ) : stop.kind === 'quiet' ? (
        <QuietStop context={context} />
      ) : (
        <EveningStop context={context} />
      )}
      {stop.kind === 'traveller' ? null : cont}
    </section>
  );
}

function TravellerStop({ context, cont }: { context: StopContext; cont: ReactNode }) {
  const { t, money, progress, setPick } = usePlay();
  const { core, stop, dayId, yours, pairs } = context;
  const { manifest } = core;
  const data = manifest.data;
  const flatPrice = manifest.flatPrice.value;
  const f = chfOrGap(flatPrice, money);
  const time = clockTime(stop.time);
  const menu = travellerMenu(core, pairs, dayId, yours) ?? { kind: 'missing', time: stop.time };
  const picked = pickedOffer(menu, progress.pick0800);
  const [choice, setChoice] = useState<string | null>(picked?.tripKey ?? null);
  const radios = useRef<(HTMLButtonElement | null)[]>([]);
  const modes = modesAt(pairs, stop.time);
  const parkingFee = Object.hasOwn(manifest.cityFigures.parkingFee, dayId)
    ? manifest.cityFigures.parkingFee[dayId]
    : manifest.cityFigures.parkingFee.flat;
  const money2 = (value: number | null) => chfOrGap(value, money, PRICE);
  const minutes = (figure: Figure | undefined) =>
    figure?.value == null ? '—' : fill(t.day.stop.minutes, { n: Math.round(figure.value) });
  const differenceText = (difference: number | null) =>
    difference === null
      ? '—'
      : signedDifference(difference, {
          ...money,
          difference: t.day.stop.difference,
          less: t.day.stop.less,
          more: t.day.stop.more,
          same: t.day.stop.same,
        });

  if (menu.kind !== 'menu') {
    const sentence =
      menu.kind === 'missing'
        ? missingStepText(menu.time, t.state)
        : fill(t.day.stop.noOffer, { time });
    return (
      <>
        <p data-testid="play-no-offer">{sentence}</p>
        <div className={styles.reflection} data-testid="play-r1">
          <b>{t.day.stop.think}</b>
          <p>{menu.kind === 'missing' ? sentence : fill(t.day.stop.r1Skipped, { time })}</p>
        </div>
        {cont}
      </>
    );
  }

  const fare = consequence({ bikePrice: manifest.flatPrice }, modes, parkingFee, flatPrice);
  const ptFare = fare.ptOnly?.costChf.value ?? null;

  const select = (at: number) => {
    const offer = menu.offers[at];
    if (offer === undefined) return;
    setChoice(offer.tripKey);
    radios.current[at]?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (picked !== null) return;
    const step =
      event.key === 'ArrowDown' || event.key === 'ArrowRight'
        ? 1
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const now = menu.offers.findIndex((offer) => offer.tripKey === choice);
    const count = menu.offers.length;
    select(((now === -1 ? (step === 1 ? -1 : 0) : now) + step + count) % count);
  };

  const row = (offer: MenuOffer, at: number) => {
    const checked = (picked?.tripKey ?? choice) === offer.tripKey;
    const price = offer.bikePrice.value;
    return (
      <button
        key={offer.tripKey}
        ref={(element) => {
          radios.current[at] = element;
        }}
        type="button"
        role="radio"
        className={styles.menuOption}
        aria-checked={checked}
        tabIndex={checked || (choice === null && at === 0) ? 0 : -1}
        disabled={picked !== null}
        data-testid="play-menu-option"
        data-trip-key={offer.tripKey}
        onClick={() => {
          setChoice(offer.tripKey);
        }}
      >
        <span className={styles.modeBadge} data-mode="ptBike" aria-hidden="true">
          {t.day.badgePtBike}
        </span>
        <span>
          <b>{tripName(offer.legs, t.day.stop.legs)}</b>
          <br />
          <span className={styles.sub}>
            {fill(t.day.stop.tripMinutes, {
              n: offer.minutes.value === null ? '—' : Math.round(offer.minutes.value),
              fare: money2(ptFare),
            })}
          </span>
        </span>
        <span className={styles.menuPrice}>
          {money2(price)} <small className={styles.sub}>{t.day.stop.bike}</small>
        </span>
        <span className={styles.menuVs}>
          {fill(t.day.stop.flatDiff, {
            f,
            diff: differenceText(price === null || flatPrice === null ? null : price - flatPrice),
          })}{' '}
          <PlayPill figure={offer.bikePrice} data={data} />
        </span>
        {offer.beats === null ? null : (
          <span className={styles.menuVs}>
            {fill(t.day.stop.beats, {
              p: formatChf(offer.beats.price, money, PRICE),
              other: t.day.stop.other[offer.beats.other],
            })}{' '}
            <SourceTag kind="report" text={t.source.reckoning} />
          </span>
        )}
      </button>
    );
  };

  return (
    <>
      <p className={styles.sub}>{fill(t.day.stop.menuIntro, { f })}</p>
      <h3 id="play-menu-question">{t.day.stop.question}</h3>
      <div
        className={styles.menu}
        role="radiogroup"
        tabIndex={-1}
        aria-labelledby="play-menu-question"
        onKeyDown={onKeyDown}
      >
        {menu.offers.map(row)}
        <button
          type="button"
          role="radio"
          aria-checked={false}
          disabled
          className={styles.menuOption}
        >
          <span className={styles.modeBadge} data-mode="ptOnly" aria-hidden="true">
            {t.day.badgePtOnly}
          </span>
          <span>
            <b>{t.day.stop.ptAlone}</b>
            <br />
            <span className={styles.sub}>{minutes(fare.ptOnly?.minutes)}</span>
          </span>
          <span className={styles.menuPrice}>{money2(ptFare)}</span>
          <span className={styles.menuVs}>
            {t.day.stop.ptAloneNote} <SourceTag kind="report" text={t.source.modelValue} />
          </span>
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={false}
          disabled
          className={styles.menuOption}
        >
          <span className={styles.modeBadge} data-mode="car" aria-hidden="true">
            {t.day.badgeCar}
          </span>
          <span>
            <b>{t.day.stop.car}</b>
            <br />
            <span className={styles.sub}>{minutes(fare.car?.option.minutes)}</span>
          </span>
          <span className={styles.menuPrice}>{money2(fare.car?.cost.value ?? null)}</span>
          <span className={styles.menuVs}>
            {t.day.stop.carNote} <SourceTag kind="calc" text={t.source.carCost} />
          </span>
        </button>
      </div>
      {picked === null ? (
        <p>
          <button
            type="button"
            className={styles.button}
            aria-disabled={choice === null}
            onClick={() => {
              if (choice !== null) setPick(choice);
            }}
          >
            {t.day.stop.take}
          </button>{' '}
          {choice === null ? <span className={styles.sub}>{t.day.stop.pickFirst}</span> : null}
        </p>
      ) : (
        <Picked context={context} menu={menu} offer={picked} cont={cont} />
      )}
    </>
  );
}

function Picked({
  context,
  menu,
  offer,
  cont,
}: {
  context: StopContext;
  menu: Menu;
  offer: MenuOffer;
  cont: ReactNode;
}) {
  const { t, money } = usePlay();
  const { core, stop, dayId, yours, pairs } = context;
  const { manifest } = core;
  const data = manifest.data;
  const flatPrice = manifest.flatPrice.value;
  const f = chfOrGap(flatPrice, money);
  const money2 = (value: number | null) => chfOrGap(value, money, PRICE);
  const parkingFee = Object.hasOwn(manifest.cityFigures.parkingFee, dayId)
    ? manifest.cityFigures.parkingFee[dayId]
    : manifest.cityFigures.parkingFee.flat;
  const result = consequence(offer, modesAt(pairs, stop.time), parkingFee, flatPrice);
  const fare = result.ptOnly?.costChf.value ?? null;
  const tMinutes = offer.minutes.value === null ? '—' : Math.round(offer.minutes.value);
  const diff =
    result.difference === null
      ? null
      : signedDifference(result.difference, {
          ...money,
          difference: t.day.stop.difference,
          less: t.day.stop.less,
          more: t.day.stop.more,
          same: t.day.stop.same,
        });
  const sentences: string[] = [
    result.total === null || fare === null || diff === null
      ? fill(t.day.stop.consequenceBike, { q: money2(offer.bikePrice.value), t: tMinutes })
      : fill(t.day.stop.consequence, {
          total: money2(result.total),
          q: money2(offer.bikePrice.value),
          fare: money2(fare),
          diff,
          t: tMinutes,
        }),
  ];
  const ptMinutes = result.ptOnly?.minutes.value ?? null;
  if (fare !== null && ptMinutes !== null) {
    sentences.push(fill(t.day.stop.consequencePt, { pt: money2(fare), t2: Math.round(ptMinutes) }));
  }
  const carCost = result.car?.cost.value ?? null;
  const carMinutes = result.car?.option.minutes.value ?? null;
  if (carCost !== null && carMinutes !== null) {
    sentences.push(
      fill(t.day.stop.consequenceCar, { c: money2(carCost), t3: Math.round(carMinutes) }),
    );
  }
  const travellers = simulatedTravellers(pairs, dayId, stop.time);
  const flatDayId = yours.flatDayId;
  const reflection = r1(offer, menu, pairs, flatDayId, stop.inputs[dayId]);
  const same = sameTripAt(pairs, dayId, offer.tripKey, manifest.steps, stop.time).flatMap((item) =>
    item.price?.value == null ? [] : [{ time: item.time, price: item.price }],
  );

  return (
    <>
      <div className={styles.answer} data-testid="play-consequence">
        <p>{sentences.join(' ')}</p>
        <PlayPill figure={offer.bikePrice} data={data} />{' '}
        {result.car === null ? null : <PlayPill figure={result.car.cost} data={data} />}{' '}
        <SourceTag kind="calc" text={t.source.carCost} />
      </div>
      {travellers?.value == null ? null : (
        <p className={styles.sub}>
          {fill(t.day.stop.simulated, { n: countOrGap(travellers.value, money) })}{' '}
          <PlayPill figure={travellers} data={data} />
        </p>
      )}
      <div className={styles.sameTrip}>
        {same.length === 0 ? null : (
          <p>
            {t.day.stop.sameTrip}{' '}
            {same
              .map((item) =>
                fill(t.day.stop.sameTripAt, {
                  time: clockTime(item.time),
                  q: money2(item.price.value),
                }),
              )
              .join(' · ')}
          </p>
        )}
        <p>
          {t.day.stop.noMove} <PlayPill figure={offer.bikePrice} data={data} />
        </p>
      </div>
      {reflection.kind === 'skipped' ? null : (
        <div className={styles.reflection} data-testid="play-r1">
          <b>{t.day.stop.think}</b>
          <R1Text reflection={reflection} f={f} offer={offer} />
        </div>
      )}
      {cont}
    </>
  );
}

function R1Text({
  reflection,
  f,
  offer,
}: {
  reflection: Exclude<ReturnType<typeof r1>, { kind: 'skipped' }>;
  f: string;
  offer: MenuOffer;
}) {
  const { t, money, core } = usePlay();
  const stepMinutes = core.kind === 'ready' ? core.value.manifest.stepMinutes : 0;
  const data = core.kind === 'ready' ? core.value.manifest.data : 'sample';
  const money2 = (value: number | null) => chfOrGap(value, money, PRICE);
  const other = reflection.other === null ? null : t.day.stop.other[reflection.other];
  const values = {
    t: reflection.minutes ?? '—',
    other: other ?? '—',
    p: money2(reflection.worth),
    q: money2(reflection.price),
    f,
  };
  const known = reflection.minutes !== null && other !== null;
  const worth = reflection.worth !== null;
  let first: string;
  let second: string | null = null;
  if (!known) {
    first = fill(t.day.stop.r1Price, values);
  } else if (reflection.kind === 'flat-loss') {
    first = fill(worth ? t.day.stop.r1FlatLoss : t.day.stop.r1FlatLossNoWorth, values);
    second = fill(t.day.stop.r1Won, values);
  } else {
    first = fill(worth ? t.day.stop.r1Default : t.day.stop.r1DefaultNoWorth, values);
  }
  return (
    <>
      <p>
        {first} {worth ? <SourceTag kind="report" text={t.source.reckoning} /> : null}
      </p>
      {second === null ? null : (
        <p>
          {second} <PlayPill figure={offer.bikePrice} data={data} />
        </p>
      )}
      {reflection.lo === null || reflection.hi === null ? null : (
        <p>
          {fill(hourSentence(stepMinutes, t.day.stop.r1Range), {
            lo: money2(reflection.lo),
            hi: money2(reflection.hi),
          })}{' '}
          <SourceTag kind="code" text={t.source.code} />
        </p>
      )}
    </>
  );
}

function QuietStop({ context }: { context: StopContext }) {
  const { t, money, progress } = usePlay();
  const { core, stop, dayId, yours, pairs } = context;
  const { manifest } = core;
  const data = manifest.data;
  const traveller = travellerStop(manifest);
  const then = traveller === null ? null : clockTime(traveller.time);
  const menu = travellerMenu(core, pairs, dayId, yours);
  const picked = menu === null ? null : pickedOffer(menu, progress.pick0800);
  const quietDemand = demandAt(core, yours, stop.time);
  const travellerDemand = traveller === null ? null : demandAt(core, yours, traveller.time);
  const result = r3(
    pairs,
    dayId,
    picked?.tripKey ?? null,
    stop.time,
    traveller?.time ?? '',
    stop.inputs[dayId],
    quietDemand,
    travellerDemand,
  );
  const money2 = (value: number | null) => chfOrGap(value, money, PRICE);
  const kFigure = stop.inputs[dayId]?.stationsShortAtTraveller;
  const lines: string[] = [];
  if (result.price?.kind === 'same') {
    lines.push(
      fill(
        result.fewer ? hourSentence(manifest.stepMinutes, t.day.stop.r3Same) : t.day.stop.r3SameAs,
        { q: money2(result.price.price), time: then ?? '—' },
      ),
      t.day.stop.r3SameWhy,
    );
  } else if (result.price?.kind === 'different') {
    lines.push(
      fill(t.day.stop.r3Different, {
        now: money2(result.price.now),
        then: money2(result.price.then),
        time: then ?? '—',
      }),
    );
    if (result.k !== null) {
      lines.push(fill(t.day.stop.r3Short, { time: then ?? '—', k: countOrGap(result.k, money) }));
    }
  } else if (result.k !== null) {
    lines.push(fill(t.day.stop.r3ShortOnly, { time: then ?? '—', k: countOrGap(result.k, money) }));
  }

  return (
    <>
      {quietDemand === null ? null : (
        <p className={styles.sub}>
          {fill(t.day.stop.quietDemand, {
            d: countOrGap(quietDemand, money),
            d0: countOrGap(travellerDemand, money),
            time: then ?? '—',
          })}
        </p>
      )}
      {picked === null || result.price === null ? null : (
        <div className={styles.quietTrip}>
          <h3>{fill(t.day.stop.quietTrip, { time: then ?? '—', now: clockTime(stop.time) })}</h3>
          <p>
            {fill(t.day.stop.quietPrice, {
              trip: tripName(picked.legs, t.day.stop.legs),
              q: money2(result.price.kind === 'same' ? result.price.price : result.price.now),
              f: chfOrGap(manifest.flatPrice.value, money),
              time: then ?? '—',
              then: money2(picked.bikePrice.value),
            })}
          </p>
          <PlayPill figure={picked.bikePrice} data={data} />
        </div>
      )}
      {lines.length === 0 ? null : (
        <div className={styles.reflection} data-testid="play-r3">
          <b>{t.day.stop.think}</b>
          {lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {result.price === null && kFigure !== undefined ? (
            <PlayPill figure={kFigure} data={data} />
          ) : null}{' '}
          <SourceTag kind="code" text={t.source.code} />
        </div>
      )}
    </>
  );
}

function EveningStop({ context }: { context: StopContext }) {
  const { t, money, progress } = usePlay();
  const { core, stop, dayId, yours } = context;
  const data = core.manifest.data;
  const time = clockTime(stop.time);
  const result = r4(stop, dayId, yours.flatDayId);
  const demand = demandAt(core, yours, stop.time);
  const reward = progress.decisions[REWARD_DECISION] === REWARD_OPTION;
  const figure = stop.inputs[dayId]?.stationsShortStart;
  const sentence =
    result.kind === 'missing'
      ? missingStepText(stop.time, t.state)
      : `${fill(result.kind === 'full' ? t.day.stop.r4 : t.day.stop.r4NoFlat, {
          time,
          k: countOrGap(result.k, money),
          k0: result.kind === 'full' ? countOrGap(result.k0, money) : '—',
        })}${reward ? ` ${t.day.stop.r4Reward}` : ''}`;
  return (
    <>
      {demand === null ? null : (
        <p className={styles.sub}>
          {fill(t.day.stop.eveningDemand, { d: countOrGap(demand, money) })}
        </p>
      )}
      <div className={styles.reflection}>
        <b>{t.day.stop.think}</b>
        <p data-testid="play-r4">{sentence}</p>
        {result.kind === 'missing' || figure === undefined ? null : (
          <PlayPill figure={figure} data={data} />
        )}
      </div>
      {result.ringed.length === 0 ? null : (
        <p className={styles.sub}>
          {fill(t.day.stop.ringed, { n: countOrGap(result.ringed.length, money) })}
        </p>
      )}
    </>
  );
}
