import type {
  PlayCityRecord,
  PlayDayCompareRecord,
  PlayDayFileRecord,
  PlayDays,
  PlayFileName,
  PlayIndex,
  PlayLazyFile,
  PlayManifestRecord,
} from '../../domain/play-bundle';

/** The four files of a bundle that first paint reads. */
export interface PlayCoreFiles {
  readonly manifest: PlayManifestRecord;
  readonly city: PlayCityRecord;
  readonly days: PlayDays<PlayDayCompareRecord>;
  readonly dayFlat: PlayDayFileRecord;
}

/**
 * The Play bundle, read as static files (PI-1: never the API). Every method rejects with
 * `PlayLoadFailed` naming the file that did not load or that the schema refused.
 */
export interface PlayBundleSource {
  loadIndex(): Promise<PlayIndex>;
  /** `manifest.json`, `city.json`, `days.json` and `day-flat.json` of one bundle. */
  loadCore(bundleId: string): Promise<PlayCoreFiles>;
  /** A file a step reads after first paint. */
  loadFile(bundleId: string, name: PlayFileName): Promise<PlayLazyFile>;
}
