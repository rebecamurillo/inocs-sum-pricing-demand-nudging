import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type APIRequestContext } from '@playwright/test';
import * as ts from 'typescript';

// No screen names a fixed period or a removed wording (FR-6, AC-2, AC-10, AC-14, F-60): the
// web's sources, outside comments, and the bundle the browser loads. The API's texts are
// searched by api/tests/architecture/test_no_fixed_period_text.py.

const REMOVED = [
  'Monday 08:00–09:00',
  '08:00–09:00',
  '1 period',
  'at 09:00 · at 08:00',
  'Bikes at 08:00',
  'each starting with the bikes the period before left at the stations',
  'NEXT VERSION',
  'every hour the version has priced',
  'peak',
  'rush hour',
  'demand curve',
  'for the period',
  'arrive by',
] as const;

const PATTERNS = REMOVED.map((text) => ({
  text,
  pattern: new RegExp(`(?<!\\w)${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'i'),
}));

/** The removed wordings a text holds, case-insensitively and bounded by non-word characters. */
function removedIn(text: string): string[] {
  return PATTERNS.filter(({ pattern }) => pattern.test(text)).map(({ text: found }) => found);
}

// ---- (b) the web's sources --------------------------------------------------------------------

const WEB_SRC = fileURLToPath(new URL('../../web/src/', import.meta.url));
const GENERATED = join('infrastructure', 'api', 'generated');

/** Every `.ts`, `.tsx` and `.astro` file under `web/src/`, tests and generated types excepted. */
function sourceFiles(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((path) => /\.(ts|tsx|astro)$/.test(path))
    .filter((path) => !/\.test\.tsx?$/.test(path))
    .filter((path) => !path.startsWith(GENERATED))
    .map((path) => join(root, path))
    .sort();
}

/** After these tokens a `<` or `/` is an operator; anywhere else it starts JSX or a regex. */
const ENDS_AN_OPERAND = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.Identifier,
  ts.SyntaxKind.PrivateIdentifier,
  ts.SyntaxKind.ThisKeyword,
  ts.SyntaxKind.SuperKeyword,
  ts.SyntaxKind.TrueKeyword,
  ts.SyntaxKind.FalseKeyword,
  ts.SyntaxKind.NullKeyword,
  ts.SyntaxKind.NumericLiteral,
  ts.SyntaxKind.BigIntLiteral,
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateTail,
  ts.SyntaxKind.RegularExpressionLiteral,
  ts.SyntaxKind.CloseParenToken,
  ts.SyntaxKind.CloseBracketToken,
  ts.SyntaxKind.CloseBraceToken,
  ts.SyntaxKind.PlusPlusToken,
  ts.SyntaxKind.MinusMinusToken,
  ts.SyntaxKind.GreaterThanToken,
  ts.SyntaxKind.ExclamationToken,
]);

/**
 * What a frame of the scan is inside: a code block, a `${…}` of a template, a `{…}` in JSX
 * children or in a JSX attribute, a JSX element's children, or a JSX tag.
 */
type Frame =
  | { kind: 'brace' | 'template' | 'child-expression' | 'attribute-expression' | 'element' }
  | { kind: 'tag'; closing: boolean; selfClosing: boolean; first: boolean };

/**
 * The texts the TypeScript scanner returns that can reach a screen: string literals, template
 * parts and, when `jsx`, JSX text and attribute strings. Comments are trivia and skipped.
 * `startInChildren` scans markup (an Astro template) as JSX children.
 */
function screenTexts(source: string, jsx: boolean, startInChildren = false): string[] {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    /* skipTrivia */ true,
    jsx ? ts.LanguageVariant.JSX : ts.LanguageVariant.Standard,
    source,
  );
  const texts: string[] = [];
  const stack: Frame[] = startInChildren ? [{ kind: 'element' }] : [];
  let previous: ts.SyntaxKind = ts.SyntaxKind.Unknown;
  for (;;) {
    const top = stack.at(-1);
    if (top?.kind === 'element') {
      const token = scanner.scanJsxToken();
      if (token === ts.SyntaxKind.EndOfFileToken) return texts;
      if (token === ts.SyntaxKind.JsxText) texts.push(scanner.getTokenText());
      else if (token === ts.SyntaxKind.OpenBraceToken) stack.push({ kind: 'child-expression' });
      else if (
        token === ts.SyntaxKind.LessThanToken ||
        token === ts.SyntaxKind.LessThanSlashToken
      ) {
        const closing = token === ts.SyntaxKind.LessThanSlashToken;
        stack.push({ kind: 'tag', closing, selfClosing: false, first: true });
      }
      previous = token;
      continue;
    }
    const token = scanner.scan();
    if (token === ts.SyntaxKind.EndOfFileToken) return texts;
    if (top?.kind === 'tag') {
      if (token === ts.SyntaxKind.SlashToken) {
        if (top.first) top.closing = true;
        else top.selfClosing = true;
      } else if (token === ts.SyntaxKind.GreaterThanToken) {
        stack.pop();
        if (top.closing) stack.pop();
        else if (!top.selfClosing) stack.push({ kind: 'element' });
      } else if (token === ts.SyntaxKind.OpenBraceToken) {
        stack.push({ kind: 'attribute-expression' });
      } else if (token === ts.SyntaxKind.StringLiteral) {
        texts.push(scanner.getTokenValue());
      }
      top.first = false;
      previous = token;
      continue;
    }
    switch (token) {
      case ts.SyntaxKind.StringLiteral:
      case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
        texts.push(scanner.getTokenValue());
        break;
      case ts.SyntaxKind.TemplateHead:
        texts.push(scanner.getTokenValue());
        stack.push({ kind: 'template' });
        break;
      case ts.SyntaxKind.OpenBraceToken:
        stack.push({ kind: 'brace' });
        break;
      case ts.SyntaxKind.CloseBraceToken: {
        const closed = stack.pop();
        if (closed?.kind === 'template') {
          const part = scanner.reScanTemplateToken(/* isTaggedTemplate */ false);
          texts.push(scanner.getTokenValue());
          if (part === ts.SyntaxKind.TemplateMiddle) stack.push({ kind: 'template' });
          previous = part;
          continue;
        }
        break;
      }
      case ts.SyntaxKind.SlashToken:
      case ts.SyntaxKind.SlashEqualsToken:
        if (!ENDS_AN_OPERAND.has(previous)) {
          previous = scanner.reScanSlashToken();
          continue;
        }
        break;
      case ts.SyntaxKind.LessThanToken:
        if (jsx && !ENDS_AN_OPERAND.has(previous)) {
          stack.push({ kind: 'tag', closing: false, selfClosing: false, first: true });
        }
        break;
      default:
        break;
    }
    previous = token;
  }
}

/** The texts of a source file as {@link screenTexts} reads them; `.astro` in two parts. */
function textsOfFile(path: string, source: string): string[] {
  if (path.endsWith('.ts')) return screenTexts(source, false);
  if (path.endsWith('.tsx')) return screenTexts(source, true);
  const parts = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(source);
  const frontmatter = parts?.[1] ?? '';
  const markup = (parts?.[2] ?? source).replace(/<!--[\s\S]*?-->/g, '');
  return [...screenTexts(frontmatter, false), ...screenTexts(markup, true, true)];
}

function removedInFile(path: string, source: string): string[] {
  return textsOfFile(path, source).flatMap(removedIn);
}

// ---- (c) the built bundle ---------------------------------------------------------------------

/** The same-origin scripts a page or a script names: `src`, `component-url`, `renderer-url`. */
function scriptsOfPage(html: string, base: URL): URL[] {
  const found = [...html.matchAll(/\b(?:src|component-url|renderer-url)="([^"]+)"/g)].map(
    (match) => new URL((match[1] ?? '').replaceAll('&amp;', '&'), base),
  );
  return found.filter((url) => url.origin === base.origin && url.pathname.endsWith('.js'));
}

/** The `.js` files a script imports, statically (`import … from`, `export … from`, `import '…'`)
 * or dynamically (`import('…')`), on the script's origin. */
function importsOfScript(code: string, base: URL): URL[] {
  const specifiers = [
    ...code.matchAll(/\bfrom\s*["']([^"']+\.js)["']/g),
    ...code.matchAll(/\bimport\s*\(?\s*["']([^"']+\.js)["']/g),
  ].map((match) => match[1] ?? '');
  return specifiers
    .map((specifier) => new URL(specifier, base))
    .filter((url) => url.origin === base.origin);
}

interface Fetched {
  url: string;
  text: string;
}

/** `/` and every script it leads to, transitively. */
async function bundleTexts(request: APIRequestContext, base: URL): Promise<Fetched[]> {
  const page = await request.get(base.href);
  expect(page.status()).toBe(200);
  const html = await page.text();
  const seen = new Set<string>();
  const scripts: Fetched[] = [];
  const queue = scriptsOfPage(html, base);
  for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    const answer = await request.get(url.href);
    expect(answer.status(), url.href).toBe(200);
    const text = await answer.text();
    scripts.push({ url: url.href, text });
    queue.push(...importsOfScript(text, url));
  }
  return [{ url: base.href, text: html }, ...scripts];
}

// ---- the scenarios ----------------------------------------------------------------------------

test.describe('No fixed period', () => {
  test("No fixed period · the web's sources contain none of the removed wordings outside comments", () => {
    const files = sourceFiles(WEB_SRC);
    const names = files.map((path) => relative(WEB_SRC, path));

    expect(files.length).toBeGreaterThanOrEqual(100);
    expect(names).toContain(join('domain', 'day-text.ts'));
    expect(names).toContain(join('presentation', 'components', 'LabShell.tsx'));
    const found = files.flatMap((path) =>
      removedInFile(path, readFileSync(path, 'utf8')).map(
        (text) => `${relative(WEB_SRC, path)}: ${text}`,
      ),
    );
    expect(found).toEqual([]);
  });

  test('No fixed period · the source scan finds a removed wording in a literal, never in a comment', () => {
    const tsSource = [
      '// The peak of the day, Monday 08:00–09:00.',
      '/* routes that arrive by 09:00 */',
      'const ratio = total / 2; const re = /"for the period"/;',
      "export const LABEL = 'Bikes at 08:00, lowest';",
      'export const line = (time: string) => `routes that ${time} arrive by ${time}, NEXT VERSION`;',
    ].join('\n');
    const tsx = [
      'export function View({ count }: { count: number }) {',
      '  // rush hour',
      '  return (',
      '    <p title="1 period" data-count={count > 1 ? `peak` : "none"}>',
      '      {/* demand curve */}',
      '      Every hour the version has priced <b>{count}</b>',
      '      <br />',
      '    </p>',
      '  );',
      '}',
    ].join('\n');
    const astro = [
      '---',
      '// for the period',
      "const title = 'Rush hour';",
      '---',
      '<!-- the peak of the day -->',
      '<main title={title}><h1>Bikes at 08:00</h1><p>{"demand curve"}</p></main>',
    ].join('\n');

    expect(removedInFile('sample.ts', tsSource)).toEqual([
      'Bikes at 08:00',
      'arrive by',
      'NEXT VERSION',
    ]);
    expect(removedInFile('sample.tsx', tsx)).toEqual([
      '1 period',
      'peak',
      'every hour the version has priced',
    ]);
    expect(removedInFile('sample.astro', astro)).toEqual([
      'rush hour',
      'Bikes at 08:00',
      'demand curve',
    ]);
    // Bounded by non-word characters: an identifier such as `peak_rss_bytes` is no match.
    expect(removedInFile('sample.ts', "const key = 'peak_rss_bytes';")).toEqual([]);
  });

  test('No fixed period · the built web bundle contains none of the removed wordings', async ({
    request,
    baseURL,
  }) => {
    const fetched = await bundleTexts(request, new URL('/', baseURL));
    const scripts = fetched.slice(1);

    expect(scripts.length).toBeGreaterThanOrEqual(3);
    expect(scripts.some(({ text }) => text.includes('No city instance yet.'))).toBe(true);
    const found = fetched.flatMap(({ url, text }) =>
      removedIn(text).map((wording) => `${url}: ${wording}`),
    );
    expect(found).toEqual([]);
  });

  test('No fixed period · the bundle scan follows scripts and imports and finds a removed wording', () => {
    const base = new URL('http://localhost:14400/');
    const html =
      '<script type="module" src="/_astro/page.js"></script>' +
      '<astro-island component-url="/_astro/LabIsland.abc.js" renderer-url="/_astro/client.def.js">' +
      '<script src="https://elsewhere.example/x.js"></script>';
    const chunk =
      'import{j as a}from"./jsx-runtime.js";import"./side.js";const m=()=>import("./map.js");' +
      'export{b}from"./other.js";const t="Bikes at 08:00, lowest";';
    const chunkUrl = new URL('/_astro/LabIsland.abc.js', base);

    expect(scriptsOfPage(html, base).map((url) => url.pathname)).toEqual([
      '/_astro/page.js',
      '/_astro/LabIsland.abc.js',
      '/_astro/client.def.js',
    ]);
    expect(importsOfScript(chunk, chunkUrl).map((url) => url.pathname)).toEqual([
      '/_astro/jsx-runtime.js',
      '/_astro/other.js',
      '/_astro/side.js',
      '/_astro/map.js',
    ]);
    expect(removedIn(chunk)).toEqual(['Bikes at 08:00']);
    expect(removedIn('const peakRss=1;')).toEqual([]);
  });
});
