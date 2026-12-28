import { describe, expect, it } from 'vitest';
import {
  LAB_GUIDE_LINK,
  LAB_STATIC_NOTICE,
  ROOT_SITE,
  runLogPath,
  siteBase,
  siteOf,
  sitePath,
} from './site';

describe('siteBase', () => {
  it.each([
    [undefined, '/'],
    ['', '/'],
    ['/', '/'],
    ['/repo/demo/', '/repo/demo/'],
    ['/repo/demo', '/repo/demo/'],
    ['repo/demo', '/repo/demo/'],
    ['//repo//demo//', '/repo/demo/'],
    ['  /repo/  ', '/repo/'],
  ])('reads %j as %j', (raw, base) => {
    expect(siteBase(raw)).toBe(base);
  });
});

describe('sitePath', () => {
  it('leaves a root-absolute path as it is at a domain root', () => {
    expect(sitePath('/', '/play/index.json')).toBe('/play/index.json');
    expect(sitePath('/', '/api/v1')).toBe('/api/v1');
  });

  it('puts the path under the base of a sub-path', () => {
    expect(sitePath('/repo/demo/', '/play/index.json')).toBe('/repo/demo/play/index.json');
    expect(sitePath('/repo/demo/', '/api/v1/runs/r%201/log')).toBe(
      '/repo/demo/api/v1/runs/r%201/log',
    );
    expect(sitePath('/repo/demo/', '/basemap/d1.pmtiles')).toBe('/repo/demo/basemap/d1.pmtiles');
  });

  it('accepts a base written without its slashes and a path without its leading slash', () => {
    expect(sitePath('/repo/demo', '/play')).toBe('/repo/demo/play');
    expect(sitePath('repo', 'play/index.json')).toBe('/repo/play/index.json');
  });

  it('keeps a query string', () => {
    expect(sitePath('/repo/', '/api/v1/runs?state=queued,running')).toBe(
      '/repo/api/v1/runs?state=queued,running',
    );
  });
});

describe('runLogPath', () => {
  it("is the API's log of the run, under the base", () => {
    expect(runLogPath('/', 'run-2')).toBe('/api/v1/runs/run-2/log');
    expect(runLogPath('/repo/demo/', 'run 2')).toBe('/repo/demo/api/v1/runs/run%202/log');
  });
});

describe('siteOf', () => {
  it('is the full stack at a domain root when the build sets nothing', () => {
    expect(siteOf({})).toEqual(ROOT_SITE);
    expect(ROOT_SITE.base).toBe('/');
    expect(ROOT_SITE.staticSite).toBe(false);
    expect(ROOT_SITE.labGuideUrl).toBe(
      'https://github.com/rebecamurillo/inocs-sum-pricing-demand-nudging/blob/main/demo/README.md',
    );
  });

  it('reads the base path Astro was built with', () => {
    expect(siteOf({ BASE_URL: '/repo/demo' }).base).toBe('/repo/demo/');
  });

  it.each(['1', 'true'])('is a static site when the flag is %j', (flag) => {
    expect(siteOf({ PUBLIC_STATIC_SITE: flag }).staticSite).toBe(true);
  });

  it.each([undefined, '', '0', 'false', 'no'])('is the full stack when the flag is %j', (flag) => {
    expect(siteOf({ PUBLIC_STATIC_SITE: flag }).staticSite).toBe(false);
  });

  it('links the Lab guide in the repository the build names', () => {
    expect(siteOf({ PUBLIC_REPOSITORY_URL: 'https://github.com/someone/fork/' }).labGuideUrl).toBe(
      'https://github.com/someone/fork/blob/main/demo/README.md',
    );
  });

  it('keeps the default repository when the build names an empty one', () => {
    expect(siteOf({ PUBLIC_REPOSITORY_URL: ' ' }).labGuideUrl).toBe(ROOT_SITE.labGuideUrl);
  });
});

describe('the static site texts', () => {
  it('states where the Lab runs in one sentence', () => {
    expect(LAB_STATIC_NOTICE).toBe(
      'The Lab runs on a computer with the full stack: the API, the worker, the database and the trip planner.',
    );
    expect(LAB_GUIDE_LINK).toBe('How to run it: demo/README.md on GitHub');
  });
});
