// A pasted `curl` command, read in two steps: first its words, with their
// quotes and escapes as a POSIX shell takes them, then its options, knowing
// which of them take a value. The editor and the runner both go through here,
// so a command is read the same way in both. No `vscode` here.
//
// What curl would send is what is described: the method, the URL, the headers
// and the data. Options about how the transfer is made (output, TLS, timing,
// proxies, name resolution) are read so that their values are not taken for
// the URL, and have no effect. What would change the request itself and cannot
// be honoured is collected in `unsupported`, so that the caller refuses the
// command instead of sending something else.

/** One `-d` and the like. `file` when it names a file (`@path`) instead of carrying the data. */
export interface CurlData {
    text: string;
    file: boolean;
}

export interface CurlCommand {
    /** As written; `undefined` when the command has none. */
    url?: string;
    /** From `-X`, or `HEAD` for `-I`; `undefined` when the command does not say. */
    method?: string;
    /** `Name: value` lines: those of `-H`, then those other options stand for (`-A`, `-e`, `-r`, `--json`, `--oauth2-bearer`) unless a `-H` gives that header. */
    headers: string[];
    data: CurlData[];
    /** `-u`: `user:password`. */
    user?: string;
    /** `-b`, as written. */
    cookie?: string;
    /** What the command asks for that changes the request and is not supported: it cannot be sent faithfully. */
    unsupported: string[];
    /** With no URL: the option whose value looks like one, when there is such an option. */
    tookUrl?: { option: string; value: string };
}

/** Short options that take a value. Every other letter is a switch. */
const SHORT_WITH_VALUE = 'AbcCdDeEFHKmoPQrtTuUwxXyYz';

/** Long options that take a value. Any other long option is a switch, except `--expand-…`, which all take one. */
const LONG_WITH_VALUE = new Set([
    'abstract-unix-socket', 'alt-svc', 'aws-sigv4', 'cacert', 'capath', 'cert', 'cert-type', 'ciphers', 'config',
    'connect-timeout', 'connect-to', 'continue-at', 'cookie', 'cookie-jar', 'create-file-mode', 'crlfile', 'curves',
    'data', 'data-ascii', 'data-binary', 'data-raw', 'data-urlencode', 'delegation', 'dns-interface', 'dns-ipv4-addr',
    'dns-ipv6-addr', 'dns-servers', 'doh-url', 'dump-header', 'ech', 'egd-file', 'engine', 'etag-compare', 'etag-save',
    'expect100-timeout', 'form', 'form-string', 'ftp-account', 'ftp-alternative-to-user', 'ftp-method', 'ftp-port',
    'ftp-ssl-ccc-mode', 'happy-eyeballs-timeout-ms', 'haproxy-clientip', 'header', 'hostpubmd5', 'hostpubsha256', 'hsts',
    'interface', 'ip-tos', 'ipfs-gateway', 'json', 'keepalive-cnt', 'keepalive-time', 'key', 'key-type', 'knownhosts',
    'krb', 'libcurl', 'limit-rate', 'local-port', 'login-options', 'mail-auth', 'mail-from', 'mail-rcpt', 'max-filesize',
    'max-redirs', 'max-time', 'netrc-file', 'noproxy', 'oauth2-bearer', 'output', 'output-dir', 'parallel-max',
    'parallel-max-host', 'pass', 'pinnedpubkey', 'preproxy', 'proto', 'proto-default', 'proto-redir', 'proxy',
    'proxy-cacert', 'proxy-capath', 'proxy-cert', 'proxy-cert-type', 'proxy-ciphers', 'proxy-crlfile', 'proxy-header',
    'proxy-key', 'proxy-key-type', 'proxy-pass', 'proxy-pinnedpubkey', 'proxy-service-name', 'proxy-tls13-ciphers',
    'proxy-tlsauthtype', 'proxy-tlspassword', 'proxy-tlsuser', 'proxy-user', 'proxy1.0', 'pubkey', 'quote',
    'random-file', 'range', 'rate', 'referer', 'request', 'request-target', 'resolve', 'retry', 'retry-delay',
    'retry-max-time', 'sasl-authzid', 'service-name', 'sigalgs', 'socks4', 'socks4a', 'socks5',
    'socks5-gssapi-service', 'socks5-hostname', 'speed-limit', 'speed-time', 'ssl-sessions', 'stderr', 'telnet-option',
    'tftp-blksize', 'time-cond', 'tls-max', 'tls13-ciphers', 'tlsauthtype', 'tlspassword', 'tlsuser', 'trace',
    'trace-ascii', 'trace-config', 'unix-socket', 'upload-file', 'upload-flags', 'url', 'url-query', 'user',
    'user-agent', 'variable', 'vlan-priority', 'write-out',
]);

/** The long name of each short option that means something here. */
const SHORT_TO_LONG: { [short: string]: string } = {
    X: 'request', H: 'header', d: 'data', u: 'user', b: 'cookie', I: 'head', G: 'get', A: 'user-agent', e: 'referer',
    r: 'range', F: 'form', T: 'upload-file', K: 'config', z: 'time-cond', ':': 'next',
};

/**
 * They change the request and nothing here does what they ask: a form or a
 * file to upload, options or a query taken from elsewhere, a second request,
 * a condition on a date, and ways of signing in other than Basic.
 */
const UNSUPPORTED = new Set([
    'form', 'form-string', 'upload-file', 'config', 'url-query', 'next', 'time-cond',
    'aws-sigv4', 'digest', 'ntlm', 'ntlm-wb', 'negotiate', 'anyauth',
]);

const ANSI_C_ESCAPES: { [letter: string]: string } = {
    n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v', e: '\x1b', E: '\x1b',
    '\\': '\\', "'": "'", '"': '"', '?': '?',
};

/** A word of the command. `bare` when it was written with no quote and no escape: only such a word can be an operator of the shell. */
interface ShellWord {
    text: string;
    bare: boolean;
}

function shellWords(text: string): ShellWord[] {
    const words: ShellWord[] = [];
    let word = '';
    let started = false;
    let bare = true;
    const end = () => {
        if (started) {
            words.push({ text: word, bare });
        }
        word = '';
        started = false;
        bare = true;
    };
    // The length of the line break at that position: 0 when there is none.
    const lineBreakAt = (at: number): number => text[at] === '\n' ? 1 : text[at] === '\r' && text[at + 1] === '\n' ? 2 : 0;
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === "'") {
            const close = text.indexOf("'", i + 1);
            word += text.slice(i + 1, close < 0 ? undefined : close);
            started = true;
            bare = false;
            i = close < 0 ? text.length : close + 1;
        } else if (c === '"') {
            started = true;
            bare = false;
            i++;
            while (i < text.length && text[i] !== '"') {
                if (text[i] === '\\' && i + 1 < text.length) {
                    const next = text[i + 1];
                    const lineBreak = lineBreakAt(i + 1);
                    if (lineBreak) {
                        i += 1 + lineBreak;
                        continue;
                    }
                    if (next === '"' || next === '\\' || next === '$' || next === '`') {
                        word += next;
                        i += 2;
                        continue;
                    }
                }
                word += text[i++];
            }
            i++;
        } else if (c === '$' && text[i + 1] === "'") {
            started = true;
            bare = false;
            i += 2;
            while (i < text.length && text[i] !== "'") {
                if (text[i] !== '\\' || i + 1 >= text.length) {
                    word += text[i++];
                    continue;
                }
                const next = text[i + 1];
                const rest = text.slice(i + 2, i + 10);
                const code = next === 'x' ? /^[0-9a-fA-F]{1,2}/.exec(rest)
                    : next === 'u' ? /^[0-9a-fA-F]{1,4}/.exec(rest)
                    : next === 'U' ? /^[0-9a-fA-F]{1,8}/.exec(rest)
                    : null;
                const octal = /^[0-7]{1,3}/.exec(text.slice(i + 1, i + 4));
                if (code && parseInt(code[0], 16) <= 0x10ffff) {
                    word += String.fromCodePoint(parseInt(code[0], 16));
                    i += 2 + code[0].length;
                } else if (octal) {
                    // Firefox writes `!` as `\041` when it copies a request.
                    word += String.fromCharCode(parseInt(octal[0], 8) & 0xff);
                    i += 1 + octal[0].length;
                } else if (next in ANSI_C_ESCAPES) {
                    word += ANSI_C_ESCAPES[next];
                    i += 2;
                } else {
                    word += text[i++];
                }
            }
            i++;
        } else if (c === '\\') {
            const lineBreak = lineBreakAt(i + 1);
            if (lineBreak) {
                i += 1 + lineBreak;
            } else if (i + 1 >= text.length) {
                // The last character: the line goes on, and there is no more of it yet.
                i++;
            } else if (/[\s'"$`&|;()<>*?!#]/.test(text[i + 1])) {
                word += text[i + 1];
                started = true;
                bare = false;
                i += 2;
            } else {
                // Before anything else it stays, which a shell would not do: a
                // Windows path written without quotes is made of these, and a
                // command pasted from a shell has no reason to escape them.
                word += c;
                started = true;
                i++;
            }
        } else if (/\s/.test(c)) {
            end();
            i++;
        } else {
            word += c;
            started = true;
            i++;
        }
    }
    end();
    return words;
}

/**
 * The words of a command as a POSIX shell gives them to the program:
 * - `'…'` is taken as written;
 * - in `"…"`, a backslash escapes `"`, `\`, `$` and the backquote, and stays itself before anything else;
 * - `$'…'` reads `\n`, `\t`, `\xHH`, `\uHHHH`, `\041` and the like, which is how a browser copies a request;
 * - outside quotes, a backslash escapes a space, a quote or a character the shell gives a meaning to,
 *   and stays itself before anything else (`C:\data\body.json`);
 * - a backslash at the end of a line joins it to the next one, and a line break alone separates words.
 * Nothing is expanded: `$NAME`, `$(…)` and backquotes are text.
 */
export function splitCurlArguments(text: string): string[] {
    return shellWords(text).map(w => w.text);
}

const looksLikeUrl = (word: string) => /^[a-z][a-z0-9+.-]*:\/\//i.test(word);

const headerName = (line: string) => line.slice(0, line.indexOf(':') < 0 ? undefined : line.indexOf(':')).trim().toLowerCase();

/**
 * `--data-urlencode`: what curl sends for `content`, `=content` and
 * `name=content`; `undefined` for the forms that read a file (`@file`,
 * `name@file`) and for what cannot be encoded. curl looks for the `=` first.
 */
function urlEncoded(value: string): string | undefined {
    const encode = (s: string) => encodeURIComponent(s)
        .replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
        .replace(/%20/g, '+');
    const equals = value.indexOf('=');
    try {
        if (equals >= 0) {
            return value.slice(0, equals ? equals + 1 : 0) + encode(value.slice(equals + 1));
        }
        return value.includes('@') ? undefined : encode(value);
    } catch {
        return undefined;
    }
}

/** Reads a `curl` command, with or without the word `curl` in front. */
export function readCurlCommand(text: string): CurlCommand {
    const command: CurlCommand = { headers: [], data: [], unsupported: [] };
    const refuse = (what: string) => {
        if (!command.unsupported.includes(what)) {
            command.unsupported.push(what);
        }
    };

    let all = shellWords(text);
    if (/^curl(\.exe)?$/i.test(all[0]?.text ?? '')) {
        all = all.slice(1);
    }
    // A line that ends in `^` or in a backquote was copied for cmd or for
    // PowerShell, whose quotes are other ones: read as if it were for a POSIX
    // shell, it would send something plausible and wrong.
    if (/[\^`][ \t]*\r?\n/.test(text)) {
        refuse('a command written for cmd or PowerShell');
    }
    // The command ends where the shell would end it: a pipe, another command, a comment.
    const words: string[] = [];
    for (const w of all) {
        if (w.bare && (/^(\|\|?|&&?|;)$/.test(w.text) || w.text.startsWith('#'))) {
            break;
        }
        if (w.bare && w.text.endsWith(';')) {
            words.push(w.text.slice(0, -1));
            break;
        }
        words.push(w.text);
    }

    const positional: string[] = [];
    const explicitUrls: string[] = [];
    const values: { option: string; value: string }[] = [];
    /** Headers that an option stands for: left out when a `-H` gives the same one, as curl does. */
    const implied: string[] = [];
    let request: string | undefined;
    let head = false;
    let get = false;
    let lastWasJson = false;

    const apply = (name: string, option: string, value: string | undefined) => {
        if (UNSUPPORTED.has(name) || name.startsWith('expand-')) {
            refuse(option);
        }
        const json = name === 'json';
        if (value === undefined) {
            head = head || name === 'head';
            get = get || name === 'get';
            return;
        }
        values.push({ option, value });
        switch (name) {
            case 'request': request = value; break;
            case 'header':
                if (value.startsWith('@')) {
                    refuse(`${option} ${value}`);
                } else {
                    // `Name;` is how curl is told to send a header with no value.
                    command.headers.push(/^[^:;]+;$/.test(value) ? `${value.slice(0, -1)}:` : value);
                }
                break;
            case 'data': case 'data-ascii': case 'data-binary':
                command.data.push({ text: value, file: value.startsWith('@') });
                break;
            case 'data-raw': command.data.push({ text: value, file: false }); break;
            case 'data-urlencode': {
                const encoded = urlEncoded(value);
                if (encoded === undefined) {
                    refuse(`${option} ${value}`);
                } else {
                    command.data.push({ text: encoded, file: false });
                }
                break;
            }
            case 'json': {
                // Several `--json` are one document: curl joins them with nothing in between.
                const last = command.data[command.data.length - 1];
                if (lastWasJson && last && !last.file && !value.startsWith('@')) {
                    last.text += value;
                } else {
                    command.data.push({ text: value, file: value.startsWith('@') });
                }
                implied.push('Content-Type: application/json', 'Accept: application/json');
                break;
            }
            case 'user': command.user = value; break;
            case 'cookie': command.cookie = value; break;
            case 'user-agent': implied.push(`User-Agent: ${value}`); break;
            case 'referer': implied.push(`Referer: ${value}`); break;
            case 'range': implied.push(`Range: bytes=${value}`); break;
            case 'oauth2-bearer': implied.push(`Authorization: Bearer ${value}`); break;
            case 'url': explicitUrls.push(value); break;
        }
        lastWasJson = json;
    };

    for (let i = 0; i < words.length; i++) {
        const word = words[i];
        if (word === '--') {
            positional.push(...words.slice(i + 1));
            break;
        }
        if (word.startsWith('--')) {
            const equals = word.indexOf('=');
            const name = word.slice(2, equals < 0 ? undefined : equals);
            if (!LONG_WITH_VALUE.has(name) && !name.startsWith('expand-')) {
                apply(name, `--${name}`, undefined);
            } else if (equals >= 0) {
                apply(name, `--${name}`, word.slice(equals + 1));
            } else {
                apply(name, `--${name}`, words[++i] ?? '');
            }
        } else if (word.startsWith('-') && word.length > 1) {
            // A cluster: `-sSL`, `-XPOST`, `-sLo file`. The first letter that takes a value takes the rest.
            for (let k = 1; k < word.length; k++) {
                const letter = word[k];
                const name = SHORT_TO_LONG[letter] ?? letter;
                if (!SHORT_WITH_VALUE.includes(letter)) {
                    apply(name, `-${letter}`, undefined);
                    continue;
                }
                apply(name, `-${letter}`, k + 1 < word.length ? word.slice(k + 1) : words[++i] ?? '');
                break;
            }
        } else {
            positional.push(word);
        }
    }

    // curl takes every word that is not an option for a URL, and requests them
    // all. One is sent here: the one of `--url`, else the word that says it is
    // a URL, else the first word. A command that plainly names two is refused.
    command.url = explicitUrls[0] ?? positional.find(looksLikeUrl) ?? positional[0];
    if (explicitUrls.length + positional.filter(looksLikeUrl).length > 1) {
        refuse('more than one URL');
    }
    if (!command.url) {
        command.tookUrl = values.find(v => looksLikeUrl(v.value) && !['-e', '--referer', '-x', '--proxy'].includes(v.option));
    }
    command.method = request ?? (head ? 'HEAD' : undefined);

    const given = command.headers.map(headerName);
    for (const line of implied) {
        if (!given.includes(headerName(line))) {
            command.headers.push(line);
            given.push(headerName(line));
        }
    }
    // Reading a file and joining it with the rest, or putting it in the query,
    // is not done here: better refused than sent as the text `@name`.
    if (command.data.some(d => d.file) && (command.data.length > 1 || get)) {
        refuse('@file together with other data or with -G');
    }
    if (get && command.url && command.data.length > 0) {
        // `-G`: the data goes in the query string, and nothing is left for a body.
        command.url += (command.url.includes('?') ? '&' : '?') + command.data.map(d => d.text).join('&');
        command.data = [];
    }
    return command;
}

/** Why a command that was read cannot be sent; `undefined` when it can. */
export function curlProblem(command: CurlCommand): { kind: 'unsupported' | 'noUrl' | 'noUrlTaken'; detail: string[] } | undefined {
    if (command.unsupported.length > 0) {
        return { kind: 'unsupported', detail: [command.unsupported.join(', ')] };
    }
    if (!command.url) {
        return command.tookUrl
            ? { kind: 'noUrlTaken', detail: [command.tookUrl.option, command.tookUrl.value] }
            : { kind: 'noUrl', detail: [] };
    }
    return undefined;
}

/** What is thrown for a command that cannot be sent. The message is in English; `problem` lets the editor say it in its language. */
export class CurlCommandError extends Error {
    public constructor(public readonly problem: NonNullable<ReturnType<typeof curlProblem>>) {
        super(problem.kind === 'unsupported' ? `the curl command asks for what is not supported: ${problem.detail[0]}`
            : problem.kind === 'noUrlTaken' ? `the curl command has no URL: ${problem.detail[0]} took ${problem.detail[1]} as its value`
            : 'the curl command has no URL');
        this.name = 'CurlCommandError';
    }
}
