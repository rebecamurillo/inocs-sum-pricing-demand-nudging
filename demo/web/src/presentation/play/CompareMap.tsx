import { useEffect, useRef, useState } from 'react';
import type { PlayCore, PlayDayFileRecord } from '../../domain/play-bundle';
import { stationStates, stepIndex } from '../../domain/play-city';
import { highestStep, stationSeries } from '../../domain/play-charts';
import { clockTime } from '../../domain/play-states';
import { fill } from '../../domain/play-text';
import { basemapStyle } from '../map/basemap-style';
import type { MapHandle } from '../map/map-factory';
import { useMapFactory } from '../map/MapContext';
import { playBounds, playLayers } from '../map/play-layers';
import type { ChartRow } from './CompareCharts';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { usePlay, usePlayFile } from './usePlay';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const FADE_MS = 300;
const PADDING = 40;

/**
 * The map of S-6: the stations empty, full or usable at the end of a chosen step of a chosen row
 * of "Compare by" (default "Your day" at its highest step). The flat row reads the core's
 * `day-flat.json`; another row loads its `day-{id}.json` when picked. Created through the
 * injected factory on PlayMap's pattern, never interactive; its container names the empty and
 * full stations for the e2e.
 */
export function CompareMap({
  core,
  rows,
  lever,
  picker,
}: {
  core: PlayCore;
  rows: readonly ChartRow[];
  /** The lever of the rows: a new lever brings the map back to "Your day" at its highest step. */
  lever: string;
  /** The row picker shows once P-2 is answered. */
  picker: boolean;
}) {
  const factory = useMapFactory();
  const { t } = usePlay();
  const { manifest, city, dayFlat } = core;
  const canvasRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<MapHandle | null>(null);
  const [ready, setReady] = useState(false);
  const [picked, setPicked] = useState('yours');
  const [chosenTime, setChosenTime] = useState<string | null>(null);
  const [rowsOf, setRowsOf] = useState(lever);
  if (rowsOf !== lever) {
    // Option ids repeat across levers ("0" on D1 and D2): a kept pick would name another day.
    setRowsOf(lever);
    setPicked('yours');
    setChosenTime(null);
  }

  const stored = rows.filter((row) => row.day !== null);
  const row =
    stored.find((item) => item.key === picked) ??
    stored.find((item) => item.kind === 'yours') ??
    null;
  const series = row?.day == null ? [] : stationSeries(row.day, manifest.steps);
  const most = highestStep(series, manifest.steps);
  const time = chosenTime ?? most?.time ?? manifest.steps[0] ?? null;
  const at = time === null ? null : stepIndex(manifest, time);
  const fromFile = row !== null && row.kind !== 'flat' && row.dayId !== null;
  const file = usePlayFile(`day-${row?.dayId ?? 'none'}.json`, fromFile);
  const dayFile: PlayDayFileRecord | null =
    row?.kind === 'flat'
      ? dayFlat
      : file.kind === 'ready' && 'day' in file.value
        ? file.value.day
        : null;
  const states = dayFile === null ? null : stationStates(city, dayFile, at);

  useEffect(() => {
    const container = canvasRef.current;
    if (container === null) return undefined;
    const reduced = window.matchMedia(REDUCED_MOTION).matches;
    const bounds = playBounds(city);
    const handle = factory(container, {
      style: basemapStyle({ pmtilesUrl: null }),
      fadeDuration: reduced ? 0 : FADE_MS,
      interactive: false,
    });
    handleRef.current = handle;
    const stopListening = handle.onStyleReady(() => {
      if (bounds !== null) handle.fitBounds(bounds, { animate: false, padding: PADDING });
      setReady(true);
    });
    return () => {
      stopListening();
      handleRef.current = null;
      setReady(false);
      handle.remove();
    };
  }, [factory, city]);

  useEffect(() => {
    const handle = handleRef.current;
    if (!ready || handle === null) return;
    // The stations' states change with the row and the step: the layers are declared again.
    const declaration = playLayers(
      city,
      dayFile === null ? null : stationStates(city, dayFile, at),
    );
    for (const layer of declaration.layers) {
      if (handle.hasLayer(layer.id)) handle.removeLayer(layer.id);
    }
    for (const id of Object.keys(declaration.sources)) {
      if (handle.hasSource(id)) handle.removeSource(id);
    }
    for (const [id, source] of Object.entries(declaration.sources)) handle.addSource(id, source);
    for (const layer of declaration.layers) handle.addLayer(layer);
  }, [ready, city, dayFile, at]);

  const pill = row?.day?.steps.find((step) => step !== null)?.stationsEmptyEnd ?? null;

  return (
    <section
      className={styles.map}
      aria-label={fill(t.map.label, { city: manifest.city.cityName })}
      data-testid="play-map"
      data-row={row?.key ?? ''}
      data-day={row?.dayId ?? ''}
      data-time={time ?? ''}
      data-empty-stations={states?.empty.join(' ') ?? ''}
      data-full-stations={states?.full.join(' ') ?? ''}
    >
      <div ref={canvasRef} className={styles.mapCanvas} />
      <div className={styles.mapCaption} data-testid="play-map-caption">
        <label className={styles.mapTime}>
          <b>{t.compare.map.caption}</b>{' '}
          <select
            value={time ?? ''}
            aria-label={t.compare.map.time}
            onChange={(event) => {
              setChosenTime(event.currentTarget.value);
            }}
          >
            {manifest.steps.map((step) => (
              <option key={step} value={step}>
                {clockTime(step)}
              </option>
            ))}
          </select>
        </label>
        {picker && stored.length > 1 ? (
          <fieldset className={styles.mapRows} data-testid="play-map-rows">
            <legend className={styles.visuallyHidden}>{t.compare.map.rows}</legend>
            {stored.map((item) => (
              <label key={item.key} className={styles.choice}>
                <input
                  type="radio"
                  name="play-map-row"
                  value={item.key}
                  checked={row?.key === item.key}
                  onChange={() => {
                    setPicked(item.key);
                    setChosenTime(null);
                  }}
                />
                {item.label}
              </label>
            ))}
          </fieldset>
        ) : null}
        {row === null ? <span>{t.compare.gap}</span> : null}
        {pill === null ? null : <PlayPill figure={pill} data={manifest.data} />}
      </div>
      <ul className={styles.legend}>
        <li>
          <i className={styles.swatch} data-state="empty" />
          {t.compare.map.empty}
        </li>
        <li>
          <i className={styles.swatch} data-state="full" />
          {t.compare.map.full}
        </li>
        <li>
          <i className={styles.swatch} data-state="other" />
          {t.compare.map.usable}
        </li>
      </ul>
    </section>
  );
}
