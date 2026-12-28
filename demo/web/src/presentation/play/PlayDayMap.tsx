import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { GeoBounds } from '../../domain/map';
import type {
  Figure,
  PlayCore,
  PlayDayFileRecord,
  PlayHub,
  PlayRoute,
  PlayStopRecord,
} from '../../domain/play-bundle';
import {
  MODES,
  lineFlows,
  linePopover,
  marksFor,
  stationHistory,
  stationPlace,
  stockAt,
  type Mode,
} from '../../domain/play-marks';
import { clockTime } from '../../domain/play-states';
import { chfOrGap, countOrGap, fill, missingStepText } from '../../domain/play-text';
import { basemapStyle } from '../map/basemap-style';
import { useMapFactory } from '../map/MapContext';
import type { MapHandle, ScreenPoint } from '../map/map-factory';
import { GAUGE_GLYPH, MODE_STYLE, dayLayers, flowWidth, sideOffset } from '../map/play-day-layers';
import { playBounds } from '../map/play-layers';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { usePlay } from './usePlay';

const FADE_MS = 300;
const PADDING = 40;
/** How far a directed line's marks and target sit to its right, so A → B and B → A are apart. */
const SIDE_PX = 6;
const MODE_GAP_PX = 4;
const TARGET_PX = 14;

/** The room a hub's name takes under its hub, px: two hubs closer than this are side by side. */
const NAME_WIDTH_PX = 120;
const NAME_HEIGHT_PX = 20;

/** The least share of the map's height the city keeps when room is left free under it. */
const LEAST_CITY_SHARE = 0.4;

/**
 * The bounds to fit so that the city lies above `insetPx` at the foot of a map `heightPx` high:
 * the box is stretched to the south by the share the inset takes of the fitted height, so the
 * city fills the rest. The map is fitted with one padding on every side, so the room is made in
 * the bounds, not in the canvas, which keeps filling its region.
 */
function clearOf(bounds: GeoBounds, heightPx: number, insetPx: number): GeoBounds {
  const room = heightPx - 2 * PADDING;
  if (insetPx <= 0 || room <= 0) return bounds;
  const share = Math.max(LEAST_CITY_SHARE, 1 - insetPx / room);
  const [west, south, east, north] = bounds;
  return [west, north - (north - south) / share, east, north];
}

export type DayView = 'yours' | 'flat';

type Target =
  | { readonly kind: 'station'; readonly id: string }
  | { readonly kind: 'line'; readonly origin: string; readonly destination: string };

function MarkShape({ mode, at }: { mode: Mode; at: ScreenPoint }) {
  const { shape, colour } = MODE_STYLE[mode];
  const transform = `translate(${at.x.toFixed(1)} ${at.y.toFixed(1)})`;
  return (
    <g data-testid="play-mark" data-mode={mode} transform={transform} fill={colour}>
      {shape === 'circle-bar' ? (
        <>
          <circle r="5" />
          <rect x="-3" y="-1" width="6" height="2" fill="#fff" />
        </>
      ) : shape === 'square' ? (
        <rect x="-4.5" y="-4.5" width="9" height="9" />
      ) : (
        <path d="M0 -6 L6 5 L-6 5 Z" />
      )}
    </g>
  );
}

function Glyph({ kind }: { kind: 'triangle' | 'square' }) {
  return (
    <svg
      className={styles.gaugeGlyph}
      width="12"
      height="12"
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      {kind === 'triangle' ? (
        <path d="M2 3 L14 3 L8 14 Z" fill="#fff" stroke="#2e2d29" strokeWidth="2" />
      ) : (
        <rect x="3" y="3" width="10" height="10" fill="#2e2d29" />
      )}
    </svg>
  );
}

/** The station's bikes at the end of each step so far, as one ink step line with gaps. */
function History({ values, capacity }: { values: readonly (number | null)[]; capacity: number }) {
  const width = 200;
  const height = 46;
  const count = Math.max(1, values.length);
  const x = (k: number) => (6 + (k / count) * (width - 12)).toFixed(1);
  const y = (v: number) => (height - 6 - (v / Math.max(1, capacity)) * (height - 12)).toFixed(1);
  let path = '';
  let open = false;
  values.forEach((value, k) => {
    if (value === null) {
      open = false;
      return;
    }
    path += `${open ? 'L' : 'M'}${x(k)} ${y(value)} L${x(k + 1)} ${y(value)} `;
    open = true;
  });
  return (
    <svg
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      width={width}
      height={height}
      aria-hidden="true"
    >
      <line x1="6" x2={width - 6} y1={y(0)} y2={y(0)} stroke="#e0eae3" />
      <line x1="6" x2={width - 6} y1={y(capacity)} y2={y(capacity)} stroke="#e0eae3" />
      <path
        d={path.trim()}
        fill="none"
        stroke="#2e2d29"
        strokeWidth="2"
        data-testid="play-station-history"
      />
    </svg>
  );
}

/**
 * One map of S-5, the visitor's day or its flat day: the city's lines and hubs through the
 * injected factory (grey ground, never interactive) and an overlay placed with
 * `MapHandle.project`: the marks (one per 10 travellers) or, under reduced motion, the flows as
 * line thickness; the station gauges and one target per directed line, each opening its popover.
 * The container names the step on screen (`data-step`) and the view (`data-view`). At a stop
 * (story p3-4) it names the stop (`data-stop`), marks the stop's pair and its hubs, rings the
 * evening stop's stations, and draws the picked trip's route from `geometry.json`.
 */
export function PlayDayMap({
  core,
  view,
  yoursFile,
  flatFile,
  index,
  fraction,
  reduced,
  label,
  caption,
  stop = null,
  dayId = null,
  pickedRoute = null,
  bottomInset = 0,
}: {
  core: PlayCore;
  view: DayView;
  yoursFile: PlayDayFileRecord | null;
  flatFile: PlayDayFileRecord | null;
  index: number | null;
  fraction: number;
  reduced: boolean;
  label: string;
  caption: string;
  /** The stop open now: the map is frozen behind it. */
  stop?: PlayStopRecord | null;
  dayId?: string | null;
  /** The route of the trip picked at the traveller stop. */
  pickedRoute?: PlayRoute | null;
  /** The height, px, kept free along the map's lower edge: the legend lies there. */
  bottomInset?: number;
}) {
  const factory = useMapFactory();
  const { t, money } = usePlay();
  const canvasRef = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const popoverHeading = useId();
  const inset = useRef(bottomInset);
  const refit = useRef<(() => void) | null>(null);
  const [placed, setPlaced] = useState<{ handle: MapHandle; version: number } | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const { manifest, city } = core;
  const dayFile = view === 'yours' ? yoursFile : flatFile;

  useEffect(() => {
    const container = canvasRef.current;
    if (container === null) return undefined;
    const declaration = dayLayers(city);
    const bounds = playBounds(city);
    const handle = factory(container, {
      style: basemapStyle({ pmtilesUrl: null }),
      fadeDuration: reduced ? 0 : FADE_MS,
      interactive: false,
    });
    const fit = () => {
      if (bounds !== null) {
        handle.fitBounds(clearOf(bounds, container.clientHeight, inset.current), {
          animate: false,
          padding: PADDING,
        });
      }
      setPlaced((current) => ({ handle, version: (current?.version ?? 0) + 1 }));
    };
    refit.current = fit;
    const stopListening = handle.onStyleReady(() => {
      for (const [id, source] of Object.entries(declaration.sources)) {
        if (!handle.hasSource(id)) handle.addSource(id, source);
      }
      for (const layer of declaration.layers) {
        if (!handle.hasLayer(layer.id)) handle.addLayer(layer);
      }
      fit();
    });
    // The overlay is re-placed when the container changes size (side by side, a narrow screen).
    const observer = new ResizeObserver(() => {
      handle.resize();
      fit();
    });
    observer.observe(container);
    return () => {
      refit.current = null;
      observer.disconnect();
      stopListening();
      handle.remove();
    };
  }, [factory, city, reduced]);

  // The legend opened, closed or wrapped: the city is fitted again above it.
  useEffect(() => {
    inset.current = bottomInset;
    refit.current?.();
  }, [bottomInset]);

  useEffect(() => {
    if (target === null) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setTarget(null);
      opener.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [target]);

  const project = (point: { lat: number; lon: number }): ScreenPoint | null =>
    placed === null ? null : placed.handle.project(point);
  const hubs = new Map(city.hubs.map((hub) => [hub.id, hub]));
  const step = index === null || dayFile === null ? null : (dayFile.steps[index] ?? null);
  const time = index === null ? null : (manifest.steps[index] ?? null);
  const stock = stockAt(dayFile ?? { steps: [] }, city, dayFile === null ? null : index);
  const f = chfOrGap(manifest.flatPrice.value, money);
  // A station is named by the hub nearest to it: its id is the bundle's, not a visitor's word.
  const stationLabel = (id: string, bikes: number | null, capacity: number | null) => {
    const place = stationPlace(city, id);
    const values = { b: countOrGap(bikes, money), c: countOrGap(capacity, money) };
    if (place === null) return fill(t.day.station, values);
    return fill(place.of > 1 ? t.day.stationNearN : t.day.stationNear, {
      ...values,
      hub: place.hub,
      n: place.n,
    });
  };
  const pair = stop?.pair ?? null;
  const ringed = new Set(
    stop?.kind === 'evening' && dayId !== null && Object.hasOwn(stop.stations, dayId)
      ? (stop.stations[dayId] ?? []).map((station) => station.id)
      : [],
  );
  const highlighted = (origin: string, destination: string) =>
    pair !== null && pair.originHub === origin && pair.destinationHub === destination;
  const pickedPoints =
    pickedRoute === null ? null : pickedRoute.polyline.map(([lat, lon]) => project({ lat, lon }));
  const pickedPath =
    pickedPoints === null || pickedPoints.some((point) => point === null)
      ? null
      : pickedPoints
          .flatMap((point) =>
            point === null ? [] : [`${point.x.toFixed(1)},${point.y.toFixed(1)}`],
          )
          .join(' ');

  const along = (origin: PlayHub, destination: PlayHub, mode: Mode | null) => {
    const a = project(origin);
    const b = project(destination);
    if (a === null || b === null) return null;
    const px = SIDE_PX + (mode === null ? 0 : MODES.indexOf(mode) * MODE_GAP_PX);
    return { a, b, offset: sideOffset(a, b, px) };
  };

  const marks = reduced
    ? []
    : marksFor(step, city.hubs, fraction).flatMap((mark, at) => {
        const origin = hubs.get(mark.origin);
        const destination = hubs.get(mark.destination);
        const point = project(mark);
        if (origin === undefined || destination === undefined || point === null) return [];
        const way = along(origin, destination, mark.mode);
        const offset = way?.offset ?? { x: 0, y: 0 };
        return [
          <MarkShape
            key={`${mark.origin}-${mark.destination}-${mark.mode}-${String(at)}`}
            mode={mark.mode}
            at={{ x: point.x + offset.x, y: point.y + offset.y }}
          />,
        ];
      });

  const flows = reduced
    ? lineFlows(step).flatMap((flow) => {
        const origin = hubs.get(flow.origin);
        const destination = hubs.get(flow.destination);
        const width = flowWidth(flow.marks);
        if (origin === undefined || destination === undefined || width === 0) return [];
        const way = along(origin, destination, flow.mode);
        if (way === null) return [];
        return [
          <line
            key={`${flow.origin}-${flow.destination}-${flow.mode}`}
            data-testid="play-flow"
            data-mode={flow.mode}
            data-width={width}
            x1={way.a.x + way.offset.x}
            y1={way.a.y + way.offset.y}
            x2={way.b.x + way.offset.x}
            y2={way.b.y + way.offset.y}
            stroke={MODE_STYLE[flow.mode].colour}
            strokeWidth={width}
            strokeLinecap="round"
          />,
        ];
      })
    : [];

  const open = (next: Target, element: HTMLElement) => {
    opener.current = element;
    setTarget(next);
  };

  let anchor: ScreenPoint | null = null;
  let popover: ReactNode = null;
  if (target?.kind === 'station') {
    const station = city.stations.find((item) => item.id === target.id);
    const now = stock.stations.find((item) => item.id === target.id);
    if (station !== undefined && now !== undefined) {
      anchor = project(station);
      const capacity = now.capacity ?? 0;
      const figure: Figure =
        step?.stationsEnd.find((item) => item.id === station.id)?.bikes ?? station.seededStock;
      popover = (
        <>
          <h3 id={popoverHeading}>
            {stationLabel(station.id, now.bikes, now.capacity)}
            {now.state === 'empty'
              ? ` · ${t.day.stationEmpty}`
              : now.state === 'full'
                ? ` · ${t.day.stationFull}`
                : ''}
          </h3>
          <History
            values={dayFile === null ? [] : stationHistory(dayFile, station.id, index)}
            capacity={capacity}
          />
          <p className={styles.popoverNote}>
            {fill(t.day.stationHistory, { c: countOrGap(now.capacity, money) })}
          </p>
          <PlayPill figure={figure} data={manifest.data} />
        </>
      );
    }
  } else if (target?.kind === 'line') {
    const origin = hubs.get(target.origin);
    const destination = hubs.get(target.destination);
    if (origin !== undefined && destination !== undefined) {
      const way = along(origin, destination, null);
      anchor = way === null ? null : { x: (way.a.x + way.b.x) / 2, y: (way.a.y + way.b.y) / 2 };
      const facts = linePopover(
        yoursFile ?? { steps: [] },
        flatFile ?? { steps: [] },
        target.origin,
        target.destination,
        index,
      );
      const modeLabel: Record<Mode, string> = {
        ptBike: t.day.modePtBike,
        ptOnly: t.day.modePtOnly,
        car: t.day.modeCar,
      };
      const simulated =
        (index === null ? null : (yoursFile?.steps[index] ?? null))?.pairs.find(
          (item) => item.originHub === target.origin && item.destinationHub === target.destination,
        )?.travellers.ptBike ?? null;
      popover = (
        <>
          <h3 id={popoverHeading}>
            {fill(t.day.lineTitle, {
              origin: origin.name,
              destination: destination.name,
              time: time === null ? '—' : clockTime(time),
            })}
          </h3>
          {facts.missing && time !== null ? <p>{missingStepText(time, t.state)}</p> : null}
          <table className={styles.popoverTable}>
            <thead>
              <tr>
                <th scope="col">{t.day.travellers}</th>
                <th scope="col">{t.day.yours}</th>
                <th scope="col">{fill(t.day.flat, { f })}</th>
              </tr>
            </thead>
            <tbody>
              {MODES.map((mode) => (
                <tr key={mode} data-mode={mode}>
                  <th scope="row">{modeLabel[mode]}</th>
                  <td>
                    <b>{countOrGap(facts.yours?.[mode] ?? null, money)}</b>
                  </td>
                  <td>{countOrGap(facts.flat?.[mode] ?? null, money)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {simulated === null ? null : <PlayPill figure={simulated} data={manifest.data} />}
          <h4>{t.day.offers}</h4>
          {facts.offers.length === 0 ? (
            <p>{t.day.noOffer}</p>
          ) : (
            <ul className={styles.offerList}>
              {facts.offers.map((offer) => (
                <li key={offer.arcId} data-testid="play-offer">
                  <b>{fill(t.day.bikePrice, { p: chfOrGap(offer.bikePrice.value, money, 2) })}</b> ·{' '}
                  {fill(t.day.flat, { f })}{' '}
                  <PlayPill figure={offer.bikePrice} data={manifest.data} />
                </li>
              ))}
            </ul>
          )}
        </>
      );
    }
  }

  const position = (point: ScreenPoint | null) =>
    point === null
      ? { visibility: 'hidden' as const }
      : { left: `${point.x.toFixed(1)}px`, top: `${point.y.toFixed(1)}px` };

  return (
    <div
      className={styles.dayMap}
      role="group"
      aria-label={label}
      data-testid="play-day-map"
      data-step={time ?? ''}
      data-view={view}
      data-stop={stop?.kind ?? ''}
    >
      <div ref={canvasRef} className={styles.mapCanvas} />
      <svg className={styles.dayOverlay} aria-hidden="true">
        {flows}
        {marks}
        {pickedRoute === null ? null : (
          <polyline
            className={styles.pickedTrip}
            data-testid="play-picked-trip"
            points={pickedPath ?? ''}
          />
        )}
      </svg>
      {city.hubs.map((hub) => {
        const at = project(hub);
        // Two hubs side by side would write their names over each other: the left one's name
        // then ends at its hub and the right one's starts at its hub.
        const beside =
          at === null
            ? null
            : (city.hubs
                .filter((other) => other.id !== hub.id)
                .map((other) => project(other))
                .find(
                  (other) =>
                    other !== null &&
                    Math.abs(other.y - at.y) < NAME_HEIGHT_PX &&
                    Math.abs(other.x - at.x) < NAME_WIDTH_PX,
                ) ?? null);
        return (
          <span
            key={hub.id}
            className={styles.hubName}
            style={position(at)}
            data-testid="play-hub-name"
            data-hub={hub.id}
            data-side={
              beside === null || at === null ? 'under' : at.x < beside.x ? 'left' : 'right'
            }
          >
            {hub.name}
          </span>
        );
      })}
      {pair === null
        ? null
        : [pair.originHub, pair.destinationHub].map((id) => {
            const hub = hubs.get(id);
            return hub === undefined ? null : (
              <span
                key={id}
                className={styles.hubMark}
                style={position(project(hub))}
                data-testid={`play-hub-${id}`}
                data-highlight="true"
                aria-hidden="true"
              />
            );
          })}
      {city.lines.map((line) => {
        const origin = hubs.get(line.originHub);
        const destination = hubs.get(line.destinationHub);
        if (origin === undefined || destination === undefined) return null;
        const way = along(origin, destination, null);
        const at =
          way === null
            ? null
            : {
                x: (way.a.x + way.b.x) / 2 + way.offset.x * 1.5,
                y: (way.a.y + way.b.y) / 2 + way.offset.y * 1.5,
              };
        return (
          <button
            key={`${line.originHub}-${line.destinationHub}`}
            type="button"
            className={styles.lineTarget}
            style={{ ...position(at), width: TARGET_PX, height: TARGET_PX }}
            data-testid={`play-line-${line.originHub}-${line.destinationHub}`}
            data-highlight={highlighted(line.originHub, line.destinationHub)}
            aria-label={fill(t.day.line, { origin: origin.name, destination: destination.name })}
            onClick={(event) => {
              open(
                { kind: 'line', origin: line.originHub, destination: line.destinationHub },
                event.currentTarget,
              );
            }}
          />
        );
      })}
      {stock.stations.map((station) => {
        const where = city.stations.find((item) => item.id === station.id);
        const point = where === undefined ? null : project(where);
        const glyph = GAUGE_GLYPH[station.state];
        const level =
          station.bikes === null || station.capacity === null || station.capacity === 0
            ? 0
            : Math.min(100, (station.bikes / station.capacity) * 100);
        return (
          <button
            key={station.id}
            type="button"
            className={styles.gauge}
            style={position(point)}
            data-testid={`play-station-${station.id}`}
            data-bikes={station.bikes ?? ''}
            data-state={station.state}
            data-ringed={ringed.has(station.id)}
            aria-label={stationLabel(station.id, station.bikes, station.capacity)}
            onClick={(event) => {
              open({ kind: 'station', id: station.id }, event.currentTarget);
            }}
          >
            <span className={styles.gaugeFill} style={{ height: `${String(level)}%` }} />
            {glyph === null ? null : <Glyph kind={glyph} />}
          </button>
        );
      })}
      <span className={styles.dayMapLabel}>{caption}</span>
      {stock.missing && time !== null ? (
        <p className={styles.dayMapMissing} data-testid="play-map-missing">
          {missingStepText(time, t.state)}
        </p>
      ) : null}
      {popover === null ? null : (
        <div
          className={styles.popover}
          role="dialog"
          aria-labelledby={popoverHeading}
          data-testid="play-popover"
          style={
            anchor === null
              ? undefined
              : {
                  // Kept inside the map: at most its width less the popover's own.
                  left: `max(8px, min(${(anchor.x + 12).toFixed(1)}px, calc(100% - 290px)))`,
                  top: `max(8px, min(${(anchor.y + 12).toFixed(1)}px, calc(100% - 220px)))`,
                }
          }
        >
          <button
            type="button"
            className={styles.popoverClose}
            aria-label={t.day.close}
            onClick={() => {
              setTarget(null);
              opener.current?.focus();
            }}
          >
            ×
          </button>
          {popover}
        </div>
      )}
    </div>
  );
}
