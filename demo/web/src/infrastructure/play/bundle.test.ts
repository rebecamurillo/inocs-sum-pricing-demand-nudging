import { describe, expect, test } from 'vitest';

import {
  checkDocument,
  DOCUMENT_KINDS,
  documentKind,
  DocumentRefused,
  parseDocument,
  UnsupportedSchema,
} from './bundle-schema';

// Read through Vite, as raw text: the layer lint gives test files no Node module.
const PLAY_PREFIX = '../../../public/play/';
const committedFiles = import.meta.glob<string>('../../../public/play/**/*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const schemaFiles = import.meta.glob<string>('../../../../contracts/play-bundle.schema.json', {
  query: '?raw',
  import: 'default',
  eager: true,
});
// The e2e test bundles (story p3-2): files that replace some of the sample's, per scenario.
const FIXTURE_PREFIX = '../../../../e2e/fixtures/play/';
const fixtureFiles = import.meta.glob<string>('../../../../e2e/fixtures/play/*/*.json', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const schemaText = Object.values(schemaFiles)[0];
if (schemaText === undefined) {
  throw new Error('contracts/play-bundle.schema.json is not found');
}
const schema: unknown = JSON.parse(schemaText);

/** The committed files by path under public/play/: `index.json`, `{folder}/{name}`. */
function committed(): Map<string, string> {
  return new Map(
    Object.entries(committedFiles).map(([path, text]) => [path.slice(PLAY_PREFIX.length), text]),
  );
}

const figure = { value: 1.5, producer: 'model', rule: null };
const station = { id: 's-1', lat: 46.2, lon: 6.1, capacity: figure, seeded_stock: figure };

function city(): Record<string, unknown> {
  return {
    hubs: [{ id: 'h-1', name: 'Gare', lat: 46.2, lon: 6.1 }],
    stations: [{ ...station }],
    lines: [{ origin_hub: 'h-1', destination_hub: 'h-2' }],
  };
}

function geometry(): Record<string, unknown> {
  return { routes: { '0800/a-1': { mode: 'pt_bike', polyline: [[46.2, 6.1]] } } };
}

function message(run: () => void): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('no error was thrown');
}

describe('committed bundles', () => {
  test('committed bundles match the schema', () => {
    const files = committed();
    const folders = new Map<string, string[]>();
    for (const path of files.keys()) {
      const parts = path.split('/');
      const [folder, name] = parts;
      if (parts.length === 2 && folder !== undefined && name !== undefined) {
        folders.set(folder, [...(folders.get(folder) ?? []), name]);
      } else {
        expect(path).toBe('index.json');
      }
    }
    expect(folders.size).toBeGreaterThan(0);
    for (const [folder, names] of folders) {
      expect(names).toContain('manifest.json');
      for (const name of names) {
        parseDocument(schema, documentKind(name), files.get(`${folder}/${name}`) ?? '');
      }
      const manifest = parseDocument(
        schema,
        'manifest.json',
        files.get(`${folder}/manifest.json`) ?? '',
      );
      expect(manifest.bundle_id).toBe(folder);
    }
    const index = parseDocument(schema, 'index.json', files.get('index.json') ?? '');
    expect(folders.has(index.default)).toBe(true);
    expect(index.bundles.map((entry) => entry.id)).toContain(index.default);
  });
});

describe('fixture bundles', () => {
  test('fixture bundles match the schema', () => {
    const files = committed();
    const sampleDays = parseDocument(
      schema,
      'days.json',
      files.get('sample-9266f0eb36a5/days.json') ?? '',
    );
    const fixtures = Object.entries(fixtureFiles).map(([path, text]) => ({
      path: path.slice(FIXTURE_PREFIX.length),
      text,
    }));
    expect(fixtures.map(({ path }) => path).sort()).toEqual([
      'flat-null-step/day-flat.json',
      'flat-null-step/days.json',
      'no-d3/manifest.json',
      'scenario-2/index.json',
      'scenario-2/manifest.json',
      'who-pays-not-separable/who-pays.json',
      'who-pays-separable/who-pays.json',
      'with-d5/manifest.json',
    ]);
    for (const { path, text } of fixtures) {
      const name = path.split('/').at(-1) ?? '';
      parseDocument(schema, documentKind(name), text);
      if (name !== 'manifest.json') continue;
      const manifest = parseDocument(schema, 'manifest.json', text);
      const options = new Map(
        manifest.board.decisions.map((decision) => [
          decision.id,
          new Set(decision.options.map((option) => option.id)),
        ]),
      );
      expect(manifest.board.cells.length, path).toBeGreaterThan(0);
      for (const cell of manifest.board.cells) {
        expect(Object.hasOwn(sampleDays.days, cell.day_id), `${path}: ${cell.day_id}`).toBe(true);
        expect(Object.keys(cell.options).sort(), path).toEqual([...options.keys()].sort());
        for (const [id, option] of Object.entries(cell.options)) {
          expect(options.get(id)?.has(option), `${path}: ${id} ${option}`).toBe(true);
        }
      }
    }
    const index = parseDocument(
      schema,
      'index.json',
      fixtureFiles[`${FIXTURE_PREFIX}scenario-2/index.json`] ?? '',
    );
    expect(index.bundles.map((entry) => entry.scenario)).toEqual([1, 2]);
    expect(index.default).toBe('sample-9266f0eb36a5-scenario-2');
  });

  // p5 retrospective B3: every Play test of scenario 2 ran with the fare unset.
  test('the scenario-2 test bundle carries an integrated fare that is not the plain fare', () => {
    const manifest = parseDocument(
      schema,
      'manifest.json',
      fixtureFiles[`${FIXTURE_PREFIX}scenario-2/manifest.json`] ?? '',
    );
    const integrated = manifest.city.pt_fare_intermodal_chf?.value ?? null;

    expect(manifest.scenario).toBe(2);
    expect(integrated).not.toBeNull();
    expect(integrated).not.toBe(manifest.city.pt_fare_chf.value);
  });
});

describe('the checker refuses', () => {
  test('a valid document is accepted', () => {
    expect(() => {
      checkDocument(schema, 'city.json', city());
    }).not.toThrow();
    expect(() => {
      checkDocument(schema, 'geometry.json', geometry());
    }).not.toThrow();
  });

  test('a figure without producer', () => {
    const document = city();
    document.stations = [{ ...station, capacity: { value: 3, rule: null } }];
    const text = message(() => {
      checkDocument(schema, 'city.json', document);
    });
    expect(text).toContain('city.json: $.stations[0].capacity');
    expect(text).toContain('"producer"');
  });

  test('an unknown key', () => {
    const document = city();
    document.colour = 'red';
    expect(() => {
      checkDocument(schema, 'city.json', document);
    }).toThrow(new DocumentRefused('city.json: $.colour: the key is not allowed'));
  });

  test('a wrong enum value', () => {
    const document = geometry();
    document.routes = { '0800/a-1': { mode: 'tram', polyline: [[46.2, 6.1]] } };
    const text = message(() => {
      checkDocument(schema, 'geometry.json', document);
    });
    expect(text).toContain('$.routes.0800/a-1.mode');
    expect(text).toContain('"tram" is not one of');
  });

  test('a missing required key', () => {
    const document = city();
    delete document.lines;
    expect(() => {
      checkDocument(schema, 'city.json', document);
    }).toThrow(new DocumentRefused('city.json: $: the required key "lines" is missing'));
  });

  test('a polyline point that is not a pair', () => {
    const document = geometry();
    document.routes = { '0800/a-1': { mode: 'car', polyline: [[46.2]] } };
    expect(() => {
      checkDocument(schema, 'geometry.json', document);
    }).toThrow(/\$\.routes\.0800\/a-1\.polyline\[0\]: 1 items, fewer than 2/);
  });

  test('a schema keyword it does not implement', () => {
    const changed = structuredClone(schema) as {
      $defs: Record<string, Record<string, unknown>>;
    };
    const hub = changed.$defs.Hub;
    expect(hub).toBeDefined();
    if (hub !== undefined) {
      hub.pattern = '^h-';
    }
    expect(() => {
      checkDocument(changed, 'city.json', city());
    }).toThrow(UnsupportedSchema);
    expect(() => {
      checkDocument(changed, 'city.json', city());
    }).toThrow(/"pattern"/);
  });

  test('a schema keyword it does not implement where no document reaches', () => {
    const changed = structuredClone(schema) as {
      $defs: Record<string, Record<string, unknown>>;
    };
    const unreached = changed.$defs.WhoPays;
    expect(unreached).toBeDefined();
    if (unreached !== undefined) {
      unreached.minimum = 0;
    }
    expect(() => {
      checkDocument(changed, 'city.json', city());
    }).toThrow(/"minimum" at \$defs\.WhoPays/);
  });

  test('a key inherited from the object prototype', () => {
    const document = JSON.parse(
      '{"hubs":[],"stations":[],"lines":[],"__proto__":{"x":1}}',
    ) as unknown;
    expect(() => {
      checkDocument(schema, 'city.json', document);
    }).toThrow(new DocumentRefused('city.json: $.__proto__: the key is not allowed'));
  });

  test('an unknown document', () => {
    expect(() => {
      checkDocument(schema, 'other.json', {});
    }).toThrow(UnsupportedSchema);
  });
});

describe('document kinds', () => {
  test('every root of x-documents is reachable by documentKind', () => {
    const roots = Object.keys(
      (schema as { 'x-documents': Record<string, unknown> })['x-documents'],
    ).sort();
    expect([...DOCUMENT_KINDS].sort()).toEqual(roots);
    for (const root of roots) {
      expect(documentKind(root)).toBe(root);
    }
    expect(documentKind('day-model-default.json')).toBe('day.json');
  });

  test('an unknown file name is refused', () => {
    expect(() => documentKind('runs.json')).toThrow('runs.json is not a Play bundle file');
  });
});
