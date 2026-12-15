import { expect, test } from '../support/fixtures';
import { buildFakeInstance } from '../support/build';
import { createPricingVersion, seedOnePeriodVersion } from '../support/pricing';

// The day of a pricing version (story h1-5) as a client sets it through the API, on the stack:
// the refusals pricing-versions-api.spec.ts does not meet, how a day change keeps the levels,
// what a copy takes from its source and the instance version's last slot duration.
const problemType = 'application/problem+json';
// Its own distance, so no other scenario's build finds this one's routes already computed.
const API_DISTANCE_M = 965;

interface Problem {
  code: string;
  detail: string;
}

interface PricingVersion {
  id: string;
  based_on_id: string | null;
  goals: Record<string, number | string>;
  day: { date: string | null; from: string; to: string; every: number };
  origin: string;
  slots: { slot: string; level: number; is_last: boolean }[];
}

const versionOf = async (response: { json: () => Promise<unknown> }) =>
  (await response.json()) as PricingVersion;

/** The slots of a version as `[time, level]`, in order. */
const levelsOf = (version: PricingVersion) =>
  version.slots.map((item) => [item.slot, item.level] as const);

/** The hours from `first` to `last`, as `HHMM`. */
const hours = (first: number, last: number) =>
  Array.from(
    { length: last - first + 1 },
    (_, index) => `${String(first + index).padStart(2, '0')}00`,
  );

test.describe('Pricing day · API', () => {
  test('Pricing day · a step not allowed and a To not after From are 422 with their value; a bad time outranks a date not offered; a null date is accepted; nothing refused is stored', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);
    const draft = await createPricingVersion(request, version, {
      day: { date: '2025-03-10', from: '0600', to: '1800', every: 60 },
    });
    const path = `/api/v1/pricing-versions/${draft.id}`;
    const before = await versionOf(await request.get(path));

    const refusals: [object, string, string][] = [
      [
        { day: { date: '2025-03-10', from: '0600', to: '1800', every: 45 } },
        'every_not_allowed',
        '45',
      ],
      [
        { day: { date: '2025-03-10', from: '0900', to: '0900', every: 60 } },
        'to_not_after_from',
        '0900',
      ],
      [
        { day: { date: '2025-03-10', from: '1000', to: '0800', every: 60 } },
        'to_not_after_from',
        '0800',
      ],
      // Several refusals in one request: the time off the 15-min grid answers, not the date.
      [
        { day: { date: '2024-12-01', from: '0600', to: '1810', every: 60 } },
        'time_not_allowed',
        '1810',
      ],
      // A level not allowed answers before a date not offered.
      [
        {
          day: { date: '2024-12-01', from: '0600', to: '1800', every: 60 },
          levels: { '0700': 305 },
        },
        'level_not_allowed',
        '305',
      ],
    ];
    for (const [body, code, value] of refusals) {
      const refused = await request.patch(path, { data: body });
      expect(refused.status(), code).toBe(422);
      expect(refused.headers()['content-type']).toContain(problemType);
      const problem = (await refused.json()) as Problem;
      expect(problem.code).toBe(code);
      expect(problem.detail).toContain(value);
    }
    expect(await versionOf(await request.get(path))).toMatchObject({
      day: before.day,
      slots: before.slots,
    });

    // A draft may give its date up: the day keeps its times and slots.
    const cleared = await request.patch(path, {
      data: { day: { date: null, from: '0600', to: '1800', every: 60 } },
    });
    expect(cleared.status()).toBe(200);
    const undated = await versionOf(cleared);
    expect(undated.day).toEqual({ date: null, from: '0600', to: '1800', every: 60 });
    expect(undated.slots).toHaveLength(13);
  });

  test('Pricing day · a new day without levels keeps the level of each time still on its grid; levels sent are the complete set, a time left out is 100 %', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);
    const draft = await createPricingVersion(request, version, {
      day: { date: '2025-03-10', from: '0600', to: '1800', every: 60 },
    });
    const path = `/api/v1/pricing-versions/${draft.id}`;

    const set = await request.patch(path, {
      data: { levels: { '0700': 150, '0800': 50, '1700': 200 } },
    });
    expect(set.status()).toBe(200);
    const levelled = await versionOf(set);
    expect(levelled.slots.find((item) => item.slot === '0700')?.level).toBe(150);
    expect(levelled.slots.find((item) => item.slot === '0800')?.level).toBe(50);
    expect(levelled.slots.find((item) => item.slot === '1700')?.level).toBe(200);

    // 07:00 to 16:00 every 2 h: 07:00 keeps 150 %, 09:00 to 15:00 were 100 %; 17:00 left the day.
    const narrowed = await request.patch(path, {
      data: { day: { date: '2025-03-10', from: '0700', to: '1600', every: 120 } },
    });
    expect(narrowed.status()).toBe(200);
    const everyTwo = await versionOf(narrowed);
    expect(levelsOf(everyTwo)).toEqual([
      ['0700', 150],
      ['0900', 100],
      ['1100', 100],
      ['1300', 100],
      ['1500', 100],
    ]);
    expect(everyTwo.slots.at(-1)?.is_last).toBe(true);

    // Back to every hour: 08:00 is on the grid again, at 100 %, not its earlier 50 %.
    const widened = await request.patch(path, {
      data: { day: { date: '2025-03-10', from: '0600', to: '1800', every: 60 } },
    });
    expect(widened.status()).toBe(200);
    expect(levelsOf(await versionOf(widened))).toEqual(
      hours(6, 18).map((time) => [time, time === '0700' ? 150 : 100]),
    );

    // Levels alone give the complete set: 07:00, left out, goes back to 100 %.
    const replaced = await request.patch(path, { data: { levels: { '1200': 120 } } });
    expect(replaced.status()).toBe(200);
    expect(levelsOf(await versionOf(replaced))).toEqual(
      hours(6, 18).map((time) => [time, time === '1200' ? 120 : 100]),
    );
  });

  test('Pricing day · a copy of a day takes its goals, its day and its levels; a copy of a version priced as one period takes its goals and the default day', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);

    const created = await request.post(`/api/v1/instance-versions/${version}/pricing-versions`, {
      data: {
        day: { date: '2025-03-10', from: '0700', to: '1000', every: 30 },
        levels: { '0730': 140, '0900': 60 },
      },
    });
    expect(created.status()).toBe(201);
    const dayVersion = await versionOf(created);
    const goals = await request.patch(`/api/v1/pricing-versions/${dayVersion.id}`, {
      data: { pt_fare_chf: 3.5 },
    });
    expect(goals.status()).toBe(200);
    const source = await versionOf(goals);
    expect(source.origin).toBe('day');

    const dayCopy = await request.post(`/api/v1/instance-versions/${version}/pricing-versions`, {
      data: { based_on: dayVersion.id },
    });
    expect(dayCopy.status()).toBe(201);
    const copied = await versionOf(dayCopy);
    expect(copied).toMatchObject({
      based_on_id: dayVersion.id,
      origin: 'day',
      goals: source.goals,
      day: { date: '2025-03-10', from: '0700', to: '1000', every: 30 },
    });
    expect(levelsOf(copied)).toEqual(levelsOf(source));
    expect(levelsOf(copied)).toEqual([
      ['0700', 100],
      ['0730', 140],
      ['0800', 100],
      ['0830', 100],
      ['0900', 60],
      ['0930', 100],
      ['1000', 100],
    ]);

    const onePeriod = await seedOnePeriodVersion(request, version, 'One period', {
      pt_fare_chf: 4,
    });
    const periodSource = await versionOf(
      await request.get(`/api/v1/pricing-versions/${onePeriod.id}`),
    );
    expect(periodSource.origin).toBe('one_period');

    const periodCopy = await request.post(`/api/v1/instance-versions/${version}/pricing-versions`, {
      data: { based_on: onePeriod.id },
    });
    expect(periodCopy.status()).toBe(201);
    const fresh = await versionOf(periodCopy);
    expect(fresh).toMatchObject({
      based_on_id: onePeriod.id,
      origin: 'day',
      goals: periodSource.goals,
      day: { date: null, from: '0600', to: '1800', every: 60 },
    });
    expect(levelsOf(fresh)).toEqual(hours(6, 18).map((time) => [time, 100]));
  });

  test('Pricing day · a built instance version answers no last slot duration until a day run measures one', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, API_DISTANCE_M);
    const read = await request.get(`/api/v1/instance-versions/${version}`);
    expect(read.status()).toBe(200);
    const body = (await read.json()) as Record<string, unknown>;
    expect(body).toHaveProperty('last_slot_duration_s');
    expect(body.last_slot_duration_s).toBeNull();
  });
});
