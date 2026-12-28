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

/**
 * The city's figures S-3 and S-4 state, from the manifest's `city` (kept apart from the facts
 * S-2 reads, whose shape is pinned by p3-1's tests).
 */
export interface PlayCityFigures {
  /** What a ride costs the operator. */
  readonly rideCost: Figure;
  /** The public transport fare of a journey. */
  readonly ptFare: Figure;
  readonly docks: Figure;
  readonly bikesAtStart: Figure;
  readonly hubCount: Figure;
  readonly stationCount: Figure;
  /** The parking fee of a car trip, per day id. */
  readonly parkingFee: Readonly<Record<string, Figure>>;
}

export interface StopPair {
  readonly originHub: string;
  readonly originName: string;
  readonly destinationHub: string;
  readonly destinationName: string;
}

/** A stop of the day (S-5): the traveller, a quiet step, the evening; `time` is `HHMM`. */
export interface PlayStop {
  readonly kind: 'traveller' | 'quiet' | 'evening';
  readonly time: string;
  /** The stop's pair; the evening stop has none. */
  readonly pair: StopPair | null;
}

export interface PlayManifest {
  readonly bundleId: string;
  readonly data: BundleData;
  /** The clock time of each step, `HHMM`, in order (PI-6). */
  readonly steps: readonly string[];
  readonly stepMinutes: number;
  readonly city: PlayCityFacts;
  readonly cityFigures: PlayCityFigures;
  readonly stops: readonly PlayStop[];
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

/** A public transport line between two hubs. */
export interface PlayLine {
  readonly originHub: string;
  readonly destinationHub: string;
}

export interface PlayCity {
  readonly hubs: readonly PlayHub[];
  readonly stations: readonly PlayStation[];
  readonly lines: readonly PlayLine[];
}

export interface ByMode {
  readonly ptBike: Figure;
  readonly ptOnly: Figure;
  readonly car: Figure;
}

export interface PlayDayStep {
  readonly time: string;
  readonly ridersOf100: Figure;
}

/** A stored step with the figures S-3 and S-4 read. */
export interface PlayStepFigures extends PlayDayStep {
  /** The step's demand level, 100 = an ordinary step (a Lab input). */
  readonly demandLevel: number;
  readonly stationsEmptyStart: Figure;
  readonly stationsFullStart: Figure;
  readonly stationsEmptyEnd: Figure;
  readonly stationsFullEnd: Figure;
}

export interface PlayDay {
  readonly kind: 'flat' | 'cell' | 'extra';
  readonly flatDayId: string | null;
  /** One entry per manifest step; `null` for a step with no stored result. */
  readonly steps: readonly (PlayDayStep | null)[];
}

/** The day's values a screen states; never a stations figure (PI-4). */
export interface PlayDayTotals {
  readonly shareOf100: ByMode;
  readonly ridersOf100: Figure;
  readonly tillChf: Figure;
  readonly travellers: ByMode;
}

/** A stored day as `days.json` holds it: its totals and the figures of each step. */
export interface PlayDayFigures extends PlayDay {
  readonly totals: PlayDayTotals;
  readonly steps: readonly (PlayStepFigures | null)[];
}

/** The days of `days.json` by id; the loaded core holds them with their figures. */
export interface PlayDays<D extends PlayDay = PlayDay> {
  readonly days: Readonly<Record<string, D>>;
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
  readonly days: PlayDays<PlayDayFigures>;
  readonly dayFlat: PlayDayFile;
}

/** A file a step loads after first paint. */
export type PlayFileName = 'pairs.json' | 'geometry.json' | 'who-pays.json' | `day-${string}.json`;

/** Another way to make a pair's journey: by car, or by public transport alone. */
export interface OtherOption {
  readonly arcId: string;
  readonly minutes: Figure;
  readonly costChf: Figure;
}

/** A bike + public transport trip of a pair at one step of one day. */
export interface PairOffer {
  readonly arcId: string;
  readonly tripKey: string;
  readonly status: 'carried' | 'offered_nobody' | 'not_offered';
  readonly bestOther: 'pt_only' | 'car' | null;
  readonly bikePrice: Figure;
  readonly minutes: Figure;
  readonly minutesSaved: Figure;
  readonly tippingPrice: Figure;
}

export interface PairModes {
  readonly car: readonly OtherOption[];
  readonly ptOnly: readonly OtherOption[];
}

/** One pair through the day: its other options per step, its offers per day and step. */
export interface PlayPairBlock {
  readonly originHub: string;
  readonly destinationHub: string;
  readonly steps: Readonly<Record<string, PairModes>>;
  readonly days: Readonly<Record<string, Readonly<Record<string, readonly PairOffer[]>>>>;
}

/** What S-3 reads of `pairs.json`: the worked example's pair. */
export interface PlayPairs {
  readonly workedExample: PlayPairBlock;
}

/** A lazy file, loaded and checked against the schema; screens add the fields they read. */
export type PlayLazyFile =
  | { readonly name: 'pairs.json'; readonly pairs: PlayPairs }
  | { readonly name: Exclude<PlayFileName, 'pairs.json'> };
