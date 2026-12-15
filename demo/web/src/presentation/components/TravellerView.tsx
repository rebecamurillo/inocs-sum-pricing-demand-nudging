import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { circleBounds, type GeoBounds, type GeoPoint } from '../../domain/map';
import { travellerRoute, type LabRoute } from '../../domain/route';
import {
  CHEAPEST,
  CHOOSE_A_TRIP,
  OPTION_CARDS,
  ROW_TITLES,
  SWAP_LABEL,
  TRAVELLER_BRIEF,
  TRIP_SENTENCE,
  cardPrices,
  fieldForClick,
  instanceSentence,
  leaveAtRows,
  leaveAtSentence,
  nextPrevious,
  noHubMessage,
  placeLine,
  pointFieldText,
  priceText,
  slotScope,
  struckPrice,
  tripPriceSentence,
  type PlaceLine,
  type PointField,
  type QuotedMode,
  type ShownQuote,
  type VersionChoice,
} from '../../domain/traveller';
import {
  NO_CAR_ROUTE,
  OPTIONS_SHOWN,
  noBikeOption,
  noPriceMessages,
  otherBikeOptions,
  quoteHeading,
  travellerNotes,
} from '../../domain/trip-options';
import {
  ROUTE_STYLES,
  defaultCard,
  routeBounds,
  routeLegendKinds,
  straightLegsSentence,
} from '../../domain/trip-route';
import { OptionCard } from './OptionCard';
import { useInstanceGeometry, useInstanceView } from '../hooks/useCityInstances';
import { usePricingSlots } from '../hooks/usePricingVersions';
import {
  pointsKey,
  usePlaceNames,
  useRouteOptions,
  useTripDayQuote,
  useTripQuote,
} from '../hooks/useTrips';
import {
  useMapClick,
  useMapFit,
  useMapLayers,
  useMapLegend,
  useMapPins,
  type LegendEntry,
  type MapPin,
} from '../map/MapContext';
import { l5Layers } from '../map/l5-layers';
import styles from './TravellerView.module.css';

interface TravellerViewProps {
  /** Every finished version, in the menu's order: row 1's list. */
  readonly choices: readonly VersionChoice[];
  /** The version chosen: the one the route names. */
  readonly choice: VersionChoice;
  /** The route's `?period=`: the row it names is selected when that slot is priced; none without. */
  readonly period: string | null;
  readonly onNavigate: (route: LabRoute) => void;
}

const ROUTE_FIT_PADDING = 40;

interface Typing {
  readonly field: PointField;
  readonly text: string;
}

/**
 * L-5 / S-6, the traveller view: the pricing version first, then two points, then the time to
 * leave at, with the trip's price at every slot of the version, and the price of each way to
 * travel at the slot chosen. The route holds the version and the slot; the points stay in the
 * view while the version is switched, and are quoted again with the new version.
 */
export function TravellerView({ choices, choice, period, onNavigate }: TravellerViewProps) {
  const [a, setA] = useState<GeoPoint | null>(null);
  const [b, setB] = useState<GeoPoint | null>(null);
  const [focused, setFocused] = useState<PointField | null>(null);
  const [typing, setTyping] = useState<Typing | null>(null);
  const [active, setActive] = useState(-1);

  // The slots `GET …/slots` reads as priced: a row is chosen among them only.
  const versionSlots = usePricingSlots(choice.id, false).data;
  const pricedSlots = useMemo(
    () =>
      versionSlots == null
        ? null
        : new Set(versionSlots.slots.filter((item) => item.priced).map((item) => item.slot)),
    [versionSlots],
  );

  const view = useInstanceView(choice.instanceVersionId).data;
  const geometry = useInstanceGeometry(choice.instanceVersionId).data;
  const counts = view?.version.counts ?? null;
  const parameters = view?.version.parameters ?? null;
  const centreLat = parameters?.centerLat;
  const centreLon = parameters?.centerLon;
  const radiusM = parameters?.radiusM;
  const circle = useMemo(
    () =>
      centreLat === undefined || centreLon === undefined || radiusM === undefined
        ? null
        : { centre: { lat: centreLat, lon: centreLon }, radiusM },
    [centreLat, centreLon, radiusM],
  );

  const setPoint = (field: PointField, point: GeoPoint) => {
    if (field === 'a') setA(point);
    else setB(point);
    setTyping((now) => (now?.field === field ? null : now));
    setActive(-1);
  };
  const inputs = useRef<Partial<Record<PointField, HTMLInputElement | null>>>({});
  useMapClick((point) => {
    setPoint(fieldForClick(focused, a), point);
    // The field kept while the map took the focus has been used: the next click follows the rule.
    const holder = document.activeElement;
    if (holder !== inputs.current.a && holder !== inputs.current.b) setFocused(null);
  });

  // Row 3: the trip's price at every slot, one read per version and points.
  const day = useTripDayQuote(choice.id, a, b).data ?? null;
  const rows = useMemo(
    () => leaveAtRows(choice.slots, pricedSlots, day, choice.origin),
    [choice.slots, pricedSlots, day, choice.origin],
  );
  const tripChosen = day?.status === 'hub_pair';
  // The row of `?period=` when it is a priced slot of the version; no row without it (F-65).
  const selected = rows.find((row) => row.slot === period && row.choosable)?.slot ?? null;
  // A long day scrolls inside the list: the selected row is kept in its view, when it is chosen,
  // when the prices arrive and when the list's size changes (Aa), without scrolling the column.
  const leaveAtList = useRef<HTMLUListElement | null>(null);
  const selectedRow = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    const list = leaveAtList.current;
    if (list === null) return;
    const keep = () => {
      const row = selectedRow.current;
      if (row === null) return;
      const top = row.offsetTop;
      const bottom = top + row.offsetHeight;
      if (top < list.scrollTop) list.scrollTop = top;
      else if (bottom > list.scrollTop + list.clientHeight) {
        list.scrollTop = bottom - list.clientHeight;
      }
    };
    keep();
    // `ResizeObserver` is missing where no layout runs (jsdom).
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(keep);
    observer.observe(list);
    return () => {
      observer.disconnect();
    };
  }, [selected, rows]);

  // The quote of the points at the chosen slot; the previous answer stays until the next one is
  // read.
  const query = useTripQuote(choice.id, selected, a, b);
  const points = pointsKey(a, b);
  const answer = query.data;
  const placeholder = query.isPlaceholderData;
  const shown = useMemo<ShownQuote | null>(
    () =>
      answer === undefined || answer === null || placeholder
        ? null
        : {
            pricingVersionId: choice.id,
            instanceVersionId: choice.instanceVersionId,
            points,
            slot: selected,
            quote: answer,
          },
    [answer, placeholder, choice.id, choice.instanceVersionId, points, selected],
  );
  const [track, setTrack] = useState<{
    shown: ShownQuote | null;
    previous: ShownQuote | null;
  }>({ shown: null, previous: null });
  if (shown !== null && track.shown !== shown) {
    setTrack({ shown, previous: nextPrevious(track.shown, track.previous, shown) });
  }
  // The slot the shown quote was read for. An answer for another slot than the one asked (the
  // API's fallback to the first slot with a result) is never shown as the chosen slot's.
  const shownSlot = track.shown?.slot ?? null;
  const answeredOther =
    track.shown?.quote.slot !== undefined && track.shown.quote.slot !== shownSlot;
  const quote =
    selected === null || answeredOther || (shownSlot !== selected && !placeholder)
      ? null
      : (track.shown?.quote ?? null);
  const previous = track.previous;
  const struck = (mode: QuotedMode): string | undefined => {
    if (previous === null || track.shown === null) return undefined;
    const before = cardPrices(previous.quote).get(mode);
    if (before === undefined) return undefined;
    // A slot change of the same version names the slot; a version switch strikes the price.
    return previous.pricingVersionId === track.shown.pricingVersionId && previous.slot !== null
      ? struckPrice(previous.slot, before)
      : priceText(before);
  };
  const showsOptions = quote !== null && OPTIONS_SHOWN.includes(quote.status);
  // The route options exist for a slot whose pair has routes: never asked for a pair with no
  // route or removed by the check. They follow the shown quote, so hiding its cards a moment
  // (while the next version's slots are read) asks nothing again.
  const shownStatus = track.shown?.quote.status;
  const routed = shownStatus === 'priced' || shownStatus === 'no_bike_option';
  const routedQuote = routed ? (track.shown?.quote ?? null) : null;
  const priced = quote !== null && (quote.status === 'priced' || quote.status === 'no_bike_option');

  // The selected card: the default one whenever a new quote shows, then the visitor's choice.
  const [picked, setPicked] = useState<{ for: ShownQuote | null; mode: QuotedMode } | null>(null);
  const selectedMode: QuotedMode | null =
    picked !== null && picked.for === track.shown
      ? picked.mode
      : quote === null
        ? null
        : defaultCard(quote);
  const selectedOption =
    quote === null
      ? undefined
      : quote.options.find((item) => item.mode === selectedMode && item.mostTaken);
  // The shown quote's own pricing version and slot: while the quote of a switched version or
  // slot loads, the previous quote's route is never asked with the new choice.
  const routes = useRouteOptions(
    track.shown?.pricingVersionId ?? choice.id,
    shownSlot,
    routedQuote?.originHub?.hubId ?? null,
    routedQuote?.destinationHub?.hubId ?? null,
  ).data;
  const routeLegs = useMemo(
    () =>
      priced && selectedOption !== undefined
        ? (routes?.items.find((item) => item.arcId === selectedOption.arcId)?.legs ?? null)
        : null,
    [priced, selectedOption, routes],
  );
  const busShapes = routes?.busShapes ?? true;

  const fromHub = day?.fromPoint?.hubId ?? null;
  const toHub = day?.toPoint?.hubId ?? null;
  const declaration = useMemo(
    () =>
      geometry === undefined || circle === null
        ? null
        : l5Layers({
            centre: circle.centre,
            radiusM: circle.radiusM,
            stations: geometry.stations,
            hubs: geometry.hubs,
            matchedHubIds: [fromHub, toHub].filter((id): id is string => id !== null),
            route: routeLegs === null ? null : { legs: routeLegs },
          }),
    [geometry, circle, fromHub, toHub, routeLegs],
  );
  const bounds = useMemo<GeoBounds | null>(() => {
    if (routeLegs !== null) {
      const pins = [a, b].filter((point): point is GeoPoint => point !== null);
      const around = routeBounds(routeLegs, pins);
      if (around !== null) return around;
    }
    return circle === null ? null : circleBounds(circle.centre, circle.radiusM);
  }, [routeLegs, a, b, circle]);
  useMapLayers(declaration);
  useMapFit(bounds, routeLegs === null ? undefined : ROUTE_FIT_PADDING);
  const pins = useMemo<MapPin[]>(
    () => [
      ...(a === null ? [] : [{ point: a, label: 'Point A', text: 'A', colour: '#2e2d29' }]),
      ...(b === null ? [] : [{ point: b, label: 'Point B', text: 'B', colour: '#004494' }]),
    ],
    [a, b],
  );
  useMapPins(pins);
  const legend = useMemo<LegendEntry[]>(
    () =>
      routeLegs === null
        ? []
        : routeLegendKinds(routeLegs).map((kind) => ({
            label: ROUTE_STYLES[kind].label,
            colour: ROUTE_STYLES[kind].colour,
            dash: ROUTE_STYLES[kind].dash,
          })),
    [routeLegs],
  );
  useMapLegend(legend, routeLegs === null ? null : straightLegsSentence(busShapes));

  const names = usePlaceNames(choice.instanceVersionId, typing?.text ?? '');
  const lines: readonly PlaceLine[] =
    typing !== null && typing.text.trim().length >= 2 ? (names.data ?? []) : [];

  const fieldText = (field: PointField): string => {
    if (typing?.field === field) return typing.text;
    return pointFieldText(field === 'a' ? (day?.fromPoint ?? null) : (day?.toPoint ?? null));
  };
  // The points' messages come from the day row: they hold at every slot.
  const messages = [
    noHubMessage(day?.fromPoint ?? null),
    noHubMessage(day?.toPoint ?? null),
    ...(day === null || day.status === 'hub_pair'
      ? []
      : noPriceMessages(
          { ...day, status: day.status, noCarOption: null, options: [] },
          choice.instanceVersionName,
          parameters?.radiusM ?? null,
        )),
  ].filter((message): message is string => message !== null);

  const choose = (field: PointField, line: PlaceLine) => {
    setPoint(field, { lat: line.lat, lon: line.lon });
  };
  const onFieldKeyDown = (field: PointField) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (typing?.field !== field || lines.length === 0) return;
    if (event.key === 'ArrowDown') setActive((now) => (now + 1) % lines.length);
    else if (event.key === 'ArrowUp') setActive((now) => (now <= 0 ? lines.length - 1 : now - 1));
    else if (event.key === 'Enter' && active >= 0) {
      const line = lines[active];
      if (line !== undefined) choose(field, line);
    } else return;
    event.preventDefault();
  };
  const swap = () => {
    setA(b);
    setB(a);
    setTyping(null);
  };

  const switchTo = (id: string) => {
    const next = choices.find((item) => item.id === id);
    if (next === undefined || next.id === choice.id) return;
    // The chosen slot stays when the new version has it; the view selects it when it is priced.
    const keep =
      selected !== null && next.slots.some((item) => item.slot === selected) ? selected : null;
    onNavigate(
      travellerRoute({ instanceId: next.instanceId, version: next.number }, next.letter, keep),
    );
  };

  const scope = (slot: string): string => {
    const at = choice.slots.findIndex((item) => item.slot === slot);
    const found = choice.slots[at];
    return slotScope(
      choice.date,
      slot,
      choice.letter,
      choice.slots[at + 1]?.slot ?? null,
      found?.isLast ?? false,
      choice.origin,
    );
  };

  const listId = useId();
  const fieldInput = (field: PointField) => {
    const open = typing?.field === field && lines.length > 0;
    return (
      <div className={styles.field}>
        <span className={styles.tag} aria-hidden="true">
          {field.toUpperCase()}
        </span>
        <input
          className={styles.input}
          type="text"
          role="combobox"
          aria-label={`Point ${field.toUpperCase()}`}
          aria-expanded={open}
          aria-controls={`${listId}-${field}`}
          aria-autocomplete="list"
          aria-activedescendant={
            open && active >= 0 ? `${listId}-${field}-${String(active)}` : undefined
          }
          autoComplete="off"
          value={fieldText(field)}
          onFocus={() => {
            setFocused(field);
          }}
          ref={(element) => {
            inputs.current[field] = element;
          }}
          onBlur={(event) => {
            // A press on the map moves the focus to its canvas before the click arrives: the
            // field stays the one the click sets.
            if (event.relatedTarget instanceof HTMLCanvasElement) return;
            setFocused((now) => (now === field ? null : now));
          }}
          onChange={(event) => {
            setTyping({ field, text: event.target.value });
            setActive(-1);
          }}
          onKeyDown={onFieldKeyDown(field)}
        />
        {open && (
          <ul
            className={styles.list}
            role="listbox"
            id={`${listId}-${field}`}
            aria-label={`Names for point ${field.toUpperCase()}`}
          >
            {lines.map((line, at) => (
              // The keys belong to the combobox input (↑ / ↓ / Enter); a click is the pointer's way.
              // eslint-disable-next-line jsx-a11y/click-events-have-key-events
              <li
                key={`${line.name}-${line.kind}-${line.hubId}`}
                id={`${listId}-${field}-${String(at)}`}
                role="option"
                aria-selected={at === active}
                className={styles.option}
                onMouseDown={(event) => {
                  // Before the input loses focus, so the click still reaches the line.
                  event.preventDefault();
                }}
                onClick={() => {
                  choose(field, line);
                }}
              >
                {placeLine(line)}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  };

  return (
    <div className={styles.view}>
      <p className={styles.brief}>{TRAVELLER_BRIEF.title}</p>
      <p className={styles.sentence}>{TRAVELLER_BRIEF.sentence}</p>

      <section className={styles.row} aria-labelledby={`${listId}-t1`}>
        <span className={styles.number} aria-hidden="true">
          1
        </span>
        <div className={styles.rowBody}>
          <h2 id={`${listId}-t1`} className={styles.rowTitle}>
            {ROW_TITLES.version}
          </h2>
          <select
            className={styles.select}
            aria-label={ROW_TITLES.version}
            value={choice.id}
            onChange={(event) => {
              switchTo(event.target.value);
            }}
          >
            {choices.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
          {counts !== null && (
            <p className={styles.hint}>{instanceSentence(counts.hubs, counts.bikeStations)}</p>
          )}
        </div>
      </section>

      <section className={styles.row} aria-labelledby={`${listId}-t2`}>
        <span className={styles.number} aria-hidden="true">
          2
        </span>
        <div className={styles.rowBody}>
          <h2 id={`${listId}-t2`} className={styles.rowTitle}>
            {ROW_TITLES.trip}
          </h2>
          <div className={styles.fields}>
            {fieldInput('a')}
            <button type="button" className={styles.swap} aria-label={SWAP_LABEL} onClick={swap}>
              ⇅
            </button>
            {fieldInput('b')}
          </div>
          <p className={styles.hint}>{TRIP_SENTENCE}</p>
          {messages.length > 0 && (
            <div className={styles.message} role="status">
              {messages.map((message) => (
                <p key={message}>{message}</p>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className={styles.row} aria-labelledby={`${listId}-t3`}>
        <span className={styles.number} aria-hidden="true">
          3
        </span>
        <div className={styles.rowBody}>
          <h2 id={`${listId}-t3`} className={styles.rowTitle}>
            {ROW_TITLES.slot}
          </h2>
          <p className={styles.hint}>{leaveAtSentence(choice)}</p>
          <ul className={styles.leaveAt} aria-label={ROW_TITLES.slot} ref={leaveAtList}>
            {rows.map((row) => (
              <li key={row.slot}>
                <button
                  type="button"
                  className={styles.leaveRow}
                  aria-pressed={row.slot === selected}
                  disabled={!row.choosable}
                  ref={row.slot === selected ? selectedRow : undefined}
                  onClick={() => {
                    onNavigate(
                      travellerRoute(
                        { instanceId: choice.instanceId, version: choice.number },
                        choice.letter,
                        row.slot,
                      ),
                    );
                  }}
                >
                  <span className={styles.leaveTime}>
                    <b>{row.time}</b>
                    {row.lastNote !== null && <small>{row.lastNote}</small>}
                  </span>
                  {row.note !== null ? (
                    <span className={styles.leaveNote}>{row.note}</span>
                  ) : (
                    <span className={styles.leaveBar} aria-hidden="true">
                      {row.barShare !== null && (
                        <i style={{ width: `${String(Math.round(row.barShare * 100))}%` }} />
                      )}
                    </span>
                  )}
                  <span className={styles.leavePrice}>{row.priceText}</span>
                  <span>{row.cheapest && <span className={styles.cheapest}>{CHEAPEST}</span>}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className={styles.hint}>
            {tripChosen ? tripPriceSentence(choice.fare) : CHOOSE_A_TRIP}
          </p>
        </div>
      </section>

      {showsOptions && shownSlot !== null && (
        <section aria-label="Options and prices" className={styles.options}>
          <div className={styles.optionsHead}>
            <h3 className={styles.heading}>{quoteHeading(quote, shownSlot, choice.origin)}</h3>
            <p className={styles.scope}>{scope(shownSlot)}</p>
          </div>
          <ul className={styles.cards}>
            {OPTION_CARDS.flatMap((card) => {
              const option = quote.options.find(
                (item) => item.mode === card.mode && item.mostTaken,
              );
              if (option === undefined) {
                const missing =
                  card.mode === 'pt_bike' && quote.status !== 'priced'
                    ? noBikeOption(choice.letter, shownSlot)
                    : card.mode === 'car' && quote.noCarOption === true
                      ? NO_CAR_ROUTE
                      : null;
                return missing === null
                  ? []
                  : [
                      <li
                        key={card.mode}
                        className={styles.card}
                        data-mode={card.mode}
                        data-testid={`card-${card.mode}`}
                      >
                        <p className={styles.missing}>{missing}</p>
                      </li>,
                    ];
              }
              return [
                <OptionCard
                  // A new trip is a new card: the other bike options list closes; a version
                  // switch on the same trip keeps it.
                  key={`${card.mode}:${track.shown?.points ?? ''}`}
                  card={card}
                  option={option}
                  others={card.mode === 'pt_bike' ? otherBikeOptions(quote) : []}
                  before={struck(card.mode)}
                  selected={card.mode === selectedMode}
                  onSelect={() => {
                    setPicked({ for: track.shown, mode: card.mode });
                  }}
                />,
              ];
            })}
          </ul>
          <div className={styles.notes}>
            {travellerNotes(shownSlot, choice.origin).map((note) => (
              <p key={note}>{note}</p>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
