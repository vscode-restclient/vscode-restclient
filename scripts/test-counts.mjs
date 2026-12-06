// The number of tests the docs state, and the number there are.
//
// A pull request that adds a test does not touch the docs: the audit only
// checks that they never promise more tests than exist (a floor), and the
// release-please workflow runs this script on the release PR, so every
// released version states the exact count next to its changelog.
//
// In the docs, each number is wrapped in a tag, and the words around it are
// free (and translated):
//
//   <!-- tests:total -->193<!-- /tests --> tests, <!-- tests:unit -->124<!-- /tests --> unit
//
// The kinds are `total`, `unit` and `integration`. The tags are HTML comments:
// GitHub, the Marketplace and the editor's preview do not show them.
//
//   node scripts/test-counts.mjs           rewrite the tagged numbers
//   node scripts/test-counts.mjs --check   exit 1 if any of them is not exact
//   … --tests-from <dir>                   count the tests of another checkout
//
// release-please.yml uses --tests-from: it writes on the release PR's branch,
// which release-please leaves as it was when a push to master does not change
// the changelog (a `test:` commit), so the tests are counted on master.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

/**
 * Documents that state the number of tests, and the numbers each one states:
 * the front pages give the total and its split, the development guide the two
 * suites. A tag that goes missing is reported; one not listed here is still
 * rewritten and checked.
 */
export const FILES = {
  'README.md': ['total', 'unit', 'integration'],
  'docs/HTTPKEEPER.md': ['total', 'unit', 'integration'],
  'docs/HTTPKEEPER.es.md': ['total', 'unit', 'integration'],
  'docs/about.md': ['total', 'unit', 'integration'],
  'docs/DEVELOPMENT.md': ['unit', 'integration'],
};

/** The kinds a document must state and does not. */
export function missingKinds(file, claims) {
  return FILES[file].filter((kind) => !claims.some((c) => c.kind === kind));
}

const TAG = /<!-- tests:(total|unit|integration) -->(\d+)<!-- \/tests -->/g;

const countIts = (base, dir) => fs.readdirSync(path.join(base, dir), { recursive: true })
  .filter((f) => String(f).endsWith('.test.ts'))
  .reduce((n, f) => n + (fs.readFileSync(path.join(base, dir, String(f)), 'utf8').match(/\bit\(/g)?.length ?? 0), 0);

/** The `it(` calls written in the unit and integration suites of `base`. */
export function countTests(base = root) {
  const unit = countIts(base, 'src/test/unit');
  const integration = countIts(base, 'src/test/integration');
  return { total: unit + integration, unit, integration };
}

/** Every tagged number in a document: [{ kind, stated }]. */
export function readClaims(file) {
  return [...read(file).matchAll(TAG)].map((m) => ({ kind: m[1], stated: Number(m[2]) }));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const from = process.argv.indexOf('--tests-from');
  if (from !== -1 && !process.argv[from + 1]) {
    console.error('--tests-from needs a directory');
    process.exit(1);
  }
  const base = from === -1 ? root : path.resolve(process.argv[from + 1]);
  for (const dir of ['src/test/unit', 'src/test/integration']) {
    if (!fs.existsSync(path.join(base, dir))) {
      console.error(`${base} has no ${dir}: is it a checkout of this repository?`);
      process.exit(1);
    }
  }
  const actual = countTests(base);
  let bad = 0;
  for (const file of Object.keys(FILES)) {
    const claims = readClaims(file);
    const missing = missingKinds(file, claims);
    if (missing.length) {
      console.error(`${file}: no ${missing.map((k) => `<!-- tests:${k} -->`).join(' or ')} tag`);
      bad++;
      continue;
    }
    const wrong = claims.filter((c) => c.stated !== actual[c.kind]);
    if (wrong.length === 0) {
      console.log(`${file}: already exact`);
    } else if (check) {
      for (const c of wrong) {
        console.error(`${file}: ${c.kind} says ${c.stated}, there are ${actual[c.kind]}`);
      }
      bad++;
    } else {
      fs.writeFileSync(path.join(root, file),
        read(file).replace(TAG, (_, kind) => `<!-- tests:${kind} -->${actual[kind]}<!-- /tests -->`));
      console.log(`${file}: ${wrong.map((c) => `${c.kind} ${c.stated} → ${actual[c.kind]}`).join(', ')}`);
    }
  }
  process.exit(bad ? 1 : 0);
}
