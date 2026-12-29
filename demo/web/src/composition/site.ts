import { siteOf, type Site } from '../domain/site';

/**
 * The one place the build's settings are read. `BASE_URL` is Astro's `base`, which
 * `astro.config.mjs` takes from `PUBLIC_BASE_PATH`; `PUBLIC_STATIC_SITE=1` builds the site with
 * no API beside it; `PUBLIC_REPOSITORY_URL` names the repository whose guide that site links.
 */
export const site: Site = siteOf({
  BASE_URL: import.meta.env.BASE_URL,
  PUBLIC_STATIC_SITE: import.meta.env.PUBLIC_STATIC_SITE,
  PUBLIC_REPOSITORY_URL: import.meta.env.PUBLIC_REPOSITORY_URL,
});
