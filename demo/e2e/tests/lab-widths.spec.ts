import type { APIRequestContext, Page } from '@playwright/test';
import { awaitPackageDefaults, buildFakeInstance, queueFakeInstance } from '../support/build';
import { expect, test } from '../support/fixtures';
import type { TestControl } from '../support/test-control';
import {
  noBikePair,
  pairWithOtherBikeOptions,
  pricedPair,
  sameHubPair,
  type PlaceLine,
} from '../support/trips';
import {
  createPricingVersion,
  finishVersion,
  finishVersionOn,
  putShowcase,
  runPricingVersion,
  clock,
  runDayWithFailedSlot,
  runToResult,
  seedOnePeriodVersion,
  THIRTEEN_SLOT_DAY,
  waitForRun,
  waitForSimulationRule,
} from '../support/pricing';

const viewports = [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 1280, height: 720 },
];

type Card = ReturnType<Page['getByRole']> | null;

/** The current size, with Aa on (`large`) or off: no page scroll, and the card, map, footer and run line in view. */
async function sizeHolds(
  page: Page,
  card: Card,
  runLine: string | RegExp,
  withMap: boolean,
  large: boolean,
) {
  const aa = page.getByRole('button', { name: 'Larger text for a projector' });
  await expect(aa).toHaveAttribute('aria-pressed', String(large));

  const size = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    baseFont: getComputedStyle(document.body).fontSize,
    rootFont: getComputedStyle(document.documentElement).fontSize,
  }));
  expect(size.scrollWidth).toBeLessThanOrEqual(size.innerWidth);
  expect(size.scrollHeight).toBeLessThanOrEqual(size.innerHeight);
  expect(size.rootFont).toBe(large ? '20.8px' : '16px');
  expect(size.baseFont).toBe(large ? '16.9px' : '13px');
  // The body does not scroll, so clipped content would not show in the sizes above.
  await expect(page.getByRole('contentinfo')).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(runLine)).toBeInViewport({ ratio: 1 });
  await expect(aa).toBeInViewport({ ratio: 1 });
  // The map pane is part of the held view (the e2e stack has no basemap file: ground colour).
  if (withMap) {
    await expect(page.getByRole('region', { name: 'Map' })).toBeInViewport({ ratio: 1 });
  }
  if (card !== null) await expect(card).toBeInViewport();
}

/** Every size with and without Aa: no page scroll, and the card, map, footer and run line in view. */
async function holdsAtEverySize(
  page: Page,
  card: Card,
  runLine: string | RegExp = 'No run in progress',
  // L-2 has no map: its card takes the full width.
  withMap = true,
) {
  const aa = page.getByRole('button', { name: 'Larger text for a projector' });

  for (const viewport of viewports) {
    await page.setViewportSize(viewport);
    for (const large of [false, true]) {
      await sizeHolds(page, card, runLine, withMap, large);
      await aa.click();
    }
  }
}

/** One of the sizes S-3, S-4 and S-5 are held at: 1440 px, 1024 px and 1024 px with Aa. */
interface HeldSize {
  viewport: { width: number; height: number };
  large: boolean;
}

const AT_1440: HeldSize = { viewport: { width: 1440, height: 900 }, large: false };
const AT_1024: HeldSize = { viewport: { width: 1024, height: 768 }, large: false };
const AT_1024_AA: HeldSize = { viewport: { width: 1024, height: 768 }, large: true };

/** Sets the size, Aa on if it says so, runs `check`, and turns Aa off again. */
async function atSize(page: Page, size: HeldSize, check: () => Promise<void>) {
  const aa = page.getByRole('button', { name: 'Larger text for a projector' });
  await page.setViewportSize(size.viewport);
  if (size.large) await aa.click();
  await check();
  if (size.large) {
    await aa.click();
    await expect(aa).toHaveAttribute('aria-pressed', 'false');
  }
}

/** `holdsAtEverySize` at the sizes of `viewports` with Aa on (`large`) or off only. */
async function holdsAtSizes(
  page: Page,
  card: Card,
  sizes: { width: number; height: number }[],
  large: boolean,
) {
  for (const viewport of sizes) {
    await atSize(page, { viewport, large }, () =>
      sizeHolds(page, card, 'No run in progress', true, large),
    );
  }
}

/** S-6's data: an instance with two finished day versions of 13 slots, 06:00 to 18:00, A's 09:00 failed. */
async function twoTravellerVersions(
  request: APIRequestContext,
  control: TestControl,
): Promise<string> {
  const { version } = await buildFakeInstance(request, control, 912);
  await runDayWithFailedSlot(request, control, version, { name: 'Baseline' });
  await finishVersionOn(request, version, THIRTEEN_SLOT_DAY, 'Incentive');
  return version;
}

/**
 * Sets the two points of the traveller view by typing their stop names.
 *
 * Between the two, it waits until Point A shows the hub of its stop. The field is empty while
 * the trip's day quote of the new point is read, and that quote redraws both fields when it
 * arrives. A fill of Point B that starts before it is typed after the label the quote puts
 * back in Point B (`hub H4 · Fake stop H4-1Fake stop H1-2`), and no name matches that text.
 * Point A's hub label comes from the same answer: once it shows, Point B has its own.
 */
async function chooseTrip(page: Page, from: PlaceLine, to: PlaceLine): Promise<void> {
  const main = page.getByRole('main');
  const fieldA = main.getByRole('combobox', { name: 'Point A' });
  await fieldA.fill(from.name);
  await main.getByRole('listbox').getByRole('option').first().click();
  await expect(fieldA).toHaveValue(new RegExp(`^hub ${from.hub_id} · .+`));
  await main.getByRole('combobox', { name: 'Point B' }).fill(to.name);
  await main.getByRole('listbox').getByRole('option').first().click();
}

/**
 * S-6 at 1440 px, 1024 px and 1024 px with Aa: no page scroll; the footer, the run line, Aa, the
 * map and the "Leave at" list in view; the selected row (if any) within its list, which scrolls to
 * it. With a trip chosen, the five-second test at 1024 px (without Aa): the rows with their prices
 * and "Cheapest" in the viewport without scrolling the column.
 */
async function s6Holds(page: Page, fiveSecond: boolean) {
  const aa = page.getByRole('button', { name: 'Larger text for a projector' });
  const main = page.getByRole('main');
  const list = main.getByRole('list', { name: 'Leave at' });
  const holds = async (large: boolean, wide: boolean) => {
    await expect(aa).toHaveAttribute('aria-pressed', String(large));
    const size = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    }));
    expect(size.scrollWidth).toBeLessThanOrEqual(size.innerWidth);
    expect(size.scrollHeight).toBeLessThanOrEqual(size.innerHeight);
    await expect(page.getByRole('contentinfo')).toBeInViewport({ ratio: 1 });
    await expect(page.getByText('No run in progress')).toBeInViewport({ ratio: 1 });
    await expect(aa).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('region', { name: 'Map' })).toBeInViewport({ ratio: 1 });
    await expect(list).toBeInViewport();
    await expect
      .poll(() =>
        list.evaluate((element) => {
          const selected = element.querySelector('[aria-pressed="true"]');
          if (selected === null) return true;
          const outer = element.getBoundingClientRect();
          const inner = selected.getBoundingClientRect();
          return inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1;
        }),
      )
      .toBe(true);
    if (fiveSecond && !wide && !large) {
      const inView = await list.evaluate((element) => {
        let column: HTMLElement | null = element.parentElement;
        while (column !== null && !/(auto|scroll)/.test(getComputedStyle(column).overflowY)) {
          column = column.parentElement;
        }
        const box = element.getBoundingClientRect();
        return {
          columnScrolled: column === null ? 0 : column.scrollTop,
          top: box.top >= 0,
          bottom: box.bottom <= window.innerHeight,
        };
      });
      expect(inView).toEqual({ columnScrolled: 0, top: true, bottom: true });
      await expect(list.getByText(/ CHF$/).first()).toBeInViewport({ ratio: 1 });
      await expect(list.getByText('Cheapest', { exact: true }).first()).toBeInViewport({
        ratio: 1,
      });
    }
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await holds(false, true);
  await page.setViewportSize({ width: 1024, height: 768 });
  await holds(false, false);
  await aa.click();
  await holds(true, false);
  await aa.click();
  await expect(aa).toHaveAttribute('aria-pressed', 'false');
}

/** S-3's held view: `holds` checks the sizes and the charts, as `holdsAtS3Sizes` below says. */
function s3Holds(page: Page) {
  const aa = page.getByRole('button', { name: 'Larger text for a projector' });
  const main = page.getByRole('main');
  const lead = main.getByRole('region', { name: 'Bike price per ride, slot by slot' });
  const modal = main.getByRole('region', {
    name: /^Modal split per slot, flat price and Version /,
  });
  const heading = main.getByRole('heading', { name: /^Results for full day · Version / });

  /** The columns of a chart: on one line; `scrolls`: whether they scroll sideways; the selected slot in view. */
  const chartHolds = async (count: number, scrolls: boolean) => {
    const leadColumns = lead.getByRole('button', { name: /^\d{2}:\d{2} · / });
    // The slots' pairs of bars, not the legend's modes.
    const modalColumns = modal.getByRole('listitem').filter({ hasText: /\d{2}:\d{2}/ });
    await expect(leadColumns).toHaveCount(count);
    await expect(modalColumns).toHaveCount(count);
    for (const columns of [leadColumns, modalColumns]) {
      const tops = await columns.evaluateAll((cells) =>
        cells.map((cell) => Math.round(cell.getBoundingClientRect().top)),
      );
      expect(new Set(tops).size).toBe(1);
      const overflow = await columns
        .first()
        .evaluate((cell) =>
          cell.parentElement === null
            ? 0
            : cell.parentElement.scrollWidth - cell.parentElement.clientWidth,
        );
      expect(overflow > 0).toBe(scrolls);
    }
    await expect
      .poll(() =>
        leadColumns.first().evaluate((cell) => {
          const list = cell.parentElement;
          const selected = list?.querySelector('[data-selected="true"]');
          const outer = list?.getBoundingClientRect();
          const inner = selected?.getBoundingClientRect();
          if (outer === undefined || inner === undefined) return false;
          return inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
        }),
      )
      .toBe(true);
  };

  /** The current size: no page scroll, the card, the footer and the run line in view, the charts as `chartHolds`. */
  const holds = async (
    runLine: string | RegExp,
    count: number,
    scrolls: boolean,
    large: boolean,
    wide: boolean,
  ) => {
    await expect(aa).toHaveAttribute('aria-pressed', String(large));
    const size = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    }));
    expect(size.scrollWidth).toBeLessThanOrEqual(size.innerWidth);
    expect(size.scrollHeight).toBeLessThanOrEqual(size.innerHeight);
    await expect(page.getByRole('contentinfo')).toBeInViewport({ ratio: 1 });
    await expect(page.getByText(runLine)).toBeInViewport({ ratio: 1 });
    await expect(heading).toBeInViewport();
    // 25 slots fit at 1440 px; they scroll sideways at 1024 px.
    await chartHolds(count, scrolls && !wide);
  };

  /** At 1440 px, 1024 px and 1024 px with Aa, as `holds` says. */
  const holdsAtS3Sizes = async (runLine: string | RegExp, count: number, scrolls: boolean) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await holds(runLine, count, scrolls, false, true);
    await page.setViewportSize({ width: 1024, height: 768 });
    await holds(runLine, count, scrolls, false, false);
    await aa.click();
    await holds(runLine, count, scrolls, true, false);
    await aa.click();
    await expect(aa).toHaveAttribute('aria-pressed', 'false');
  };

  /** At one of the three sizes only, as `holds` says. */
  const holdsAtS3Size = (
    runLine: string | RegExp,
    count: number,
    scrolls: boolean,
    size: HeldSize,
  ) =>
    atSize(page, size, () =>
      holds(runLine, count, scrolls, size.large, size.viewport.width === 1440),
    );

  return { main, lead, heading, holdsAtS3Sizes, holdsAtS3Size };
}

/**
 * S-4 with the slot selector's list open, at one of 1440 px, 1024 px and 1024 px with Aa: no page
 * scroll; the footer, the run line, the selector, the title and the selected option in view, that
 * option within its list (a 25-slot list scrolls to it). The list closes on any click outside it,
 * Aa included: it is opened once the size is set and closed after.
 */
async function s4HoldsWithListOpen(page: Page, slot: string, at: HeldSize) {
  const aa = page.getByRole('button', { name: 'Larger text for a projector' });
  const selector = page.getByRole('group', { name: 'Time slot' });
  const list = page.getByRole('listbox', { name: 'Time slot' });
  const title = page
    .getByRole('main')
    .getByRole('heading', { level: 2, name: /^Results per time slot · / });
  const holds = async (large: boolean) => {
    await expect(aa).toHaveAttribute('aria-pressed', String(large));
    await selector.getByRole('button', { name: clock(slot) }).click();
    await expect(list).toBeVisible();
    const size = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    }));
    expect(size.scrollWidth).toBeLessThanOrEqual(size.innerWidth);
    expect(size.scrollHeight).toBeLessThanOrEqual(size.innerHeight);
    await expect(page.getByRole('contentinfo')).toBeInViewport({ ratio: 1 });
    await expect(page.getByText('No run in progress')).toBeInViewport({ ratio: 1 });
    await expect(selector).toBeInViewport({ ratio: 1 });
    await expect(title).toBeInViewport();
    const selected = list.getByRole('option', { selected: true });
    await expect(selected).toHaveText(new RegExp(`^${clock(slot)}`));
    await expect(selected).toBeInViewport({ ratio: 1 });
    await expect
      .poll(() =>
        selected.evaluate((option) => {
          const outer = option.parentElement?.getBoundingClientRect();
          const inner = option.getBoundingClientRect();
          return (
            outer !== undefined && inner.top >= outer.top - 1 && inner.bottom <= outer.bottom + 1
          );
        }),
      )
      .toBe(true);
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
  };
  await atSize(page, at, () => holds(at.large));
}

/**
 * S-5 at one of 1440 px, 1024 px and 1024 px with Aa: no page scroll; the footer and the run line
 * in view; the day lines' axis on one line, scrolling sideways (`scrolls`) with the green slot line
 * in view; at 1024 px (without Aa) the five-second test: the day lines with their flat line and
 * the insight title (when `titled`) in view without scrolling the card.
 */
async function s5Holds(page: Page, scrolls: boolean, titled: boolean, at: HeldSize) {
  const aa = page.getByRole('button', { name: 'Larger text for a projector' });
  const main = page.getByRole('main');
  const dayLines = main.getByTestId('compare-day-lines');
  const holds = async (large: boolean, wide: boolean) => {
    await expect(aa).toHaveAttribute('aria-pressed', String(large));
    const size = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
    }));
    expect(size.scrollWidth).toBeLessThanOrEqual(size.innerWidth);
    expect(size.scrollHeight).toBeLessThanOrEqual(size.innerHeight);
    await expect(page.getByRole('contentinfo')).toBeInViewport({ ratio: 1 });
    await expect(page.getByText('No run in progress')).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('group', { name: 'Time slot' })).toBeInViewport({ ratio: 1 });
    // The axis: every slot time on one line; the chart's box scrolls sideways or not, the
    // green slot line in it either way.
    const axis = await dayLines.evaluate((element) => {
      const box = element.querySelector('[data-kind="slot"]')?.closest('div');
      const line = element.querySelector('[data-kind="slot"]')?.getBoundingClientRect();
      const outer = box?.getBoundingClientRect();
      const tops = Array.from(element.querySelectorAll('[data-kind="time"]')).map((item) =>
        Math.round(item.getBoundingClientRect().top),
      );
      return {
        lines: new Set(tops).size,
        scrolls: box === null || box === undefined ? false : box.scrollWidth > box.clientWidth,
        slotInBox:
          line !== undefined &&
          outer !== undefined &&
          line.left >= outer.left - 1 &&
          line.right <= outer.right + 1,
      };
    });
    expect(axis).toEqual({ lines: 1, scrolls, slotInBox: true });
    if (!wide && !large) {
      // The five-second test at 1024 px: the chart with its flat line, the green line and the
      // insight title in view without scrolling the card.
      const inView = await dayLines.evaluate((element) =>
        ['[data-kind="flat"]', '[data-kind="slot"]'].map((selector) => {
          const rect = element.querySelector(selector)?.getBoundingClientRect();
          return rect !== undefined && rect.top >= 0 && rect.bottom <= window.innerHeight;
        }),
      );
      expect(inView).toEqual([true, true]);
      if (titled)
        await expect(main.getByRole('heading', { level: 2 })).toBeInViewport({ ratio: 1 });
    }
  };
  await atSize(page, at, () => holds(at.large, at.viewport.width === 1440));
}

/**
 * S-3's 13-slot data: two versions on one date, the second's routes kept ("reused") and its 09:00
 * failing at the pricing model ("failed"); returns the second's letter.
 */
async function s3AdvancedVersions(
  request: APIRequestContext,
  control: TestControl,
): Promise<{ version: string; letter: string }> {
  const { version } = await buildFakeInstance(request, control, 985);
  const thirteenSlots = { date: '2025-03-10', from: '0600', to: '1800', every: 60 };
  const first = await createPricingVersion(request, version, { day: thirteenSlots });
  const firstRun = (await (
    await request.post(`/api/v1/pricing-versions/${first.id}/runs`)
  ).json()) as { id: string };
  await waitForRun(request, firstRun.id, 'succeeded');
  await control.setPricingModel({
    fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
  });
  const second = await createPricingVersion(request, version, { day: thirteenSlots });
  const changed = await request.patch(`/api/v1/pricing-versions/${second.id}`, {
    data: { lowest_price_chf: 0.5 },
  });
  expect(changed.status()).toBe(200);
  const secondRun = (await (
    await request.post(`/api/v1/pricing-versions/${second.id}/runs`)
  ).json()) as { id: string };
  await waitForRun(request, secondRun.id, 'succeeded');
  await control.setPricingModel({});
  return { version, letter: second.letter };
}

/**
 * S-3's Advanced tables at one size. At 1024 px: the header cells on one line, the slot-by-slot
 * table in its box, the page held; the reliability table (one column per slot) keeps 13 slots in
 * its box and scrolls sideways with 25; with Aa, its slots stay on one line and only its box may
 * scroll. At 1440 px the tables are not checked.
 */
async function s3TablesHoldAt(page: Page, at: HeldSize, slots: 13 | 25) {
  if (at.viewport.width !== 1024) return;
  const aa = page.getByRole('button', { name: 'Larger text for a projector' });
  const main = page.getByRole('main');
  const slotBySlot = main.getByRole('table', { name: 'Slot by slot' });
  const reliability = main.getByRole('table', { name: 'Reliability' });
  const overflowOf = (table: typeof reliability) =>
    table.evaluate((element) =>
      element.parentElement === null
        ? 0
        : element.parentElement.scrollWidth - element.parentElement.clientWidth,
    );
  await atSize(page, at, async () => {
    await expect(aa).toHaveAttribute('aria-pressed', String(at.large));
    for (const table of [slotBySlot, reliability]) {
      const tops = await table
        .getByRole('row')
        .first()
        .getByRole('columnheader')
        .evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().top)));
      expect(new Set(tops).size).toBe(1);
    }
    expect(await overflowOf(slotBySlot)).toBe(0);
    const size = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(size.scrollWidth).toBeLessThanOrEqual(size.innerWidth);
    if (!at.large) expect((await overflowOf(reliability)) > 0).toBe(slots === 25);
  });
}

/**
 * One size of S-4: `list`, the size the slot selector's list is held at open (null: none);
 * `views`, the sizes of `holdsAtEverySize` held with Aa on (`large`) or off.
 */
interface S4Size {
  name: string;
  list: HeldSize | null;
  views: { width: number; height: number }[];
  large: boolean;
}

const S4_SIZES: S4Size[] = [
  { name: '1440 px', list: AT_1440, views: [AT_1440.viewport], large: false },
  { name: '1440 px with Aa', list: null, views: [AT_1440.viewport], large: true },
  { name: '1280 px and 1280 × 720', list: null, views: viewports.slice(1), large: false },
  { name: '1280 px and 1280 × 720 with Aa', list: null, views: viewports.slice(1), large: true },
  { name: '1024 px', list: AT_1024, views: [], large: false },
  { name: '1024 px with Aa', list: AT_1024_AA, views: [], large: true },
];

/** S-4's data: 13 slots, 06:00 to 18:00 every hour, with 09:00 failed. */
async function s4Version(
  request: APIRequestContext,
  control: TestControl,
): Promise<{ version: string; letter: string }> {
  const { version } = await buildFakeInstance(request, control, 933);
  const thirteen = await runDayWithFailedSlot(request, control, version, { name: 'Day' });
  return { version, letter: thirteen.letter };
}

/** S-4 at the slot shown, at one of its sizes: the views, then the list open. */
async function s4Holds(page: Page, size: S4Size, slot: string) {
  await holdsAtSizes(page, page.getByRole('main'), size.views, size.large);
  if (size.list !== null) await s4HoldsWithListOpen(page, slot, size.list);
}

/**
 * At 1024 px without Aa, with 08:00 shown: "not priced" struck through and written, never colour
 * alone; the five-second test, the insight title and both simulated bars in view.
 */
async function s4FiveSecondHolds(page: Page, size: S4Size) {
  if (size.list !== AT_1024) return;
  // "not priced" is struck through and written, never colour alone.
  await page
    .getByRole('group', { name: 'Time slot' })
    .getByRole('button', { name: '08:00' })
    .click();
  const notPriced = page.getByRole('option', { name: '09:00 · not priced' });
  expect(await notPriced.evaluate((item) => getComputedStyle(item).textDecorationLine)).toBe(
    'line-through',
  );
  await page.keyboard.press('Escape');
  // The five-second test at 1024 px: the insight title and both simulated bars in view.
  await page.setViewportSize(AT_1024.viewport);
  const simulation = page.getByTestId('simulation-group');
  await expect(simulation.getByRole('heading', { level: 2 })).toBeInViewport({ ratio: 1 });
  for (const bar of await simulation.getByRole('img').all()) {
    await expect(bar).toBeInViewport({ ratio: 1 });
  }
}

/**
 * S-5's data: A, 13 slots every hour on a Tuesday, 09:00 failed; B, every 30 min on a Saturday
 * (13 + 5 slot times); with `withC`, C, every 15 min on the Tuesday from 08:15 to 11:45, so the
 * three together have more than 25 slot times (26) and all three have 11:00. C is run only for the
 * states that read it: each run costs the fake worker about 0.4 s per slot.
 */
async function s5Versions(
  request: APIRequestContext,
  control: TestControl,
  withC: boolean,
): Promise<string> {
  const { version } = await buildFakeInstance(request, control, 988);
  await runDayWithFailedSlot(request, control, version, {
    name: 'Day',
    day: { date: '2025-03-11', from: '0600', to: '1800', every: 60 },
  });
  await finishVersionOn(request, version, {
    date: '2025-03-15',
    from: '0700',
    to: '1200',
    every: 30,
  });
  if (withC) {
    await finishVersionOn(request, version, {
      date: '2025-03-11',
      from: '0815',
      to: '1145',
      every: 15,
    });
  }
  return version;
}

const HELD_SIZES = [
  { name: '1440 px', at: AT_1440 },
  { name: '1024 px', at: AT_1024 },
  { name: '1024 px with Aa', at: AT_1024_AA },
];

// One scenario per group of states, each with its own data: a scenario that held every view
// grew with each story past the 30 s test timeout on CI.
test.describe('Lab', () => {
  test('Lab · the empty Lab and the L-1 forms hold at 1440, 1280 and 1280 × 720 with Aa', async ({
    page,
    request,
    control,
  }) => {
    await page.goto('/#/lab');
    await expect(page.getByRole('main')).toBeVisible();

    await holdsAtEverySize(page, null);

    // The new-instance form, then the edit and rule-broken states of a built instance.
    const datasetId = await control.insertCityDataset();
    await awaitPackageDefaults(request, datasetId);
    await page.goto('/#/lab');
    await page.getByRole('button', { name: '+ New', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'New city instance' })).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));

    const name = page.getByRole('textbox', { name: 'Name', exact: true });
    await name.fill('Geneva 2 km');
    await name.press('Enter');
    await expect(
      page.getByRole('heading', { name: 'Geneva 2 km · new version (draft)' }),
    ).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));

    const { version } = await buildFakeInstance(request, control);
    await page.goto(`/#/lab/${version}`);
    // The page was loaded before this instance existed: read the menu again.
    await page.reload();
    await page.getByRole('button', { name: 'Edit as a new version' }).click();
    await expect(
      page.getByRole('heading', { name: 'Geneva 3 km · new version (draft)' }),
    ).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));

    await page.getByRole('textbox', { name: 'Grouping distance', exact: true }).fill('1000');
    await expect(page.getByText('One rule is not met.')).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));
  });

  test('Lab · the L-1 run states and delete confirmations hold at 1440, 1280 and 1280 × 720 with Aa', async ({
    page,
    request,
    control,
  }) => {
    // The building, queued, failed and cancelled states: one run held at its hubs step, a
    // second instance queued behind it.
    await control.setPricingModel({ hold_at: 'hubs' });
    const first = await queueFakeInstance(request, control, {
      name: 'Geneva 4 km',
      minOdDistanceM: 990,
    });
    await queueFakeInstance(request, control, {
      name: 'Geneva 5 km',
      minOdDistanceM: 995,
      datasetId: first.datasetId,
    });
    const buildingLine = /^● Geneva 4 km v1 building · /;
    await page.goto(`/#/lab/${first.version}`);
    await page.reload();
    await expect(page.getByRole('list', { name: 'Build steps' })).toBeVisible({
      timeout: 30_000,
    });
    await holdsAtEverySize(page, page.getByRole('main'), buildingLine);

    await page.goto('/#/lab/geneva-5km.v1');
    await page.reload();
    await expect(
      page.getByText(/^Queued, 2nd in line: Geneva 4 km v1 is building\./),
    ).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'), buildingLine);

    await page.getByRole('button', { name: 'Remove from the queue' }).click();
    await page.getByRole('button', { name: 'Remove from the queue' }).click();
    await expect(
      page.getByText(
        /^Run cancelled during Area on \d{1,2} [A-Z][a-z]{2} \d{4}\. Steps before it are kept\.$/,
      ),
    ).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'), buildingLine);

    // The held run goes on to a failure at its hubs step.
    await control.setPricingModel({ fail_at: { step: 'hubs', code: 'stage_error' } });
    await control.releaseRun(first.runId);
    await page.goto(`/#/lab/${first.version}`);
    await expect(
      page.getByText(
        /^✕ Hubs failed: an error stopped the step\. The details are in the run's log\./,
      ),
    ).toBeVisible({ timeout: 30_000 });
    await holdsAtEverySize(page, page.getByRole('main'));

    // The two delete confirmations, open: L-1's (this version) and the menu row's (the instance).
    await page.getByRole('main').getByRole('button', { name: 'Delete…' }).click();
    await expect(
      page.getByText(/^Delete Geneva 4 km v1\? This removes the instance version\./),
    ).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));
    await page.getByRole('button', { name: 'Keep' }).click();

    const menu = page.getByRole('complementary', { name: 'Menu' });
    await menu.getByRole('button', { name: 'Delete…' }).click();
    await expect(
      page.getByText('Delete Geneva 4 km? This removes its 1 version (v1). This cannot be undone.'),
    ).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));
    await page.getByRole('button', { name: 'Keep' }).click();
  });

  test('Lab · the delete confirmation of a used version and L-2 hold at 1440, 1280 and 1280 × 720 with Aa', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control);

    // The delete confirmation on a version used by pricing versions.
    await createPricingVersion(request, version);
    await createPricingVersion(request, version);
    await page.goto(`/#/lab/${version}`);
    await page.reload();
    await page.getByRole('main').getByRole('button', { name: 'Delete…' }).click();
    await expect(
      page.getByText(
        /^Delete Geneva 3 km v1\? This removes the instance version and its 2 pricing versions with their results \(A, B\)\./,
      ),
    ).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));
    await page.getByRole('button', { name: 'Keep' }).click();

    // L-2: a new version, the lowest price under the cost, and the details panel open.
    await page.goto(`/#/lab/${version}/pricing/A`);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Pricing goals' })).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'), 'No run in progress', false);

    await page.getByRole('textbox', { name: 'Lowest price of a ride' }).fill('0.40');
    await expect(page.getByText('Incentive: the lowest price is under the cost.')).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'), 'No run in progress', false);

    await page.getByRole('button', { name: 'ⓘ Explain step 2' }).click();
    await expect(page.getByRole('tab', { name: '2 Cost and price' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await holdsAtEverySize(page, page.getByRole('main'), 'No run in progress', false);
    await page.getByRole('tab', { name: '3 Weights' }).click();
    await holdsAtEverySize(page, page.getByRole('main'), 'No run in progress', false);
  });

  test('Lab · L-3, its loading state and the home page notes hold at 1440, 1280 and 1280 × 720 with Aa', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control);

    // L-3: the result of a finished version, and its loading state (the answer held until the
    // skeleton has been checked).
    const finished = await createPricingVersion(request, version);
    const finishedResult = await runToResult(request, finished.id);
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/pricing-versions/*/result', async (route) => {
      await held;
      await route.continue();
    });
    await page.goto(`/#/lab/${version}/result/${finished.letter}`);
    await page.reload();
    await expect(page.getByRole('status', { name: 'Loading' })).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'), 'No run in progress', false);
    release?.();
    await expect(page.getByText('Results per time slot · pipeline step 6')).toBeVisible();
    await expect(page.getByRole('status', { name: 'Loading' })).toHaveCount(0);
    // The action bar with "Use on the home page" between "Duplicate" and "Delete…".
    await expect(
      page.getByRole('main').getByRole('button', { name: 'Use on the home page' }),
    ).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));
    // The five-second test at 1024 px without Aa: the insight title and both simulated bars are
    // in view without scrolling the card.
    await page.setViewportSize({ width: 1024, height: 768 });
    const simulation = page.getByTestId('simulation-group');
    await expect(simulation.getByRole('heading', { level: 2 })).toBeInViewport({ ratio: 1 });
    for (const bar of await simulation.getByRole('img').all()) {
      await expect(bar).toBeInViewport({ ratio: 1 });
    }

    // With the showcase set, "Delete…" on L-1 and on the menu row shows its note.
    await page.unroute('**/api/v1/pricing-versions/*/result');
    await putShowcase(request, finished.id, finishedResult.slot);
    const homeNote = `Version ${finished.letter} of Geneva 3 km v1 is the home page's result: choose another one first.`;
    await page.goto(`/#/lab/${version}`);
    await page.reload();
    await page.getByRole('main').getByRole('button', { name: 'Delete…' }).click();
    await expect(page.getByRole('main').getByText(homeNote)).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));
    const menuAside = page.getByRole('complementary', { name: 'Menu' });
    await menuAside.getByRole('button', { name: 'Delete…' }).click();
    await expect(menuAside.getByText(homeNote)).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));
  });

  test('Lab · L-3 hub pairs and the hidden map hold at 1440, 1280 and 1280 × 720 with Aa', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control);
    const finished = await createPricingVersion(request, version);
    await runToResult(request, finished.id);
    await page.goto(`/#/lab/${version}/result/${finished.letter}`);
    await page.reload();
    await expect(page.getByText('Results per time slot · pipeline step 6')).toBeVisible();

    // L-3 hub pairs: the table open with a row open, then the map hidden.
    await page.getByRole('button', { name: /^Price and flow per hub pair \(/ }).click();
    const pairRows = page.getByRole('row', { expanded: false });
    await expect(pairRows.first()).toBeVisible();
    await pairRows.first().click();
    await expect(page.getByRole('table', { name: 'Offered bike options' })).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));
    await page.getByRole('button', { name: 'Hide map' }).click();
    await holdsAtEverySize(page, page.getByRole('main'), 'No run in progress', false);
    await page.getByRole('button', { name: 'Show map' }).click();

    // L-3 with Advanced view on: the card scrolls, the page does not. Off again for what follows.
    const advanced = page.getByRole('switch', { name: 'Advanced view' });
    await advanced.click();
    await expect(page.getByRole('heading', { level: 2, name: 'Advanced view' })).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'));
    await advanced.click();
    await expect(page.getByRole('heading', { level: 2, name: 'Advanced view' })).toHaveCount(0);
  });

  test('Lab · L-4 off and with two versions holds at 1440, 1280 and 1280 × 720 with Aa', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, 920);
    const main = page.getByRole('main');

    // The off state: one finished version only, the menu item opens it in place.
    await finishVersion(request, version, 'Baseline');
    await page.goto(`/#/lab/${version}`);
    await page.reload();
    await page.getByRole('button', { name: 'Compare versions', exact: true }).click();
    await expect(
      main.getByText('Compare needs two pricing versions of this city instance.'),
    ).toBeVisible();
    await holdsAtEverySize(page, main);

    // Two versions.
    await finishVersion(request, version, 'Heavier ridership', { ridership_weight: 20 });
    await page.goto(`/#/lab/${version}/compare/A,B`);
    await page.reload();
    await expect(main.getByTestId('compare-table')).toBeVisible();
    await expect(main.getByRole('heading', { level: 2 })).toHaveText(
      /^At 08:30, in the simulation, /,
    );
    await holdsAtEverySize(page, main);
  });

  test('Lab · L-4 with three versions, the difference table and Advanced view holds at 1440, 1280 and 1280 × 720 with Aa', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, 920);
    const main = page.getByRole('main');
    await finishVersion(request, version, 'Baseline');
    await finishVersion(request, version, 'Heavier ridership', { ridership_weight: 20 });
    await finishVersion(request, version, 'Higher floor', { lowest_price_chf: 0.9 });

    // Three versions.
    await page.goto(`/#/lab/${version}/compare/A,B,C`);
    await page.reload();
    await expect(main.getByTestId('compare-table').getByRole('columnheader')).toHaveCount(5);
    await holdsAtEverySize(page, main);

    // Three versions, with the difference table and the map's panel.
    await page.goto(`/#/lab/${version}/compare/A,B,C`);
    await page.reload();
    await expect(
      main.getByRole('heading', { name: /^Hub pairs where the mean bike price differs most/ }),
    ).toBeVisible();
    await expect(page.getByRole('group', { name: 'Map legend' })).toBeVisible();
    const exportButton = main.getByRole('button', { name: 'Export the table (CSV)' });
    await expect(exportButton).toBeVisible();
    await expect(exportButton).toBeEnabled();
    await holdsAtEverySize(page, main);

    // Advanced view on: the solver's rows join the table; the page still does not scroll.
    const advanced = main.getByRole('switch', { name: 'Advanced view' });
    await advanced.click();
    await expect(main.getByText('= Objective value')).toBeVisible();
    await holdsAtEverySize(page, main);
    await advanced.click();
    await expect(main.getByText('= Objective value')).toHaveCount(0);
  });

  test('Lab · L-4 with one solve shared and with four versions holds at 1440, 1280 and 1280 × 720 with Aa', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, 920);
    const main = page.getByRole('main');
    await finishVersion(request, version, 'Baseline');
    await finishVersion(request, version, 'Heavier ridership', { ridership_weight: 20 });
    await finishVersion(request, version, 'Higher floor', { lowest_price_chf: 0.9 });
    await finishVersion(request, version, 'Dearer flat price', {
      ridership_weight: 20,
      flat_price_per_ride_chf: 1.5,
    });

    // Two versions with the same pricing model result: the sentence takes the table's place.
    await page.goto(`/#/lab/${version}/compare/B,D`);
    await page.reload();
    await expect(
      main.getByText(
        'Versions B and D have the same pricing model result: no hub pair price differs.',
      ),
    ).toBeVisible();
    await holdsAtEverySize(page, main);

    // Four versions with two flat columns: the table scrolls sideways inside the card, the bars
    // wrap, the page does not scroll.
    await page.goto(`/#/lab/${version}/compare/A,B,C,D`);
    await page.reload();
    const table = main.getByTestId('compare-table');
    await expect(table.getByRole('columnheader')).toHaveCount(7);
    await expect(table.getByRole('columnheader').nth(1)).toHaveText(/^Flat price 1\.00 CHF · for /);
    await holdsAtEverySize(page, main);

    await page.setViewportSize({ width: 1280, height: 720 });
    // Every size ends with Aa off: switch it on for the last check.
    await page.getByRole('button', { name: 'Larger text for a projector' }).click();
    const scrolled = await table.evaluate((element) => ({
      scrollable: element.scrollWidth > element.clientWidth,
      page: document.documentElement.scrollWidth <= window.innerWidth,
    }));
    expect(scrolled).toEqual({ scrollable: true, page: true });
    // The row labels stay fixed while the table scrolls sideways.
    const label = table.getByTestId('row-label-simulated-share_car');
    const before = await label.boundingBox();
    await table.evaluate((element) => {
      element.scrollLeft = element.scrollWidth;
    });
    const after = await label.boundingBox();
    expect(after?.x).toBe(before?.x);
    // The bars wrap into rows instead of leaving the card.
    const tops = await main
      .getByRole('list', { name: 'Simulated split of the travellers' })
      .getByRole('img')
      .evaluateAll(
        (bars) => new Set(bars.map((bar) => Math.round(bar.getBoundingClientRect().top))).size,
      );
    expect(tops).toBeGreaterThan(1);
  });

  // S-6's states hold in four scenarios (one would pass the 30 s test timeout on CI): before a
  // trip, 07:00 chosen after 06:00 and a version switched; the options and the route drawn; 12:00
  // with no bike option and no price; a 25-slot version.
  test('Lab · every S-6 state holds at 1440, 1024 and 1024 with Aa · before a trip, 07:00 chosen after 06:00 and switched', async ({
    page,
    request,
    control,
  }) => {
    const version = await twoTravellerVersions(request, control);
    const main = page.getByRole('main');
    const rows = main.getByRole('list', { name: 'Leave at' }).getByRole('button');

    // Before a trip: the times only.
    await page.goto(`/#/lab/traveller/${version}/A`);
    await page.reload();
    await expect(main.getByRole('combobox', { name: 'Pricing version' })).toHaveValue(
      `${version}.A`,
    );
    await expect(main.getByText('Choose a trip to see its price at each time.')).toBeVisible();
    await expect(rows).toHaveCount(13);
    await s6Holds(page, false);

    // A trip chosen: every slot's price and the cheapest marked; the five-second test.
    const [from, to] = await pricedPair(request, version, `${version}.A`);
    await chooseTrip(page, from, to);
    await expect(rows.first()).toContainText(' CHF');
    await s6Holds(page, true);

    // 07:00 chosen after 06:00: the cards strike 06:00's prices through.
    await rows.first().click();
    await expect(
      main.getByText('Mon 10 Mar 2025 · 06:00 · Version A · prices hold until 07:00'),
    ).toBeVisible();
    await rows.nth(1).click();
    await expect(
      main.getByText('Mon 10 Mar 2025 · 07:00 · Version A · prices hold until 08:00'),
    ).toBeVisible();
    await expect(main.getByRole('deletion').first()).toHaveText(/^06:00: /);
    await s6Holds(page, false);

    // Switched: version B at 07:00, version A's prices struck through.
    await main.getByRole('combobox', { name: 'Pricing version' }).selectOption(`${version}.B`);
    await expect(
      main.getByText('Mon 10 Mar 2025 · 07:00 · Version B · prices hold until 08:00'),
    ).toBeVisible();
    await expect(main.getByRole('deletion').first()).toBeVisible();
    await s6Holds(page, false);
  });

  test('Lab · every S-6 state holds at 1440, 1024 and 1024 with Aa · the options and the route drawn', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, 912);
    const day = await finishVersionOn(request, version, THIRTEEN_SLOT_DAY, 'Baseline');
    const main = page.getByRole('main');
    await page.goto(`/#/lab/traveller/${version}/${day.letter}?period=0700`);
    await page.reload();

    // Options: the three cards and the notes under them, on the pair the fake city gives three
    // PT + bike options, with the list of the other two open.
    const [otherFrom, otherTo] = await pairWithOtherBikeOptions(request, version, day.id);
    await chooseTrip(page, otherFrom, otherTo);
    await expect(main.getByText(/^Durations and legs are those of the hub pair/)).toBeVisible();
    await main.getByRole('button', { name: '+ 2 other bike options offered' }).click();
    await expect(
      main.getByRole('button', { name: '+ 2 other bike options offered' }),
    ).toHaveAttribute('aria-expanded', 'true');
    await s6Holds(page, false);

    // Route drawn: the PT + bike card is pressed, its legs are listed and the legend shows.
    const bikeCard = main.getByTestId('card-pt_bike');
    await expect(bikeCard.getByRole('button', { pressed: true })).toBeVisible();
    await expect(bikeCard.getByRole('list', { name: 'Legs' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Map legend' })).toContainText(
      'straight lines between stops.',
    );
    await s6Holds(page, false);
  });

  test('Lab · every S-6 state holds at 1440, 1024 and 1024 with Aa · 12:00 with no bike option and no price', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, 912);
    const day = await finishVersionOn(request, version, THIRTEEN_SLOT_DAY, 'Baseline');
    const main = page.getByRole('main');
    await page.goto(`/#/lab/traveller/${version}/${day.letter}?period=1200`);
    await page.reload();

    // 12:00 with no bike option: the row says so, the bike card's place too.
    const [noBikeFrom, noBikeTo] = await noBikePair(request, version, day.id);
    await chooseTrip(page, noBikeFrom, noBikeTo);
    await expect(
      main.getByText(
        `No bike option at this time: the pricing model offers none on this hub pair at 12:00 in Version ${day.letter}.`,
      ),
    ).toBeVisible();
    await expect(main.getByText('no bike option at this time').first()).toBeVisible();
    await s6Holds(page, false);

    // No price: two stops of one hub.
    const [sameA, sameB] = await sameHubPair(request, version);
    await chooseTrip(page, sameA, sameB);
    await expect(main.getByRole('status')).toContainText('both points are in hub');
    await s6Holds(page, false);
  });

  test('Lab · every S-6 state holds at 1440, 1024 and 1024 with Aa · a 25-slot version', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, 912);
    const many = await finishVersionOn(
      request,
      version,
      { date: '2025-03-10', from: '0600', to: '1800', every: 30 },
      'Every 30 min',
    );
    const main = page.getByRole('main');
    const rows = main.getByRole('list', { name: 'Leave at' }).getByRole('button');
    // The last slot selected by the link: the list scrolls to it.
    await page.goto(`/#/lab/traveller/${version}/${many.letter}?period=1800`);
    await page.reload();
    await expect(rows).toHaveCount(25);
    const [from, to] = await pricedPair(request, version, many.id);
    await chooseTrip(page, from, to);
    await expect(rows.last()).toHaveAttribute('aria-pressed', 'true');
    await expect(rows.last()).toContainText(' CHF');
    await s6Holds(page, false);
  });

  test('Lab · every L-2 run state holds at 1440, 1280 and 1280 × 720 with Aa', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control);
    await createPricingVersion(request, version);
    await createPricingVersion(request, version);

    // L-2 running, queued, the cancel confirmation, cancelled and failed: Version A held at its
    // pricing model step, Version B queued behind it.
    await control.setPricingModel({ hold_at: 'pricing_model' });
    const [versionA, versionB] = [`${version}.A`, `${version}.B`];
    const runA = (await (await runPricingVersion(request, versionA)).json()) as { id: string };
    expect((await runPricingVersion(request, versionB)).status()).toBe(202);
    const runningLine = /^● Version A · slot 1 of 1 · 08:30 · /;
    await page.goto(`/#/lab/${version}/pricing/A`);
    await page.reload();
    // S-2: Version A's heading and its panel's running pricing model with its elapsed time.
    await expect(page.getByRole('heading', { name: 'Slot 1 of 1 · 08:30' })).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      page
        .getByRole('region', { name: '08:30 · in progress' })
        .getByRole('listitem')
        .filter({ hasText: 'Pricing model' }),
    ).toHaveText(/^Pricing model (\d+ min )?\d+ s$/);
    await holdsAtEverySize(page, page.getByRole('main'), runningLine, false);

    await page.getByRole('button', { name: 'Cancel the run…' }).click();
    await expect(page.getByRole('button', { name: 'Cancel the run' })).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'), runningLine, false);
    await page.getByRole('button', { name: 'Keep running' }).click();

    await page.goto(`/#/lab/${version}/pricing/B`);
    await page.reload();
    await expect(page.getByText(/^Queued, 2nd in line: Version A is running\./)).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'), runningLine, false);
    await page.getByRole('button', { name: 'Remove from the queue' }).click();
    await expect(page.getByRole('button', { name: 'Keep', exact: true })).toBeVisible();
    await holdsAtEverySize(page, page.getByRole('main'), runningLine, false);
    await page.getByRole('button', { name: 'Remove from the queue' }).click();
    // Removed before any claim (card 7d): no step was stopped, so no cancelled-card line; the
    // version runs again or is duplicated.
    const menu = page.getByRole('complementary', { name: 'Menu' });
    await expect(menu.getByRole('button', { name: /^Version B cancelled$/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Run again', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Duplicate' })).toBeVisible();
    await expect(page.getByText(/Run cancelled during/)).toHaveCount(0);
    await holdsAtEverySize(page, page.getByRole('main'), runningLine, false);

    // Version A's held step fails once it is released (card 7b).
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution' },
    });
    await control.releaseRun(runA.id);
    await page.goto(`/#/lab/${version}/pricing/A`);
    await expect(page.getByText('08:30 failed: the pricing model found no solution.')).toBeVisible({
      timeout: 30_000,
    });
    await holdsAtEverySize(page, page.getByRole('main'), 'No run in progress', false);
  });

  test("Lab · S-2 running, ended with a failed slot, running one slot again and failed, and the menu's day rows hold at 1440, 1024 and 1024 with Aa", async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, 980);
    const aa = page.getByRole('button', { name: 'Larger text for a projector' });
    const main = page.getByRole('main');
    const menu = page.getByRole('complementary', { name: 'Menu' });
    const strip = main.getByRole('list', { name: 'Time slots of the day' });

    /** At 1440 px, 1024 px and 1024 px with Aa: no page scroll, the card, the footer and the run line in view, every cell on one line with its symbol and word. */
    const holdsAtS2Sizes = async (runLine: string | RegExp) => {
      const holds = async (large: boolean) => {
        await expect(aa).toHaveAttribute('aria-pressed', String(large));
        const size = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          scrollHeight: document.documentElement.scrollHeight,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
        }));
        expect(size.scrollWidth).toBeLessThanOrEqual(size.innerWidth);
        expect(size.scrollHeight).toBeLessThanOrEqual(size.innerHeight);
        await expect(page.getByRole('contentinfo')).toBeInViewport({ ratio: 1 });
        await expect(page.getByText(runLine)).toBeInViewport({ ratio: 1 });
        await expect(main).toBeInViewport();
        // Every state here has a strip: its cells on one line, each with its symbol and word.
        const tops = await strip
          .getByRole('listitem')
          .evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().top));
        expect(new Set(tops).size).toBe(1);
        for (const text of await strip.getByRole('listitem').allTextContents()) {
          expect(text).toMatch(/✓ done|● running|○ waiting|✕ failed|○ not priced/);
        }
      };
      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 1024, height: 768 },
      ]) {
        await page.setViewportSize(viewport);
        await holds(false);
      }
      await aa.click();
      await holds(true);
      await aa.click();
      await expect(aa).toHaveAttribute('aria-pressed', 'false');
    };

    // Running, one slot failed: 09:00 fails, 10:00 is held at its pricing model. Version B, one
    // slot at 09:00 with other goals, is queued behind it and fails at that slot (no slot priced).
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
      hold_at: 'pricing_model',
      hold_slot: '1000',
    });
    const day = await createPricingVersion(request, version, {
      day: { date: '2025-03-10', from: '0800', to: '1100', every: 60 },
    });
    const failed = await createPricingVersion(request, version, {
      day: { date: '2025-03-10', from: '0900', to: '0915', every: 60 },
    });
    const changed = await request.patch(`/api/v1/pricing-versions/${failed.id}`, {
      data: { lowest_price_chf: 0.5 },
    });
    expect(changed.status()).toBe(200);
    const run = (await (await request.post(`/api/v1/pricing-versions/${day.id}/runs`)).json()) as {
      id: string;
    };
    const failedRun = (await (
      await request.post(`/api/v1/pricing-versions/${failed.id}/runs`)
    ).json()) as { id: string };
    await page.goto(`/#/lab/${version}/pricing/A`);
    await page.reload();
    await expect(main.getByRole('heading', { name: /^Slot 3 of 4 · 10:00/ })).toBeVisible({
      timeout: 30_000,
    });
    await expect(menu.getByRole('button', { name: 'Version A ● running · 2 of 4' })).toBeVisible();
    await holdsAtS2Sizes(/^● Version A · slot 3 of 4 · 10:00 · /);

    // Ended with a failed slot.
    await control.releaseRun(run.id);
    await expect(
      main.getByRole('heading', { name: 'The day has ended · 3 of 4 slots priced' }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(menu.getByRole('button', { name: 'Version A ✓ result · 3 of 4' })).toBeVisible();
    await waitForRun(request, failedRun.id, 'failed');
    await holdsAtS2Sizes('No run in progress');

    // Running one slot again.
    await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0900' });
    await main.getByRole('button', { name: 'Run 09:00 again' }).click();
    await expect(main.getByRole('heading', { name: /^Running 09:00 again/ })).toBeVisible({
      timeout: 30_000,
    });
    await holdsAtS2Sizes(/^● Version A running · /);
    await control.releaseActiveRuns();

    // Failed: Version B's one slot failed, no slot priced.
    await page.goto(`/#/lab/${version}/pricing/B`);
    await expect(main.getByText('09:00 failed: the pricing model found no solution.')).toBeVisible({
      timeout: 30_000,
    });
    await expect(
      menu.getByRole('button', { name: 'Version B ✕ failed' }),
    ).toHaveAccessibleDescription('Mon 10 Mar 2025 · 09:00–09:15 · every 1 h');
    // Version A's slot ran again while Version B was open: the run line says its day is ready.
    await holdsAtS2Sizes(/^✓ Version A: day ready · 4 of 4 slots/);
  });

  test('Lab · Results for full day holds at 1440 px, 1024 px and 1024 px with Aa +30 %, with 13 slots on one line and 25 scrolling', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, 983);
    const { lead, heading, holdsAtS3Sizes } = s3Holds(page);

    // 13 slots, 06:00 to 18:00 every hour, and 25 slots every 30 min, each with 09:00 failed.
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
    });
    const thirteen = await createPricingVersion(request, version, {
      day: { date: '2025-03-10', from: '0600', to: '1800', every: 60 },
    });
    const many = await createPricingVersion(request, version, {
      day: { date: '2025-03-10', from: '0600', to: '1800', every: 30 },
    });
    const thirteenRun = (await (
      await request.post(`/api/v1/pricing-versions/${thirteen.id}/runs`)
    ).json()) as { id: string };
    const manyRun = (await (
      await request.post(`/api/v1/pricing-versions/${many.id}/runs`)
    ).json()) as { id: string };
    await waitForRun(request, thirteenRun.id, 'succeeded');
    await waitForRun(request, manyRun.id, 'succeeded');
    await page.goto(`/#/lab/${version}/day/${thirteen.letter}`);
    await page.reload();
    await expect(heading).toBeVisible();
    await expect(lead.getByRole('button', { name: /^09:00 · not priced/ })).toBeVisible();
    await holdsAtS3Sizes('No run in progress', 13, false);

    // 25 slots, the last slot selected by the link: kept in view.
    await page.goto(`/#/lab/${version}/day/${many.letter}?period=1800`);
    await page.reload();
    await expect(heading).toBeVisible();
    await expect(lead.getByRole('button', { name: /^18:00 · / })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await holdsAtS3Sizes('No run in progress', 25, true);
  });

  test('Lab · Results for full day with a slot running again and a migrated one-slot version holds at 1440 px, 1024 px and 1024 px with Aa +30 %', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, 984);
    const { main, lead, heading, holdsAtS3Sizes } = s3Holds(page);

    // A slot running again: a three-slot day whose 09:00 failed, then 09:00 held at its pricing model.
    await control.setPricingModel({
      fail_at: { step: 'pricing_model', code: 'solver_no_solution', slot: '0900' },
    });
    const day = await createPricingVersion(request, version, {
      day: { date: '2025-03-10', from: '0800', to: '1000', every: 60 },
    });
    const dayRun = (await (
      await request.post(`/api/v1/pricing-versions/${day.id}/runs`)
    ).json()) as { id: string };
    await waitForRun(request, dayRun.id, 'succeeded');
    await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0900' });
    const rerun = await request.post(`/api/v1/pricing-versions/${day.id}/slots/0900/runs`);
    expect(rerun.status()).toBe(202);
    await page.goto(`/#/lab/${version}/day/${day.letter}`);
    await page.reload();
    await expect(lead.getByRole('button', { name: /^09:00 · ● running again/ })).toBeVisible({
      timeout: 30_000,
    });
    await holdsAtS3Sizes(/^● Version A running · /, 3, false);
    await control.releaseActiveRuns();
    await control.setPricingModel({});

    // A migrated one-slot version, seeded as the migration leaves one priced before days.
    const migrated = await seedOnePeriodVersion(request, version, 'Migrated');
    await page.goto(`/#/lab/${version}/day/${migrated.letter}`);
    await page.reload();
    await expect(heading).toBeVisible();
    await expect(main.getByText(/Earlier one-period result/)).toBeVisible();
    await holdsAtS3Sizes('No run in progress', 1, false);
  });

  test("Lab · S-2's slot strip keeps 13 slots on one line at 1024 and scrolls 49 slots sideways with the running slot in view", async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, 981);
    const strip = page.getByRole('main').getByRole('list', { name: 'Time slots of the day' });
    await page.setViewportSize({ width: 1024, height: 768 });

    /** The cells on one line; `scrolls`: whether they scroll sideways; the running cell in view. */
    const holds = async (count: number, scrolls: boolean) => {
      await expect(strip.getByRole('listitem')).toHaveCount(count);
      const tops = await strip
        .getByRole('listitem')
        .evaluateAll((cells) => cells.map((cell) => cell.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
      const overflow = await strip.evaluate((list) => list.scrollWidth - list.clientWidth);
      expect(overflow > 0).toBe(scrolls);
      await expect
        .poll(() =>
          strip.evaluate((list) => {
            const running = list.querySelector('[data-state="running"]');
            const outer = list.getBoundingClientRect();
            const inner = running?.getBoundingClientRect();
            if (inner === undefined) return false;
            return inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
          }),
        )
        .toBe(true);
      const size = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(size.scrollWidth).toBeLessThanOrEqual(size.innerWidth);
    };

    // 13 slots, 06:00 to 18:00 every hour, held at the first slot's pricing model.
    await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '0600' });
    const thirteen = await createPricingVersion(request, version, {
      day: { date: '2025-03-10', from: '0600', to: '1800', every: 60 },
    });
    expect((await request.post(`/api/v1/pricing-versions/${thirteen.id}/runs`)).status()).toBe(202);
    await page.goto(`/#/lab/${version}/pricing/${thirteen.letter}`);
    await page.reload();
    await expect(page.getByRole('heading', { name: /^Slot 1 of 13 · 06:00/ })).toBeVisible({
      timeout: 30_000,
    });
    await holds(13, false);
    const [runningDay] = await control.activeRunIds();
    const cancelled = await request.put(`/api/v1/runs/${runningDay ?? ''}/cancellation`);
    expect(cancelled.ok()).toBe(true);
    await control.releaseActiveRuns();
    await waitForRun(request, runningDay ?? '', 'cancelled');

    // 49 slots, 06:00 to 18:00 every 15 min, held at the slot of 10:15, past the first cells in
    // view at 1024 px: it is kept in view.
    await control.setPricingModel({ hold_at: 'pricing_model', hold_slot: '1015' });
    const many = await createPricingVersion(request, version, {
      day: { date: '2025-03-10', from: '0600', to: '1800', every: 15 },
    });
    expect((await request.post(`/api/v1/pricing-versions/${many.id}/runs`)).status()).toBe(202);
    await page.goto(`/#/lab/${version}/pricing/${many.letter}`);
    await page.reload();
    await expect(page.getByRole('heading', { name: /^Slot 18 of 49 · 10:15/ })).toBeVisible({
      timeout: 60_000,
    });
    await holds(49, true);
    await control.releaseActiveRuns();
  });

  test("Lab · under reduced motion the running slot's pulse stops", async ({
    browser,
    baseURL,
    request,
    control,
  }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce', baseURL });
    const page = await context.newPage();
    const { version } = await buildFakeInstance(request, control, 982);
    await control.setPricingModel({ hold_at: 'pricing_model' });
    const day = await createPricingVersion(request, version, {
      day: { date: '2025-03-10', from: '0800', to: '0900', every: 60 },
    });
    expect((await request.post(`/api/v1/pricing-versions/${day.id}/runs`)).status()).toBe(202);
    await page.goto(`/#/lab/${version}/pricing/A`);
    await page.reload();
    const main = page.getByRole('main');
    const running = main
      .getByRole('list', { name: 'Time slots of the day' })
      .getByRole('listitem')
      .filter({ hasText: '● running' });
    await expect(running).toBeVisible({ timeout: 30_000 });

    // No animation or transition time on S-2: the cell's pulse, the panel's mark and the bar.
    const durations = await main.evaluate((card) =>
      Array.from(card.querySelectorAll('*')).flatMap((element) => {
        const style = getComputedStyle(element);
        return [style.transitionDuration, style.animationDuration];
      }),
    );
    expect(durations.length).toBeGreaterThan(0);
    for (const duration of durations) {
      expect(duration.split(',').every((part) => part.trim() === '0s')).toBe(true);
    }
    // The elapsed clock and the progress bar stay.
    const model = main
      .getByRole('region', { name: '08:00 · in progress' })
      .getByRole('listitem')
      .filter({ hasText: 'Pricing model' });
    const clock = async () => /(\d+) s$/.exec((await model.textContent()) ?? '')?.[1];
    const before = await clock();
    await expect.poll(clock, { message: 'the elapsed clock still ticks' }).not.toBe(before);
    await expect(main.getByRole('progressbar', { name: 'Slots ended' })).toBeVisible();
    await control.releaseActiveRuns();
    await context.close();
  });

  test('Lab · L-3 older rule, simulating and delete hold at 1440, 1280 and 1280 × 720 with Aa', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control);
    const draft = await createPricingVersion(request, version);
    await runToResult(request, draft.id);
    await waitForSimulationRule(request, 1);
    await control.setPricingModel({
      simulation_rule: { version: 2, price_weight: 0.6, time_weight: 0.4 },
      hold_at: 'traveller_simulation',
    });
    await waitForSimulationRule(request, 2);
    await page.goto(`/#/lab/${version}/result/A`);
    await page.reload();
    const main = page.getByRole('main');
    const box = page.getByTestId('older-rule');
    await expect(box).toBeVisible();

    // The older rule: the box above the simulation group and its action.
    await holdsAtEverySize(page, main);

    // The delete confirmation.
    await main.getByRole('button', { name: 'Delete…' }).click();
    await expect(main.getByRole('button', { name: 'Delete Version A' })).toBeVisible();
    await holdsAtEverySize(page, main);
    await main.getByRole('button', { name: 'Keep' }).click();

    // The off state: the runner is reported as not running.
    await page.route('**/api/v1/system-status', async (route) => {
      const answer = (await (await route.fetch()).json()) as Record<string, unknown>;
      await route.fulfill({
        json: {
          ...answer,
          can_simulate: {
            allowed: false,
            reasons: [{ component: 'runner', reason: 'No worker has reported.' }],
          },
        },
      });
    });
    await page.reload();
    await expect(
      box.getByText(/^Simulation is off: the runner is not running\./).first(),
    ).toBeVisible();
    await expect(box.getByRole('button', { name: 'Simulate again with v2' })).toBeDisabled();
    await holdsAtEverySize(page, main);
    await page.unroute('**/api/v1/system-status');
    await page.reload();

    // Simulating: the held simulation run.
    await box.getByRole('button', { name: 'Simulate again with v2' }).click();
    await expect(box.getByText(/Traveller simulation · running for \d+ s/)).toBeVisible({
      timeout: 30_000,
    });
    await holdsAtEverySize(page, main, /^● Version A running · /);

    // The held run ends before the scenario does: a reset right after a release would wipe the
    // release before the worker saw it.
    const [simulationRun] = await control.activeRunIds();
    await control.releaseRun(simulationRun ?? '');
    await waitForRun(request, simulationRun ?? '', 'succeeded');
  });

  test('Lab · L-1 saved holds at 1440, 1280 and 1280 × 720 with Aa', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control);
    await page.goto(`/#/lab/${version}`);
    await expect(page.getByText('City instance · pipeline steps 1 to 4')).toBeVisible();

    // The card is the scrolling region: it sits inside the viewport at every size.
    await holdsAtEverySize(page, page.getByRole('main'));
  });

  test('Lab · S-7 the city instance holds at 1440 px, 1024 px and 1024 px with Aa (+30 %)', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control);
    const aa = page.getByRole('button', { name: 'Larger text for a projector' });
    const main = page.getByRole('main');

    /** No page scroll; the card, the footer and the Aa button in view; the root size Aa sets. */
    const holds = async (large: boolean) => {
      await expect(aa).toHaveAttribute('aria-pressed', String(large));
      const size = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        rootFont: getComputedStyle(document.documentElement).fontSize,
      }));
      expect(size.scrollWidth).toBeLessThanOrEqual(size.innerWidth);
      expect(size.scrollHeight).toBeLessThanOrEqual(size.innerHeight);
      expect(size.rootFont).toBe(large ? '20.8px' : '16px');
      await expect(page.getByRole('contentinfo')).toBeInViewport({ ratio: 1 });
      await expect(aa).toBeInViewport({ ratio: 1 });
      await expect(main).toBeInViewport();
    };
    /** 1440 px, 1024 px, then 1024 px with Aa; Aa off again at the end. */
    const holdsAtS7Sizes = async () => {
      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 1024, height: 768 },
      ]) {
        await page.setViewportSize(viewport);
        await holds(false);
      }
      await aa.click();
      await holds(true);
      await aa.click();
      await expect(aa).toHaveAttribute('aria-pressed', 'false');
    };

    // Built: the baseline count and the step 4 rows of § 10.1.
    await page.goto(`/#/lab/${version}`);
    await page.reload();
    await expect(page.getByRole('term').nth(3)).toHaveText('Travellers per hub pair (baseline)');
    const people = page.getByRole('region', { name: 'Travellers and bikes' });
    await expect(
      people.getByText('Bikes at the stations (one random draw, the same at every slot)', {
        exact: true,
      }),
    ).toBeVisible();
    await holdsAtS7Sizes();

    // Draft: the routing-date line at the end of step 3 Routes, its mark a character, not a colour.
    await page.getByRole('button', { name: 'Edit as a new version' }).click();
    await expect(
      page.getByRole('heading', { name: 'Geneva 3 km · new version (draft)' }),
    ).toBeVisible();
    const routes = page.getByRole('region', { name: 'Routes' });
    await expect(
      routes.getByText(
        /^✓ ?Routing date inside the timetable: Monday 10 March 2025 is within 15 Dec 2024 – 13 Dec 2025$/,
      ),
    ).toBeVisible();
    await expect(page.getByText(/Periods\sprepared/)).toHaveCount(0);
    await holdsAtS7Sizes();
  });

  test('Lab · S-1 Day to price holds at 1440 px, 1024 px and 1024 px with Aa (+30 %), 13 slots on one line, 25 scrolling sideways', async ({
    page,
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control);
    const draft = await createPricingVersion(request, version);
    const patchDraft = async (data: Record<string, unknown>) => {
      const answer = await request.patch(`/api/v1/pricing-versions/${draft.id}`, { data });
      expect(answer.status()).toBe(200);
    };
    const step = page.getByRole('region', { name: 'Day to price' });
    const cells = step.getByRole('group', { name: 'Time slots' });
    const aa = page.getByRole('button', { name: 'Larger text for a projector' });

    /** No page scroll; the cells on one line; `scrolls`: whether they scroll sideways. */
    const holds = async (count: number, scrolls: boolean) => {
      const size = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      }));
      expect(size.scrollWidth).toBeLessThanOrEqual(size.innerWidth);
      expect(size.scrollHeight).toBeLessThanOrEqual(size.innerHeight);
      await expect(cells.getByRole('button')).toHaveCount(count);
      const tops = await cells
        .getByRole('button')
        .evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
      const overflow = await cells.evaluate((group) => group.scrollWidth - group.clientWidth);
      expect(overflow > 0).toBe(scrolls);
      // The selected slot is inside the visible part of the row.
      await expect
        .poll(() =>
          cells.evaluate((group) => {
            const selected = group.querySelector('[aria-pressed="true"]');
            const outer = group.getBoundingClientRect();
            const inner = selected?.getBoundingClientRect();
            if (inner === undefined) return false;
            return inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
          }),
        )
        .toBe(true);
    };

    // 1 h, demand set: 13 slots, a range at 150 %.
    await patchDraft({ levels: { '0700': 150, '0800': 150, '0900': 150, '1700': 120 } });
    await page.goto(`/#/lab/${version}/pricing/${draft.letter}`);
    await page.reload();
    await expect(step.getByText(/^13 time slots · /)).toBeVisible();
    await expect(step.getByText(/^Results do not scale with the demand level\./)).toBeVisible();
    await expect(page.getByText(/^13 slots · first run on this instance/)).toBeVisible();
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
    ]) {
      await page.setViewportSize(viewport);
      await holds(13, false);
    }
    await aa.click();
    await expect(aa).toHaveAttribute('aria-pressed', 'true');
    await holds(13, false);
    await aa.click();
    await expect(aa).toHaveAttribute('aria-pressed', 'false');

    // To off the grid (18:15).
    await patchDraft({ day: { date: null, from: '0600', to: '1815', every: 60 } });
    await page.reload();
    await expect(step.getByText(/18:15 is not on the 1 h grid/)).toBeVisible();
    await holds(13, false);

    // 30 min: 25 slots scroll sideways at 1024 px, the selected slot kept in view.
    await patchDraft({ day: { date: null, from: '0600', to: '1800', every: 30 } });
    await page.reload();
    await expect(step.getByText(/^25 time slots · /)).toBeVisible();
    await cells.getByRole('button', { name: /^18:00 · / }).click();
    await holds(25, true);
    await aa.click();
    await expect(aa).toHaveAttribute('aria-pressed', 'true');
    await holds(25, true);
    await aa.click();

    // The date field disabled: the trip planner is not answering.
    await control.makeUnavailable('trip_planner', 'No answer from OpenTripPlanner.');
    await expect(async () => {
      await page.reload();
      await expect(
        page.getByText(
          'The trip planner does not answer, or no worker reports it: dates cannot be offered.',
        ),
      ).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByRole('combobox', { name: /^Date/ })).toBeDisabled();
    // The steps that fix it show under the date field, and the layout still holds.
    await expect(page.getByRole('region', { name: 'How to fix' })).toBeVisible();
    await holds(25, true);
    await page.setViewportSize({ width: 1440, height: 900 });
    await holds(25, false);
  });

  // The three scenarios below each held three widths and Aa in one test, after running every
  // version their states read: on CI they reached the 30 s test timeout while a run was still
  // awaited or an assertion still retried. They are split per width and Aa state, every check
  // kept, each test running only the versions it reads.
  const S3 =
    'Lab · Results for full day with the Advanced view holds at 1440 px, 1024 px and 1024 px with Aa +30 %';

  for (const { name, at } of HELD_SIZES) {
    test(`${S3} · ${name}`, async ({ page, request, control }) => {
      const { version, letter } = await s3AdvancedVersions(request, control);
      const { main, heading, holdsAtS3Size } = s3Holds(page);
      const compute = main.getByRole('region', { name: 'Compute time, every run' });

      await page.goto(`/#/lab/${version}/day/${letter}`);
      await page.reload();
      await expect(heading).toBeVisible();
      await page.getByRole('switch', { name: 'Advanced view' }).click();
      await expect(main.getByRole('region', { name: 'Modal split over the day' })).toBeVisible();
      await expect(
        main.getByRole('region', { name: 'The day against the flat price' }),
      ).toBeVisible();
      await expect(
        main.getByRole('region', { name: 'Stations empty or full, per slot' }),
      ).toBeVisible();
      await expect(compute.getByRole('row').filter({ hasText: 'reused' }).first()).toBeAttached();
      await expect(compute.getByRole('row').filter({ hasText: 'failed' }).first()).toBeAttached();
      await main
        .getByRole('button', { name: /^Mean bike price per hub pair and slot \(\d/ })
        .click();
      await expect(
        main.getByRole('table', { name: 'Mean bike price per hub pair and slot' }),
      ).toBeAttached();
      // The card scrolled to the panel; its head is read from the top again.
      await heading.scrollIntoViewIfNeeded();
      await holdsAtS3Size('No run in progress', 13, false, at);
      await s3TablesHoldAt(page, at, 13);
    });
  }

  // 25 slots: the reliability table scrolls sideways at 1024 px.
  for (const { name, at } of HELD_SIZES.slice(1)) {
    test(`${S3} · 25 slots at ${name}`, async ({ page, request, control }) => {
      const { version } = await buildFakeInstance(request, control, 985);
      const many = await runDayWithFailedSlot(request, control, version, {
        day: { date: '2025-03-10', from: '0600', to: '1800', every: 30 },
      });
      const { main, heading } = s3Holds(page);

      await page.goto(`/#/lab/${version}/day/${many.letter}`);
      await page.reload();
      await expect(heading).toBeVisible();
      await page.getByRole('switch', { name: 'Advanced view' }).click();
      await expect(
        main.getByRole('table', { name: 'Reliability' }).getByRole('columnheader'),
      ).toHaveCount(26);
      await s3TablesHoldAt(page, at, 25);
    });
  }

  const S4 =
    'Lab · S-4 results per time slot and the slot selector hold at 1440, 1024 and 1024 with Aa';

  for (const size of S4_SIZES) {
    test(`${S4} · ${size.name}`, async ({ page, request, control }) => {
      const { version, letter } = await s4Version(request, control);
      const main = page.getByRole('main');
      const notes = main.getByRole('note');
      const base = `/#/lab/${version}/result/${letter}`;

      // 08:00 chosen.
      await page.goto(`${base}?period=0800`);
      await page.reload();
      await expect(main.getByText('Results per time slot · pipeline step 6')).toBeVisible();
      await expect(page.getByRole('group', { name: 'Time slot' })).toHaveText(
        'Mon 10 Mar 2025 · ‹08:00 ▾›',
      );
      await s4Holds(page, size, '0800');
      await s4FiveSecondHolds(page, size);

      // The last slot, 18:00, with its info line.
      await page.goto(`${base}?period=1800`);
      await page.reload();
      await expect(notes).toHaveText([
        '18:00 is the last slot of the day: its prices cover departures at 18:00 only.',
      ]);
      await s4Holds(page, size, '1800');

      // A link without a slot.
      await page.goto(base);
      await page.reload();
      await expect(notes).toHaveText([
        'The link names no time slot: this is 06:00, the first priced slot of the version. Choose another in the bar above.',
      ]);
      await s4Holds(page, size, '0600');
    });
  }

  // 25 slots, every 30 min with 09:00 failed: the list keeps the selected slot, the last, in view.
  for (const { name, at } of HELD_SIZES) {
    test(`${S4} · 25 slots at ${name}`, async ({ page, request, control }) => {
      const { version } = await buildFakeInstance(request, control, 933);
      const many = await runDayWithFailedSlot(request, control, version, {
        name: 'Half-hourly',
        day: { date: '2025-03-10', from: '0600', to: '1800', every: 30 },
      });

      await page.goto(`/#/lab/${version}/result/${many.letter}?period=1800`);
      await page.reload();
      await expect(page.getByRole('group', { name: 'Time slot' })).toHaveText(
        'Mon 10 Mar 2025 · ‹18:00 ▾›',
      );
      await s4HoldsWithListOpen(page, '1800', at);
    });
  }

  const S5 =
    'Lab · S-5 compare at a slot, with and without the slot, holds at 1440, 1024 and 1024 with Aa';

  // Split by the versions each state reads as well: A and B, or A, B and C.
  for (const { name, at } of HELD_SIZES) {
    test(`${S5} · A and B at ${name}`, async ({ page, request, control }) => {
      const version = await s5Versions(request, control, false);
      const main = page.getByRole('main');

      // 08:00, both versions, on two dates: 13 + 5 slot times fit on one line.
      await page.goto(`/#/lab/${version}/compare/A,B?period=0800`);
      await page.reload();
      await expect(main.getByText(/^Versions A and B are on different dates: /)).toBeVisible();
      await expect(main.getByRole('heading', { level: 2 })).toHaveText(/^At 08:00, /);
      await s5Holds(page, false, true, at);

      // 07:30, one version has no slot: its panel under the table.
      await page.goto(`/#/lab/${version}/compare/A,B?period=0730`);
      await page.reload();
      await expect(main.getByText(/^No slot at 07:30 in Version A: /)).toBeVisible();
      await s5Holds(page, false, false, at);
    });
  }

  for (const { name, at } of HELD_SIZES) {
    test(`${S5} · A, B and C at ${name}`, async ({ page, request, control }) => {
      const version = await s5Versions(request, control, true);
      const main = page.getByRole('main');

      // Three versions: 26 slot times, the axis scrolls sideways with the slot kept in view.
      await page.goto(`/#/lab/${version}/compare/A,B,C?period=1100`);
      await page.reload();
      await expect(main.getByRole('heading', { level: 2 })).toHaveText(/^At 11:00, /);
      await s5Holds(page, true, true, at);
    });
  }

  test('Lab · under reduced motion the shell has no transition or animation time', async ({
    browser,
    baseURL,
    request,
    control,
  }) => {
    const context = await browser.newContext({ reducedMotion: 'reduce', baseURL });
    const page = await context.newPage();
    await page.goto('/#/lab');
    await expect(page.getByText('Dynamic pricing · Lab')).toBeVisible();

    const noTime = async () => {
      const durations = await page.evaluate(() =>
        Array.from(document.querySelectorAll('body *')).flatMap((element) => {
          const style = getComputedStyle(element);
          return [style.transitionDuration, style.animationDuration];
        }),
      );
      expect(durations.length).toBeGreaterThan(0);
      for (const duration of durations) {
        expect(duration.split(',').every((part) => part.trim() === '0s')).toBe(true);
      }
    };
    await noTime();

    // S-7: a built city instance open on L-1, without a transition or animation.
    const { version } = await buildFakeInstance(request, control);
    await page.goto(`/#/lab/${version}`);
    await page.reload();
    await expect(page.getByText('City instance · pipeline steps 1 to 4')).toBeVisible();
    await expect(page.getByRole('term').nth(3)).toHaveText('Travellers per hub pair (baseline)');
    await noTime();

    // The details panel of L-2 opens without a transition.
    await createPricingVersion(request, version);
    await page.goto(`/#/lab/${version}/pricing/A`);
    await page.reload();
    // S-1: the draft's Day to price, a slot selected and a level set, without a transition.
    const day = page.getByRole('region', { name: 'Day to price' });
    await expect(day.getByText(/^13 time slots · /)).toBeVisible();
    await day.getByRole('button', { name: /^07:00 · / }).click();
    await day.getByRole('button', { name: 'Raise by 10%' }).click();
    await expect(day.getByRole('button', { name: '07:00 · 110%' })).toBeVisible();
    await noTime();
    await page.getByRole('button', { name: 'ⓘ Explain step 3' }).click();
    await expect(
      page.getByRole('complementary', { name: 'How the model reads these values' }),
    ).toBeVisible();
    await noTime();
    // The draft's autosave has stored the level, and its form is closed, before the API gives
    // the draft its one-slot day: no write from the page lands after it.
    const storedLevel = async () =>
      (
        (await (await request.get(`/api/v1/pricing-versions/${version}.A`)).json()) as {
          slots: { slot: string; level: number }[];
        }
      ).slots.find((item) => item.slot === '0700')?.level;
    await expect.poll(storedLevel).toBe(110);
    await page.goto(`/#/lab/${version}`);
    await expect(page.getByText('City instance · pipeline steps 1 to 4')).toBeVisible();

    // S-2 running: the pulse stops, the elapsed clock stays.
    await control.setPricingModel({ hold_at: 'pricing_model' });
    expect((await runPricingVersion(request, `${version}.A`)).status()).toBe(202);
    await page.goto(`/#/lab/${version}/pricing/A`);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Slot 1 of 1 · 08:30' })).toBeVisible({
      timeout: 30_000,
    });
    const step5 = page
      .getByRole('region', { name: '08:30 · in progress' })
      .getByRole('listitem')
      .filter({ hasText: 'Pricing model' });
    await expect(step5).toHaveText(/^Pricing model (\d+ min )?\d+ s$/);
    await noTime();
    const clock = async () => /(\d+) s$/.exec((await step5.textContent()) ?? '')?.[1];
    const before = await clock();
    await expect.poll(clock, { message: 'the elapsed clock still ticks' }).not.toBe(before);

    // L-3: the held run is released and its result opens without a transition or animation.
    const running = (await control.activeRunIds())[0] ?? '';
    expect(running).not.toBe('');
    await control.releaseRun(running);
    await waitForRun(request, running, 'succeeded');
    // S-3: Results for full day, its Table and a slot selected, without a transition or animation.
    await page.goto(`/#/lab/${version}/day/A`);
    await page.reload();
    await expect(
      page.getByRole('heading', { name: /^Results for full day · Version A · / }),
    ).toBeVisible();
    await noTime();
    const lead = page.getByRole('region', { name: 'Bike price per ride, slot by slot' });
    await lead.getByRole('button', { name: /^08:30 · / }).click();
    await expect(page).toHaveURL(/\/day\/A\?period=0830$/);
    await noTime();
    await lead.getByRole('button', { name: 'Table' }).click();
    await expect(lead.getByRole('table')).toBeVisible();
    await noTime();
    // S-3's level 2, compute time and, with the Advanced view, the open hub pair × slot table.
    await expect(
      page.getByRole('region', { name: 'The day against the flat price' }),
    ).toBeVisible();
    await expect(page.getByRole('region', { name: 'Compute time, every run' })).toBeVisible();
    await page.getByRole('switch', { name: 'Advanced view' }).click();
    await page.getByRole('button', { name: /^Mean bike price per hub pair and slot \(\d/ }).click();
    await expect(
      page.getByRole('table', { name: 'Mean bike price per hub pair and slot' }),
    ).toBeVisible();
    await noTime();
    await page.getByRole('switch', { name: 'Advanced view' }).click();
    await page.goto(`/#/lab/${version}/result/A`);
    await page.reload();
    await expect(page.getByText('Results per time slot · pipeline step 6')).toBeVisible();
    await noTime();
    // S-4: the slot selector's list opens without a transition or animation.
    await page
      .getByRole('group', { name: 'Time slot' })
      .getByRole('button', { name: '08:30' })
      .click();
    await expect(page.getByRole('listbox', { name: 'Time slot' })).toBeVisible();
    await noTime();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox', { name: 'Time slot' })).toHaveCount(0);
    // L-3 hub pairs: the table, a row and the map open without a transition.
    await page.getByRole('button', { name: /^Price and flow per hub pair \(/ }).click();
    await page.getByRole('row', { expanded: false }).first().click();
    await expect(page.getByRole('table', { name: 'Offered bike options' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Map' })).toBeVisible();
    await noTime();
    // L-3 with Advanced view on: the section appears without a transition or animation.
    await page.getByRole('switch', { name: 'Advanced view' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Advanced view' })).toBeVisible();
    await noTime();
    // L-3 simulating again: the mark stops pulsing, the elapsed clock still ticks.
    await waitForSimulationRule(request, 1);
    await control.setPricingModel({
      simulation_rule: { version: 2, price_weight: 0.6, time_weight: 0.4 },
      hold_at: 'traveller_simulation',
    });
    await waitForSimulationRule(request, 2);
    await page.reload();
    await page.getByRole('button', { name: 'Simulate again with v2' }).click();
    const simulating = page.getByText(/Traveller simulation · running for \d+ s/);
    await expect(simulating).toBeVisible({ timeout: 30_000 });
    await noTime();
    const seconds = async () =>
      /running for (\d+) s/.exec((await simulating.textContent()) ?? '')?.[1];
    const first = await seconds();
    await expect.poll(seconds, { message: 'the simulation clock still ticks' }).not.toBe(first);
    // Released here: a reset right after the teardown's release would wipe it unseen.
    const [simulationRun] = await control.activeRunIds();
    await control.releaseRun(simulationRun ?? '');
    await waitForRun(request, simulationRun ?? '', 'succeeded');
    // L-5: the form and its prices have no transition or animation either.
    await page.goto(`/#/lab/traveller/${version}/A`);
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Point A' })).toBeVisible();
    await noTime();
    // S-6: a trip's price at every slot, a row chosen and its cards, without a transition.
    const [from, to] = await pricedPair(request, version, `${version}.A`);
    await chooseTrip(page, from, to);
    const leaveAt = page.getByRole('list', { name: 'Leave at' }).getByRole('button');
    await expect(leaveAt.first()).toContainText(' CHF');
    await leaveAt.first().click();
    await expect(leaveAt.first()).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('card-pt_bike')).toBeVisible();
    await noTime();
    // S-5: Compare at a slot, its day lines and their Table view, without a transition.
    await finishVersion(request, version, 'Second');
    await page.goto(`/#/lab/${version}/compare/A,B?period=0830`);
    await page.reload();
    const dayLines = page.getByTestId('compare-day-lines');
    await expect(dayLines).toBeVisible();
    await noTime();
    await dayLines.getByRole('button', { name: 'Table' }).click();
    await expect(dayLines.getByRole('table')).toBeVisible();
    await noTime();
    await context.close();
  });
});
