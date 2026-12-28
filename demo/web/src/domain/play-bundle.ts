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
  /**
   * The integrated fare: what a bike + public transport trip pays for its public transport
   * (scenario 2). `null` when the bundle has none: such a trip then pays `ptFare`.
   */
  readonly ptFareIntermodal: Figure | null;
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
  /** Scenario 1 (a working day) or 2 (an integrated ticket); absent reads as 1 (S-6, AC-10). */
  readonly scenario?: 1 | 2;
  /** The bundle of the other scenario this one pairs with, if any. */
  readonly pairsWith?: string | null;
  /** The hash of the bundle's board: two bundles pair only on the same board (AC-10). */
  readonly boardHash?: string;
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

/** A station as `city.json` holds it, with the stock the day is seeded with (S-5). */
export interface PlayStationRecord extends PlayStation {
  readonly seededStock: Figure;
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

/** `city.json` as the loaded core holds it. */
export interface PlayCityRecord extends PlayCity {
  readonly stations: readonly PlayStationRecord[];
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

// The `*Record` types below extend the subsets S-3 and S-4 read with the fields S-5 reads; the
// loaded core holds the records, and functions that read less keep taking the subsets.

/** A stored step of `days.json` with the travellers and the till S-5's counters add. */
export interface PlayStepRecord extends PlayStepFigures {
  readonly travellers: ByMode;
  readonly tillChf: Figure;
}

export interface PlayDayTotalsRecord extends PlayDayTotals {
  /** The steps present in the day and in its flat day, `HHMM`: the steps the totals add. */
  readonly stepsPresent: readonly string[];
  /** Travellers by mode, the day − its flat day, over `stepsPresent`. */
  readonly netChangeVsFlat: ByMode;
}

/** A stored day of `days.json` as the loaded core holds it. */
export interface PlayDayRecord extends PlayDayFigures {
  readonly totals: PlayDayTotalsRecord;
  readonly steps: readonly (PlayStepRecord | null)[];
}

/** The bikes a D5 "more bikes" day actually added, and those that did not fit (F-165). */
export interface MoreBikes {
  readonly added: Figure;
  readonly notFit: Figure;
}

/** The totals S-6 reads besides S-5's: the mean bike price per ride. */
export interface PlayDayTotalsCompare extends PlayDayTotalsRecord {
  readonly meanBikePriceChf: Figure;
}

/** A stored day of `days.json` with what S-6 reads; `moreBikes` null off a D5 "more" day. */
export interface PlayDayCompareRecord extends PlayDayRecord {
  readonly totals: PlayDayTotalsCompare;
  readonly moreBikes: MoreBikes | null;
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

/** A bike + public transport trip of a pair at one step of a day file. */
export interface DayOffer {
  readonly arcId: string;
  readonly status: PairOffer['status'];
  /** The model's bike price of the trip. */
  readonly bikePrice: Figure;
}

/** One pair at one step of a day file: its travellers by mode and its bike trips. */
export interface DayPair {
  readonly originHub: string;
  readonly destinationHub: string;
  readonly travellers: ByMode;
  readonly offers: readonly DayOffer[];
}

/** A stored step of a `day-{id}.json` with the pairs S-5 draws. */
export interface PlayDayFileStepRecord extends PlayDayFileStep {
  readonly time: string;
  readonly pairs: readonly DayPair[];
}

/** A `day-{id}.json` as S-5 reads it; `null` for a step with no stored result. */
export interface PlayDayFileRecord extends PlayDayFile {
  readonly steps: readonly (PlayDayFileStepRecord | null)[];
}

/** The stored inputs of a stop's sentences for one day; a field the stop does not hold is absent. */
export interface StopInputs {
  /** The traveller stop: the lowest and highest bike price offered at its step. */
  readonly bikePriceMin?: Figure;
  readonly bikePriceMax?: Figure;
  /** The quiet stop: stations short of bikes at the traveller stop's step. */
  readonly stationsShortAtTraveller?: Figure;
  /** The evening stop: stations that started its step short of bikes. */
  readonly stationsShortStart?: Figure;
}

/** A station the evening stop rings on the map. */
export interface StopStation {
  readonly id: string;
  readonly state: 'empty' | 'full';
}

/** A stop of the manifest with its inputs per day id, and (evening) the stations it rings. */
export interface PlayStopRecord extends PlayStop {
  readonly inputs: Readonly<Record<string, StopInputs>>;
  /** Empty except on the evening stop. */
  readonly stations: Readonly<Record<string, readonly StopStation[]>>;
}

/** A day of the bundle outside the board: the model's default setting or a city card (S-6). */
export interface PlayExtraDay {
  readonly id: string;
  readonly kind: 'model_default' | 'city_card';
  readonly labelKey: string;
}

/** The manifest as the loaded core holds it, its stops with their inputs (S-5). */
export interface PlayManifestRecord extends PlayManifest {
  readonly stops: readonly PlayStopRecord[];
  readonly extraDays: readonly PlayExtraDay[];
}

/**
 * What first paint reads: the index entry of the bundle on screen (the index default unless the
 * visitor switched scenario) and its four core files.
 */
export interface PlayCore {
  readonly indexEntry: PlayIndexEntry;
  /** Every bundle the index lists (the scenario switch and S-6's card look for a partner). */
  readonly bundles: readonly PlayIndexEntry[];
  readonly manifest: PlayManifestRecord;
  readonly city: PlayCityRecord;
  readonly days: PlayDays<PlayDayCompareRecord>;
  readonly dayFlat: PlayDayFileRecord;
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

/** One leg of a bike + public transport trip, as the trip planner named it. */
export interface OfferLeg {
  /** `BICYCLE`, `BUS`, `TRAM`, `RAIL` … */
  readonly mode: string;
  readonly fromName: string;
  readonly toName: string;
}

/** A trip of a pair as S-5 reads it: with its legs. */
export interface PairOfferRecord extends PairOffer {
  readonly legs: readonly OfferLeg[];
}

/** How the simulated travellers of a pair split over its options at one step of one day. */
export interface SplitOption {
  readonly arcId: string;
  readonly mode: 'pt_bike' | 'pt_only' | 'car';
  readonly travellers: Figure;
  readonly travellersFlat: Figure;
}

/** A pair through the day with its trips' legs and the split per day and step. */
export interface PlayPairBlockRecord extends PlayPairBlock {
  readonly days: Readonly<Record<string, Readonly<Record<string, readonly PairOfferRecord[]>>>>;
  readonly split: Readonly<Record<string, Readonly<Record<string, readonly SplitOption[]>>>>;
}

/** `pairs.json` as S-5 reads it: the worked example and the traveller stop's pair. */
export interface PlayPairsRecord extends PlayPairs {
  readonly traveller: PlayPairBlockRecord;
}

/** A drawn route of `geometry.json`. */
export interface PlayRoute {
  readonly mode: 'pt_bike' | 'pt_only' | 'car';
  /** `[lat, lon]` points. */
  readonly polyline: readonly (readonly [number, number])[];
}

/** `geometry.json`: the routes by `{HHMM}/{arc_id}`. */
export interface PlayGeometry {
  readonly routes: Readonly<Record<string, PlayRoute>>;
}

/**
 * One starting place (hub) of a day in `who-pays.json` (S-7): the traveller-weighted mean of
 * the bike price against the flat price, and the bike + public transport riders paying more and
 * less, over the day's carried trips at its `stepsPresent`.
 */
export interface HubPays {
  readonly name: string;
  readonly meanDiffVsFlatChf: Figure;
  readonly payMore: Figure;
  readonly payLess: Figure;
}

/** A day of `who-pays.json`: its hubs, or not separable by starting place. */
export type WhoPaysDay =
  | { readonly kind: 'hubs'; readonly hubs: Readonly<Record<string, HubPays>> }
  | { readonly kind: 'not_separable' };

/** `who-pays.json`: per day id. */
export interface PlayWhoPays {
  readonly days: Readonly<Record<string, WhoPaysDay>>;
}

/** A lazy file, loaded and checked against the schema; screens add the fields they read. */
export type PlayLazyFile =
  | { readonly name: 'pairs.json'; readonly pairs: PlayPairsRecord }
  | { readonly name: 'geometry.json'; readonly geometry: PlayGeometry }
  | { readonly name: 'who-pays.json'; readonly whoPays: PlayWhoPays }
  | { readonly name: `day-${string}.json`; readonly day: PlayDayFileRecord };
