import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import type { PlayManifest } from '../../domain/play-bundle';
import { SPEEDS, clockLabel, stopMarks, timelineTicks } from '../../domain/play-clock';
import { hourSentence } from '../../domain/play-text';
import styles from './PlayShell.module.css';
import type { PlayClock } from './usePlayClock';
import { usePlay } from './usePlay';

const DEMAND_HEIGHT = 20;

/** The faint line of each step's demand level, a gap at a missing step; it names nothing. */
function demandPath(levels: readonly (number | null)[]): string {
  const known = levels.filter((level): level is number => level !== null);
  const top = Math.max(1, ...known);
  const count = levels.length;
  let path = '';
  let open = false;
  levels.forEach((level, k) => {
    if (level === null) {
      open = false;
      return;
    }
    const y = (DEMAND_HEIGHT - (level / top) * (DEMAND_HEIGHT - 2)).toFixed(2);
    const from = ((k / count) * 100).toFixed(2);
    const to = (((k + 1) / count) * 100).toFixed(2);
    path += `${open ? 'L' : 'M'}${from} ${y} L${to} ${y} `;
    open = true;
  });
  return path.trim();
}

/**
 * The player on the map's lower edge (S-5): the clock, ▶ / ❚❚, the speed, ← →, the hour
 * sentence (b), and the timeline from the first step to the end of the day with a tick per step,
 * the stops marked (filled once opened) and the faint demand line; drag or click to any moment
 * already played. While a stop is open the controls are disabled: the stop's panel resumes.
 */
export function PlayPlayer({
  manifest,
  clock,
  demand,
}: {
  manifest: PlayManifest;
  clock: PlayClock;
  demand: readonly (number | null)[];
}) {
  const { t } = usePlay();
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const { started, playing, position, span } = clock;
  const held = !started || clock.stop !== null;
  const now = clockLabel(position.t, manifest);

  const seekAt = (clientX: number) => {
    const box = track.current?.getBoundingClientRect();
    if (box === undefined || box.width === 0) return;
    clock.seekTo(((clientX - box.left) / box.width) * span);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (held) return;
    dragging.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
    seekAt(event.clientX);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) seekAt(event.clientX);
  };
  const onPointerUp = () => {
    dragging.current = false;
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (held) return;
    const moves: Record<string, () => void> = {
      ArrowRight: () => {
        clock.step(1);
      },
      ArrowLeft: () => {
        clock.step(-1);
      },
      Home: () => {
        clock.seekTo(0);
      },
      End: () => {
        clock.seekTo(position.furthest);
      },
    };
    const move = moves[event.key];
    if (move === undefined) return;
    event.preventDefault();
    move();
  };
  const percent = (minutes: number) => `${String(span === 0 ? 0 : (minutes / span) * 100)}%`;

  return (
    <div className={styles.player} data-testid="play-player">
      <div className={styles.playerRow}>
        <span className={styles.clock} data-testid="play-clock">
          {now}
        </span>
        <button
          type="button"
          className={styles.playButton}
          data-play-toggle=""
          aria-label={playing ? t.day.pause : t.day.play}
          disabled={held}
          onClick={clock.toggle}
        >
          <span aria-hidden="true">{playing ? '❚❚' : '▶'}</span>
        </button>
        <span className={styles.segment} role="group" aria-label={t.day.speed}>
          {SPEEDS.map((speed) => (
            <button
              key={speed}
              type="button"
              aria-pressed={clock.speed === speed}
              onClick={() => {
                clock.setSpeed(speed);
              }}
            >
              {`${String(speed).replace('.', t.city.decimal)}×`}
            </button>
          ))}
        </span>
        <button
          type="button"
          className={styles.stepButton}
          aria-label={t.day.previous}
          disabled={held}
          onClick={() => {
            clock.step(-1);
          }}
        >
          ←
        </button>
        <button
          type="button"
          className={styles.stepButton}
          aria-label={t.day.next}
          disabled={held}
          onClick={() => {
            clock.step(1);
          }}
        >
          →
        </button>
        <p className={styles.hourSentence}>{hourSentence(manifest.stepMinutes, t.hour)}</p>
      </div>
      <div
        ref={track}
        className={styles.timeline}
        role="slider"
        tabIndex={0}
        aria-label={t.day.timeline}
        aria-valuemin={0}
        aria-valuemax={span}
        aria-valuenow={Math.round(position.t)}
        aria-valuetext={now}
        aria-disabled={held}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onKeyDown={onKeyDown}
      >
        <svg
          className={styles.demandLine}
          viewBox={`0 0 100 ${String(DEMAND_HEIGHT)}`}
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d={demandPath(demand)} />
        </svg>
        <div className={styles.track}>
          <div className={styles.trackFill} style={{ width: percent(position.furthest) }} />
        </div>
        <div className={styles.knob} style={{ left: percent(position.t) }} />
        {timelineTicks(manifest).map((tick) => (
          <span
            key={tick.fraction}
            className={styles.tick}
            data-label={tick.label !== null}
            style={{ left: `${String(tick.fraction * 100)}%` }}
          >
            {tick.label}
          </span>
        ))}
        {stopMarks(manifest).map((stop) => (
          <span
            key={`${stop.kind}-${stop.time}`}
            className={styles.stopMark}
            data-testid="play-stop-mark"
            data-kind={stop.kind}
            title={clockLabel(stop.fraction * span, manifest)}
            data-done={
              started &&
              manifest.stops.some(
                (item, at) =>
                  item.kind === stop.kind && item.time === stop.time && clock.opened.has(at),
              )
            }
            style={{ left: `${String(stop.fraction * 100)}%` }}
          />
        ))}
      </div>
    </div>
  );
}
