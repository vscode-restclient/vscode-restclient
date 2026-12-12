import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { parseRequests } from '../../cli/minimalParser';
import { CurlCommandError, curlProblem, readCurlCommand, splitCurlArguments } from '../../core/curl';

const BS = String.fromCharCode(92);
const NL = String.fromCharCode(10);

// #116: a cURL command was split at every space and its options read without
// knowing which of them take a value, so `curl -k URL` had no URL, `-d 0` no
// body and `-d 'a  b'` one space. The command is now read as the shell and curl
// read it, in one place for the editor and the runner.
describe('cURL commands', () => {
    describe('the words of a command', () => {
        it('P-116 · single quotes keep everything as written, spaces and backslashes included', () => {
            assert.deepStrictEqual(splitCurlArguments(`-d 'a  b' -H 'X: "q" ${BS}n'`), ['-d', 'a  b', '-H', `X: "q" ${BS}n`]);
        });

        it('P-116 · in double quotes a backslash escapes a quote, a backslash, $ and the backquote, and nothing else', () => {
            assert.deepStrictEqual(splitCurlArguments(`-d "{${BS}"a${BS}":1}"`), ['-d', '{"a":1}']);
            assert.deepStrictEqual(splitCurlArguments(`"a${BS}${BS}b" "c${BS}$d" "e${BS}nf"`), [`a${BS}b`, 'c$d', `e${BS}nf`]);
        });

        it("P-116 · $'…' reads the escapes a browser writes when it copies a body with line breaks", () => {
            assert.deepStrictEqual(splitCurlArguments(`--data-raw $'line 1${BS}nline 2${BS}t${BS}'q${BS}' ${BS}u00e9 ${BS}x41'`), ['--data-raw', `line 1${NL}line 2\t'q' é A`]);
        });

        it('P-116 · a backslash at the end of a line joins the lines, with either line ending; a line break alone separates words', () => {
            assert.deepStrictEqual(splitCurlArguments(`curl -X POST ${BS}${NL}  https://x/y ${BS}\r${NL}  -d a=1`), ['curl', '-X', 'POST', 'https://x/y', '-d', 'a=1']);
            assert.deepStrictEqual(splitCurlArguments(`curl https://x${NL}-d a=1`), ['curl', 'https://x', '-d', 'a=1']);
        });

        it('P-116 · outside quotes a backslash escapes a space or a quote, and stays before a letter or a digit, as in a Windows path', () => {
            assert.deepStrictEqual(splitCurlArguments(`a${BS} b ${BS}'c C:${BS}data${BS}body.json end${BS}`), ['a b', "'c", `C:${BS}data${BS}body.json`, `end${BS}`]);
        });

        it('P-116 · an empty pair of quotes is a word, and quoted pieces next to each other are one word', () => {
            assert.deepStrictEqual(splitCurlArguments(`-d '' "a"'b'c`), ['-d', '', 'abc']);
        });
    });

    describe('the options of a command', () => {
        const read = (text: string) => {
            const c = readCurlCommand(text);
            return { method: c.method, url: c.url, headers: c.headers, data: c.data.map(d => d.text), user: c.user, cookie: c.cookie };
        };

        it('P-116 · an option that takes no value does not take the URL, wherever it is', () => {
            for (const text of ['curl -k https://x/a', 'curl -s https://x/a', 'curl -sSLk https://x/a', 'curl --insecure --compressed --location https://x/a', 'curl https://x/a -k -v', 'curl --some-switch-of-tomorrow https://x/a']) {
                assert.strictEqual(read(text).url, 'https://x/a', text);
            }
        });

        it('P-116 · an option that takes a value takes it, and what follows is the URL', () => {
            for (const text of ['curl -o out.json https://x/a', 'curl --max-time 5 --connect-timeout 2 https://x/a', 'curl -m5 -w "%{http_code}" https://x/a', 'curl --proxy http://p:8080 --cacert ca.pem https://x/a', 'curl -sLo out.json https://x/a']) {
                assert.strictEqual(read(text).url, 'https://x/a', text);
            }
        });

        it('P-116 · -I and --head give HEAD wherever they are; -X wins over them', () => {
            assert.strictEqual(read('curl https://x/a -I').method, 'HEAD');
            assert.strictEqual(read('curl --head https://x/a').method, 'HEAD');
            assert.strictEqual(read('curl -sI https://x/a').method, 'HEAD');
            assert.strictEqual(read('curl -I -X OPTIONS https://x/a').method, 'OPTIONS');
            assert.strictEqual(read('curl https://x/a').method, undefined);
        });

        it('P-116 · the method glued to -X, and options written with =', () => {
            assert.deepStrictEqual(read('curl -XPUT https://x/a --header=X-A:1 --data=b'), { method: 'PUT', url: 'https://x/a', headers: ['X-A:1'], data: ['b'], user: undefined, cookie: undefined });
        });

        it('P-116 · data is text: a 0 stays, an empty one counts, several are kept in order', () => {
            assert.deepStrictEqual(read('curl -d 0 https://x/a').data, ['0']);
            assert.deepStrictEqual(read("curl -d '' https://x/a").data, ['']);
            assert.deepStrictEqual(read('curl -d a=1 --data b=2 --data-raw c=3 --data-binary d=4 --data-ascii e=5 https://x/a').data, ['a=1', 'b=2', 'c=3', 'd=4', 'e=5']);
        });

        it('P-116 · @ names a file for -d and --data-binary, and is text for --data-raw', () => {
            assert.deepStrictEqual(readCurlCommand('curl -d @body.json --data-binary @b.bin --data-raw @not-a-file https://x/a').data, [
                { text: '@body.json', file: true }, { text: '@b.bin', file: true }, { text: '@not-a-file', file: false },
            ]);
        });

        it('P-116 · --data-urlencode encodes what follows the =, or all of it when there is none', () => {
            assert.deepStrictEqual(read("curl --data-urlencode 'q=a b&c' --data-urlencode '=x y' --data-urlencode 'é!' https://x/a").data, ['q=a+b%26c', 'x+y', '%C3%A9%21']);
        });

        it('P-116 · -G puts the data in the query string and leaves no body', () => {
            assert.deepStrictEqual(read('curl -G -d a=1 -d b=2 https://x/a'), { method: undefined, url: 'https://x/a?a=1&b=2', headers: [], data: [], user: undefined, cookie: undefined });
            assert.strictEqual(read('curl --get -d b=2 https://x/a?z=0').url, 'https://x/a?z=0&b=2');
        });

        it('P-116 · -A and -e are headers; --json is data with its two headers, unless they are given', () => {
            assert.deepStrictEqual(read('curl -A agent/1 -e https://from https://x/a').headers, ['User-Agent: agent/1', 'Referer: https://from']);
            assert.deepStrictEqual(read(`curl --json '{"a":1}' https://x/a`), { method: undefined, url: 'https://x/a', headers: ['Content-Type: application/json', 'Accept: application/json'], data: ['{"a":1}'], user: undefined, cookie: undefined });
            assert.deepStrictEqual(read(`curl -H 'accept: text/plain' --json '{}' https://x/a`).headers, ['accept: text/plain', 'Content-Type: application/json']);
        });

        it('P-116 · -u and -b are kept as written', () => {
            const c = read('curl -u ana:secret -b "a=1; b=2" https://x/a');
            assert.deepStrictEqual([c.user, c.cookie], ['ana:secret', 'a=1; b=2']);
        });

        it('P-116 · the URL is the one of --url, else the word that says it is a URL, else the first word', () => {
            assert.strictEqual(read('curl other --url https://x/a').url, 'https://x/a');
            assert.strictEqual(read('curl stray https://x/a').url, 'https://x/a');
            assert.strictEqual(read('curl localhost:3000/a second').url, 'localhost:3000/a');
            assert.strictEqual(read('https://x/a -k').url, 'https://x/a', 'without the word curl in front');
            assert.strictEqual(read('curl -- -k').url, '-k', 'after -- nothing is an option');
        });

        it('P-116 · a command with no URL says so, and names the option that took one as its value', () => {
            assert.deepStrictEqual(curlProblem(readCurlCommand('curl -X GET')), { kind: 'noUrl', detail: [] });
            assert.deepStrictEqual(curlProblem(readCurlCommand('curl -o https://x/a')), { kind: 'noUrlTaken', detail: ['-o', 'https://x/a'] });
            assert.deepStrictEqual(curlProblem(readCurlCommand('curl -e https://from')), { kind: 'noUrl', detail: [] }, 'a referer is a URL in its place');
            assert.strictEqual(curlProblem(readCurlCommand('curl https://x/a')), undefined);
        });

        it('P-116 · options that would change what is sent and are not supported are named, not ignored', () => {
            assert.deepStrictEqual(curlProblem(readCurlCommand('curl -F a=b -F c=d --upload-file f.bin https://x/a')), { kind: 'unsupported', detail: ['-F, --upload-file'] });
            assert.deepStrictEqual(curlProblem(readCurlCommand('curl --data-urlencode name@file.txt https://x/a')), { kind: 'unsupported', detail: ['--data-urlencode name@file.txt'] });
            assert.strictEqual(new CurlCommandError({ kind: 'unsupported', detail: ['-F'] }).message, 'cURL options that are not supported: -F');
        });
    });

    describe('in the runner', () => {
        it('P-116 · the runner reads a command the same way: switches, a value that is not the URL, HEAD at the end, a 0, quotes', () => {
            const one = parseRequests(`curl -sk -o out.json http://api/x -d 0 -H "X-Q: ${BS}"q${BS}""`, '.');
            assert.deepStrictEqual([one.method, one.url, one.body, one.headers['X-Q']], ['POST', 'http://api/x', '0', '"q"']);
            assert.strictEqual(parseRequests('curl http://api/x -I', '.').method, 'HEAD');
            assert.strictEqual(parseRequests('curl -X patch http://api/x', '.').method, 'PATCH');
            assert.strictEqual(parseRequests('curl -b a=1 http://api/x', '.').headers['Cookie'], 'a=1');
        });

        it('P-116 · in the runner a command that cannot be sent is an error that says why', () => {
            assert.throws(() => parseRequests('curl -F a=b http://api/x', '.'), /cURL options that are not supported: -F/);
            assert.throws(() => parseRequests('curl -o http://api/x', '.'), /the curl command has no URL: -o took http:\/\/api\/x as its value/);
        });

        it('P-116 · one piece of data that names a file is read from it; with more than one, nothing is read', () => {
            const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rc-curl-'));
            try {
                fs.writeFileSync(path.join(dir, 'body.json'), '{"from":"file"}');
                assert.strictEqual(parseRequests('curl -d @body.json http://api/x', dir).body, '{"from":"file"}');
                assert.strictEqual(parseRequests('curl --data-raw @body.json http://api/x', dir).body, '@body.json');
                assert.strictEqual(parseRequests('curl -d @body.json -d b=2 http://api/x', dir).body, '@body.json&b=2');
            } finally {
                fs.rmSync(dir, { recursive: true, force: true });
            }
        });
    });
});
