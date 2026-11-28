import * as assert from 'assert';
import { parseCapture } from '../../core/captures';
import { RequestMetadata } from '../../models/requestMetadata';
import { COMMON_HEADERS, DIRECTIVE_NAMES, DIRECTIVE_SNIPPETS, directiveContext, matchingDirectives, setNameCandidates, sourceCandidates } from '../../providers/directiveCompletion';

const BR = String.fromCharCode(10);
const j = (...l: string[]) => l.join(BR);

const response = {
    headers: { 'content-type': 'application/json', 'x-request-id': 'r-1', 'set-cookie': ['a=1', 'b=2'] },
    body: JSON.stringify({
        token: 'tok-123',
        user: { id: 7, roles: ['a', 'b'] },
        'with space': 1,
        'dotted.key': 2,
        items: [{ id: 1 }, { id: 2 }],
    }),
};

const texts = (prefix: string, r: { headers: Record<string, unknown>; body: string } = response) => sourceCandidates(prefix, r).map(c => c.text);
/** With no cached response: `texts(p, undefined)` would take the default. */
const textsWithout = (prefix: string) => sourceCandidates(prefix).map(c => c.text);

// P-106: completion of `# @` proposes the directives the extension reads, and
// only those: a proposal that does nothing would be worse than none.
describe('completion of # @ directives', () => {
    it('P-106 · the directives proposed are those of RequestMetadata, plus # @set and # @assert', () => {
        assert.deepStrictEqual(
            [...DIRECTIVE_NAMES].sort(),
            [...Object.values(RequestMetadata), 'set', 'assert'].sort());
        assert.ok(!(DIRECTIVE_NAMES as string[]).includes('title'), '# @title is not read here');
        for (const name of DIRECTIVE_NAMES) {
            assert.ok(DIRECTIVE_SNIPPETS[name].startsWith(name), `the snippet of @${name} writes another directive`);
        }
    });

    it('P-106 · what was typed after @ filters them, and @no- leaves the two that start that way', () => {
        assert.deepStrictEqual(matchingDirectives('no-').sort(), ['no-cookie-jar', 'no-redirect']);
        assert.deepStrictEqual(matchingDirectives('SE'), ['set']);
        assert.strictEqual(matchingDirectives('').length, DIRECTIVE_NAMES.length);
    });
});

// P-107: the line tells which step of `# @set name = source` is being typed,
// with the rules of the reader of `# @set`, so the completion never offers a
// step for a line the reader would not take.
describe('completion of # @set · where the cursor is', () => {
    it('P-107 · the directive name, the variable, then the source; with # and with //', () => {
        assert.deepStrictEqual(directiveContext('# @'), { kind: 'directive', prefix: '' });
        assert.deepStrictEqual(directiveContext('  // @no-re'), { kind: 'directive', prefix: 'no-re' });
        assert.deepStrictEqual(directiveContext('# @set '), { kind: 'set-name', prefix: '' });
        assert.deepStrictEqual(directiveContext('# @set to'), { kind: 'set-name', prefix: 'to' });
        assert.deepStrictEqual(directiveContext('# @set token = '), { kind: 'set-source', prefix: '' });
        assert.deepStrictEqual(directiveContext('# @set token=response.bo'), { kind: 'set-source', prefix: 'response.bo' });
    });

    it('P-107 · a name with a dash is a name, as for the reader; # @SET and plain comments are not directives', () => {
        assert.deepStrictEqual(directiveContext('# @set my-token = '), { kind: 'set-source', prefix: '' });
        assert.strictEqual(directiveContext('# @SET token = '), undefined);
        assert.strictEqual(directiveContext('# a comment'), undefined);
        assert.strictEqual(directiveContext('GET http://x/@'), undefined);
        assert.strictEqual(directiveContext('# @set 1token = '), undefined);
    });
});

// P-108: every source the completion of `# @set` proposes is one parseCapture
// accepts, so accepting a proposal never writes a line that is then refused.
describe('completion of # @set · the sources', () => {
    it('P-108 · each level opens the next, even when typed halfway', () => {
        assert.deepStrictEqual(texts(''), ['response.']);
        assert.deepStrictEqual(texts('resp'), ['response.']);
        assert.deepStrictEqual(texts('response.'), ['response.body', 'response.body.$.', 'response.headers.']);
        assert.deepStrictEqual(texts('response.he'), ['response.headers.']);
        assert.deepStrictEqual(texts('Response.Bo'), ['response.body', 'response.body.$.']);
    });

    it('P-108 · every complete source proposed is accepted by the reader of # @set', () => {
        const prefixes = ['response.', 'response.headers.', 'response.body.$', 'response.body.$.user.', 'response.body.$.user.roles[', 'response.body.$.items[0].'];
        const sources = prefixes.flatMap(p => texts(p)).filter(t => !t.endsWith('.'));
        assert.ok(sources.length > 10, 'too few sources to prove anything: ' + sources.join(', '));
        for (const source of sources) {
            assert.strictEqual(parseCapture(`name = ${source}`).problem, undefined, `"${source}" is proposed and refused`);
        }
    });

    it('P-108 · the headers of the cached response, with their value, and only those', () => {
        const headers = sourceCandidates('response.headers.', response);
        assert.deepStrictEqual(headers.map(c => c.label), ['content-type', 'x-request-id', 'set-cookie']);
        assert.ok(headers.every(c => c.kind === 'header'));
        assert.strictEqual(headers.find(c => c.label === 'set-cookie')!.value, 'a=1, b=2');
        assert.deepStrictEqual(texts('response.headers.X-', response), ['response.headers.x-request-id']);
    });

    it('P-108 · without a cached response, the common headers, marked as such and accepted by the reader', () => {
        const headers = sourceCandidates('response.headers.');
        assert.deepStrictEqual(headers.map(c => c.label), [...COMMON_HEADERS]);
        assert.ok(headers.every(c => c.kind === 'common-header' && c.value === undefined));
        assert.deepStrictEqual(textsWithout('response.headers.Lo'), ['response.headers.location']);
        for (const { text } of headers) {
            assert.strictEqual(parseCapture(`name = ${text}`).problem, undefined, `"${text}" is proposed and refused`);
        }
    });
});

// P-109: the JSON paths of the cached response, one level at a time.
describe('completion of # @set · JSON paths', () => {
    it('P-109 · the keys of the root, then of the object the typed path reaches, then [n] in an array', () => {
        assert.deepStrictEqual(texts('response.body.$.'), ['response.body.$.token', 'response.body.$.user', 'response.body.$.items']);
        assert.deepStrictEqual(texts('response.body.$.user.'), ['response.body.$.user.id', 'response.body.$.user.roles']);
        assert.deepStrictEqual(texts('response.body.$.user.roles['), ['response.body.$.user.roles[0]', 'response.body.$.user.roles[1]']);
        assert.deepStrictEqual(texts('response.body.$.items[1].'), ['response.body.$.items[1].id']);
        assert.deepStrictEqual(sourceCandidates('response.body.$.user.r', response).map(c => c.label), ['roles']);
    });

    it('P-109 · keys the reader cannot follow are left out; a root array gives [n]; text, a dead end or no response give nothing', () => {
        assert.ok(!texts('response.body.$.').some(t => t.includes('with space') || t.includes('dotted')));
        assert.deepStrictEqual(texts('response.body.$', { headers: {}, body: '[{"a":1},{"a":2}]' }), ['response.body.$[0]', 'response.body.$[1]']);
        assert.deepStrictEqual(texts('response.body.$.', { headers: {}, body: 'not json' }), []);
        assert.deepStrictEqual(texts('response.body.$.token.'), []);
        assert.deepStrictEqual(texts('response.body.$.nothing.'), []);
        assert.deepStrictEqual(textsWithout('response.body.$.'), []);
    });
});

// P-110: the names `# @set` may write.
describe('completion of # @set · the variable', () => {
    it('P-110 · the environment\'s names, then the {{names}} the document uses without defining them', () => {
        const text = j('@host = http://x', 'GET {{host}}/a', 'Authorization: Bearer {{token}}', 'X-Id: {{$guid}}', 'X-T: {{login.response.body.$.t}}', 'X-U: {{ user-id }}');
        assert.deepStrictEqual(setNameCandidates(['baseUrl', 'apiKey'], text, ''), ['baseUrl', 'apiKey', 'token', 'user-id']);
        assert.deepStrictEqual(setNameCandidates(['baseUrl', 'apiKey', 'token'], text, 'T'), ['token']);
    });
});
