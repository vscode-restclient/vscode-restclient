/**
 * Parser for the `.http` format, for the terminal.
 *
 * The editor's parser also resolves variables, environments and system
 * variables, and for that it depends on VS Code's providers: using it here
 * would drag in half the editor. By the time the runner reaches this point the
 * variables are already resolved, so all that is left is reading the request.
 *
 * Covers method, URL, headers, an inline body, a body from a file with
 * `< path` (including inside a multipart, with `<@ path` so the file's
 * variables are substituted) and a pasted `curl` command.
 */
import * as fs from 'fs';
import * as path from 'path';
import { CurlCommandError, curlProblem, readCurlCommand } from '../core/curl';

export interface MinimalRequest {
    method: string;
    url: string;
    headers: Record<string, string>;
    body?: string | Buffer;
}

const METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD', 'OPTIONS', 'TRACE', 'CONNECT', 'QUERY', 'WEBSOCKET'];
const LINE_BREAKS = new RegExp(String.fromCharCode(13) + '?' + String.fromCharCode(10));
const FILE_IN_BODY = /^<(@)?\s+(.+?)\s*$/;

/**
 * `substitute` puts the variables in place in the content of a `<@ file`;
 * it is told which file, as written in the request, so that it can say so
 * when something is left.
 */
export function parseRequests(text: string, base: string, substitute: (t: string, file: string) => string = t => t): MinimalRequest {
    const lines = text.split(LINE_BREAKS);
    let i = 0;

    // Comments, metadata and blank lines before the request.
    while (i < lines.length && (lines[i].trim() === '' || /^\s*(#|\/\/)/.test(lines[i]) || /^\s*@[\w.-]+\s*=/.test(lines[i]) || /^\s*import\s+\S/.test(lines[i]))) {
        i++;
    }
    if (i >= lines.length) {
        throw new Error('there is no request in this block');
    }

    if (/^\s*curl\b/.test(lines[i])) {
        return parseCurl(lines.slice(i), base);
    }

    const first = lines[i++].trim();
    const parts = first.split(/\s+/);
    let method = 'GET';
    let url: string;
    if (METHODS.includes(parts[0].toUpperCase())) {
        method = parts[0].toUpperCase();
        url = parts[1] ?? '';
    } else {
        url = parts[0];
    }
    if (!url) {
        throw new Error(`cannot find the URL in "${first}"`);
    }

    // A URL can continue on the following lines if they start with ? or &.
    while (i < lines.length && /^\s*[?&]/.test(lines[i])) {
        url += lines[i++].trim();
    }

    const headers: Record<string, string> = {};
    while (i < lines.length && lines[i].trim() !== '') {
        const l = lines[i++];
        if (/^\s*(#|\/\/)/.test(l)) {
            continue;
        }
        const cutoff = l.indexOf(':');
        if (cutoff > 0) {
            headers[l.slice(0, cutoff).trim()] = l.slice(cutoff + 1).trim();
        }
    }

    // Everything after the blank line is the body, except the metadata
    // comments (@assert, @set, @name, @timeout) that sit at the end of the block.
    const remaining = lines.slice(i + 1).filter(l => !/^\s*(?:#|\/\/)\s*@(assert|set(?=\s|$)|name|timeout)\b/.test(l));
    const body = readBody(remaining, headers, base, substitute);
    return { method, url, headers, body };
}

const typeOf = (headers: Record<string, string>) =>
    Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] ?? '';

/**
 * The body. If any line is `< file` it is assembled as bytes: the file goes in
 * as it is (or with variables substituted for `<@ file`) and, in a multipart,
 * line breaks are CRLF with a trailing one, which is what the server expects in
 * order to read the last boundary.
 */
function readBody(lines: string[], headers: Record<string, string>, base: string, substitute: (t: string, file: string) => string): string | Buffer | undefined {
    // No files: the text as it is, trimmed.
    if (!lines.some(l => FILE_IN_BODY.test(l))) {
        const text = lines.join('\n').trim();
        return text === '' ? undefined : text;
    }
    const multipart = /multipart\//i.test(typeOf(headers));
    const newline = Buffer.from(multipart ? '\r\n' : '\n');
    // Blank lines at either end are not part of the body.
    while (lines.length && lines[0].trim() === '') { lines.shift(); }
    while (lines.length && lines[lines.length - 1].trim() === '') { lines.pop(); }
    const parts: Buffer[] = [];
    lines.forEach((l, k) => {
        const m = FILE_IN_BODY.exec(l);
        if (m) {
            const filePath = path.isAbsolute(m[2]) ? m[2] : path.join(base, m[2]);
            if (!fs.existsSync(filePath)) {
                throw new Error(`body file does not exist: ${m[2]}`);
            }
            parts.push(m[1] ? Buffer.from(substitute(fs.readFileSync(filePath, 'utf8'), m[2]), 'utf8') : fs.readFileSync(filePath));
        } else {
            parts.push(Buffer.from(l, 'utf8'));
        }
        if (k < lines.length - 1 || multipart) {
            parts.push(newline);
        }
    });
    return Buffer.concat(parts);
}

/**
 * A pasted `curl` command, read in `core/curl.ts` as the editor reads it:
 * what curl would send is what gets sent. A command with no URL, or with an
 * option that is not supported, is an error.
 */
export function parseCurl(lines: string[], base: string): MinimalRequest {
    const command = readCurlCommand(lines.join('\n'));
    const problem = curlProblem(command);
    if (problem) {
        throw new CurlCommandError(problem);
    }
    const url = command.url!;
    const headers: Record<string, string> = {};
    for (const line of command.headers) {
        const cutoff = line.indexOf(':');
        if (cutoff > 0) { headers[line.slice(0, cutoff).trim()] = line.slice(cutoff + 1).trim(); }
    }
    if (command.cookie?.includes('=')) {
        // Without `=` it names a cookie jar file, which is not supported.
        headers['Cookie'] = command.cookie;
    }
    const user = command.user;
    let body: string | undefined = command.data.length ? command.data.map(d => d.text).join('&') : undefined;
    if (body !== undefined && command.data.length === 1 && command.data[0].file) {
        const filePath = path.isAbsolute(body.slice(1)) ? body.slice(1) : path.join(base, body.slice(1));
        if (!fs.existsSync(filePath)) {
            throw new Error(`body file does not exist: ${body.slice(1)}`);
        }
        body = fs.readFileSync(filePath, 'utf8');
    }
    if (body !== undefined && !typeOf(headers)) {
        headers['Content-Type'] = 'application/x-www-form-urlencoded';
    }
    if (user && !Object.keys(headers).some(k => k.toLowerCase() === 'authorization')) {
        headers['Authorization'] = `Basic ${Buffer.from(user, 'utf8').toString('base64')}`;
    }
    return { method: command.method?.toUpperCase() ?? (body !== undefined ? 'POST' : 'GET'), url, headers, body };
}
