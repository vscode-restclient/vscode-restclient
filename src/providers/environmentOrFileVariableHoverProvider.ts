import { CancellationToken, Hover, HoverProvider, l10n, MarkdownString, Position, TextDocument } from 'vscode';
import { EnvironmentVariableProvider } from '../utils/httpVariableProviders/environmentVariableProvider';
import { FileVariableProvider, takesSignIn } from '../utils/httpVariableProviders/fileVariableProvider';
import { escapeMarkdown } from '../utils/misc';
import { VariableUtility } from '../utils/variableUtility';

/** A value with a reference to a sign-in left in it, as `display` leaves it. */
export function signsIn(value: string): boolean {
    return [...value.matchAll(/\{{2}(.+?)\}{2}/g)].some(m => takesSignIn(m[1].trim()));
}

export class EnvironmentOrFileVariableHoverProvider implements HoverProvider {

    public async provideHover(document: TextDocument, position: Position, token: CancellationToken): Promise<Hover | undefined> {
        const wordRange = VariableUtility.getEnvironmentOrFileVariableReferenceNameRange(document, position);
        if (!wordRange) {
            return undefined;
        }

        const selectedVariableName = document.getText(wordRange);

        if (await FileVariableProvider.Instance.has(selectedVariableName, document)) {
            const { name, value, description, error, warning } = await FileVariableProvider.Instance.get(selectedVariableName, document, undefined, true);
            if (!warning && !error) {
                const contents: MarkdownString[] = [new MarkdownString(value as string)];
                if (signsIn(value as string)) {
                    contents.push(new MarkdownString(l10n.t('The token is obtained by signing in when the request is sent.')));
                }
                if (description) {
                    // Written by whoever wrote the file: shown as text, never as Markdown.
                    contents.push(new MarkdownString(`_${escapeMarkdown(description)}_`));
                }
                contents.push(new MarkdownString(`*File Variable* \`${name}\``));
                return new Hover(contents, wordRange);
            }

            return undefined;
        }

        if (await EnvironmentVariableProvider.Instance.has(selectedVariableName)) {
            const { name, value, error, warning } = await EnvironmentVariableProvider.Instance.get(selectedVariableName);
            if (!warning && !error) {
                const contents: MarkdownString[] = [new MarkdownString(value as string), new MarkdownString(`*Environment Variable* \`${name}\``)];
                return new Hover(contents, wordRange);
            }
        }

        return undefined;
    }
}