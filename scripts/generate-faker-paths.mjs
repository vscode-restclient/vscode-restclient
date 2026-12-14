// Generates src/utils/static/fakerPaths.json: every `module.method` that
// `{{$faker module.method [params]}}` can call, with the documentation Faker
// ships in its type declarations. The completion list is built from it.
//
//   node scripts/generate-faker-paths.mjs          writes the file
//   node scripts/generate-faker-paths.mjs --check  fails if it is out of date
//
// Run by hand after bumping @faker-js/faker (npm run generate:faker), like
// generate-notices.mjs; the result is committed, so the type-check and the
// tests work on a fresh clone, and the audit runs --check to catch a bump that
// was not followed by a regeneration.
//
// Two sources, each for what it knows best:
// - the library at runtime says which methods exist (prototype chain of each
//   module, the same object `resolveFakerPath` walks);
// - its .d.ts says what they take and return, and carries the JSDoc.
//
// A .http file can only pass space-separated words and numbers, and the value
// is turned into text (toISOString() for a Date). So a method is listed only
// when one of its signatures needs nothing but strings, numbers or booleans,
// and returns a primitive or a Date. That leaves out what a line cannot call or
// cannot take a single value from: helpers.arrayElement (needs an array),
// date.between (needs { from, to }), science.chemicalElement (returns an
// object: typed by hand it is sent as JSON since #119, but it is not offered).
// The types are not the whole story: color.cmyk has an overload returning a
// string, but the call a .http line makes returns an array. So each method is
// also called, the way the completion inserts it, with a fixed seed:
// - an array or an object leaves it out, as for the types;
// - an empty string (helpers.slugify with no text) makes its first optional
//   parameter a placeholder of the snippet;
// - a line break adds a note to its description: in a header it splits the
//   header, in a JSON body it breaks the string.
// Deprecated methods are left out too: a new .http file should not start
// depending on something the next Faker major removes.
// Faker's @example lines are kept as a sample value and, for calls with
// parameters, the arguments a .http line can express.

import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(root, 'src/utils/static/fakerPaths.json');
const fakerDir = dirname(require.resolve('@faker-js/faker/package.json'));
const fakerVersion = JSON.parse(readFileSync(join(fakerDir, 'package.json'), 'utf8')).version;

// What exists: the same entry point the extension loads (fakerShared.ts).
const { faker } = await import('@faker-js/faker/locale/en');
const runtime = new Map();
for (const moduleName of Object.keys(faker)) {
    const mod = faker[moduleName];
    if (!mod || typeof mod !== 'object' || moduleName.startsWith('_') || moduleName === 'fakerCore') {
        continue;
    }
    const methods = new Set();
    for (let p = Object.getPrototypeOf(mod); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
        for (const name of Object.getOwnPropertyNames(p)) {
            if (name !== 'constructor' && !name.startsWith('_') && typeof mod[name] === 'function') {
                methods.add(name);
            }
        }
    }
    runtime.set(moduleName, methods);
}

// What they take, return and mean: the declarations of that same entry point.
const entry = require.resolve('@faker-js/faker/locale/en').replace(/\.js$/, '.d.ts');
const program = ts.createProgram([entry], { strict: true, skipLibCheck: true, noEmit: true });
const checker = program.getTypeChecker();
const source = program.getSourceFile(entry);
const fakerSymbol = checker.getExportsOfModule(checker.getSymbolAtLocation(source))
    .find(s => s.name === 'faker');
if (!fakerSymbol) {
    throw new Error(`no "faker" export in ${entry}`);
}
const fakerType = checker.getTypeOfSymbolAtLocation(fakerSymbol, source);

const PRIMITIVE = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BooleanLike | ts.TypeFlags.BigIntLike;

/**
 * A word or a number from the .http line can satisfy it. resolveFakerPath
 * passes a numeric word as a number and anything else as a string, so a
 * boolean (`false` arrives as the truthy text 'false') or a bigint cannot be
 * expressed.
 */
function acceptsPrimitive(type) {
    if (type.isUnion()) {
        return type.types.some(acceptsPrimitive);
    }
    return (type.flags & (ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.Any | ts.TypeFlags.Unknown)) !== 0;
}

/** It reads as one value: neither an object nor a list. */
function printable(type) {
    if (type.isUnion()) {
        return type.types.every(printable);
    }
    if (type.flags & (PRIMITIVE | ts.TypeFlags.Undefined | ts.TypeFlags.Null)) {
        return true;
    }
    return type.getSymbol()?.name === 'Date';
}

/** Can it be a placeholder of the snippet: a word or a number satisfies it. */
function primitiveParam(param) {
    return acceptsPrimitive(checker.getTypeOfSymbolAtLocation(param, source));
}

/** The required parameters a .http line has to provide, or undefined if it cannot. */
function requiredPrimitives(signature) {
    const required = [];
    for (const param of signature.getParameters()) {
        const decl = param.valueDeclaration;
        const optional = decl && ts.isParameter(decl) && (decl.questionToken || decl.initializer || decl.dotDotDotToken);
        if (optional) {
            continue;
        }
        if (!primitiveParam(param)) {
            return undefined;
        }
        required.push(param.name);
    }
    return required;
}

const clean = text => text.replace(/\r\n/g, '\n').trim();

/**
 * The first sentence only: the rest of Faker's prose is about calling it from
 * JavaScript, and the completion popup is not the place for it. The period of
 * an abbreviation (`e.g.`, `i.e.`) does not end it.
 */
function summary(text) {
    const paragraph = clean(text).split(/\n\s*\n/)[0].replace(/\s*\n\s*/g, ' ');
    return (/^.+?(?<!\b(?:e\.g|i\.e|etc|vs))\.(?=\s|$)/.exec(paragraph)?.[0] ?? paragraph).replace(/:$/, '.');
}

/**
 * The value as the .http file gets it, not as JavaScript writes it: without
 * its quotes (`'abc'`, `"CMXCIII"`) or the `n` of a bigint (`55422n`). An enum
 * member (`Sex.Female`, whose value is `female`) says nothing true: dropped.
 * Long values (a JWT, a paragraph) only need to show their shape.
 */
const MAX_VALUE = 60;
function shortValue(comment) {
    const value = comment.replace(/^\/\/\s*/, '').trim()
        .replace(/^'(.*)'$|^"(.*)"$/, '$1$2')
        .replace(/^(-?\d+)n$/, '$1');
    if (/^[A-Z]\w*\.[A-Z]\w*$/.test(value)) {
        return undefined;
    }
    return value.length > MAX_VALUE ? `${value.slice(0, MAX_VALUE)}…` : value;
}

/**
 * Typed to accept a word, but no word a .http line can carry makes sense:
 * helpers.fake needs a `{{module.method}}` pattern, and the first `}}` ends
 * the surrounding `{{$faker ...}}` variable.
 */
const UNUSABLE = new Set(['helpers.fake']);

/**
 * What the description has to add for a .http line. A pattern is a word, but
 * `{3}` cannot be part of it: `{{$faker helpers.fromRegExp [a-z]{3}}}` ends at
 * the first `}}`.
 */
const NOTES = {
    'helpers.fromRegExp': 'A quantifier in braces such as `{3}` cannot be written: its `}` closes the variable. Repeat the class instead: `[a-z][a-z][a-z]`.',
};
const MULTILINE_NOTE = 'The value spans several lines: in a header it splits the header, in a JSON string it breaks the string.';

/**
 * Calls the method the way the completion inserts it, with a fixed seed so
 * the result, and so --check, does not change from one run to the next.
 * Random methods (lorem.text picks a lorem method at random) need many calls
 * to show every kind of value they can give.
 */
const PROBES = 50;
function probe(path, args) {
    const [moduleName, method] = path.split('.');
    faker.seed(1);
    const values = [];
    for (let i = 0; i < PROBES; i++) {
        values.push(faker[moduleName][method](...args));
    }
    return {
        object: values.some(v => typeof v === 'function' || (typeof v === 'object' && v !== null && !(v instanceof Date))),
        empty: values.some(v => v === ''),
        multiline: values.some(v => typeof v === 'string' && /[\r\n]/.test(v)),
    };
}

/** The words of the first example, as resolveFakerPath passes them. */
const exampleArgs = words => words.split(' ').map(w => (isNaN(Number(w)) ? w : Number(w)));

const tagText = tag => clean(ts.displayPartsToString(tag.text ?? []));

/**
 * Faker's @example lines, reduced to what tells the user something:
 * - `faker.internet.email() // 'Kassandra4@hotmail.com'` -> sample `Kassandra4@hotmail.com`
 *   (the call itself is just the path; without a value it says nothing);
 * - `faker.string.alphanumeric(5) // '3e5V7'` -> example `["5", "3e5V7"]`.
 * Only calls a .http line can express are kept: numbers and single words.
 * The `{ length: 5 }` and `['a', 'b']` forms are dropped, and so are
 * booleans (`false` would arrive as the truthy text "false"), escapes
 * (`\n` arrives as backslash + n) and empty results.
 */
function fromExamples(examples, path) {
    const call = new RegExp(`^faker\\.${path.replace('.', '\\.')}\\((.*)\\)\\s*(//.*)?$`);
    const word = /^(-?\d+(\.\d+)?|'[^'\s{}\\]+'|"[^"\s{}\\]+")$/;
    let sample;
    const withArgs = new Map();
    for (const line of examples.flatMap(e => e.split('\n'))) {
        const m = call.exec(line.trim());
        if (!m) {
            continue;
        }
        const args = m[1].trim() ? m[1].split(',').map(a => a.trim()) : [];
        const value = m[2] ? shortValue(m[2]) : undefined;
        if (!args.every(a => word.test(a)) || value === '') {
            continue;
        }
        if (args.length === 0) {
            sample ??= value;
        } else {
            const words = args.map(a => a.replace(/^['"]|['"]$/g, '')).join(' ');
            if (!withArgs.has(words) || withArgs.get(words) === undefined) {
                withArgs.set(words, value);
            }
        }
    }
    const list = [...withArgs].map(([args, value]) => value === undefined ? [args] : [args, value]);
    return { sample, examples: list };
}

const entries = [];
const skipped = [];
for (const [moduleName, methods] of runtime) {
    const moduleProp = fakerType.getProperty(moduleName);
    const moduleType = moduleProp && checker.getTypeOfSymbolAtLocation(moduleProp, source);
    for (const method of [...methods].sort()) {
        const path = `${moduleName}.${method}`;
        const symbol = moduleType?.getProperty(method);
        if (!symbol) {
            skipped.push(`${path} (not declared)`);
            continue;
        }
        const signatures = checker.getTypeOfSymbolAtLocation(symbol, source).getCallSignatures();
        const usable = signatures
            .map(sig => ({ sig, required: requiredPrimitives(sig) }))
            .find(({ sig, required }) => required && printable(sig.getReturnType()));
        if (!usable || UNUSABLE.has(path)) {
            skipped.push(path);
            continue;
        }
        // The chosen overload's own JSDoc: the symbol's would join every overload's.
        const tags = usable.sig.getJsDocTags();
        if (tags.some(t => t.name === 'deprecated')) {
            skipped.push(`${path} (deprecated)`);
            continue;
        }
        const { sample, examples } = fromExamples(tags.filter(t => t.name === 'example').map(tagText), path);
        let params = usable.required;
        // Without an example to borrow its arguments from, a method with
        // required parameters cannot be called here: the types vouch for it.
        let found = params.length === 0 || examples.length ? probe(path, params.length ? exampleArgs(examples[0][0]) : []) : {};
        if (found.object) {
            skipped.push(`${path} (gives an array or an object)`);
            continue;
        }
        if (found.empty && params.length === 0) {
            // helpers.slugify(): with nothing to slugify, an empty string.
            const first = usable.sig.getParameters()[0];
            if (!first || !primitiveParam(first)) {
                skipped.push(`${path} (empty without arguments)`);
                continue;
            }
            params = [first.name];
            found = examples.length ? probe(path, exampleArgs(examples[0][0])) : {};
        }
        const description = [
            summary(ts.displayPartsToString(usable.sig.getDocumentationComment(checker))),
            NOTES[path],
            found.multiline ? MULTILINE_NOTE : undefined,
        ].filter(Boolean).join(' ');
        entries.push({
            path,
            description,
            ...(params.length ? { params } : {}),
            // A sample of the call without arguments, which needs some now.
            ...(sample !== undefined && params.length === 0 ? { sample } : {}),
            ...(examples.length ? { examples } : {}),
        });
    }
}

// Code-unit order, not localeCompare: the result must not depend on the
// locale of the machine that runs --check.
entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
// One entry per line: compact, and a Faker bump still reads as a line diff.
const output = `{"fakerVersion":${JSON.stringify(fakerVersion)},"paths":[\n${entries.map(e => JSON.stringify(e)).join(',\n')}\n]}\n`;

if (process.argv.includes('--check')) {
    let current = '';
    try { current = readFileSync(OUT, 'utf8'); } catch { /* missing counts as stale */ }
    if (current.replace(/\r\n/g, '\n') !== output) {
        console.error(`src/utils/static/fakerPaths.json is out of date for @faker-js/faker ${fakerVersion}: run node scripts/generate-faker-paths.mjs`);
        process.exit(1);
    }
    console.log(`fakerPaths.json up to date (${entries.length} paths, faker ${fakerVersion})`);
} else {
    writeFileSync(OUT, output);
    console.log(`fakerPaths.json: ${entries.length} paths, ${skipped.length} left out (faker ${fakerVersion})`);
    if (process.argv.includes('--verbose')) {
        console.log(`left out: ${skipped.join(', ')}`);
    }
}
