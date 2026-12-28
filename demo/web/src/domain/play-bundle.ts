// The parts of the Play bundle the screens read, as domain types: structural subsets of the
// generated wire types, mapped by the adapter in infrastructure/play/. Later stories add the
// fields their screens read.

/** Who produced a figure (PA-15); the page words it from UX-SPEC § Labels. */
export type Producer = 'model' | 'simulation' | 'demonstrator' | 'lab_input' | 'real_city';

/** A number with its source: `value` null is a missing figure, never 0. */
export interface Figure {
  readonly value: number | null;
  readonly producer: Producer;
  readonly rule: string | null;
}

export type BundleData = 'sample' | 'computed';

export interface BoardOption {
  readonly id: string;
  readonly value: number;
}

export interface BoardDecision {
  readonly id: string;
  readonly labelKey: string;
  readonly options: readonly BoardOption[];
}

export interface BoardCell {
  readonly dayId: string;
  readonly options: Readonly<Record<string, string>>;
}

/** The operator's board: only the decisions and options the bundle computed (PA-16). */
export interface Board {
  readonly decisions: readonly BoardDecision[];
  readonly cells: readonly BoardCell[];
}

export interface PlayCityFacts {
  readonly cityName: string;
  readonly centreName: string;
  readonly radiusKm: Figure;
}

export interface PlayManifest {
  readonly bundleId: string;
  readonly data: BundleData;
  /** The clock time of each step, `HHMM`, in order (PI-6). */
  readonly steps: readonly string[];
  readonly stepMinutes: number;
  readonly city: PlayCityFacts;
  readonly board: Board;
  readonly flatPrice: Figure;
  readonly referenceDayId: string;
}

export interface PlayIndexEntry {
  readonly id: string;
  readonly data: BundleData;
  readonly exportedAt: string;
}

export interface PlayIndex {
  readonly bundles: readonly PlayIndexEntry[];
  readonly defaultId: string;
}

export interface PlayHub {
  readonly id: string;
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
}

export interface PlayStation {
  readonly id: string;
  readonly lat: number;
  readonly lon: number;
  readonly capacity: Figure;
}

export interface PlayCity {
  readonly hubs: readonly PlayHub[];
  readonly stations: readonly PlayStation[];
}

export interface PlayDayStep {
  readonly time: string;
  readonly ridersOf100: Figure;
}

export interface PlayDay {
  readonly kind: 'flat' | 'cell' | 'extra';
  readonly flatDayId: string | null;
  /** One entry per manifest step; `null` for a step with no stored result. */
  readonly steps: readonly (PlayDayStep | null)[];
}

export interface PlayDays {
  readonly days: Readonly<Record<string, PlayDay>>;
}

export interface StationBikes {
  readonly id: string;
  readonly bikes: Figure;
}

export interface PlayDayFileStep {
  readonly stationsEnd: readonly StationBikes[];
}

export interface PlayDayFile {
  readonly steps: readonly (PlayDayFileStep | null)[];
}

/** What first paint reads: the index entry of the default bundle and its four core files. */
export interface PlayCore {
  readonly indexEntry: PlayIndexEntry;
  readonly manifest: PlayManifest;
  readonly city: PlayCity;
  readonly days: PlayDays;
  readonly dayFlat: PlayDayFile;
}

/** A file a step loads after first paint. */
export type PlayFileName = 'pairs.json' | 'geometry.json' | 'who-pays.json' | `day-${string}.json`;

/** A lazy file, loaded and checked against the schema; screens add the fields they read. */
export interface PlayLazyFile {
  readonly name: PlayFileName;
}
