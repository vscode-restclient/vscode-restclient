// What to propose while a `# @` directive is being typed. No `vscode` here, so
// that the unit tests can check it in plain Node: the provider
// (httpDirectiveCompletionItemProvider.ts) only turns these answers into
// completion items and translates their descriptions.
//
// Everything proposed is something the extension reads: the directives are
// those of RequestMetadata plus `# @set` and `# @assert`, and the sources of
// `# @set` follow the rules of parseCapture (src/core/captures.ts), so that
// accepting a proposal never writes a line that is then refused.
import { RequestMetadata } from '../models/requestMetadata';

export type DirectiveName = RequestMetadata | 'set' | 'assert';

/**
 * The text inserted after `@`, as a snippet. A Record over DirectiveName, so a
 * directive added to RequestMetadata does not compile until it is proposed.
 */
export const DIRECTIVE_SNIPPETS: Readonly<Record<DirectiveName, string>> = {
    [RequestMetadata.Name]: 'name ${1:requestName}',
    [RequestMetadata.Note]: 'note',
    [RequestMetadata.NoRedirect]: 'no-redirect',
    [RequestMetadata.NoCookieJar]: 'no-cookie-jar',
    [RequestMetadata.Prompt]: 'prompt ${1:name} ${2:description}',
    [RequestMetadata.Timeout]: 'timeout ${1:5000}',
    [RequestMetadata.AllowUnresolved]: 'allow-unresolved',
    set: 'set ${1:name} = response.${2|body.$.,headers.|}$0',
    assert: 'assert ${1:status} ${2|==,!=,<,>,contains,matches,exists|} $0',
};

export const DIRECTIVE_NAMES = Object.keys(DIRECTIVE_SNIPPETS) as DirectiveName[];

/** Where the cursor is, in a `# @` line, and what has been typed of it. */
export type DirectiveContext =
    /** `# @na|`: the directive's name; `prefix` is what follows `@`. */
    | { kind: 'directive'; prefix: string }
    /** `# @set to|`: the variable `# @set` writes. */
    | { kind: 'set-name'; prefix: string }
    /** `# @set token = response.bo|`: where the value comes from. */
    | { kind: 'set-source'; prefix: string };

const COMMENT = String.raw`^[ \t]*(?:#|\/\/)[ \t]*`;
/** The name rule of parseCapture: letters, digits, `_` and `-`, not starting with a digit. */
const NAME = '[A-Za-z_][\\w-]*';
const DIRECTIVE_RE = new RegExp(`${COMMENT}@([\\w-]*)$`);
// `@set` is case sensitive, as in readCaptures: `# @SET` is not read.
const SET_NAME_RE = new RegExp(`${COMMENT}@set[ \\t]+(${NAME})?$`);
const SET_SOURCE_RE = new RegExp(`${COMMENT}@set[ \\t]+${NAME}[ \\t]*=[ \\t]*(\\S*)$`);

/** What is being typed, from the text of the line before the cursor. */
export function directiveContext(beforeCursor: string): DirectiveContext | undefined {
    let m = DIRECTIVE_RE.exec(beforeCursor);
    if (m) {
        return { kind: 'directive', prefix: m[1] };
    }
    m = SET_NAME_RE.exec(beforeCursor);
    if (m) {
        return { kind: 'set-name', prefix: m[1] ?? '' };
    }
    m = SET_SOURCE_RE.exec(beforeCursor);
    if (m) {
        return { kind: 'set-source', prefix: m[1] };
    }
    return undefined;
}

const startsWithIgnoringCase = (text: string, prefix: string) => text.toLowerCase().startsWith(prefix.toLowerCase());

/** The directives whose name starts with what was typed after `@`. */
export function matchingDirectives(prefix: string): DirectiveName[] {
    return DIRECTIVE_NAMES.filter(name => startsWithIgnoringCase(name, prefix));
}

/**
 * The names `# @set` may write: those the environment defines (the selected
 * one, `$shared` and the http-client.env.json files), then those the document
 * uses in `{{ }}` without defining them as file variables. System variables
 * (`$guid`) and request variables (`login.response…`) are not names.
 */
export function setNameCandidates(environmentNames: readonly string[], documentText: string, prefix: string): string[] {
    const fileVariables = new Set([...documentText.matchAll(/^[ \t]*@([A-Za-z_][\w-]*)[ \t]*=/gm)].map(m => m[1]));
    const used = [...documentText.matchAll(/\{\{[ \t]*([A-Za-z_][\w-]*)[ \t]*\}\}/g)]
        .map(m => m[1])
        .filter(name => !fileVariables.has(name));
    const valid = new RegExp(`^${NAME}$`);
    return [...new Set([...environmentNames, ...used])]
        .filter(name => valid.test(name) && startsWithIgnoringCase(name, prefix));
}

/** What a response has to offer to the sources of `# @set`. */
export interface ResponseShape {
    headers: Record<string, unknown>;
    body: string;
}

export interface SourceCandidate {
    /** The whole source, from just after `=`: it replaces everything typed there. */
    text: string;
    /** The part after the last `.`, for the label. */
    label: string;
    /** `common-header`: proposed with no cached response, not read from one. */
    kind: 'level' | 'header' | 'common-header' | 'path';
    /** For a header: its value in the cached response. */
    value?: string;
}

/** What parseCapture accepts after `body.$`, one step at a time: `.name` or `[n]`. */
const PATH_KEY_RE = /^[^.[\]\s*]+$/;
const STEP_RE = /\.([^.[\]\s*]+)|\[(\d+)\]/g;
/**
 * The headers worth keeping that most responses carry, proposed when the
 * request has no cached response yet. Lowercase, as the cache stores them;
 * the reader of `# @set` ignores the case anyway.
 */
export const COMMON_HEADERS: readonly string[] = ['location', 'content-type', 'etag', 'set-cookie', 'x-request-id'];
/** How many elements of an array are proposed as `[n]`. */
const ARRAY_INDEXES = 5;

const candidate = (text: string, kind: SourceCandidate['kind'], value?: string): SourceCandidate => {
    const cut = Math.max(text.lastIndexOf('.', text.length - 2), text.lastIndexOf('['));
    return { text, label: cut >= 0 ? text.slice(cut + (text[cut] === '.' ? 1 : 0)) : text, kind, value };
};

/**
 * The sources that continue what was typed after `=`. With the response of
 * the request (when it has been sent under a `# @name`), the header names and
 * the JSON paths of its body, one level at a time; without it, the structure
 * and the common headers.
 */
export function sourceCandidates(prefix: string, response?: ResponseShape): SourceCandidate[] {
    const lower = prefix.toLowerCase();
    const out: SourceCandidate[] = [];

    if (!lower.startsWith('response.')) {
        out.push(candidate('response.', 'level'));
    } else if (lower.startsWith('response.headers.')) {
        if (!response) {
            out.push(...COMMON_HEADERS.map(name => candidate(`response.headers.${name}`, 'common-header')));
        }
        for (const [name, value] of Object.entries(response?.headers ?? {})) {
            if (value !== undefined) {
                out.push(candidate(`response.headers.${name}`, 'header', Array.isArray(value) ? value.join(', ') : String(value)));
            }
        }
    } else if (lower.startsWith('response.body.$')) {
        out.push(...pathCandidates(prefix.slice('response.body.$'.length), response));
    } else {
        out.push(
            candidate('response.body', 'level'),
            candidate('response.body.$.', 'level'),
            candidate('response.headers.', 'level'));
    }
    return out.filter(c => startsWithIgnoringCase(c.text, prefix));
}

/** The next steps of a JSON path, after the part of `typed` that is complete. */
function pathCandidates(typed: string, response?: ResponseShape): SourceCandidate[] {
    if (!response) {
        return [];
    }
    let node: unknown;
    try {
        node = JSON.parse(response.body);
    } catch {
        return [];
    }
    const cut = Math.max(typed.lastIndexOf('.'), typed.lastIndexOf('['));
    const complete = cut >= 0 ? typed.slice(0, cut) : '';
    STEP_RE.lastIndex = 0;
    let walked = '';
    for (const m of complete.matchAll(STEP_RE)) {
        walked += m[0];
        if (node === null || typeof node !== 'object') {
            return [];
        }
        node = m[1] !== undefined ? (node as Record<string, unknown>)[m[1]] : (node as unknown[])[Number(m[2])];
    }
    if (walked !== complete || node === null || typeof node !== 'object') {
        return [];
    }
    const base = `response.body.$${complete}`;
    if (Array.isArray(node)) {
        return node.slice(0, ARRAY_INDEXES).map((_, i) => candidate(`${base}[${i}]`, 'path'));
    }
    return Object.keys(node)
        .filter(key => PATH_KEY_RE.test(key))
        .map(key => candidate(`${base}.${key}`, 'path'));
}
