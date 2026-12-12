// A pasted `curl` command, read the way curl and the shell read it: first the
// words, with their quotes and escapes, then the options, knowing which of
// them take a value. The editor and the runner both go through here, so a
// command means the same in both. No `vscode` here.
//
// What curl would send is what is described: the method, the URL, the headers
// and the data. Options about anything else (output, TLS, timing, proxies) are
// read so that their values are not taken for the URL, and have no effect.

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
    /** `Name: value` lines, those of `-H` and those other options stand for (`-A`, `-e`, `--json`). */
    headers: string[];
    data: CurlData[];
    /** `-u`: `user:password`. */
    user?: string;
    /** `-b`, as written. */
    cookie?: string;
    /** Options that change what is sent and are not supported: the command cannot be sent faithfully. */
    unsupported: string[];
    /** With no URL: the option whose value looks like one, when there is such an option. */
    tookUrl?: { option: string; value: string };
}

/** Short options that take a value. Every other letter is a switch. */
const SHORT_WITH_VALUE = 'AbcCdDeEFHKmoPQrtTuUwxXyYz';

/** Long options that take a value. Any other long option is a switch. */
const LONG_WITH_VALUE = new Set([
    'abstract-unix-socket', 'alt-svc', 'aws-sigv4', 'cacert', 'capath', 'cert', 'cert-type', 'ciphers', 'config',
    'connect-timeout', 'connect-to', 'continue-at', 'cookie', 'cookie-jar', 'create-file-mode', 'crlfile', 'curves',
    'data', 'data-ascii', 'data-binary', 'data-raw', 'data-urlencode', 'delegation', 'dns-interface', 'dns-ipv4-addr',
    'dns-ipv6-addr', 'dns-servers', 'doh-url', 'dump-header', 'ech', 'egd-file', 'engine', 'etag-compare', 'etag-save',
    'expect100-timeout', 'form', 'form-string', 'ftp-account', 'ftp-alternative-to-user', 'ftp-method', 'ftp-port',
    'ftp-ssl-ccc-mode', 'happy-eyeballs-timeout-ms', 'haproxy-clientip', 'header', 'hostpubmd5', 'hostpubsha256', 'hsts',
    'interface', 'ip-tos', 'ipfs-gateway', 'json', 'keepalive-cnt', 'keepalive-time', 'key', 'key-type', 'krb', 'libcurl',
    'limit-rate', 'local-port', 'login-options', 'mail-auth', 'mail-from', 'mail-rcpt', 'max-filesize', 'max-redirs',
    'max-time', 'netrc-file', 'noproxy', 'oauth2-bearer', 'output', 'output-dir', 'parallel-max', 'pass', 'pinnedpubkey',
    'preproxy', 'proto', 'proto-default', 'proto-redir', 'proxy', 'proxy-cacert', 'proxy-capath', 'proxy-cert',
    'proxy-cert-type', 'proxy-ciphers', 'proxy-crlfile', 'proxy-header', 'proxy-key', 'proxy-key-type', 'proxy-pass',
    'proxy-pinnedpubkey', 'proxy-service-name', 'proxy-tls13-ciphers', 'proxy-tlsauthtype', 'proxy-tlspassword',
    'proxy-tlsuser', 'proxy-user', 'proxy1.0', 'pubkey', 'quote', 'random-file', 'range', 'rate', 'referer', 'request',
    'request-target', 'resolve', 'retry', 'retry-delay', 'retry-max-time', 'sasl-authzid', 'service-name', 'socks4',
    'socks4a', 'socks5', 'socks5-gssapi-service', 'socks5-hostname', 'speed-limit', 'speed-time', 'stderr',
    'telnet-option', 'tftp-blksize', 'time-cond', 'tls-max', 'tls13-ciphers', 'tlsauthtype', 'tlspassword', 'tlsuser',
    'trace', 'trace-ascii', 'trace-config', 'unix-socket', 'upload-file', 'url', 'url-query', 'user', 'user-agent',
    'variable', 'vlan-priority', 'write-out',
]);

/** The long name of each short option that means something here. */
const SHORT_TO_LONG: { [short: string]: string } = {
    X: 'request', H: 'header', d: 'data', u: 'user', b: 'cookie', I: 'head', G: 'get',
    A: 'user-agent', e: 'referer', F: 'form', T: 'upload-file', K: 'config',
};

/** They change what is sent, and nothing here sends it their way. */
const UNSUPPORTED = new Set(['form', 'form-string', 'upload-file', 'config', 'url-query']);

const ANSI_C_ESCAPES: { [letter: string]: string } = {
    n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?',
};

/**
 * The words of a command as a POSIX shell gives them to the program:
 * - `'…'` is taken as written;
 * - in `"…"`, a backslash escapes `"`, `\`, `$` and the backquote, and stays itself before anything else;
 * - `$'…'` reads `\n`, `\t`, `\xHH`, `\uHHHH` and the like, which is how a browser copies a body with line breaks;
 * - outside quotes, a backslash escapes the next character, unless that is a letter or a digit (`C:\data\body.json`);
 * - a backslash at the end of a line joins it to the next one, and a line break alone separates words.
 */
export function splitCurlArguments(text: string): string[] {
    const words: string[] = [];
    let word = '';
    let started = false;
    const end = () => {
        if (started) {
            words.push(word);
            word = '';
            started = false;
        }
    };
    const continuation = (at: number): number => {
        // The length of the line break right after a backslash: 0 when there is none.
        if (text[at] === '\n') {
            return 1;
        }
        return text[at] === '\r' && text[at + 1] === '\n' ? 2 : 0;
    };
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === "'") {
            const close = text.indexOf("'", i + 1);
            word += text.slice(i + 1, close < 0 ? undefined : close);
            started = true;
            i = close < 0 ? text.length : close + 1;
        } else if (c === '"') {
            started = true;
            i++;
            while (i < text.length && text[i] !== '"') {
                if (text[i] === '\\' && i + 1 < text.length) {
                    const next = text[i + 1];
                    const lineBreak = continuation(i + 1);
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
            i += 2;
            while (i < text.length && text[i] !== "'") {
                if (text[i] !== '\\' || i + 1 >= text.length) {
                    word += text[i++];
                    continue;
                }
                const next = text[i + 1];
                const hex = next === 'x' ? /^[0-9a-fA-F]{1,2}/.exec(text.slice(i + 2))
                    : next === 'u' ? /^[0-9a-fA-F]{1,4}/.exec(text.slice(i + 2))
                    : null;
                if (hex) {
                    word += String.fromCharCode(parseInt(hex[0], 16));
                    i += 2 + hex[0].length;
                } else if (next in ANSI_C_ESCAPES) {
                    word += ANSI_C_ESCAPES[next];
                    i += 2;
                } else {
                    word += text[i++];
                }
            }
            i++;
        } else if (c === '\\') {
            const lineBreak = continuation(i + 1);
            if (lineBreak) {
                i += 1 + lineBreak;
            } else if (i + 1 < text.length && !/[A-Za-z0-9]/.test(text[i + 1])) {
                word += text[i + 1];
                started = true;
                i += 2;
            } else {
                // Before a letter or a digit it stays: nobody escapes those in a
                // shell, and a Windows path written without quotes is full of them.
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

const looksLikeUrl = (word: string) => /^[a-z][a-z0-9+.-]*:\/\//i.test(word);

/** `--data-urlencode`: what curl sends for `content`, `=content` and `name=content`; `undefined` for the forms that read a file. */
function urlEncoded(value: string): string | undefined {
    const encode = (s: string) => encodeURIComponent(s)
        .replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())
        .replace(/%20/g, '+');
    const equals = value.indexOf('=');
    const at = value.indexOf('@');
    if (at >= 0 && (equals < 0 || at < equals)) {
        return undefined;
    }
    return equals < 0 ? encode(value) : value.slice(0, equals ? equals + 1 : 0) + encode(value.slice(equals + 1));
}

/** Reads a `curl` command, with or without the word `curl` in front. */
export function readCurlCommand(text: string): CurlCommand {
    const words = splitCurlArguments(text);
    if (/^curl(\.exe)?$/i.test(words[0] ?? '')) {
        words.shift();
    }
    const command: CurlCommand = { headers: [], data: [], unsupported: [] };
    const positional: string[] = [];
    const values: { option: string; value: string }[] = [];
    let request: string | undefined;
    let head = false;
    let get = false;
    let json = false;
    let explicitUrl: string | undefined;

    const apply = (name: string, option: string, value: string | undefined) => {
        if (UNSUPPORTED.has(name) && !command.unsupported.includes(option)) {
            command.unsupported.push(option);
        }
        if (value === undefined) {
            head = head || name === 'head';
            get = get || name === 'get';
            return;
        }
        values.push({ option, value });
        switch (name) {
            case 'request': request = value; break;
            case 'header': command.headers.push(value); break;
            case 'data': case 'data-ascii': case 'data-binary':
                command.data.push({ text: value, file: value.startsWith('@') });
                break;
            case 'data-raw': command.data.push({ text: value, file: false }); break;
            case 'data-urlencode': {
                const encoded = urlEncoded(value);
                if (encoded === undefined) {
                    command.unsupported.push(`${option} ${value}`);
                } else {
                    command.data.push({ text: encoded, file: false });
                }
                break;
            }
            case 'json':
                json = true;
                command.data.push({ text: value, file: value.startsWith('@') });
                break;
            case 'user': command.user = value; break;
            case 'cookie': command.cookie = value; break;
            case 'user-agent': command.headers.push(`User-Agent: ${value}`); break;
            case 'referer': command.headers.push(`Referer: ${value}`); break;
            case 'url': explicitUrl ??= value; break;
        }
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
            if (!LONG_WITH_VALUE.has(name)) {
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

    // curl takes every word that is not an option for a URL. One is sent here:
    // the one that says it is a URL, if any does; otherwise the first.
    command.url = explicitUrl ?? positional.find(looksLikeUrl) ?? positional[0];
    if (!command.url) {
        command.tookUrl = values.find(v => looksLikeUrl(v.value) && v.option !== '--url' && v.option !== '-e' && v.option !== '--referer');
    }
    command.method = request ?? (head ? 'HEAD' : undefined);

    if (json) {
        const given = command.headers.map(h => h.slice(0, h.indexOf(':') < 0 ? undefined : h.indexOf(':')).trim().toLowerCase());
        for (const name of ['Content-Type', 'Accept']) {
            if (!given.includes(name.toLowerCase())) {
                command.headers.push(`${name}: application/json`);
            }
        }
    }
    if (get && command.url && command.data.length > 0) {
        // `-G`: the data goes in the query string, and nothing is left for a body.
        command.url += (command.url.includes('?') ? '&' : '?') + command.data.map(d => d.text).join('&');
        command.data = [];
    }
    return command;
}

/** Why a command that was read cannot be sent, in words; `undefined` when it can. */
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
        super(problem.kind === 'unsupported' ? `cURL options that are not supported: ${problem.detail[0]}`
            : problem.kind === 'noUrlTaken' ? `the curl command has no URL: ${problem.detail[0]} took ${problem.detail[1]} as its value`
            : 'the curl command has no URL');
        this.name = 'CurlCommandError';
    }
}
