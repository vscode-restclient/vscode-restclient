import { CancellationToken, DocumentSymbolProvider, Location, Range, SymbolInformation, SymbolKind, TextDocument } from 'vscode';
import * as Constants from '../common/constants';
import { CurlCommandError } from '../core/curl';
import { requestOutline } from '../core/urls';
import { fromString, RequestMetadata } from '../models/requestMetadata';
import { RequestParserFactory } from '../models/requestParserFactory';
import { Selector } from '../utils/selector';
import { VariableProcessor } from '../utils/variableProcessor';
import { getCurrentHttpFileName } from '../utils/workspaceUtility';

export class HttpDocumentSymbolProvider implements DocumentSymbolProvider {
    public async provideDocumentSymbols(document: TextDocument, token: CancellationToken): Promise<SymbolInformation[]> {
        const symbols: SymbolInformation[] = [];
        const lines: string[] = document.getText().split(Constants.LineSplitterRegex);
        const requestRange: [number, number][] = Selector.getRequestRanges(
            lines,
            { ignoreCommentLine: false , ignoreFileVariableDefinitionLine: false });

        for (let [blockStart, blockEnd] of requestRange) {
            // `# @title` names the request, then `# @name` as before, then the
            // text after `###` (JetBrains): a file that names its requests
            // keeps the outline it had.
            const delimiterTitle = this.getDelimiterTitle(lines, blockStart);
            let requestTitle: string | undefined;
            let requestName: string | undefined;
            // get real start for current requestRange
            while (blockStart <= blockEnd) {
                const line = lines[blockStart];
                if (Selector.isEmptyLine(line) ||
                    Selector.isCommentLine(line)) {
                    if (Selector.isRequestVariableDefinitionLine(line)) {
                        requestName = Selector.getRequestVariableDefinitionName(line);
                    }
                    const title = this.getTitleMetadata(line);
                    if (title) {
                        requestTitle = title;
                    }
                    blockStart++;
                } else if (Selector.isFileVariableDefinitionLine(line)) {
                    const [name, container] = this.getFileVariableSymbolInfo(line);
                    symbols.push(
                        new SymbolInformation(
                            name,
                            SymbolKind.Variable,
                            container,
                            new Location(
                                document.uri,
                                new Range(blockStart, 0, blockStart, line.length))));
                    blockStart++;
                } else {
                    break;
                }
            }

            if (Selector.isResponseStatusLine(lines[blockStart])) {
                continue;
            }

            if (blockStart <= blockEnd) {
                const [name, container] = await this.getRequestSymbolInfo(lines[blockStart], requestTitle ?? requestName ?? delimiterTitle);
                symbols.push(
                    new SymbolInformation(
                        name,
                        SymbolKind.Method,
                        container,
                        new Location(
                            document.uri,
                            new Range(blockStart, 0, blockEnd, lines[blockEnd].length))));
            }
        }
        return symbols;
    }

    /**
     * The text after the `###` that opens the block, if any: JetBrains names
     * the request with it. The block may start after blank lines. A banner's
     * closing hashes go (`#### AUTH ####` gives `AUTH`), not a `#` that ends
     * a word (`### C#`). A row of dashes or of any other decoration is not a
     * name: the request keeps its method and path, which say more.
     */
    private getDelimiterTitle(lines: string[], blockStart: number): string | undefined {
        let index = blockStart - 1;
        while (index >= 0 && Selector.isEmptyLine(lines[index])) {
            index--;
        }
        const matched = index >= 0 ? lines[index].match(/^#{3,}(.*?)(?:\s+#+)?\s*$/) : null;
        const title = matched?.[1].trim();
        return title && /[\p{L}\p{N}]/u.test(title) ? title : undefined;
    }

    private getTitleMetadata(line: string): string | undefined {
        const matched = line.match(Constants.RequestMetadataRegex);
        if (matched && fromString(matched[1]) === RequestMetadata.Title) {
            return matched[2] || undefined;
        }
        return undefined;
    }

    private getFileVariableSymbolInfo(line: string): [string, string] {
        const fileName = getCurrentHttpFileName();
        line = line.trim();
        return [line.substring(1, line.indexOf('=')).trim(), fileName!];
    }

    private async getRequestSymbolInfo(rawText: string, name: string | undefined): Promise<[string, string]> {
        // For request with name, return the request name and file name instead
        if (name) {
            return [name, getCurrentHttpFileName()!];
        }

        // Only to name the request: nothing in it signs in or asks for a secret (#123).
        const text = await VariableProcessor.processRawRequest(rawText, undefined, true);
        const parser = RequestParserFactory.createRequestParser(text);
        let request: { method: string; url: string };
        try {
            request = await parser.parseHttpRequest();
        } catch (error) {
            if (!(error instanceof CurlCommandError)) {
                throw error;
            }
            // A cURL command still being written, or one that cannot be sent: it
            // is listed by its first line, and the rest of the file keeps its outline.
            return [text.trim().split(Constants.LineSplitterRegex)[0].trim(), ''];
        }
        const { name: label, host } = requestOutline(request.method, request.url);
        return [label, host];
    }
}