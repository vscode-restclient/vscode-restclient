import * as assert from 'assert';
import { parseCapture } from '../../core/captures';
import { RequestMetadata } from '../../models/requestMetadata';
import { COMMON_HEADERS, DIRECTIVE_NAMES, DIRECTIVE_SNIPPETS, directiveContext, directiveInsertText, matchingDirectives, setNameCandidates, shownValue, sourceCandidates, stepCandidates } from '../../providers/directiveCompletion';

const BR = String.fromCharCode(10);
const j = (...l: string[]) => l.join(BR);

// The headers as the cache holds them: in the case the server sent
// (HttpClient.normalizeHeaderNames), not lowercase.
const response = {
    headers: { 'Content-Type': 'application/json', 'X-Request-Id': 'r-1', 'Set-Cookie': ['a=1', 'b=2'] },
    body: JSON.stringify({
        token: 'tok-123',
        user: { id: 7, roles: ['a', 'b'] },
        'with space': 1,
        'dotted.key': 2,
        items: [{ id: 1 }, { id: 2 }],
    }),
};

const texts = (prefix: string, r: { headers: Record<string, unknown>; body: string } = response) => sourceCandidates(prefix, r).map(c => c.text);
/** The line once a proposal is accepted: what it replaces is the typed part, before and after the cursor. */
const accept = (before: string, after: string, text: string) => {
    const c = directiveContext(before, after)!;
    return before.slice(0, before.length - c.prefix.length) + text + after.slice(c.suffix.length);
};
/** With no cached response: `texts(p, undefined)` would take the default. */
const textsWithout = (prefix: string) => sourceCandidates(prefix).map(c => c.text);

// P-106: completion of `# @` proposes the directives the extension reads, and
// only those: a proposal that does nothing would be worse than none.
describe('completion of # @ directives', () => {
    it('P-106 · the directives proposed are those of RequestMetadata, plus # @set and # @assert', () => {
        assert.deepStrictEqual(
            [...DIRECTIVE_NAMES].sort(),
            [...Object.values(RequestMetadata), 'set', 'assert'].sort());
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
        assert.deepStrictEqual(directiveContext('# @'), { kind: 'directive', prefix: '', suffix: '', followed: false });
        assert.deepStrictEqual(directiveContext('  // @no-re'), { kind: 'directive', prefix: 'no-re', suffix: '', followed: false });
        assert.deepStrictEqual(directiveContext('# @set '), { kind: 'set-name', prefix: '', suffix: '' });
        assert.deepStrictEqual(directiveContext('# @set to'), { kind: 'set-name', prefix: 'to', suffix: '' });
        assert.deepStrictEqual(directiveContext('# @set token = '), { kind: 'set-source', prefix: '', suffix: '', goesOn: false });
        assert.deepStrictEqual(directiveContext('# @set token=response.bo'), { kind: 'set-source', prefix: 'response.bo', suffix: '', goesOn: false });
    });

    it('P-107 · accepting a proposal replaces the whole part, what follows the cursor included', () => {
        // `[` closes itself in .http files, comments included: the `]` goes with the rest.
        assert.strictEqual(accept('# @set id = response.body.$.items[', ']', 'response.body.$.items[0]'), '# @set id = response.body.$.items[0]');
        assert.strictEqual(parseCapture(accept('# @set id = response.body.$.items[', ']', 'response.body.$.items[0]').replace('# @set ', '')).problem, undefined);
        // Editing a directive's name keeps what follows it, without writing a snippet in front.
        const editing = directiveContext('# @', 'name login');
        assert.ok(editing?.kind === 'directive' && editing.followed);
        assert.strictEqual(accept('# @', 'name login', directiveInsertText(RequestMetadata.Note, true)), '# @note login');
        const typing = directiveContext('# @n', 'ame');
        assert.ok(typing?.kind === 'directive' && !typing.followed);
        assert.strictEqual(accept('# @n', 'ame', directiveInsertText(RequestMetadata.Name, false)), '# @name ${1:requestName}');
        assert.strictEqual(accept('# @set to', 'ken = response.headers.etag', 'token'), '# @set token = response.headers.etag');
    });

    it('P-107 · in a source, a proposal replaces the step being typed and keeps the rest of the path', () => {
        const at = (before: string, after: string) => directiveContext(`# @set x = ${before}`, after)!;
        // The `]` the editor closed is part of the step; what follows it is not.
        assert.deepStrictEqual(at('response.body.$.items[', ']'), { kind: 'set-source', prefix: 'response.body.$.items[', suffix: ']', goesOn: false });
        assert.deepStrictEqual(at('response.body.$.items[', '].id'), { kind: 'set-source', prefix: 'response.body.$.items[', suffix: ']', goesOn: true });
        // A key renamed at the end, then in the middle of the path.
        assert.strictEqual(accept('# @set x = response.body.$.to', 'ken', 'response.body.$.total'), '# @set x = response.body.$.total');
        assert.strictEqual(accept('# @set x = response.body.$.da', 'ta.id', 'response.body.$.data2'), '# @set x = response.body.$.data2.id');
        assert.strictEqual(accept('# @set x = response.body.$.items[', '].id', 'response.body.$.items[0]'), '# @set x = response.body.$.items[0].id');
        assert.strictEqual(accept('# @set x = response.body.$.da', 'ta  ', 'response.body.$.data2'), '# @set x = response.body.$.data2  ');
    });

    it('P-107 · when the path goes on, a level writes its step only, once, and does not open the next one', () => {
        const steps = (before: string, after: string) => {
            const c = directiveContext(`# @set x = ${before}`, after)!;
            assert.ok(c.kind === 'set-source' && c.goesOn);
            return stepCandidates(sourceCandidates(c.prefix, response), c.prefix).map(s => s.text);
        };
        // Without the cut: `response..body.$.id`, `response.body.$..$.id`.
        assert.deepStrictEqual(steps('resp', 'onse.body.$.id'), ['response']);
        assert.deepStrictEqual(steps('response.', 'body.$.id'), ['response.body', 'response.headers']);
        assert.deepStrictEqual(steps('response.he', 'aders.Date'), ['response.headers']);
        assert.deepStrictEqual(steps('body.', '$.id'), ['body.$']);
        assert.strictEqual(accept('# @set x = body.', '$.id', 'body.$'), '# @set x = body.$.id');
        assert.strictEqual(accept('# @set x = response.bo', 'dy.$.id', steps('response.bo', 'dy.$.id')[0]), '# @set x = response.body.$.id');
        // A path proposal is one step already: kept as is.
        assert.deepStrictEqual(steps('response.body.$.us', 'er.id'), ['response.body.$.user']);
        assert.ok(stepCandidates(sourceCandidates('response.', response), 'response.').every(c => !c.text.endsWith('.')));
    });

    it('P-107 · a name with a dash is a name, as for the reader; # @SET and plain comments are not directives', () => {
        assert.deepStrictEqual(directiveContext('# @set my-token = '), { kind: 'set-source', prefix: '', suffix: '', goesOn: false });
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

    it('P-108 · response.body is a complete source, not a level that opens itself again', () => {
        const body = sourceCandidates('response.body', response).find(c => c.text === 'response.body')!;
        assert.strictEqual(body.kind, 'body');
        assert.deepStrictEqual(sourceCandidates('response.', response).filter(c => c.kind === 'level').map(c => c.text), ['response.body.$.', 'response.headers.']);
    });

    it('P-108 · response. may be left out, as for the reader: body.$. and headers. propose as they were started', () => {
        assert.deepStrictEqual(texts('body.$.user.'), ['body.$.user.id', 'body.$.user.roles']);
        assert.deepStrictEqual(texts('headers.x'), ['headers.X-Request-Id']);
        for (const text of [...texts('body.$.'), ...texts('headers.')]) {
            assert.strictEqual(parseCapture(`name = ${text}`).problem, undefined, `"${text}" is proposed and refused`);
        }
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
        assert.deepStrictEqual(headers.map(c => c.label), ['Content-Type', 'X-Request-Id', 'Set-Cookie']);
        assert.ok(headers.every(c => c.kind === 'header'));
        assert.strictEqual(headers.find(c => c.label === 'X-Request-Id')!.value, 'r-1');
        // Proposed in the case the server sent, whatever the case typed: the
        // reader of # @set ignores it.
        assert.deepStrictEqual(texts('response.headers.x-', response), ['response.headers.X-Request-Id']);
    });

    it('P-108 · the tooltip shows a beginning of a value, and nothing of a credential', () => {
        assert.strictEqual(shownValue('etag', 'W/"0123456789abcdef0123456789"'), 'W/"0123456789abcdef0…');
        for (const name of ['set-cookie', 'Authorization', 'x-api-key', 'x-auth-token', 'x-session-id']) {
            assert.strictEqual(shownValue(name, 'secret'), undefined, `the value of ${name} is shown`);
        }
        assert.strictEqual(sourceCandidates('response.headers.set', response)[0].value, undefined);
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

    it('P-109 · after the dot of an array, the indexes take its place', () => {
        const indexes = sourceCandidates('response.body.$.items.', response);
        assert.deepStrictEqual(indexes.map(c => c.text), ['response.body.$.items[0]', 'response.body.$.items[1]']);
        assert.deepStrictEqual(indexes.map(c => c.filter), ['response.body.$.items.[0]', 'response.body.$.items.[1]']);
    });

    it('P-109 · an object with thousands of keys proposes a hundred', () => {
        const big = Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [`k${i}`, i]));
        assert.strictEqual(texts('response.body.$.', { headers: {}, body: JSON.stringify(big) }).length, 100);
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
