import { TextDocument } from 'vscode';
import * as Constants from '../../common/constants';
import { closeImports } from '../../core/imports';
import { fileVariableDescriptions, fileVariableValue } from '../../core/variables';
import { DocumentCache } from '../../models/documentCache';
import { ResolveErrorMessage } from '../../models/httpVariableResolveResult';
import { VariableType } from '../../models/variableType';
import { EnvironmentVariableProvider } from './environmentVariableProvider';
import { HttpVariable, HttpVariableContext } from '../../models/httpVariable';
import { HttpVariableProvider } from './httpVariableProvider';
import { RequestVariableProvider } from './requestVariableProvider';
import { SystemVariableProvider } from './systemVariableProvider';

type FileVariableValue = { name: string; value: string; description?: string };

/** A system variable whose value is a sign-in: it opens a browser or asks for an account. */
export function takesSignIn(reference: string): boolean {
    return /^\$(?:oidcAccessToken|aadV2Token|aadToken)\b/.test(reference);
}

/** The value of a file variable, resolved when it is first asked for, and `undefined` for a name the file does not define. */
export type FileVariableResolver = (name: string) => Promise<string | undefined>;

export class FileVariableProvider implements HttpVariableProvider {
    private static _instance: FileVariableProvider;

    public static get Instance(): FileVariableProvider {
        if (!this._instance) {
            this._instance = new FileVariableProvider();
        }

        return this._instance;
    }

    private readonly innerVariableProviders: HttpVariableProvider[] = [
        SystemVariableProvider.Instance,
        RequestVariableProvider.Instance,
        EnvironmentVariableProvider.Instance,
    ];

    private readonly fileVariableCache = new DocumentCache<FileVariableValue[]>();

    private constructor() {
    }

    public readonly type: VariableType = VariableType.File;

    public async has(name: string, document: TextDocument): Promise<boolean> {
        name = name.replace(/^%/, "");
        const variables = await this.getFileVariables(document);
        return variables.some(v => v.name === name);
    }

    /**
     * `display`: the value is only to be shown (hover, completion). A
     * reference whose value takes a sign-in is then left as written: resolving
     * it opened the browser for a sign-in nobody asked for, and put the token on
     * the clipboard (#123). It is obtained when the request is sent.
     */
    public async get(name: string, document: TextDocument, context?: HttpVariableContext, display = false): Promise<HttpVariable> {
        const isEncoded = name.startsWith("%");
        name = name.replace(/^%/, "");
        const variables = await this.getFileVariables(document);
        const variable = variables.find(v => v.name === name);
        if (!variable) {
            return { name, error: ResolveErrorMessage.FileVariableNotExist };
        } else {
            // Once per request: every reference of it sees the same values.
            const once = context?.request;
            const resolver = once
                ? (once.fileVariables ??= this.resolveFileVariables(document, variables))
                : this.resolveFileVariables(document, variables, display);
            let value = await resolver(name);
            if (value === undefined) {
                // The request's cache belongs to another document (the editor in front changed mid-request).
                return { name, error: ResolveErrorMessage.FileVariableNotExist };
            }
            if (isEncoded) {
                value = encodeURIComponent(value);
            }
            return { name, value, description: variable.description };
        }
    }

    public async getAll(document: TextDocument): Promise<HttpVariable[]> {
        return this.all(document, false);
    }

    /** All of them, to be shown: as `get` with `display`. */
    public async getAllForDisplay(document: TextDocument): Promise<HttpVariable[]> {
        return this.all(document, true);
    }

    private async all(document: TextDocument, display: boolean): Promise<HttpVariable[]> {
        const variables = await this.getFileVariables(document);
        const resolver = this.resolveFileVariables(document, variables, display);
        const all: HttpVariable[] = [];
        for (const { name, description } of variables) {
            all.push({ name, value: await resolver(name), description });
        }
        return all;
    }

    /** The names of the file variables, imported ones included: nothing is resolved, so nothing is asked for. */
    public async names(document: TextDocument): Promise<string[]> {
        return (await this.getFileVariables(document)).map(v => v.name);
    }

    /**
     * True when `name` refers to itself, directly or through other file
     * variables, as written: nothing is resolved, so nothing is asked for.
     */
    public async isInCycle(name: string, document: TextDocument): Promise<boolean> {
        const written = new Map((await this.getFileVariables(document)).map(({ name, value }): [string, string] => [name, value]));
        const references = (value: string) => [...value.matchAll(/\{{2}(.+?)\}{2}/g)].map(m => m[1].trim()).filter(r => written.has(r));
        const seen = new Set<string>();
        const pending = references(written.get(name) ?? '');
        while (pending.length > 0) {
            const next = pending.pop()!;
            if (next === name) {
                return true;
            }
            if (!seen.has(next)) {
                seen.add(next);
                pending.push(...references(written.get(next)!));
            }
        }
        return false;
    }

    private async getFileVariables(document: TextDocument): Promise<FileVariableValue[]> {
        if (this.fileVariableCache.has(document)) {
            return this.fileVariableCache.get(document)!;
        }

        const fileContent = document.getText();
        const variables = new Map<string, FileVariableValue>();
        // First those of the imported files (`import ./common.http`), in
        // order; then the file's own, which therefore win.
        const texts = document.uri.scheme === 'file'
            ? [...closeImports(document.fileName, fileContent).imported.map(i => i.text), fileContent]
            : [fileContent];
        // A blank line between texts: a comment at the end of one never describes the next one's first variable.
        const descriptions = fileVariableDescriptions(texts.join('\n\n'));
        for (const line of texts.flatMap(t => t.split(Constants.LineSplitterRegex))) {
            const regex = new RegExp(Constants.FileVariableDefinitionRegex, 'g');
            let match: RegExpExecArray | null;
            while (match = regex.exec(line)) {
                const [, key, written] = match;
                variables.set(key, { name: key, value: fileVariableValue(written), description: descriptions.get(key) });
            }
        }

        const values = [...variables.values()];
        this.fileVariableCache.set(document, values);
        return values;
    }

    /**
     * The value of every file variable, each written reference resolved once
     * and in a single pass: what is put in place (an environment value, a
     * response, a value a `# @set` took) is never read again for `{{…}}`. A
     * reference to another file variable resolves that one first, also once,
     * so `@id = {{$guid}}` is the same id wherever it ends up. A cycle leaves
     * its reference as written, which the request then reports as unresolved.
     */
    private resolveFileVariables(document: TextDocument, variables: FileVariableValue[], display = false): FileVariableResolver {
        const written = new Map(variables.map(({ name, value }): [string, string] => [name, value]));
        const resolved = new Map<string, Promise<string>>();
        const resolving = new Set<string>();

        // Only what is asked for, and what it names: resolving one variable
        // resolved them all, so a request that does not use a token signed in
        // for it, and so did the outline and the hover (#123).
        const resolve = (name: string): Promise<string> => {
            const known = resolved.get(name);
            if (known !== undefined) {
                return known;
            }
            const value = resolveOnce(name);
            resolved.set(name, value);
            return value;
        };
        const resolveOnce = async (name: string): Promise<string> => {
            resolving.add(name);
            const value = await this.substituteOnce(document, written.get(name)!, async (reference, context) => {
                if (written.has(reference)) {
                    return resolving.has(reference) ? undefined : resolve(reference);
                }
                if (display && takesSignIn(reference)) {
                    return undefined;
                }
                const found = await this.fromOtherProviders(document, reference, context);
                if (found === undefined || !found.configuration) {
                    return found?.value;
                }
                // An environment value is configuration, like the file: the
                // file variables it names are resolved, once, as they always
                // were. Nothing else inside it is.
                return this.substituteOnce(document, found.value, async inner =>
                    written.has(inner) && !resolving.has(inner) ? resolve(inner) : undefined);
            });
            resolving.delete(name);
            return value;
        };

        return async (name: string) => written.has(name) ? resolve(name) : undefined;
    }

    /**
     * Replaces each `{{reference}}` of `value` with what `lookup` gives, left
     * to right, without looking again at what was put in; `undefined` keeps
     * the reference as written.
     */
    private async substituteOnce(
        document: TextDocument,
        value: string,
        lookup: (reference: string, context: { rawRequest: string; parsedRequest: string }) => Promise<string | undefined>
    ): Promise<string> {
        const variableReferenceRegex = /\{{2}(.+?)\}{2}/g;
        let result = '';
        let lastIndex = 0;
        let match: RegExpExecArray | null;
        while (match = variableReferenceRegex.exec(value)) {
            result += value.substring(lastIndex, match.index);
            lastIndex = variableReferenceRegex.lastIndex;
            const name = match[1].trim();
            const replacement = await lookup(name, { rawRequest: value, parsedRequest: result });
            result += replacement ?? `{{${name}}}`;
        }
        return result + value.substring(lastIndex);
    }

    /**
     * A system, request or environment variable, or undefined when none gives
     * a clean value. `configuration` when it is an environment value written
     * by a person, not one a `# @set` took from a server.
     */
    private async fromOtherProviders(document: TextDocument, name: string, context: { rawRequest: string; parsedRequest: string }): Promise<{ value: string; configuration: boolean } | undefined> {
        for (const provider of this.innerVariableProviders) {
            if (await provider.has(name, document, context)) {
                const { value, error, warning, literal } = await provider.get(name, document, context);
                if (error || warning) {
                    return undefined;
                }
                // A setting may hold a number or a boolean: it goes in as text, as it always did.
                return { value: String(value), configuration: provider === EnvironmentVariableProvider.Instance && !literal };
            }
        }
        return undefined;
    }
}
