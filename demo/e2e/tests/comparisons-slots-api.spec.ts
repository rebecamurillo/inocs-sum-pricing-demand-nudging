import type { APIRequestContext } from '@playwright/test';
import { expect, test } from '../support/fixtures';
import { buildFakeInstance } from '../support/build';
import {
  finishVersionOn,
  must,
  ONE_SLOT_DAY,
  runDayWithFailedSlot,
  seedOnePeriodVersion,
} from '../support/pricing';

// `GET /api/v1/comparisons` at a slot (story h4-2), the cases comparisons-api.spec.ts leaves
// out: a legacy key resolves to 08:30 only when a compared version was priced as one period,
// and a failed slot is never a default, never a column and a gap on the day line. Their own
// distances, so no other scenario's build finds these routes already computed.
const LEGACY_DISTANCE_M = 908;
const FAILED_FIRST_DISTANCE_M = 909;

interface ComparisonAnswer {
  slot: string;
  slot_defaulted: boolean;
  slot_resolved_from_legacy: boolean;
  versions: {
    id: string;
    origin: 'day' | 'one_period';
    slot_present: boolean;
    slot_state: 'priced' | 'not_priced' | null;
    nearest_slots: { before: string | null; after: string | null };
    day_line: {
      slot: string;
      state: 'priced' | 'not_priced' | 'not_summarised';
      mean_bike_price: { value: number | null } | null;
    }[];
  }[];
  groups: { name: string }[];
}

const compare = (request: APIRequestContext, ids: string[], period?: string) => {
  const query = new URLSearchParams({ pricing_versions: ids.join(',') });
  if (period !== undefined) query.set('period', period);
  return request.get(`/api/v1/comparisons?${query.toString()}`);
};

const problemOf = async (answer: Awaited<ReturnType<APIRequestContext['get']>>) => [
  answer.status(),
  ((await answer.json()) as { code: string }).code,
];

test.describe('Comparisons at a slot · API', () => {
  test('Comparisons · mon-08 and an old period id resolve to 08:30 when a compared version was priced as one period; between day versions they are 422 slot_unknown', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, LEGACY_DISTANCE_M);
    const migrated = await seedOnePeriodVersion(request, version, 'Earlier');
    const day = await finishVersionOn(request, version, ONE_SLOT_DAY, 'Day at 08:30');
    const other = await finishVersionOn(request, version, ONE_SLOT_DAY, 'Another day at 08:30');

    for (const key of ['mon-08', `${version}.mon-08`]) {
      const answered = await compare(request, [migrated.id, day.id], key);
      expect(answered.status()).toBe(200);
      const answer = (await answered.json()) as ComparisonAnswer;
      expect([answer.slot, answer.slot_defaulted, answer.slot_resolved_from_legacy]).toEqual([
        '0830',
        false,
        true,
      ]);
      expect(answer.versions.map((item) => [item.slot_present, item.slot_state])).toEqual([
        [true, 'priced'],
        [true, 'priced'],
      ]);
      expect(answer.versions.find((item) => item.id === migrated.id)?.origin).toBe('one_period');
    }

    // Named by its time, the same slot is not resolved from a legacy key.
    const byTime = (await (
      await compare(request, [migrated.id, day.id], '0830')
    ).json()) as ComparisonAnswer;
    expect([byTime.slot, byTime.slot_resolved_from_legacy]).toEqual(['0830', false]);

    // No compared version priced as one period: the legacy keys name no slot.
    for (const key of ['mon-08', `${version}.mon-08`]) {
      expect(await problemOf(await compare(request, [day.id, other.id], key))).toEqual([
        422,
        'slot_unknown',
      ]);
    }
  });

  test('Comparisons · a failed first slot is never the default: the earliest priced slot is; at the failed slot the version is not priced, no table, and its day line has a gap', async ({
    request,
    control,
  }) => {
    const { version } = await buildFakeInstance(request, control, FAILED_FIRST_DISTANCE_M);
    // C: 06:00 to 18:00 every hour, 06:00 failed. D: 08:00 to 10:00 on another date.
    const c = await runDayWithFailedSlot(
      request,
      control,
      version,
      { name: 'Failed at six' },
      '0600',
    );
    const d = await finishVersionOn(
      request,
      version,
      { date: '2025-03-11', from: '0800', to: '1000', every: 60 },
      'Morning',
    );
    const read = async (period?: string) => {
      const answered = await compare(request, [c.id, d.id], period);
      expect(answered.status()).toBe(200);
      return (await answered.json()) as ComparisonAnswer;
    };
    const atC = (answer: ComparisonAnswer) =>
      must(
        answer.versions.find((item) => item.id === c.id),
        'version C',
      );

    // Without a slot: C's 07:00, the earliest priced slot, not its failed 06:00.
    const defaulted = await read();
    expect([defaulted.slot, defaulted.slot_defaulted]).toEqual(['0700', true]);
    expect([atC(defaulted).slot_present, atC(defaulted).slot_state]).toEqual([true, 'priced']);

    // At 06:00: C has the slot but it is not priced; D has no such slot; no version is priced
    // there, so every panel answers and there is no table.
    const six = await read('0600');
    expect([six.slot, six.slot_defaulted]).toEqual(['0600', false]);
    expect([atC(six).slot_present, atC(six).slot_state]).toEqual([true, 'not_priced']);
    expect(atC(six).nearest_slots.after).toBe('0700');
    const atD = must(
      six.versions.find((item) => item.id === d.id),
      'version D',
    );
    expect([atD.slot_present, atD.nearest_slots]).toEqual([false, { before: null, after: '0800' }]);
    expect(six.groups).toEqual([]);

    // C's day line: every slot of its day, 06:00 a gap (not priced, no mean), never a zero.
    const line = atC(six).day_line;
    expect(line).toHaveLength(13);
    const first = must(line[0], 'the 06:00 point');
    expect([first.slot, first.state, first.mean_bike_price]).toEqual(['0600', 'not_priced', null]);
    expect(line.slice(1).filter((point) => point.state === 'not_priced')).toEqual([]);
  });
});
