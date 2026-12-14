import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { faker } from '@faker-js/faker/locale/en';
import { substitute } from '../../cli/index';
import { fakerExampleLines, FakerPath, fakerPathBeingTyped, fakerRegex, resolveFakerPath } from '../../utils/fakerShared';

describe('faker: {{$faker module.property [params]}} (ported from rest-client-next)', () => {
    it('P-57 · resolveFakerPath walks the path and calls the method', () => {
        const email = resolveFakerPath(faker, 'internet.email');
        assert.ok('value' in email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value), `no parece un email: ${JSON.stringify(email)}`);
    });

    it('P-58 · numeric parameters arrive as numbers', () => {
        const r = resolveFakerPath(faker, 'string.alphanumeric', '8');
        assert.ok('value' in r && r.value.length === 8, `expected 8 characters: ${JSON.stringify(r)}`);
    });

    it('P-59 · a path that does not exist warns instead of blowing up', () => {
        const r = resolveFakerPath(faker, 'no.existe');
        assert.ok('error' in r && r.error.includes('no.existe'));
    });

    it('P-60 · a property that is not a function returns its value', () => {
        // A leaf of Faker's own data: no call is made to get it.
        const r = resolveFakerPath(faker, 'definitions.metadata.title');
        assert.deepStrictEqual(r, { value: 'English' });
    });

    // #119: these seven return an object, and String() made `[object Object]` of it.
    it('P-119 · a method that returns an object gives it as JSON on one line, never [object Object]', () => {
        for (const method of ['science.chemicalElement', 'science.unit', 'airline.airport', 'airline.airline', 'airline.airplane', 'finance.currency', 'location.language']) {
            const r = resolveFakerPath(faker, method);
            assert.ok('value' in r, `${method}: ${JSON.stringify(r)}`);
            assert.ok(!r.value.includes('[object'), `${method}: ${r.value}`);
            assert.ok(!/[\r\n]/.test(r.value), `${method} on one line: ${r.value}`);
            const read = JSON.parse(r.value);
            assert.ok(read && typeof read === 'object' && !Array.isArray(read) && Object.keys(read).length > 0, `${method}: ${r.value}`);
        }
        const element = JSON.parse((resolveFakerPath(faker, 'science.chemicalElement') as { value: string }).value);
        assert.deepStrictEqual(Object.keys(element).sort(), ['atomicNumber', 'name', 'symbol']);
        assert.strictEqual(typeof element.atomicNumber, 'number');
    });

    it('P-119 · a list of plain values keeps its commas, and a list with objects inside is JSON', () => {
        const coordinates = resolveFakerPath(faker, 'location.nearbyGPSCoordinate');
        assert.ok('value' in coordinates && /^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(coordinates.value), JSON.stringify(coordinates));

        // What the shared function does with values Faker could return, without depending on which method returns them.
        const circular: { self?: unknown } = {};
        circular.self = circular;
        const made = {
            plain: () => [1, 'a', true, null], nested: () => [[1, 2], [3, 4]], objects: () => [{ a: 1 }, { a: 2 }],
            when: () => ({ at: new Date(0) }), dates: () => [new Date(0)], fn: () => () => 1, circular: () => circular,
        };
        const of = (name: string) => resolveFakerPath({ made }, `made.${name}`);
        assert.deepStrictEqual(of('plain'), { value: '1,a,true,' });
        assert.deepStrictEqual(of('nested'), { value: '[[1,2],[3,4]]' });
        assert.deepStrictEqual(of('objects'), { value: '[{"a":1},{"a":2}]' });
        assert.deepStrictEqual(of('when'), { value: '{"at":"1970-01-01T00:00:00.000Z"}' });
        assert.deepStrictEqual(of('dates'), { value: '["1970-01-01T00:00:00.000Z"]' });
        const fn = of('fn');
        assert.ok('error' in fn && fn.error.includes('returns a function'), JSON.stringify(fn));
        assert.deepStrictEqual(of('circular'), { error: 'Faker error: the path does not end in a method or a value' });
    });

    it('P-119 · a path that stops at a module, or names data Faker does not have, is an error in a line, not Faker\'s own about locales', () => {
        assert.deepStrictEqual(resolveFakerPath(faker, 'science'), { error: 'Faker error: the path does not end in a method or a value' });
        assert.deepStrictEqual(resolveFakerPath(faker, 'definitions'), { error: 'Faker error: the path does not end in a method or a value' });
        assert.deepStrictEqual(resolveFakerPath(faker, 'definitions.person.nope'), { error: 'Faker method not found: definitions.person.nope' });
    });

    it('P-119 · the runner sends the object as JSON too: the function is shared', () => {
        const output = substitute('{"element": {{$faker science.chemicalElement}}}', {});
        const body = JSON.parse(output);
        assert.deepStrictEqual(Object.keys(body.element).sort(), ['atomicNumber', 'name', 'symbol']);
    });

    it('P-61 · the regex accepts a bare path and a path with parameters', () => {
        assert.deepStrictEqual(fakerRegex.exec('$faker internet.email')?.slice(1, 3), ['internet.email', undefined]);
        assert.deepStrictEqual(fakerRegex.exec('$faker string.alphanumeric 8')?.slice(1, 3), ['string.alphanumeric', '8']);
    });

    it('P-62 · the runner replaces {{$faker ...}} just like the editor', () => {
        const output = substitute('GET https://x/?u={{$faker internet.username}}', {});
        assert.ok(!output.includes('{{'), `left unreplaced: ${output}`);
    });

    it('P-63 · in the runner, a path that does not exist leaves the variable as it was', () => {
        const output = substitute('{{$faker no.existe}}', {});
        assert.strictEqual(output, '{{$faker no.existe}}');
    });
});

describe('faker: the completion list generated at build time (scripts/generate-faker-paths.mjs)', () => {
    // Read from the source tree: out-test/test/unit -> src/utils/static.
    const list: { fakerVersion: string; paths: FakerPath[] } = JSON.parse(fs.readFileSync(
        path.resolve(__dirname, '../../../src/utils/static/fakerPaths.json'), 'utf8'));

    it('P-101 · the list covers every Faker module, and was generated from the installed version', () => {
        const installed = JSON.parse(fs.readFileSync(require.resolve('@faker-js/faker/package.json'), 'utf8')).version;
        assert.strictEqual(list.fakerVersion, installed, 'run node scripts/generate-faker-paths.mjs');
        const listed = new Set(list.paths.map(p => p.path.split('.')[0]));
        // A module must be there as soon as one of its methods gives text with
        // no arguments (science, for one, only returns objects).
        const usable = (mod: any) => {
            for (let p = Object.getPrototypeOf(mod); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
                for (const name of Object.getOwnPropertyNames(p)) {
                    try {
                        if (name !== 'constructor' && !name.startsWith('_') && !String(mod[name]()).includes('[object Object]')) {
                            return true;
                        }
                    } catch { /* needs arguments */ }
                }
            }
            return false;
        };
        const modules = Object.keys(faker).filter(k => k !== 'fakerCore' && !k.startsWith('_') && typeof (faker as any)[k] === 'object');
        assert.deepStrictEqual(modules.filter(m => !listed.has(m) && usable((faker as any)[m])), [], 'modules with nothing in the list');
        assert.ok(list.paths.length >= 200, `only ${list.paths.length} paths`);
    });

    it('P-101 · every listed path resolves to a printable value, with its first example\'s parameters', () => {
        for (const entry of list.paths) {
            // Methods with required parameters are called the way their first example does.
            const params = entry.params ? (entry.examples?.[0]?.[0] ?? entry.params.map(() => 'Hello world').join(' ')) : undefined;
            const r = resolveFakerPath(faker, entry.path, params);
            assert.ok('value' in r, `${entry.path}: ${JSON.stringify(r)}`);
            assert.ok(!r.value.includes('[object Object]'), `${entry.path} gives ${r.value}`);
            // #119: an object is JSON now, so the text no longer tells that a
            // listed method gives one. The value itself does.
            const method = entry.path.split('.').reduce((at: any, part) => at[part], faker as any);
            const raw = method(...(params ? params.trim().split(/\s+/).map(p => isNaN(Number(p)) ? p : Number(p)) : []));
            assert.ok(raw instanceof Date || typeof raw !== 'object' || raw === null, `${entry.path} gives an object or a list: ${String(raw)}`);
        }
    });

    it('P-101 · what the list shows is what the request gets: the samples, a value, line breaks', () => {
        // The kind of a value, as far as a sample can tell it apart: an ISO
        // date is not the machine's toString(), [1, 2] is not 1,2, and 'a' or
        // 55422n are how JavaScript writes the value, not what the request
        // receives.
        const kind = (v: string) =>
            /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(v) ? 'an ISO date'
            : /^\[.*\]$/.test(v) ? 'an array literal'
            : /^-?[\d.]+(,-?[\d.]+)+$/.test(v) ? 'a list joined by commas'
            : /^(['"]).*\1$/.test(v) ? 'a quoted string'
            : /^-?\d+n$/.test(v) ? 'a bigint literal'
            : 'text';
        faker.seed(1);
        try {
            for (const entry of list.paths) {
                const calls: [string | undefined, string | undefined][] = entry.params
                    ? (entry.examples ?? [[entry.params.map(() => 'Hello world').join(' ')]]).map(([args, value]) => [args, value])
                    : [[undefined, entry.sample], ...(entry.examples ?? []).map(([args, value]) => [args, value] as [string, string | undefined])];
                for (const [args, shown] of calls) {
                    const values: string[] = [];
                    for (let i = 0; i < 5; i++) {
                        const r = resolveFakerPath(faker, entry.path, args);
                        assert.ok('value' in r, `${entry.path} ${args ?? ''}: ${JSON.stringify(r)}`);
                        assert.notStrictEqual(r.value, '', `${entry.path} ${args ?? ''} gives an empty value: it needs a parameter`);
                        if (shown !== undefined) {
                            assert.strictEqual(kind(r.value), kind(shown), `${entry.path} ${args ?? ''} shows ${shown} but gives ${r.value}`);
                        }
                        if (/[\r\n]/.test(r.value)) {
                            assert.ok(entry.description.includes('several lines'), `${entry.path} gives several lines and its description does not say so`);
                        }
                        values.push(r.value);
                    }
                    // Sex.Female is how TypeScript names the value 'female': a
                    // sample shaped like an enum member, from a method whose
                    // values never have a dot, is that.
                    if (shown !== undefined && /^[A-Z]\w*\.[A-Z]\w*$/.test(shown)) {
                        assert.ok(values.some(v => v.includes('.')), `${entry.path} shows ${shown} but gives ${values[0]}`);
                    }
                }
            }
        } finally {
            faker.seed();
        }
    });

    it('P-101 · a date goes out in ISO form, whatever the machine\'s time zone and language', () => {
        const r = resolveFakerPath({ date: { past: () => new Date(Date.UTC(2021, 11, 3, 5, 40, 44, 408)) } }, 'date.past');
        assert.deepStrictEqual(r, { value: '2021-12-03T05:40:44.408Z' });
    });

    it('P-101 · the examples are .http lines the runner resolves', () => {
        const examples = list.paths.flatMap(fakerExampleLines);
        assert.ok(examples.length > list.paths.length, `only ${examples.length} examples`);
        assert.deepStrictEqual(fakerExampleLines({ path: 'string.alphanumeric', description: '', sample: '2', examples: [['5', '3e5V7'], ['8']] }),
            ['{{$faker string.alphanumeric}} // 2', '{{$faker string.alphanumeric 5}} // 3e5V7', '{{$faker string.alphanumeric 8}}']);
        for (const example of examples) {
            const line = example.replace(/ \/\/.*$/, '');
            const output = substitute(line, {});
            // A variable the runner cannot resolve is left as it was (P-63),
            // so the line coming back unchanged is what "unreplaced" means.
            // Looking for `{{` in the output instead failed about once in two
            // hundred runs: string.symbol and string.sample draw `{` like any
            // other character.
            assert.notStrictEqual(output, line, `left unreplaced: ${line}`);
        }
    });

    it('P-101 · what a .http line cannot call is left out', () => {
        const paths = new Set(list.paths.map(p => p.path));
        // An array, an object, a function or a nested {{ }} would be needed.
        for (const p of ['helpers.arrayElement', 'helpers.multiple', 'date.between', 'science.chemicalElement', 'helpers.fake']) {
            assert.ok(!paths.has(p), `${p} should not be offered`);
        }
        // Typed with an overload that returns a string, but the call a .http
        // line makes returns an array, like location.nearbyGPSCoordinate.
        for (const p of ['color.cmyk', 'color.hsl', 'color.hwb', 'color.lab', 'color.lch', 'color.colorByCSSColorSpace', 'location.nearbyGPSCoordinate']) {
            assert.ok(!paths.has(p), `${p} should not be offered`);
        }
        // Deprecated: the next Faker major removes it.
        assert.ok(!paths.has('image.urlLoremFlickr'), 'deprecated methods should not be offered');
    });

    it('P-100 · the path is completed right after {{$faker and while it is typed, not in the parameters', () => {
        assert.strictEqual(fakerPathBeingTyped('GET /x?e={{$faker '), '');
        assert.strictEqual(fakerPathBeingTyped('GET /x?e={{$faker inter'), 'inter');
        assert.strictEqual(fakerPathBeingTyped('{{ $faker   internet.em'), 'internet.em');
        assert.strictEqual(fakerPathBeingTyped('{{$faker string.alphanumeric '), undefined);
        assert.strictEqual(fakerPathBeingTyped('{{$faker internet.email}} '), undefined);
        assert.strictEqual(fakerPathBeingTyped('{{$fakerx '), undefined);
        assert.strictEqual(fakerPathBeingTyped('$faker '), undefined);
    });
});
