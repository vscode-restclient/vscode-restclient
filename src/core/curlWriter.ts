// The opposite of `core/curl.ts`: a request written as a `curl` command for a
// POSIX shell, so that running it sends what Send Request sends. What curl
// would add or change by itself is told not to. No `vscode` here.

export interface RequestForCurl {
    method: string;
    /** As it goes on the wire: percent-encoded, the host in ASCII. */
    url: string;
    /** Name and value, in their order; a name may come more than once. */
    headers: [string, string][];
    /** The text of the body, or the absolute path of the file that is the whole body. */
    body?: { text: string } | { file: string };
}

/**
 * The command, in one line, or with one option per line when `multiline`.
 *
 * `--data-raw` and not `--data`, which reads a file when the text starts with
 * `@`. `--head` for a HEAD, since with `--request HEAD` curl waits for a body
 * that never comes.
 */
export function writeCurlCommand(request: RequestForCurl, multiline = false): string {
    const { method, url, headers, body } = request;
    const given = (name: string) => headers.some(([each]) => each.toLowerCase() === name);

    const parts = [method === 'HEAD' && !body ? 'curl --head' : `curl --request ${shellQuote(method)}`, `--url ${shellQuote(url)}`];
    if (given('accept-encoding')) {
        // The header alone would bring the response compressed to the terminal.
        parts.push('--compressed');
    }
    for (const [name, value] of headers) {
        // `Name:` takes a header away in curl; `Name;` is how an empty one is sent.
        parts.push(`--header ${shellQuote(value === '' ? `${name};` : `${name}: ${value}`)}`);
    }
    if (body) {
        if (!given('content-type')) {
            // curl says that a body is a form unless told otherwise; Send Request says nothing.
            parts.push(`--header ${shellQuote('Content-Type:')}`);
        }
        parts.push('file' in body ? `--data-binary ${shellQuote(`@${body.file}`)}` : `--data-raw ${shellQuote(body.text)}`);
    }
    return parts.join(multiline ? ' \\\n  ' : ' ');
}

/**
 * One word of a POSIX shell. Plain when it can be, in single quotes otherwise,
 * where nothing but the quote itself is special. A carriage return or another
 * control character would be lost or changed on its way through a terminal:
 * such a text goes in `$'…'`, as browsers write it.
 */
export function shellQuote(text: string): string {
    if (/^[a-z0-9\-_/.@%^=:]+$/i.test(text)) {
        return text;
    }
    // eslint-disable-next-line no-control-regex
    if (!/[\x00-\x09\x0b-\x1f\x7f]/.test(text)) {
        return `'${text.replace(/'/g, `'\\''`)}'`;
    }
    const escaped = text
        .replace(/[\\']/g, '\\$&')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t')
        // `!` too: an interactive bash may look for it in its history even here.
        // eslint-disable-next-line no-control-regex
        .replace(/[\x00-\x1f\x7f!]/g, c => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`);
    return `$'${escaped}'`;
}
