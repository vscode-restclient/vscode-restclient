import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { DIRECTIVE_NAMES, DIRECTIVE_SNIPPETS } from '../../providers/directiveCompletion';

// The grammar's regexes are Oniguruma, but the ones below use nothing JavaScript
// lacks, so they are compiled as they are written in the JSON (a leading `(?i)`
// becomes the `i` flag). What the parser accepts must stay highlighted: it
// trims request and header lines and tolerates trailing blanks on metadata.
const grammar = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../syntaxes/http.tmLanguage.json'), 'utf8'));

const compile = (source: string): RegExp =>
    source.startsWith('(?i)') ? new RegExp(source.slice(4), 'id') : new RegExp(source, 'd');

const topLevel = (name: string): RegExp =>
    compile(grammar.patterns.find((p: { name?: string }) => p.name === name).match);

interface Token { text: string; scopes: string[]; }

// A directive line cut into tokens, each with its scopes from the outermost in:
// the pattern's name, then its captures (a name may hold several scopes, separated
// by blanks). The first metadata pattern that
// matches wins, as in TextMate; undefined means the line falls through to
// #comments and is a comment from end to end.
const directive = (line: string): Token[] | undefined => {
    for (const pattern of grammar.repository.metadata.patterns) {
        // `indices` comes with the `d` flag (ES2022); the extension's tsconfig stops at ES2019.
        const m = compile(pattern.match).exec(line) as (RegExpExecArray & { indices?: ([number, number] | undefined)[] }) | null;
        if (!m) { continue; }
        const scopes: string[][] = [...line].map(() => pattern.name ? [pattern.name] : []);
        // Capture numbers grow from the outside in, so their order is nesting order.
        for (const [index, capture] of Object.entries<{ name: string }>(pattern.captures ?? {})) {
            const span = m.indices?.[Number(index)];
            for (let i = span?.[0] ?? 0; i < (span?.[1] ?? 0); i++) { scopes[i].push(...capture.name.split(' ')); }
        }
        const tokens: Token[] = [];
        scopes.forEach((s, i) => {
            const last = tokens[tokens.length - 1];
            if (last && last.scopes.join() === s.join()) { last.text += line[i]; } else { tokens.push({ text: line[i], scopes: s }); }
        });
        return tokens;
    }
    return undefined;
};

/** The text that carries this scope, trimmed. */
const scoped = (line: string, scope: string): string | undefined =>
    directive(line)?.filter(t => t.scopes.includes(scope)).map(t => t.text).join('').trim();

// How VS Code tells a comment from code, which decides whether the list of
// suggestions opens while typing (`editor.quickSuggestions`, `comments` false
// for http): the innermost scope that names one of these kinds wins, and a
// token none of them names is code. The word counts wherever it stands in the
// scope, so `punctuation.definition.comment` is a comment too.
const isComment = (token: Token): boolean =>
    [...token.scopes].reverse().map(s => /\b(comment|string|regex|meta\.embedded)\b/.exec(s)?.[1]).find(kind => kind) === 'comment';

/** What a directive line holds of comment after its `#` or `//`, trimmed. */
const commentAfterMarker = (line: string): string | undefined =>
    directive(line)?.slice(1).filter(isComment).map(t => t.text).join('').trim();

/** A line as accepting the directive's snippet writes it, its placeholders filled with their defaults. */
const written = (snippet: string): string => '# @' + snippet
    .replace(/\$\{\d+:([^}]*)\}/g, '$1')
    .replace(/\$\{\d+\|([^,|]*)[^}]*\}/g, '$1')
    .replace(/\$\d+/g, '');

describe('Syntax highlighting grammar', () => {
    it('P-103 · highlights metadata, request, response and header lines despite surrounding whitespace', () => {
        for (const line of ['# @name Nom', '# @name Nom ', '# @name Nom\t', '// @name Nom  ', '  # @name Nom ']) {
            assert.strictEqual(scoped(line, 'entity.name.type.http'), 'Nom', JSON.stringify(line));
        }
        assert.ok(directive('# @note '), '# @note with a trailing blank');
        assert.strictEqual(scoped('# @prompt token Your API token ', 'variable.other.http'), 'token');
        assert.strictEqual(commentAfterMarker('# @prompt token Your API token '), 'Your API token');
        assert.strictEqual(scoped('// @prompt token ', 'variable.other.http'), 'token');

        const request = compile(grammar.repository['request-line'].match);
        for (const line of ['GET https://example.com/a HTTP/1.1', 'GET https://example.com/a HTTP/1.1 ', '  GET https://example.com/a HTTP/1.1']) {
            const m = line.match(request);
            assert.strictEqual(m?.[2], 'https://example.com/a', JSON.stringify(line));
            assert.strictEqual(m?.[3], 'HTTP/1.1', JSON.stringify(line));
        }
        assert.strictEqual('POST https://example.com/a  '.match(request)?.[2], 'https://example.com/a');

        const response = compile(grammar.repository['response-line'].match);
        for (const line of ['HTTP/1.1 200 OK', 'HTTP/1.1  200  OK ', 'HTTP/2 204', 'HTTP/2 204 ']) {
            const m = line.match(response);
            assert.strictEqual(m?.[2], line.includes('200') ? '200' : '204', JSON.stringify(line));
            assert.strictEqual(m?.[3] ?? '', line.includes('OK') ? 'OK' : '', JSON.stringify(line));
        }

        const header = topLevel('http.headers');
        for (const line of ['Content-Type: application/json', 'Content-Type : application/json ', '  Content-Type: application/json']) {
            const m = line.match(header);
            assert.strictEqual(m?.[1], 'Content-Type', JSON.stringify(line));
            assert.strictEqual(m?.[3], 'application/json', JSON.stringify(line));
        }
    });

    it('P-142 · a directive line is code, so suggestions open on it, but its free text stays a comment', () => {
        // Every directive the completion proposes, as its snippet writes it, plus
        // the free texts and the lines as they are while still being typed.
        const lines = [
            ...DIRECTIVE_NAMES.map(name => written(DIRECTIVE_SNIPPETS[name])),
            '# @title List the invoices', '// @note Delete everything?', '# @prompt token Your API token',
            '# @set ', '# @set to', '# @set token = resp', '# @assert status con', '#@timeout 5000', '# @Name login',
        ];
        const freeText = new Set(['List the invoices', 'Delete everything?', 'Your API token', 'label', 'description']);
        for (const line of lines) {
            const tokens = directive(line);
            assert.ok(tokens, `${JSON.stringify(line)} is highlighted as a directive`);
            const comment = commentAfterMarker(line)!;
            assert.ok(comment === '' || freeText.has(comment), `only free text is a comment in ${JSON.stringify(line)}`);
            // The `#` or `//` alone is a comment. It needs `comment` itself: VS Code's
            // default themes colour that scope, not `punctuation.definition.comment`.
            assert.ok(tokens[0].text.trim() === '#' || tokens[0].text.trim() === '//', JSON.stringify(line));
            assert.deepStrictEqual(tokens[0].scopes, ['meta.directive.http', 'comment.line.http', 'punctuation.definition.comment.http'], JSON.stringify(line));
        }
        for (const line of ['# @title List the invoices', '// @note Delete everything?', '# @prompt token Your API token']) {
            assert.ok(freeText.has(commentAfterMarker(line)!), `the free text of ${JSON.stringify(line)} is a comment`);
        }
        // What the extension does not read stays a plain comment.
        // `##` and `///` are comments to the parser: it reads one `#` or exactly `//`.
        for (const line of ['# @settings', '# @SET token = response.body.$.id', '# @unknown', '# a comment', '## @name Nom', '/// @name Nom', '### @title Label']) {
            assert.strictEqual(directive(line), undefined, JSON.stringify(line));
        }
    });
});
