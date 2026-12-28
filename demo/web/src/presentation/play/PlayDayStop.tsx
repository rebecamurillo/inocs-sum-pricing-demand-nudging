import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type {
  Figure,
  PlayCore,
  PlayDayRecord,
  PlayPairsRecord,
  PlayStopRecord,
} from '../../domain/play-bundle';
import {
  DECLINED_PICK,
  consequence,
  declinedMode,
  integratedFare,
  menuAt,
  modesAt,
  pickedOffer,
  pricesFollowSavings,
  r1,
  r3,
  r4,
  sameTripAt,
  simulatedTravellers,
  splitByMode,
  stopPick,
  travellerStop,
  tripName,
  type Menu,
  type MenuOffer,
  type OtherMode,
} from '../../domain/play-menu';
import { travellerTrips } from '../../domain/play-compare';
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
  // What the traveller took: a bike trip of the menu, or another mode (the bike declined).
  const pick = stopPick(menu, progress.pick0800);
  const [choice, setChoice] = useState<string | null>(pick === null ? null : progress.pick0800);
  const radios = useRef(new Map<string, HTMLButtonElement | null>());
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

  const fare = consequence(
    { bikePrice: manifest.flatPrice },
    modes,
    parkingFee,
    flatPrice,
    integratedFare(manifest.cityFigures),
  );
  // Public transport alone pays its own fare; a bike trip pays the integrated one when set.
  const ptFare = fare.ptOnly?.costChf.value ?? null;
  const bikeFare = fare.fare;

  // Every way to go that can be taken, in menu order: the bike trips, then the modes that
  // decline the bike (GAME-DESIGN § 2 M-3) when the bundle stores them for this step.
  const keys = [
    ...menu.offers.map((offer) => offer.tripKey),
    ...(fare.ptOnly === null ? [] : [DECLINED_PICK.pt_only]),
    ...(fare.car === null ? [] : [DECLINED_PICK.car]),
  ];
  const select = (at: number) => {
    const key = keys[at];
    if (key === undefined) return;
    setChoice(key);
    radios.current.get(key)?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (pick !== null) return;
    const step =
      event.key === 'ArrowDown' || event.key === 'ArrowRight'
        ? 1
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const now = choice === null ? -1 : keys.indexOf(choice);
    const count = keys.length;
    select(((now === -1 ? (step === 1 ? -1 : 0) : now) + step + count) % count);
  };
  // One tab stop for the group: the chosen way, else the first.
  const tabStop = (key: string) =>
    choice === key || (choice === null && keys[0] === key) ? 0 : -1;

  const otherRow = (mode: OtherMode, stored: boolean, body: ReactNode) => {
    const key = DECLINED_PICK[mode];
    return (
      <button
        ref={(element) => {
          radios.current.set(key, element);
        }}
        type="button"
        role="radio"
        className={styles.menuOption}
        aria-checked={choice === key}
        tabIndex={tabStop(key)}
        disabled={pick !== null || !stored}
        data-testid="play-menu-other"
        data-mode={mode}
        onClick={() => {
          setChoice(key);
        }}
      >
        {body}
      </button>
    );
  };

  const chosenMode = declinedMode(choice);

  const row = (offer: MenuOffer) => {
    const checked = choice === offer.tripKey;
    const price = offer.bikePrice.value;
    return (
      <button
        key={offer.tripKey}
        ref={(element) => {
          radios.current.set(offer.tripKey, element);
        }}
        type="button"
        role="radio"
        className={styles.menuOption}
        aria-checked={checked}
        tabIndex={tabStop(offer.tripKey)}
        disabled={pick !== null}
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
              fare: money2(bikeFare),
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
        {otherRow(
          'pt_only',
          fare.ptOnly !== null,
          <>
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
          </>,
        )}
        {otherRow(
          'car',
          fare.car !== null,
          <>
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
          </>,
        )}
      </div>
      {pick === null ? (
        <p>
          <button
            type="button"
            className={styles.button}
            aria-disabled={choice === null}
            data-testid="play-take"
            onClick={() => {
              if (choice !== null) setPick(choice);
            }}
          >
            {chosenMode === null ? t.day.stop.take : t.day.stop.takeOther[chosenMode]}
          </button>{' '}
          {choice === null ? <span className={styles.sub}>{t.day.stop.pickFirst}</span> : null}
        </p>
      ) : pick.kind === 'bike' ? (
        <Picked context={context} menu={menu} offer={pick.offer} cont={cont} />
      ) : (
        <Declined context={context} offers={menu.offers} mode={pick.mode} cont={cont} />
      )}
    </>
  );
}

/**
 * The consequence of the way just taken: "Take this trip" is gone once pressed, so the box that
 * answers it takes the focus when it appears.
 */
function useFocusOnMount() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.focus();
  }, []);
  return box;
}

/** The traveller declined the bike: what they pay and take, the bike trips left, the split. */
function Declined({
  context,
  offers,
  mode,
  cont,
}: {
  context: StopContext;
  offers: readonly MenuOffer[];
  mode: OtherMode;
  cont: ReactNode;
}) {
  const { t, money } = usePlay();
  const { core, stop, dayId, pairs } = context;
  const { manifest } = core;
  const data = manifest.data;
  const money2 = (value: number | null) => chfOrGap(value, money, PRICE);
  const whole = (value: number | null) => (value === null ? '—' : Math.round(value));
  const parkingFee = Object.hasOwn(manifest.cityFigures.parkingFee, dayId)
    ? manifest.cityFigures.parkingFee[dayId]
    : manifest.cityFigures.parkingFee.flat;
  const modes = modesAt(pairs, stop.time);
  const integrated = integratedFare(manifest.cityFigures);
  const flatPrice = manifest.flatPrice.value;
  const taken = consequence({ bikePrice: manifest.flatPrice }, modes, parkingFee, flatPrice);
  const sentences: string[] = [
    mode === 'pt_only'
      ? fill(t.day.stop.declined.pt_only, {
          pt: money2(taken.ptOnly?.costChf.value ?? null),
          t2: whole(taken.ptOnly?.minutes.value ?? null),
        })
      : fill(t.day.stop.declined.car, {
          c: money2(taken.car?.cost.value ?? null),
          t3: whole(taken.car?.option.minutes.value ?? null),
        }),
    ...offers.map((offer) => {
      const left = consequence(offer, modes, parkingFee, flatPrice, integrated);
      const values = {
        trip: tripName(offer.legs, t.day.stop.legs),
        q: money2(offer.bikePrice.value),
        t: whole(offer.minutes.value),
        total: money2(left.total),
        fare: money2(left.fare),
      };
      return fill(
        left.total === null ? t.day.stop.declinedBikeOnly : t.day.stop.declinedBike,
        values,
      );
    }),
  ];
  const split = splitByMode(pairs, dayId, stop.time);
  const priced = offers[0]?.bikePrice;
  const box = useFocusOnMount();

  return (
    <>
      <div
        ref={box}
        tabIndex={-1}
        className={styles.answer}
        data-testid="play-consequence"
        data-declined={mode}
      >
        <p>{sentences.join(' ')}</p>
        {priced === undefined ? null : <PlayPill figure={priced} data={data} />}{' '}
        {mode === 'car' && taken.car !== null ? (
          <>
            <PlayPill figure={taken.car.cost} data={data} />{' '}
            <SourceTag kind="calc" text={t.source.carCost} />
          </>
        ) : null}
      </div>
      {split === null ? null : (
        <div className={styles.reflection} data-testid="play-r1">
          <b>{t.day.stop.think}</b>
          <p>
            {fill(t.day.stop.r1Declined, {
              n: countOrGap(split.ptBike + split.ptOnly + split.car, money),
              time: clockTime(stop.time),
              b: countOrGap(split.ptBike, money),
              p: countOrGap(split.ptOnly, money),
              c: countOrGap(split.car, money),
            })}{' '}
            <PlayPill figure={split.figure} data={data} />
          </p>
        </div>
      )}
      {cont}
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
  const result = consequence(
    offer,
    modesAt(pairs, stop.time),
    parkingFee,
    flatPrice,
    integratedFare(manifest.cityFigures),
  );
  // The bike trip's ticket (the integrated fare when the bundle has one); public transport
  // alone keeps its own fare in its sentence below.
  const fare = result.fare;
  const ptFare = result.ptOnly?.costChf.value ?? null;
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
  if (ptFare !== null && ptMinutes !== null) {
    sentences.push(
      fill(t.day.stop.consequencePt, { pt: money2(ptFare), t2: Math.round(ptMinutes) }),
    );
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
  const box = useFocusOnMount();
  const split = splitByMode(pairs, dayId, stop.time);
  // "Each follows what its trip saves" is said only when this pair's stored prices show it.
  const follows = pricesFollowSavings(travellerTrips(pairs, dayId, stop.time) ?? []);

  return (
    <>
      <div ref={box} tabIndex={-1} className={styles.answer} data-testid="play-consequence">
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
          <R1Text
            reflection={reflection}
            f={f}
            offer={offer}
            took={
              split === null
                ? null
                : {
                    b: split.ptBike,
                    n: split.ptBike + split.ptOnly + split.car,
                    time: clockTime(stop.time),
                    figure: split.figure,
                  }
            }
            follows={follows}
          />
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
  took,
  follows,
}: {
  reflection: Exclude<ReturnType<typeof r1>, { kind: 'skipped' }>;
  f: string;
  offer: MenuOffer;
  /** Of the pair's simulated travellers at the stop, those who took a bike trip. */
  took: { b: number; n: number; time: string; figure: Figure } | null;
  /** The pair's stored prices rise with what each trip saves its traveller. */
  follows: boolean;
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
  // Minutes are stated only when the trip saves some: never "saves 0 minutes".
  const saves = reflection.minutes !== null && other !== null;
  const worth = reflection.worth !== null;
  let first: string;
  let second: string | null = null;
  let reckoned = worth;
  if (reflection.kind === 'flat-loss' && other !== null) {
    first = saves
      ? fill(worth ? t.day.stop.r1FlatLoss : t.day.stop.r1FlatLossNoWorth, values)
      : fill(t.day.stop.r1FlatLossOther, values);
    // What the price did is the simulation's count, not a trip "won" (review finding G3).
    second =
      took === null
        ? fill(t.day.stop.r1Priced, values)
        : fill(t.day.stop.r1Took, {
            ...values,
            b: countOrGap(took.b, money),
            n: countOrGap(took.n, money),
            time: took.time,
          });
    reckoned = worth && saves;
  } else if (saves) {
    first = fill(worth ? t.day.stop.r1Default : t.day.stop.r1DefaultNoWorth, values);
  } else {
    first = fill(worth ? t.day.stop.r1Worth : t.day.stop.r1Price, values);
  }
  return (
    <>
      <p>
        {first} {reckoned ? <SourceTag kind="report" text={t.source.reckoning} /> : null}
      </p>
      {second === null ? null : (
        <p>
          {second} <PlayPill figure={offer.bikePrice} data={data} />{' '}
          {took === null ? null : <PlayPill figure={took.figure} data={data} />}
        </p>
      )}
      {reflection.lo === null || reflection.hi === null ? null : (
        <p>
          {fill(
            hourSentence(
              stepMinutes,
              money2(reflection.lo) === money2(reflection.hi)
                ? t.day.stop.r1RangeOne
                : t.day.stop.r1Range,
            ),
            { lo: money2(reflection.lo), hi: money2(reflection.hi) },
          )}{' '}
          {follows ? (
            <>
              {hourSentence(stepMinutes, t.day.stop.r1Follows)}{' '}
              <SourceTag kind="code" text={t.source.code} />
            </>
          ) : (
            <PlayPill figure={offer.bikePrice} data={data} />
          )}
        </p>
      )}
    </>
  );
}

function QuietStop({ context }: { context: StopContext }) {
  const { t, money, byCount, progress } = usePlay();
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
      lines.push(
        fill(byCount(result.k, t.day.stop.r3Short), {
          time: then ?? '—',
          k: countOrGap(result.k, money),
        }),
      );
    }
  } else if (result.k !== null) {
    lines.push(
      fill(byCount(result.k, t.day.stop.r3ShortOnly), {
        time: then ?? '—',
        k: countOrGap(result.k, money),
      }),
    );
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
  const { t, money, byCount, progress } = usePlay();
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
      : `${fill(byCount(result.k, result.kind === 'full' ? t.day.stop.r4 : t.day.stop.r4NoFlat), {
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
          {fill(byCount(result.ringed.length, t.day.stop.ringed), {
            n: countOrGap(result.ringed.length, money),
          })}
        </p>
      )}
    </>
  );
}
