import { useEffect, useRef } from 'react';
import type { PlayCore } from '../../domain/play-bundle';
import { flatDayFacts, stationStates, stepIndex, travellerStop } from '../../domain/play-city';
import { clockTime } from '../../domain/play-states';
import { chfOrGap, fill } from '../../domain/play-text';
import { basemapStyle } from '../map/basemap-style';
import { useMapFactory } from '../map/MapContext';
import { playBounds, playLayers } from '../map/play-layers';
import { PlayPill } from './PlayPill';
import styles from './PlayShell.module.css';
import { usePlay } from './usePlay';

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const FADE_MS = 300;
const PADDING = 40;
/** S-7: the city without a day. */
const PLAIN_STEP = 5;

/**
 * The map of S-3 and S-4: the city's hubs and lines and each station empty, full or other at the
 * end of the traveller stop's step on the flat day (`day-flat.json`). A picture on the HomeMap
 * pattern: created through the injected factory, grey ground, never interactive. Its container
 * names the empty and full stations for the e2e (`data-empty-stations`, `data-full-stations`).
 * On S-7 no day is on the map: the same city, every station drawn alike, no state named.
 */
export function PlayMap({ core, step }: { core: PlayCore; step: 1 | 2 | 5 }) {
  const factory = useMapFactory();
  const { t, money } = usePlay();
  const canvasRef = useRef<HTMLDivElement>(null);
  const { manifest, city, dayFlat, days } = core;
  const plain = step === PLAIN_STEP;
  const stop = travellerStop(manifest);
  const at = stop === null ? null : stepIndex(manifest, stop.time);
  const states = plain ? null : stationStates(city, dayFlat, at);

  useEffect(() => {
    const container = canvasRef.current;
    if (container === null) return undefined;
    const reduced = window.matchMedia(REDUCED_MOTION).matches;
    // Read here from the core's files, which never change: the map is made once per bundle.
    const declaration = playLayers(city, plain ? null : stationStates(city, dayFlat, at));
    const bounds = playBounds(city);
    const handle = factory(container, {
      style: basemapStyle({ pmtilesUrl: null }),
      fadeDuration: reduced ? 0 : FADE_MS,
      interactive: false,
    });
    const stopListening = handle.onStyleReady(() => {
      for (const [id, source] of Object.entries(declaration.sources)) {
        if (!handle.hasSource(id)) handle.addSource(id, source);
      }
      for (const layer of declaration.layers) {
        if (!handle.hasLayer(layer.id)) handle.addLayer(layer);
      }
      if (bounds !== null) handle.fitBounds(bounds, { animate: false, padding: PADDING });
    });
    return () => {
      stopListening();
      handle.remove();
    };
  }, [factory, city, dayFlat, at, plain]);

  if (plain) {
    return (
      <section
        className={styles.map}
        aria-label={fill(t.map.label, { city: manifest.city.cityName })}
        data-testid="play-map"
        data-view="city"
      >
        <div ref={canvasRef} className={styles.mapCanvas} />
        <div className={styles.mapCaption} data-testid="play-map-caption">
          <b>{fill(t.map.cityCaption, { city: manifest.city.cityName })}</b>
          <span>
            {fill(t.map.cityCount, {
              h: String(city.hubs.length),
              s: String(city.stations.length),
            })}
          </span>
        </div>
        <ul className={styles.legend}>
          <li>
            <i className={styles.swatch} data-state="other" />
            {t.map.legendStation}
          </li>
        </ul>
      </section>
    );
  }

  const time = stop === null ? '—' : clockTime(stop.time);
  const f = chfOrGap(manifest.flatPrice.value, money);
  const shown = states === null ? null : states.empty.length + states.full.length;
  const count = shown === null ? '—' : String(shown);
  const n = String(city.stations.length);
  const simulation = flatDayFacts(days, manifest)?.atTraveller?.emptyOrFull ?? null;
  const asked = step === 2 && manifest.board.decisions.some((decision) => decision.id === 'd3');

  return (
    <section
      className={styles.map}
      aria-label={fill(t.map.label, { city: manifest.city.cityName })}
      data-testid="play-map"
      data-empty-stations={states?.empty.join(' ') ?? ''}
      data-full-stations={states?.full.join(' ') ?? ''}
    >
      <div ref={canvasRef} className={styles.mapCanvas} />
      <div className={styles.mapCaption} data-testid="play-map-caption">
        {asked ? (
          <>
            <b>{fill(t.decisions.mapAsked, { time, f })}</b>
            <span>{fill(t.decisions.mapCount, { e: count, n })}</span>
          </>
        ) : (
          <>
            <b>{fill(t.city.mapEnd, { time, f })}</b>
            <span>{fill(t.city.mapCount, { e: count, n })}</span>
          </>
        )}{' '}
        {simulation === null ? null : <PlayPill figure={simulation} data={manifest.data} />}
      </div>
      <ul className={styles.legend}>
        <li>
          <i className={styles.swatch} data-state="empty" />
          {asked ? t.decisions.legendEmpty : fill(t.city.legendEmpty, { time })}
        </li>
        <li>
          <i className={styles.swatch} data-state="full" />
          {asked ? t.decisions.legendFull : fill(t.city.legendFull, { time })}
        </li>
        <li>
          <i className={styles.swatch} data-state="other" />
          {asked ? t.decisions.legendOther : t.city.legendStation}
        </li>
      </ul>
    </section>
  );
}
