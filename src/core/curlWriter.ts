// The opposite of `core/curl.ts`: a request written as a `curl` command for
// bash or zsh, so that running it sends what Send Request sends. What curl
// would add or change by itself is told not to. No `vscode` here.
//
// The request may come from a file somebody else wrote, and the command is
// pasted and run: nothing in it may be read as another command by the shell,
// nor as the name of a file by curl.

export interface RequestForCurl {
    method: string;
    /** As it goes on the wire: percent-encoded, the host in ASCII. */
    url: string;
    /** Name and value, in their order; a name may come more than once. */
    headers: [string, string][];
    /** The text of the body, or the absolute path of the file that is the whole body. */
    body?: { text: string } | { file: string };
}

export interface CurlStyle {
    /** One option per line. */
    multiline?: boolean;
    /**
     * The text of the body through a pipe, and not as an argument. Needed on
     * Windows: Git Bash rewrites an argument that looks like a path (`/api/x`
     * becomes `C:/Program Files/Git/api/x`), and curl reads its arguments in
     * the code page of the system, where an `ñ` is not UTF-8.
     */
    pipeBody?: boolean;
}

/** A name `curl --header` takes for a name. One starting with `@` is a file to read headers from. */
export function isHeaderName(name: string): boolean {
    return /^[!#$%&'*+.^_`|~0-9a-z-]+$/i.test(name);
}

/**
 * The command. `--data-raw` and not `--data`, which reads a file when the
 * text starts with `@`. `--head` for a HEAD, since with `--request HEAD` curl
 * waits for a body that never comes.
 */
export function writeCurlCommand(request: RequestForCurl, style: CurlStyle = {}): string {
    const { method, url, headers } = request;
    const given = (name: string) => headers.some(([each]) => each.toLowerCase() === name);
    // Node says `Content-Length: 0` for every method but these; curl says it only when told of an empty body.
    const body = request.body ?? (/^(GET|HEAD|DELETE|OPTIONS|TRACE|CONNECT)$/.test(method) ? undefined : { text: '' });

    const parts = [method === 'HEAD' && !body ? 'curl --head' : `curl --request ${shellQuote(method)}`, `--url ${shellQuote(url)}`];
    if (given('accept-encoding')) {
        // The header alone would bring the response compressed to the terminal.
        parts.push('--compressed');
    }
    for (const [name, value] of headers) {
        // `Name:` takes a header away in curl; `Name;` is how an empty one is sent.
        parts.push(`--header ${shellQuote(value === '' ? `${name};` : `${name}: ${value}`)}`);
    }
    let pipe = '';
    if (body) {
        if (!given('content-type')) {
            // curl says that a body is a form unless told otherwise; Send Request says nothing.
            parts.push(`--header ${shellQuote('Content-Type:')}`);
        }
        if ('file' in body) {
            parts.push(`--data-binary ${shellQuote(`@${body.file}`)}`);
        } else if (style.pipeBody) {
            pipe = `printf '%s' ${shellQuote(body.text)} | `;
            parts.push('--data-binary @-');
        } else {
            parts.push(`--data-raw ${shellQuote(body.text)}`);
        }
    }
    return pipe + parts.join(style.multiline ? ' \\\n  ' : ' ');
}

/**
 * One word of the shell. Plain when it can be, in single quotes otherwise,
 * where nothing but the quote itself is special. A carriage return or another
 * control character would be lost or changed on its way through a terminal:
 * such a text goes in `$'…'`, as browsers write it.
 *
 * A quote inside `$'…'` is written `\047` and never `\'`: a shell that does
 * not know that form (an old `sh`) reads a plain `'…'`, which `\'` would
 * close, and what follows would be run. In octal, which takes three digits and
 * no more, so it does not take in the character that comes after.
 */
export function shellQuote(text: string): string {
    // Not plain: `=` and `^`, which zsh expands at the start of a word.
    if (/^[a-z0-9\-_/.@%:]+$/i.test(text)) {
        return text;
    }
    // eslint-disable-next-line no-control-regex
    if (!/[\x00-\x09\x0b-\x1f\x7f]/.test(text)) {
        return `'${text.replace(/'/g, `'\\''`)}'`;
    }
    const escaped = text
        .replace(/\\/g, '\\\\')
        .replace(/\n/g, '\\n')
        .replace(/\r/g, '\\r')
        .replace(/\t/g, '\\t')
        // `!` too: an interactive bash may look for it in its history even here.
        // eslint-disable-next-line no-control-regex
        .replace(/[\x00-\x1f\x7f!']/g, c => `\\${c.charCodeAt(0).toString(8).padStart(3, '0')}`);
    return `$'${escaped}'`;
}
