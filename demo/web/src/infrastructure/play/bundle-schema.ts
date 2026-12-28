// The Play bundle's files checked against contracts/play-bundle.schema.json, the schema the
// generated types of ./generated/play-bundle.d.ts are made from (story p2-4).
//
// The checker implements exactly the JSON Schema keywords the API's `render_schema` emits; any
// other keyword, anywhere in `$defs` or `x-documents` (reached by the document or not), throws,
// so a change of the schema cannot pass unchecked. The annotations
// `title`, `description` and `default` are read by nothing.
import type { components } from './generated/play-bundle';

type Schemas = components['schemas'];

/** The root type of each bundle file; `day.json` is the shape of every `day-{id}.json`. */
export interface Roots {
  'manifest.json': Schemas['Manifest'];
  'city.json': Schemas['City'];
  'days.json': Schemas['Days'];
  'day.json': Schemas['DayFile'];
  'pairs.json': Schemas['Pairs'];
  'geometry.json': Schemas['Geometry'];
  'who-pays.json': Schemas['WhoPays'];
  'index.json': Schemas['BundleIndex'];
}

export type DocumentKind = keyof Roots;

export const DOCUMENT_KINDS: readonly DocumentKind[] = [
  'manifest.json',
  'city.json',
  'days.json',
  'day.json',
  'pairs.json',
  'geometry.json',
  'who-pays.json',
  'index.json',
];

const DAY_FILE = /^day-[^/]+\.json$/;

const CHECKED = new Set([
  '$ref',
  'type',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'prefixItems',
  'minItems',
  'maxItems',
  'enum',
  'const',
  'anyOf',
]);
const ANNOTATIONS = new Set(['title', 'description', 'default']);

type Node = Record<string, unknown>;

/** The schema uses a keyword the checker does not implement, or is malformed. */
export class UnsupportedSchema extends Error {}

/** A document that does not match its schema. */
export class DocumentRefused extends Error {}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function node(value: unknown, where: string): Node {
  if (!isNode(value)) {
    throw new UnsupportedSchema(`the schema at ${where} is not an object`);
  }
  return value;
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function strings(value: unknown, where: string): string[] {
  if (!Array.isArray(value) || !value.every(isString)) {
    throw new UnsupportedSchema(`the schema at ${where} is not a list of strings`);
  }
  return value;
}

function count(value: unknown, where: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new UnsupportedSchema(`the schema at ${where} is not an integer`);
  }
  return value;
}

function hasType(value: unknown, type: string, where: string): boolean {
  switch (type) {
    case 'null':
      return value === null;
    case 'boolean':
      return typeof value === 'boolean';
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'array':
      return Array.isArray(value);
    case 'object':
      return isNode(value);
    default:
      throw new UnsupportedSchema(`the type "${type}" at ${where} is not implemented`);
  }
}

function describe(value: unknown): string {
  // `JSON.stringify` gives undefined for undefined, which a missing key holds.
  return value === undefined ? 'undefined' : JSON.stringify(value);
}

class Checker {
  private readonly definitions: Node;

  constructor(
    schema: Node,
    private readonly file: string,
  ) {
    this.definitions = node(schema.$defs, '$defs');
  }

  private refuse(path: string, reason: string): never {
    throw new DocumentRefused(`${this.file}: ${path}: ${reason}`);
  }

  private resolve(reference: unknown, where: string): Node {
    const prefix = '#/$defs/';
    if (typeof reference !== 'string' || !reference.startsWith(prefix)) {
      throw new UnsupportedSchema(`the reference ${describe(reference)} at ${where}`);
    }
    const name = reference.slice(prefix.length);
    // Own keys only: a name such as `constructor` is not a definition.
    return node(
      Object.hasOwn(this.definitions, name) ? this.definitions[name] : undefined,
      reference,
    );
  }

  check(schema: Node, value: unknown, path: string): void {
    for (const keyword of Object.keys(schema)) {
      if (!CHECKED.has(keyword) && !ANNOTATIONS.has(keyword)) {
        throw new UnsupportedSchema(`the keyword "${keyword}" at ${path} is not implemented`);
      }
    }
    if ('$ref' in schema) {
      this.check(this.resolve(schema.$ref, path), value, path);
    }
    if ('type' in schema) {
      const types = Array.isArray(schema.type) ? strings(schema.type, path) : [schema.type];
      const names = types.map((type) => {
        if (typeof type !== 'string') {
          throw new UnsupportedSchema(`the type at ${path} is not a string`);
        }
        return type;
      });
      if (!names.some((type) => hasType(value, type, path))) {
        this.refuse(path, `${describe(value)} is not of type ${names.join(' or ')}`);
      }
    }
    if ('enum' in schema) {
      const allowed = schema.enum;
      if (!Array.isArray(allowed)) {
        throw new UnsupportedSchema(`the enum at ${path} is not a list`);
      }
      if (!allowed.some((item) => describe(item) === describe(value))) {
        this.refuse(path, `${describe(value)} is not one of ${describe(allowed)}`);
      }
    }
    if ('const' in schema && describe(schema.const) !== describe(value)) {
      this.refuse(path, `${describe(value)} is not ${describe(schema.const)}`);
    }
    if ('anyOf' in schema) {
      this.anyOf(schema.anyOf, value, path);
    }
    if (isNode(value)) {
      this.object(schema, value, path);
    }
    if (Array.isArray(value)) {
      this.array(schema, value, path);
    }
  }

  private anyOf(branches: unknown, value: unknown, path: string): void {
    if (!Array.isArray(branches)) {
      throw new UnsupportedSchema(`the anyOf at ${path} is not a list`);
    }
    const reasons: string[] = [];
    for (const [index, branch] of branches.entries()) {
      try {
        this.check(node(branch, `${path} anyOf[${String(index)}]`), value, path);
        return;
      } catch (error) {
        // A schema the checker cannot read is never a branch that does not match.
        if (!(error instanceof DocumentRefused)) {
          throw error;
        }
        reasons.push(error.message.slice(this.file.length + 2));
      }
    }
    this.refuse(path, `matches no branch of anyOf (${reasons.join('; ')})`);
  }

  private object(schema: Node, value: Node, path: string): void {
    const properties = 'properties' in schema ? node(schema.properties, path) : {};
    const required = 'required' in schema ? strings(schema.required, path) : [];
    for (const key of required) {
      if (!Object.hasOwn(value, key)) {
        this.refuse(path, `the required key "${key}" is missing`);
      }
    }
    for (const [key, item] of Object.entries(value)) {
      const at = `${path}.${key}`;
      // Own keys only: `__proto__` or `constructor` in a document is not a declared property.
      if (Object.hasOwn(properties, key)) {
        this.check(node(properties[key], at), item, at);
      } else if (schema.additionalProperties === false) {
        this.refuse(at, 'the key is not allowed');
      } else if (isNode(schema.additionalProperties)) {
        this.check(schema.additionalProperties, item, at);
      } else if ('additionalProperties' in schema && schema.additionalProperties !== true) {
        throw new UnsupportedSchema(`the additionalProperties at ${path}`);
      }
    }
  }

  private array(schema: Node, value: unknown[], path: string): void {
    if ('minItems' in schema && value.length < count(schema.minItems, path)) {
      this.refuse(path, `${String(value.length)} items, fewer than ${describe(schema.minItems)}`);
    }
    if ('maxItems' in schema && value.length > count(schema.maxItems, path)) {
      this.refuse(path, `${String(value.length)} items, more than ${describe(schema.maxItems)}`);
    }
    const prefix: unknown[] = 'prefixItems' in schema ? asList(schema.prefixItems, path) : [];
    for (const [index, item] of value.entries()) {
      const at = `${path}[${String(index)}]`;
      const positional = prefix[index];
      if (positional !== undefined) {
        this.check(node(positional, at), item, at);
      } else if ('items' in schema) {
        this.check(node(schema.items, at), item, at);
      }
    }
  }
}

function asList(value: unknown, where: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new UnsupportedSchema(`the prefixItems at ${where} is not a list`);
  }
  return value;
}

function keywords(schema: unknown, where: string): void {
  const current = node(schema, where);
  for (const keyword of Object.keys(current)) {
    if (!CHECKED.has(keyword) && !ANNOTATIONS.has(keyword)) {
      throw new UnsupportedSchema(`the keyword "${keyword}" at ${where} is not implemented`);
    }
  }
  if ('properties' in current) {
    for (const [key, item] of Object.entries(node(current.properties, where))) {
      keywords(item, `${where}.properties.${key}`);
    }
  }
  if (isNode(current.additionalProperties)) {
    keywords(current.additionalProperties, `${where}.additionalProperties`);
  }
  if ('items' in current) {
    keywords(current.items, `${where}.items`);
  }
  for (const key of ['prefixItems', 'anyOf'] as const) {
    if (key in current) {
      for (const [index, item] of asList(current[key], where).entries()) {
        keywords(item, `${where}.${key}[${String(index)}]`);
      }
    }
  }
}

const walked = new WeakSet<object>();

/** Throws unless every schema node under `$defs` and `x-documents` uses only implemented
 * keywords, whether a document reaches it or not (each schema object walked once). */
function onlyImplementedKeywords(top: Node): void {
  if (walked.has(top)) {
    return;
  }
  for (const part of ['$defs', 'x-documents'] as const) {
    for (const [name, item] of Object.entries(node(top[part], part))) {
      keywords(item, `${part}.${name}`);
    }
  }
  walked.add(top);
}

/** Throws unless `value` matches the root of the bundle file `root` in `schema`. */
export function checkDocument(schema: unknown, root: string, value: unknown): void {
  const top = node(schema, '(schema)');
  onlyImplementedKeywords(top);
  const documents = node(top['x-documents'], 'x-documents');
  if (!Object.hasOwn(documents, root)) {
    throw new UnsupportedSchema(`the schema has no document "${root}"`);
  }
  new Checker(top, root).check(node(documents[root], root), value, '$');
}

/** The document kind of a bundle file name: `day-{id}.json` is `day.json`. */
export function documentKind(fileName: string): DocumentKind {
  if (DAY_FILE.test(fileName)) {
    return 'day.json';
  }
  const kind = DOCUMENT_KINDS.find((item) => item === fileName);
  if (kind === undefined) {
    throw new Error(`${fileName} is not a Play bundle file`);
  }
  return kind;
}

/** The parsed bundle file, checked against the schema and typed by its root. */
export function parseDocument<K extends DocumentKind>(
  schema: unknown,
  root: K,
  text: string,
): Roots[K] {
  const value: unknown = JSON.parse(text);
  checkDocument(schema, root, value);
  return value as Roots[K];
}
