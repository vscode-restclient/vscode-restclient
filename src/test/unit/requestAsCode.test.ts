import * as assert from 'assert';
import { availableTargets, HTTPSnippet } from 'httpsnippet';
import { basicCredential } from '../../core/authorization';
import { readCurlCommand } from '../../core/curl';
import { isHeaderName, shellQuote, writeCurlCommand } from '../../core/curlWriter';
import { withAsciiHost } from '../../core/urls';
import { HARHeader, HARHttpRequest, HARPostData } from '../../models/harHttpRequest';

// #141. That the command is what Send Request sends is proved with the real
// curl, in the integration suite. Here, the pieces.
describe('a request written as code', () => {
    const URL_ = 'https://example.com/a';

    it('P-141 · what the writer writes, the reader of cURL commands reads back', () => {
        const texts = ['plain', 'it\'s "$HOME" `id` \\ ! #;|&', 'one\ntwo', 'one\r\n\ttwo\r\n', '@here', 'ñ €', '\\x41 \\n', '\x01f', '!\r', ' '];
        for (const text of texts) {
            for (const multiline of [false, true]) {
                const command = writeCurlCommand({ method: 'POST', url: URL_, headers: [['X-Text', text.replace(/[\r\n]/g, ' ')], ['Content-Type', 'text/plain']], body: { text } }, { multiline });
                const read = readCurlCommand(command);
                assert.deepStrictEqual(read.unsupported, [], command);
                assert.strictEqual(read.url, URL_);
                assert.strictEqual(read.method, 'POST');
                assert.deepStrictEqual(read.data, [{ text, file: false }], command);
            }
        }
    });

    it('P-141 · a HEAD is --head, and with a body it keeps its name', () => {
        assert.strictEqual(writeCurlCommand({ method: 'HEAD', url: URL_, headers: [] }), `curl --head --url ${URL_}`);
        assert.ok(writeCurlCommand({ method: 'HEAD', url: URL_, headers: [], body: { text: 'a' } }).startsWith('curl --request HEAD '));
    });

    it('P-141 · an Accept-Encoding goes with --compressed, and a body with no type takes away the one curl would add', () => {
        assert.ok(writeCurlCommand({ method: 'GET', url: URL_, headers: [['accept-encoding', 'gzip']] }).includes(' --compressed '));
        assert.ok(writeCurlCommand({ method: 'POST', url: URL_, headers: [], body: { text: 'a' } }).includes(" --header Content-Type: --data-raw a"));
        assert.ok(writeCurlCommand({ method: 'POST', url: URL_, headers: [], body: { file: '/a b' } }).endsWith(" --data-binary '@/a b'"));
    });

    it('P-141 · a word is quoted only when it has to be', () => {
        assert.strictEqual(shellQuote('https://a.com/b-c_d%20:@'), 'https://a.com/b-c_d%20:@');
        // zsh expands these at the start of a word: `=ls` is /bin/ls.
        assert.strictEqual(shellQuote('=ls'), "'=ls'");
        assert.strictEqual(shellQuote('^a'), "'^a'");
        assert.strictEqual(shellQuote(''), "''");
        assert.strictEqual(shellQuote('a~b'), "'a~b'");
        assert.strictEqual(shellQuote("it's"), "'it'\\''s'");
        assert.strictEqual(shellQuote("a\r\n'b'\\!"), "$'a\\r\\n\\047b\\047\\\\\\041'");
        assert.strictEqual(shellQuote('\x017'), "$'\\0017'", 'the digit after is not taken in');
    });

    it('P-141 · in a shell that does not know $\'…\' the text stays inside its quotes: nothing of it is run', () => {
        // To such a shell it is a `$` and a plain '…': the first quote inside would be its end.
        for (const text of ["\t';echo INJECTED;#", "\r'\\';id;'", "\x01\\'$(id)'"]) {
            const quoted = shellQuote(text);
            assert.ok(quoted.startsWith("$'") && quoted.endsWith("'"), quoted);
            assert.ok(!quoted.slice(2, -1).includes("'"), quoted);
        }
    });

    it('P-141 · nothing is taken for a file by curl: an address or a header name that starts with @', () => {
        for (const url of ['@.env', '@../../.ssh/id_rsa', '@', '@host/a']) {
            assert.strictEqual(withAsciiHost(url), undefined, url);
        }
        assert.strictEqual(withAsciiHost('http://@host/a'), 'http://@host/a');
        for (const name of ['@hdr', '', 'a b', 'a:b', 'ñ', "a\n"]) {
            assert.strictEqual(isHeaderName(name), false, name);
        }
        assert.ok(isHeaderName('X-Amz_Date.1'));
    });

    it('P-141 · a body by the pipe, and the empty one of the methods that say they have none', () => {
        assert.strictEqual(writeCurlCommand({ method: 'POST', url: URL_, headers: [['content-type', 'text/plain']], body: { text: "/a 'b" } }, { pipeBody: true }),
            `printf '%s' '/a '\\''b' | curl --request POST --url ${URL_} --header 'content-type: text/plain' --data-binary @-`);
        for (const method of ['POST', 'PUT', 'PATCH', 'PROPFIND']) {
            assert.ok(writeCurlCommand({ method, url: URL_, headers: [] }).endsWith(" --data-raw ''"), method);
        }
        assert.ok(!writeCurlCommand({ method: 'DELETE', url: URL_, headers: [] }).includes('--data'));
    });

    it('P-141 · the host goes in ASCII and nothing else changes; one that is none gives undefined', () => {
        const same = ['https://example.com/a?b=é#ñ', 'http://user:p@ss@host:80/a@b', 'localhost:3000/a', 'http://[::1]:3000/a', 'http://my_svc/a', 'https://EXAMPLE.com:0443'];
        for (const url of same) {
            assert.strictEqual(withAsciiHost(url), url);
        }
        assert.strictEqual(withAsciiHost('https://u:p@café.com:8443/ñ?x'), 'https://u:p@xn--caf-dma.com:8443/ñ?x');
        assert.strictEqual(withAsciiHost('https://caf%C3%A9.com/a'), 'https://xn--caf-dma.com/a');
        assert.strictEqual(withAsciiHost('café.com/a'), 'xn--caf-dma.com/a');
        for (const url of ['https://{{host}}/a', 'https://%7B%7Bhost%7D%7D/a', '{{host}}/a', 'https://a b/', 'https:///a', '/a', 'https://[nope/a', '']) {
            assert.strictEqual(withAsciiHost(url), undefined, url);
        }
    });

    it('P-141 · Basic credentials: the first colon separates, or else the first space; base64 and other schemes are left alone', () => {
        assert.strictEqual(basicCredential('Basic user:pa:ss'), 'user:pa:ss');
        assert.strictEqual(basicCredential('basic admin:total eclipse'), 'admin:total eclipse');
        assert.strictEqual(basicCredential('Basic admin total eclipse'), 'admin:total eclipse');
        assert.strictEqual(basicCredential('Basic user:'), 'user:');
        for (const left of ['Basic dXNlcjpwYXNz', 'Basic', 'Bearer a:b', 'Digest user pass', '']) {
            assert.strictEqual(basicCredential(left), undefined, left);
        }
    });

    it('P-141 · a form is split before it is decoded, and one that is not UTF-8 is left as it is written', () => {
        const form = new HARPostData('application/x-www-form-urlencoded', 'a=1%2B1&c=x%26y%3Dz&d=a+b&e&f=g=h');
        assert.deepStrictEqual(form.params?.map(p => [p.name, p.value]), [['a', '1+1'], ['c', 'x&y=z'], ['d', 'a b'], ['e', ''], ['f', 'g=h']]);
        const latin = new HARPostData('application/x-www-form-urlencoded', 'a=%E9');
        assert.deepStrictEqual([latin.mimeType, latin.text, latin.params], ['text/plain', 'a=%E9', undefined]);
    });

    it('P-141 · every language but R with httr writes the cookie header as it is, once', () => {
        const value = 't=abc==; d=e%20f';
        const without: string[] = [];
        for (const { key, clients } of availableTargets()) {
            for (const client of clients) {
                const har = new HARHttpRequest('GET', URL_, [new HARHeader('Cookie', value)], []);
                const code = new HTTPSnippet(har as unknown as ConstructorParameters<typeof HTTPSnippet>[0])
                    .convert(key as Parameters<HTTPSnippet['convert']>[0], client.key, {}) as string;
                if (key === 'r' && client.key === 'httr') {
                    // It rewrites them by itself, from the header, and breaks a value with `=` in it.
                    continue;
                }
                if (code.split(value).length !== 2 || code.includes('%2520')) {
                    without.push(`${key}/${client.key}: ${code}`);
                }
            }
        }
        assert.deepStrictEqual(without, []);
    });
});
