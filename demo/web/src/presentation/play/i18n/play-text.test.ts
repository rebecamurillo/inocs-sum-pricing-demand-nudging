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
    },
);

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
