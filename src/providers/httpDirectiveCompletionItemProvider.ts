import {
    CancellationToken,
    CompletionItem,
    CompletionItemKind,
    CompletionItemProvider,
    l10n,
    MarkdownString,
    Position,
    Range,
    SnippetString,
    TextDocument,
} from 'vscode';
import { RequestMetadata } from '../models/requestMetadata';
import { EnvironmentVariableProvider } from '../utils/httpVariableProviders/environmentVariableProvider';
import { RequestVariableCache } from '../utils/requestVariableCache';
import { Selector } from '../utils/selector';
import {
    DIRECTIVE_SNIPPETS,
    DirectiveName,
    directiveContext,
    matchingDirectives,
    setNameCandidates,
    SourceCandidate,
    sourceCandidates,
} from './directiveCompletion';

/** A header value longer than this is cut in the tooltip: a token has no business there in full. */
const SHOWN_VALUE = 60;

/**
 * Completion of `# @` lines: the directive names, then for `# @set` the
 * variable it writes and the source of its value. What to propose is decided
 * in directiveCompletion.ts; here it only becomes completion items.
 */
export class HttpDirectiveCompletionItemProvider implements CompletionItemProvider {
    public async provideCompletionItems(
        document: TextDocument,
        position: Position,
        _token: CancellationToken
    ): Promise<CompletionItem[] | undefined> {
        const beforeCursor = document.lineAt(position.line).text.substring(0, position.character);
        const context = directiveContext(beforeCursor);
        if (!context) {
            return undefined;
        }

        // Every proposal replaces exactly what was typed of its part of the line,
        // whatever VS Code considers a word to be there.
        const range = new Range(position.translate(0, -context.prefix.length), position);

        switch (context.kind) {
            case 'directive':
                return matchingDirectives(context.prefix).map(name => {
                    const item = new CompletionItem(`@${name}`, CompletionItemKind.Keyword);
                    item.detail = describe(name);
                    item.insertText = new SnippetString(DIRECTIVE_SNIPPETS[name]);
                    item.filterText = name;
                    item.range = range;
                    return item;
                });

            case 'set-name': {
                const environment = (await EnvironmentVariableProvider.Instance.getAll(document)).map(v => v.name);
                return setNameCandidates(environment, document.getText(), context.prefix).map(name => {
                    const item = new CompletionItem(name, CompletionItemKind.Variable);
                    item.detail = l10n.t('Variable that # @set gives a value to');
                    item.range = range;
                    return item;
                });
            }

            case 'set-source':
                return sourceCandidates(context.prefix, this.cachedResponse(document, position))
                    .map(candidate => this.sourceItem(candidate, range));
        }
    }

    private sourceItem(candidate: SourceCandidate, range: Range): CompletionItem {
        const item = new CompletionItem(
            candidate.label,
            candidate.kind === 'level' ? CompletionItemKind.Module : CompletionItemKind.Field);
        item.insertText = candidate.text;
        item.filterText = candidate.text;
        item.range = range;
        if (candidate.kind === 'level') {
            // Choosing a level opens the next one right away.
            item.command = { title: '', command: 'editor.action.triggerSuggest' };
        } else {
            item.detail = candidate.kind === 'header' ? l10n.t('Header of the last response of this request')
                : candidate.kind === 'common-header' ? l10n.t('Common response header')
                : l10n.t('Path in the last response of this request');
        }
        if (candidate.value !== undefined) {
            const shown = candidate.value.length > SHOWN_VALUE ? `${candidate.value.slice(0, SHOWN_VALUE)}…` : candidate.value;
            item.documentation = new MarkdownString().appendText(l10n.t('Value: {0}', shown));
        }
        return item;
    }

    /** The response of the request the cursor is in, if it has a `# @name` and was sent. */
    private cachedResponse(document: TextDocument, position: Position) {
        const block = Selector.getDelimitedText(document.getText(), position.line);
        const name = block && Selector.parseReqMetadatas(block.split(/\r?\n/)).get(RequestMetadata.Name);
        return name ? RequestVariableCache.get(document, name) : undefined;
    }
}

/** The description of a directive, translated. One literal per case, for the l10n check. */
function describe(name: DirectiveName): string {
    switch (name) {
        case RequestMetadata.Name: return l10n.t('Names the request, so other requests can use its response');
        case RequestMetadata.Note: return l10n.t('Asks for confirmation before sending the request');
        case RequestMetadata.NoRedirect: return l10n.t('Does not follow 3XX redirects');
        case RequestMetadata.NoCookieJar: return l10n.t('Neither sends nor keeps cookies for this request');
        case RequestMetadata.Prompt: return l10n.t('Asks for the value of a variable when the request is sent');
        case RequestMetadata.Timeout: return l10n.t('Maximum time in milliseconds; for a WebSocket, how long to listen');
        case RequestMetadata.AllowUnresolved: return l10n.t('Sends the request even if a variable is not resolved');
        case 'set': return l10n.t('Keeps a value of the response for the requests that follow');
        case 'assert': return l10n.t('Checks the response: status, headers, body or time');
    }
}
