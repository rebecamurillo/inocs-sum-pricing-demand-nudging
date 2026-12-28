import { describe, expect, it } from 'vitest';
import { en } from './en';
import { fr } from './fr';

/** Every leaf path of a dictionary, `a.b.c`, sorted. */
function keyPaths(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value)
    .flatMap(([key, item]) => keyPaths(item, prefix === '' ? key : `${prefix}.${key}`))
    .sort();
}

/** Every leaf string of a dictionary. */
function leaves(value: unknown): unknown[] {
  if (typeof value !== 'object' || value === null) return [value];
  return Object.values(value).flatMap(leaves);
}

// The committed sample bundle's manifests, read through Vite as raw text.
const manifests = Object.values(
  import.meta.glob<string>('../../../../public/play/*/manifest.json', {
    query: '?raw',
    import: 'default',
    eager: true,
  }),
).map(
  (text) =>
    JSON.parse(text) as {
      board: { decisions: { id: string; label_key: string; options: { id: string }[] }[] };
      extra_days: { id: string; kind: string; label_key: string }[];
    },
);

/** The entry a dotted key names in a dictionary, `undefined` when it has none. */
function entryAt(text: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((at, part) => {
    if (typeof at !== 'object' || at === null || !Object.hasOwn(at, part)) return undefined;
    return (at as Record<string, unknown>)[part];
  }, text);
}

describe('the Play dictionaries', () => {
  it("resolve every label_key of the sample manifest's board, and every option id, in EN and FR", () => {
    expect(manifests.length).toBeGreaterThan(0);
    for (const manifest of manifests) {
      for (const decision of manifest.board.decisions) {
        const key = decision.label_key.replace(/^board\./, '');
        for (const text of [en, fr]) {
          expect(Object.keys(text.board)).toContain(key);
          const entry = text.board[key as keyof typeof text.board];
          for (const field of [entry.role, entry.why, entry.question, entry.input]) {
            expect(field.trim()).not.toBe('');
          }
          for (const option of decision.options) {
            expect(Object.keys(entry.options)).toContain(option.id);
            const words = (entry.options as Record<string, Record<string, string>>)[option.id];
            expect(Object.keys(words ?? {}).sort()).toEqual([
              'intends',
              'label',
              'risks',
              'short',
              'what',
            ]);
          }
        }
      }
    }
  });

  it('manifest label keys resolve: every extra day, every decision and its R-2, in EN and FR', () => {
    expect(manifests.length).toBeGreaterThan(0);
    for (const manifest of manifests) {
      expect(manifest.extra_days.length).toBeGreaterThan(0);
      for (const text of [en, fr]) {
        for (const extra of manifest.extra_days) {
          expect(extra.label_key, extra.label_key).toMatch(/^extra\./);
          const entry = entryAt(text, extra.label_key);
          expect(entry, extra.label_key).toBeTypeOf('object');
          if (extra.kind === 'city_card') {
            for (const field of ['title', 'row', 'sub', 'differs']) {
              expect(entryAt(entry, field), `${extra.label_key}.${field}`).toBeTypeOf('string');
            }
          } else {
            expect(entryAt(entry, 'shownOn'), `${extra.label_key}.shownOn`).toBeTypeOf('string');
          }
        }
        for (const decision of manifest.board.decisions) {
          expect(entryAt(text, decision.label_key), decision.label_key).toBeTypeOf('object');
          for (const field of ['name', 'the', 'held']) {
            expect(entryAt(text, `${decision.label_key}.${field}`)).toBeTypeOf('string');
          }
          expect(entryAt(text, `compare.r2.${decision.id}.default`)).toBeTypeOf('string');
          for (const chart of ['who', 'price', 'earn', 'stations']) {
            expect(entryAt(text, `compare.cause.${decision.id}.${chart}`)).toBeTypeOf('string');
          }
        }
      }
    }
    // A label_key the dictionaries do not hold fails.
    expect(entryAt(en, 'extra.no_such_day')).toBeUndefined();
    expect(entryAt(en, 'compare.r2.d9')).toBeUndefined();
  });

  it('name no fixed time: every time is a {time} from the manifest', () => {
    for (const leaf of [...leaves(en), ...leaves(fr)]) {
      expect(String(leaf)).not.toMatch(/\d{2}:\d{2}/);
    }
  });

  it('claim keys · claim.public and claim.home exist in one claim block, non-empty, in EN and FR', () => {
    for (const text of [en, fr]) {
      expect(Object.keys(text.claim).sort()).toEqual(['home', 'public']);
      expect(text.claim.public.trim()).not.toBe('');
      expect(text.claim.home.trim()).not.toBe('');
    }
    expect(en.claim.home).toBe(
      "See the city today, take the operator's decisions, watch the day, compare.",
    );
    expect(fr.claim.home).toBe(
      "Voyez la ville aujourd'hui, prenez les décisions de l'opérateur, regardez la journée, comparez.",
    );
  });

  it('debrief · S-7 names the model by its step length, never "the one-hour model" (PI-6)', () => {
    expect(keyPaths(fr.debrief)).toEqual(keyPaths(en.debrief));
    for (const leaf of [...leaves(en.debrief), ...leaves(fr.debrief)]) {
      expect(String(leaf)).not.toMatch(/one[- ]hour|une heure/i);
      expect(String(leaf)).not.toMatch(/\bpeak\b|rush hour/i);
    }
    expect(en.debrief.deeper.model).toContain('{m}');
    expect(fr.debrief.deeper.model).toContain('{m}');
  });

  it('have the same keys in English and French', () => {
    expect(keyPaths(fr)).toEqual(keyPaths(en));
  });

  it('hold only non-empty strings', () => {
    for (const leaf of [...leaves(en), ...leaves(fr)]) {
      expect(typeof leaf).toBe('string');
      expect(String(leaf).trim()).not.toBe('');
    }
  });

  it('give French text where the language shows, beyond the shared labels', () => {
    expect(fr.step['1'].heading).not.toBe(en.step['1'].heading);
    expect(fr.entry.title).not.toBe(en.entry.title);
  });
});
