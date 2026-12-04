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
    [RequestMetadata.Title]: 'title ${1:label}',
    set: 'set ${1:name} = response.${2|body.$.,headers.|}$0',
    assert: 'assert ${1:status} ${2|==,!=,<,>,contains,matches,exists|} $0',
};

export const DIRECTIVE_NAMES = Object.keys(DIRECTIVE_SNIPPETS) as DirectiveName[];

/**
 * What accepting a directive writes. When the line already goes on after the
 * name (`# @|name login`), only the name: the snippet would write its
 * placeholders in front of what is there.
 */
export function directiveInsertText(name: DirectiveName, followed: boolean): string {
    return followed ? name : DIRECTIVE_SNIPPETS[name];
}

/**
 * Where the cursor is, in a `# @` line, and what has been typed of it.
 * `prefix` is the part being completed before the cursor, `suffix` its rest
 * after the cursor: a proposal replaces both, so that a `]` closed by the
 * editor, or the end of a name being edited, does not stay behind. For a
 * source, the rest stops at the end of the step being typed (the next `.`,
 * `[` or blank): what follows is kept, as VS Code does when a property is
 * completed in the middle of a path.
 */
export type DirectiveContext =
    /**
     * `# @na|`: the directive's name; `prefix` is what follows `@`.
     * `followed`: the line goes on after the name.
     */
    | { kind: 'directive'; prefix: string; suffix: string; followed: boolean }
    /** `# @set to|`: the variable `# @set` writes. */
    | { kind: 'set-name'; prefix: string; suffix: string }
    /**
     * `# @set token = response.bo|`: where the value comes from.
     * `goesOn`: the source goes on after the step (`da|ta.id`).
     */
    | { kind: 'set-source'; prefix: string; suffix: string; goesOn: boolean };

const COMMENT = String.raw`^[ \t]*(?:#|\/\/)[ \t]*`;
/** The name rule of parseCapture: letters, digits, `_` and `-`, not starting with a digit. */
const NAME = '[A-Za-z_][\\w-]*';
const DIRECTIVE_RE = new RegExp(`${COMMENT}@([\\w-]*)$`);
// `@set` is case sensitive, as in readCaptures: `# @SET` is not read.
const SET_NAME_RE = new RegExp(`${COMMENT}@set[ \\t]+(${NAME})?$`);
const SET_SOURCE_RE = new RegExp(`${COMMENT}@set[ \\t]+${NAME}[ \\t]*=[ \\t]*(\\S*)$`);

const WORD_AHEAD_RE = /^[\w-]*/;
/** The rest of the step being typed: up to the next `.`, `[` or blank; a `]` closed by the editor goes with it. */
const SOURCE_AHEAD_RE = /^[^\s.[]*/;

/** What is being typed, from the text of the line before and after the cursor. */
export function directiveContext(beforeCursor: string, afterCursor = ''): DirectiveContext | undefined {
    let m = DIRECTIVE_RE.exec(beforeCursor);
    if (m) {
        const suffix = WORD_AHEAD_RE.exec(afterCursor)![0];
        return { kind: 'directive', prefix: m[1], suffix, followed: afterCursor.slice(suffix.length).trim() !== '' };
    }
    m = SET_NAME_RE.exec(beforeCursor);
    if (m) {
        return { kind: 'set-name', prefix: m[1] ?? '', suffix: WORD_AHEAD_RE.exec(afterCursor)![0] };
    }
    m = SET_SOURCE_RE.exec(beforeCursor);
    if (m) {
        const suffix = SOURCE_AHEAD_RE.exec(afterCursor)![0];
        return { kind: 'set-source', prefix: m[1], suffix, goesOn: /^[.[]/.test(afterCursor.slice(suffix.length)) };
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
    /** The source from just after `=`: it replaces what was typed up to the end of the step being typed. */
    text: string;
    /** The part after the last `.`, for the label. */
    label: string;
    /**
     * `level` opens the next one; `body` is the whole body, a complete source;
     * `common-header`: proposed with no cached response, not read from one.
     */
    kind: 'level' | 'body' | 'header' | 'common-header' | 'path';
    /** For a header: its value in the cached response, cut, or none if it may be a secret. */
    value?: string;
    /**
     * What the typed text is matched against, when it is not `text`: `[n]`
     * proposed after `items.` replaces the dot, so it is matched as `items.[n]`.
     */
    filter?: string;
}

/** What parseCapture accepts after `body.$`, one step at a time: `.name` or `[n]`. */
const PATH_KEY_RE = /^[^.[\]\s*]+$/;
const STEP_RE = /\.([^.[\]\s*]+)|\[(\d+)\]/g;
/**
 * The headers worth keeping that most responses carry, proposed when the
 * request has no cached response yet.
 */
export const COMMON_HEADERS: readonly string[] = ['location', 'content-type', 'etag', 'set-cookie', 'x-request-id'];
/** How many elements of an array are proposed as `[n]`. */
const ARRAY_INDEXES = 5;
/** How many keys of an object are proposed: a map of thousands is not a list to scroll. */
const OBJECT_KEYS = 100;
/** How much of a header's value the tooltip shows. */
const SHOWN_VALUE = 20;
/** Headers whose value is shown not even in part: they carry credentials. */
const SECRET_HEADER_RE = /^(?:set-cookie|cookie|authorization|proxy-authorization|www-authenticate)$|token|key|secret|session|auth|password/i;

/** What the tooltip shows of a header's value: a beginning, and nothing of a credential. */
export function shownValue(name: string, value: string): string | undefined {
    if (SECRET_HEADER_RE.test(name)) {
        return undefined;
    }
    return value.length > SHOWN_VALUE ? `${value.slice(0, SHOWN_VALUE)}…` : value;
}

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
    // `response.` may be left out, as for the reader: `body.$.` and `headers.`
    // propose the same, written the way they were started.
    if (/^(?:body|headers)\./i.test(prefix)) {
        return sourceCandidates(`response.${prefix}`, response).map(c => ({
            ...c,
            text: c.text.slice('response.'.length),
            filter: c.filter?.slice('response.'.length),
        }));
    }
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
                out.push(candidate(`response.headers.${name}`, 'header', shownValue(name, Array.isArray(value) ? value.join(', ') : String(value))));
            }
        }
    } else if (lower.startsWith('response.body.$')) {
        out.push(...pathCandidates(prefix.slice('response.body.$'.length), response));
    } else {
        out.push(
            candidate('response.body', 'body'),
            candidate('response.body.$.', 'level'),
            candidate('response.headers.', 'level'));
    }
    return out.filter(c => startsWithIgnoringCase(c.filter ?? c.text, prefix));
}

/**
 * When the path goes on after the cursor (`response.bo|dy.$.id`): each level
 * is cut to the step being typed, so it does not repeat what follows, and
 * duplicates are dropped.
 */
export function stepCandidates(candidates: readonly SourceCandidate[], prefix: string): SourceCandidate[] {
    const seen = new Set<string>();
    const out: SourceCandidate[] = [];
    for (const c of candidates) {
        let step = c;
        if (c.kind === 'level') {
            const end = c.text.slice(prefix.length).search(/[.[]/);
            if (end >= 0) {
                step = { ...candidate(c.text.slice(0, prefix.length + end), 'level'), filter: c.filter };
            }
        }
        if (!seen.has(step.text)) {
            seen.add(step.text);
            out.push(step);
        }
    }
    return out;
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
        // After `items.`, the indexes take the place of the dot.
        const afterDot = typed[cut] === '.';
        return node.slice(0, ARRAY_INDEXES).map((_, i) => ({
            ...candidate(`${base}[${i}]`, 'path'),
            filter: afterDot ? `${base}.[${i}]` : undefined,
        }));
    }
    return Object.keys(node)
        .filter(key => PATH_KEY_RE.test(key))
        .slice(0, OBJECT_KEYS)
        .map(key => candidate(`${base}.${key}`, 'path'));
}
