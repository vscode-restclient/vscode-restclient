'use strict';

/*
 * The `{{$faker module.property [params]}}` logic shared by the editor and
 * the terminal runner, ported from rest-client-next (tutilus) with the same
 * semantics: the path navigates the `faker` object, parameters are separated
 * by spaces and become numbers when they parse as one.
 *
 * The editor loads the library lazily (dynamic import(): nothing is paid at
 * activation, only the first time a file actually resolves a $faker). The
 * runner bundles its own copy instead, because cli.js travels as a single
 * file to npm and to the GitHub release.
 */

/**
 * A Date becomes its ISO form: String() would give the machine's time zone
 * and language (`Tue Oct 20 2026 06:34:29 GMT+0200 (hora de verano...)`),
 * which no server parses and which changes from one machine to the next.
 */
function asText(value: unknown): string {
    if (value instanceof Date) {
        return value.toISOString();
    }
    // #119: String() of an object is `[object Object]`, which is never what
    // was meant. An object goes as JSON on one line, as a value of
    // `http-client.env.json` that is not text does. A list of plain values
    // keeps its commas (`-49.3647,-42.8772`); a list with an object or
    // another list inside goes as JSON too, for the same reason.
    if (typeof value === 'object' && value !== null && !(Array.isArray(value) && value.every(isPlain))) {
        let json: string | undefined;
        try {
            json = JSON.stringify(value);
        } catch {
            // A module of Faker (`{{$faker science}}`) or a whole category of
            // its data: Faker's own error there is four lines about locales.
            json = undefined;
        }
        if (json === undefined) {
            throw new Error('the path does not end in a method or a value');
        }
        return json;
    }
    if (typeof value === 'function') {
        throw new Error('it returns a function, which has no text');
    }
    return String(value);
}

/** What String() reads well inside a list: neither an object nor a function. A Date counts as an object here, so it travels in ISO form. */
function isPlain(value: unknown): boolean {
    return value === null || (typeof value !== 'object' && typeof value !== 'function');
}

/** `internet.email` -> value; an error when the path does not exist in faker. */
export function resolveFakerPath(faker: unknown, path: string, params?: string): { value: string } | { error: string } {
    const parts = path.split('.');
    let target: any = faker;
    try {
        for (const part of parts) {
            target = target?.[part];
            if (target === undefined || target === null) {
                return { error: `Faker method not found: ${path}` };
            }
        }
    } catch {
        // Faker's data throws on a name it does not have (`definitions.person.nope`), instead of giving undefined.
        return { error: `Faker method not found: ${path}` };
    }
    try {
        if (typeof target === 'function') {
            const args = params
                ? params.trim().split(/\s+/).map(p => {
                    const n = Number(p);
                    return isNaN(n) ? p : n;
                })
                : [];
            return { value: asText(target(...args)) };
        }
        return { value: asText(target) };
    } catch (error) {
        return { error: `Faker error: ${error instanceof Error ? error.message : 'Unknown error'}` };
    }
}

/** The same pattern rest-client-next uses: `$faker <path> [params]`. */
export const fakerRegex = /\$faker\s+([\w.]+)(?:\s+(.*))?/;

let cached: unknown;

/** Lazy load with a cache. Only the English locale: the full package is ~2 MB heavier. */
export async function loadFaker(): Promise<unknown> {
    if (!cached) {
        const mod = await import(/* webpackChunkName: "faker" */ '@faker-js/faker/locale/en');
        cached = mod.faker;
    }
    return cached;
}

/** One entry of `static/fakerPaths.json`, generated at build time by scripts/generate-faker-paths.mjs. */
export interface FakerPath {
    path: string;
    description: string;
    /** Required parameters, inserted as snippet placeholders. */
    params?: string[];
    /** What a call with no arguments gives, from Faker's own examples. */
    sample?: string;
    /** Faker's examples with arguments a .http line can carry: [arguments, value?]. */
    examples?: [string, string?][];
}

/** The entry's examples as `.http` lines: `{{$faker string.alphanumeric 5}} // 3e5V7`. */
export function fakerExampleLines(entry: FakerPath): string[] {
    const line = (args: string, value?: string) =>
        `{{$faker ${args ? `${entry.path} ${args}` : entry.path}}}${value === undefined ? '' : ` // ${value}`}`;
    return [
        ...(entry.sample !== undefined ? [line('', entry.sample)] : []),
        ...(entry.examples ?? []).map(([args, value]) => line(args, value)),
    ];
}

/**
 * The path being typed when the cursor sits right after `{{$faker ` (or in
 * the middle of its path): `{{$faker inter` -> `inter`, `{{$faker ` -> ``.
 * `undefined` anywhere else, including once a parameter is being typed.
 */
export function fakerPathBeingTyped(lineBeforeCursor: string): string | undefined {
    return /\{\{\s*\$faker\s+([\w.]*)$/.exec(lineBeforeCursor)?.[1];
}
