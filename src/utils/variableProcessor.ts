import { l10n, TextDocument } from 'vscode';
import { VariableType } from "../models/variableType";
import { EnvironmentVariableProvider } from './httpVariableProviders/environmentVariableProvider';
import { FileVariableProvider, notForDisplay } from './httpVariableProviders/fileVariableProvider';
import { HttpVariableProvider } from './httpVariableProviders/httpVariableProvider';
import { RequestVariableProvider } from './httpVariableProviders/requestVariableProvider';
import { SystemVariableProvider } from './httpVariableProviders/systemVariableProvider';
import { getCurrentTextDocument } from './workspaceUtility';

export class VariableProcessor {

    private static readonly providers: [HttpVariableProvider, boolean][] = [
        [SystemVariableProvider.Instance, false],
        [RequestVariableProvider.Instance, true],
        [FileVariableProvider.Instance, true],
        [EnvironmentVariableProvider.Instance, true],
    ];

    /** `display`: the text is only shown; a sign-in or a secret in it is left as written (#123). */
    public static async processRawRequest(request: string, resolvedVariables: Map<string, string> = new Map<string, string>(), display = false) {
        const variableReferenceRegex = /\{{2}(.+?)\}{2}/g;
        let result = '';
        let match: RegExpExecArray | null;
        let lastIndex = 0;
        const thisRequest = {};
        variable:
        while (match = variableReferenceRegex.exec(request)) {
            result += request.substring(lastIndex, match.index);
            lastIndex = variableReferenceRegex.lastIndex;
            const name = match[1].trim();
            const document = getCurrentTextDocument();
            const context = { rawRequest: request, parsedRequest: result, request: thisRequest, display };
            if (display && notForDisplay(name)) {
                result += `{{${name}}}`;
                continue variable;
            }
            for (const [provider, cacheable] of this.providers) {
                if (resolvedVariables.has(name)) {
                    result += resolvedVariables.get(name);
                    continue variable;
                }
                if (await provider.has(name, document, context)) {
                    const { value, error, warning } = await provider.get(name, document, context);
                    if (!error && !warning) {
                        if (cacheable) {
                            resolvedVariables.set(name, value as string);
                        }
                        result += value;
                        continue variable;
                    } else {
                        break;
                    }
                }
            }

            result += `{{${name}}}`;
        }
        result += request.substring(lastIndex);
        return result;
    }

    /**
     * Why `{{name}}` did not resolve: the provider's own message when one
     * knows the name (a request not sent yet, a JSONPath with no match, a
     * malformed system variable), `undefined` when none does.
     */
    public static async explain(name: string, document: TextDocument | undefined): Promise<string | undefined> {
        // Asking the provider again would prompt for the secret, or sign in, a second time.
        if (/^\$secret\b/.test(name)) {
            return 'secret not provided';
        }
        if (/^\$oidcAccessToken\b/.test(name)) {
            // Reading what was written signs in nowhere, so it can be asked again.
            return SystemVariableProvider.oidcProblem(name) ?? l10n.t('no token was obtained');
        }
        if (/^\$(?:aadV2Token|aadToken)\b/.test(name)) {
            return l10n.t('no token was obtained');
        }
        const context = { rawRequest: '', parsedRequest: '' };
        // Defined, and still `{{name}}` in the request: it came inside a value
        // that is not searched again (a response, a value `# @set` took).
        const insideValue = l10n.t('it is defined, but it came inside another value, which is not expanded again');
        for (const [provider] of this.providers) {
            if (await provider.has(name, document, context)) {
                // Resolving the file variables again could ask for secrets or sign in a second time.
                if (provider === FileVariableProvider.Instance) {
                    return document && await FileVariableProvider.Instance.isInCycle(name, document)
                        ? l10n.t('it refers to itself, directly or through other file variables')
                        : insideValue;
                }
                const { error, warning } = await provider.get(name, document, context);
                return (error ?? warning ?? insideValue) as string;
            }
        }
        return undefined;
    }

    public static async getAllVariablesDefinitions(document: TextDocument): Promise<Map<string, VariableType[]>> {
        const [, [requestProvider], [fileProvider], [environmentProvider]] = this.providers;
        const requestVariables = await (requestProvider as RequestVariableProvider).getAll(document);
        // Only the names: their values are not needed to know that they are defined.
        const fileVariables = (await (fileProvider as FileVariableProvider).names(document)).map(name => ({ name }));
        const environmentVariables = await (environmentProvider as EnvironmentVariableProvider).getAll(document);

        const variableDefinitions = new Map<string, VariableType[]>();

        // Request variables in file
        requestVariables.forEach(({ name }) => {
            if (variableDefinitions.has(name)) {
                variableDefinitions.get(name)!.push(VariableType.Request);
            } else {
                variableDefinitions.set(name, [VariableType.Request]);
            }
        });

        // Normal file variables
        fileVariables.forEach(({ name }) => {
            if (variableDefinitions.has(name)) {
                variableDefinitions.get(name)!.push(VariableType.File);
            } else {
                variableDefinitions.set(name, [VariableType.File]);
            }
        });

        // Environment variables
        environmentVariables.forEach(({ name }) => {
            if (variableDefinitions.has(name)) {
                variableDefinitions.get(name)!.push(VariableType.Environment);
            } else {
                variableDefinitions.set(name, [VariableType.Environment]);
            }
        });

        return variableDefinitions;
    }
}