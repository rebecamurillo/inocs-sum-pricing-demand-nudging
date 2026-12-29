/**
 * Where the built site is served and what is served beside it. The page is built either for a
 * domain root with the API on the same origin (the local stack: the default), or for a sub-path
 * with no API at all (GitHub Pages: Home and Play only).
 */
export interface Site {
  /** The path the site is served under; starts and ends with `/` (`/` at a domain root). */
  readonly base: string;
  /** No API is served beside the pages: Home asks for no showcase and the Lab is not opened. */
  readonly staticSite: boolean;
  /** The guide a static site links in place of the Lab. */
  readonly labGuideUrl: string;
}

/** What the build hands over: Astro's `BASE_URL` and the two `PUBLIC_` settings. */
export interface SiteSettings {
  readonly BASE_URL?: string | undefined;
  readonly PUBLIC_STATIC_SITE?: string | undefined;
  readonly PUBLIC_REPOSITORY_URL?: string | undefined;
}

const DEFAULT_REPOSITORY_URL = 'https://github.com/rebecamurillo/inocs-sum-pricing-demand-nudging';
const LAB_GUIDE_FILE = 'blob/main/demo/README.md';

/** The Lab's place on a static site: one sentence, on Home's Lab card and at `#/lab…`. */
export const LAB_STATIC_NOTICE =
  'The Lab runs on a computer with the full stack: the API, the worker, the database and the trip planner.';

export const LAB_GUIDE_LINK = 'How to run it: demo/README.md on GitHub';

const segments = (text: string): string[] => text.split('/').filter((part) => part !== '');

/** A base path as written in a setting, with one `/` at each end. */
export function siteBase(raw: string | undefined): string {
  const parts = segments((raw ?? '').trim());
  return parts.length === 0 ? '/' : `/${parts.join('/')}/`;
}

/**
 * A root-absolute path of the site (`/play/index.json`, `/api/v1/runs`) under the base. Every
 * address the page asks for on its own origin is written through here.
 */
export function sitePath(base: string, path: string): string {
  return `${siteBase(base)}${path.replace(/^\/+/, '')}`;
}

/** The API's log of a run, opened as a link. */
export function runLogPath(base: string, runId: string): string {
  return sitePath(base, `/api/v1/runs/${encodeURIComponent(runId)}/log`);
}

const guideOf = (repository: string): string =>
  `${repository.replace(/\/+$/, '')}/${LAB_GUIDE_FILE}`;

export function siteOf(settings: SiteSettings): Site {
  const flag = (settings.PUBLIC_STATIC_SITE ?? '').trim();
  const repository = (settings.PUBLIC_REPOSITORY_URL ?? '').trim();
  return {
    base: siteBase(settings.BASE_URL),
    staticSite: flag === '1' || flag === 'true',
    labGuideUrl: guideOf(repository === '' ? DEFAULT_REPOSITORY_URL : repository),
  };
}

/** The site of a build that sets nothing: a domain root with the API beside it. */
export const ROOT_SITE: Site = siteOf({});
