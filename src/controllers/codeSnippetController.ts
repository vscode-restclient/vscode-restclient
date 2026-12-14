import { availableTargets, HTTPSnippet } from 'httpsnippet';
import { EOL } from 'os';
import { Clipboard, env, ExtensionContext, l10n, QuickInputButtons, window } from 'vscode';
import { hasProtocol } from '../core/urls';
import Logger from '../logger';
import { IRestClientSettings, RequestSettings, RestClientSettings } from '../models/configurationSettings';
import { HARCookie, HARHeader, HARHttpRequest, HARPostData } from '../models/harHttpRequest';
import { HttpRequest } from '../models/httpRequest';
import { RequestParserFactory } from '../models/requestParserFactory';
import { base64 } from '../utils/misc';
import { Selector } from '../utils/selector';
import { getCurrentTextDocument } from '../utils/workspaceUtility';
import { CodeSnippetWebview } from '../views/codeSnippetWebview';

const encodeUrl = require('encodeurl');

/** What the library takes: it fills in by itself the sizes and the HTTP version that our HAR does not carry. */
type SnippetInput = ConstructorParameters<typeof HTTPSnippet>[0];
type SnippetTarget = Parameters<HTTPSnippet['convert']>[0];

type CodeSnippetClient = {
    key: string;
    title: string;
    link: string;
    description: string;
};

type CodeSnippetTarget = {
    key: string;
    title: string;
    clients: CodeSnippetClient[];
};

export class CodeSnippetController {
    private readonly _availableTargets: CodeSnippetTarget[] = availableTargets();
    private readonly clipboard: Clipboard;
    private _webview: CodeSnippetWebview;

    constructor(context: ExtensionContext) {
        this._webview = new CodeSnippetWebview(context);
        this.clipboard = env.clipboard;
    }

    public async run() {
        const editor = window.activeTextEditor;
        const document = getCurrentTextDocument();
        if (!editor || !document) {
            return;
        }

        const selectedRequest = await Selector.getRequest(editor);
        if (!selectedRequest) {
            return;
        }

        const { text, metadatas } = selectedRequest;
        const requestSettings = new RequestSettings(metadatas);
        const settings: IRestClientSettings = new RestClientSettings(requestSettings);

        // parse http request
        const httpRequest = await RequestParserFactory.createRequestParser(text, settings).parseHttpRequest();

        // Code in a program needs the scheme: without it `localhost:3000` reads as a scheme of its own.
        const snippet = this.createSnippet(httpRequest)?.snippet;
        if (!snippet) {
            return;
        }

        let target: Pick<CodeSnippetTarget, 'key' | 'title'> | undefined = undefined;

        const quickPick = window.createQuickPick();
        const targetQuickPickItems = this._availableTargets.map(target => ({ label: target.title, ...target }));
        quickPick.title = l10n.t('Generate Code Snippet');
        quickPick.step = 1;
        quickPick.totalSteps = 2;
        quickPick.items = targetQuickPickItems;
        quickPick.matchOnDescription = true;
        quickPick.matchOnDetail = true;
        quickPick.onDidHide(() => quickPick.dispose());
        quickPick.onDidTriggerButton(() => {
            quickPick.step!--;
            quickPick.buttons = [];
            quickPick.items = targetQuickPickItems;
            target = undefined;
        });
        quickPick.onDidAccept(async () => {
            const selectedItem = quickPick.selectedItems[0];
            if (!selectedItem) {
                // Enter with a filter that matches nothing.
                return;
            }
            if (quickPick.step === 1) {
                quickPick.value = '';
                quickPick.step++;
                quickPick.buttons = [QuickInputButtons.Back];
                target = selectedItem as any as CodeSnippetTarget;
                quickPick.items = (target as CodeSnippetTarget).clients.map(
                    client => ({
                        label: client.title,
                        detail: client.link,
                        ...client
                    })
                );
            } else if (quickPick.step === 2) {
                const { key: ck, title: ct } = selectedItem as any as CodeSnippetClient;
                const { key: tk, title: tt } = target!;

                quickPick.hide();
                try {
                    // Inside the `try`: a target can fail on a request it has no way to write.
                    const result = CodeSnippetController.asText(snippet.convert(tk as SnippetTarget, ck, {}));
                    await this._webview.render(result, `${tt}-${ct}`, tk);
                } catch (reason) {
                    CodeSnippetController.report(reason);
                }
            }
        });
        quickPick.show();
    }

    public async copyAsCurl() {
        const editor = window.activeTextEditor;
        const document = getCurrentTextDocument();
        if (!editor || !document) {
            return;
        }

        const selectedRequest = await Selector.getRequest(editor);
        if (!selectedRequest) {
            return;
        }

        const { text, metadatas } = selectedRequest;
        const requestSettings = new RequestSettings(metadatas);
        const settings: IRestClientSettings = new RestClientSettings(requestSettings);

        // parse http request
        const httpRequest = await RequestParserFactory.createRequestParser(text, settings).parseHttpRequest();

        const created = this.createSnippet(httpRequest);
        if (!created) {
            return;
        }
        const { snippet, urlWithoutScheme } = created;
        if (urlWithoutScheme !== undefined) {
            // curl takes an address without scheme as it is.
            snippet.requests[0].fullUrl = urlWithoutScheme;
        }
        let result: string;
        try {
            result = CodeSnippetController.asText(snippet.convert('shell', 'curl', process.platform === 'win32' ? { indent: false } : {}));
        } catch (reason) {
            CodeSnippetController.report(reason);
            return;
        }
        await this.clipboard.writeText(result);
    }

    /**
     * The request as the library takes it, or `undefined` when it does not
     * take it, once the user has been told. An address without scheme gets
     * `http://`, which the validation of the library asks for (#328), and is
     * given back as it was in `urlWithoutScheme`.
     */
    private createSnippet(httpRequest: HttpRequest): { snippet: HTTPSnippet, urlWithoutScheme?: string } | undefined {
        try {
            const har = this.convertToHARHttpRequest(httpRequest);
            const urlWithoutScheme = hasProtocol(har.url) ? undefined : har.url;
            if (urlWithoutScheme !== undefined) {
                har.url = `http://${urlWithoutScheme}`;
            }
            return { snippet: new HTTPSnippet(har as unknown as SnippetInput), urlWithoutScheme };
        } catch (reason) {
            CodeSnippetController.report(reason);
            return undefined;
        }
    }

    private static report(reason: unknown) {
        Logger.error('Unable to generate the code snippet:', reason);
        window.showErrorMessage(l10n.t('The code snippet could not be generated: {0}', reason instanceof Error ? reason.message : String(reason)));
    }

    private convertToHARHttpRequest(request: HttpRequest): HARHttpRequest {
        // convert headers
        const headers: HARHeader[] = [];
        for (const key in request.headers) {
            const headerValue = request.headers[key];
            if (!headerValue) {
                continue;
            }
            const headerValues = Array.isArray(headerValue) ? headerValue : [headerValue.toString()];
            for (let value of headerValues) {
                if (key.toLowerCase() === 'authorization') {
                    value = CodeSnippetController.normalizeAuthHeader(value);
                }
                headers.push(new HARHeader(key, value));
            }
        }

        // convert cookie headers
        const cookies: HARCookie[] = [];
        const cookieHeader = headers.find(header => header.name.toLowerCase() === 'cookie');
        if (cookieHeader) {
            cookieHeader.value.split(';').forEach(pair => {
                const [headerName, headerValue = ''] = pair.split('=', 2);
                cookies.push(new HARCookie(headerName.trim(), headerValue.trim()));
            });
        }

        // convert body
        let body: HARPostData | undefined;
        if (request.body) {
            const contentTypeHeader = headers.find(header => header.name.toLowerCase() === 'content-type');
            const mimeType: string = contentTypeHeader?.value ?? 'application/json';
            if (typeof request.body === 'string') {
                const normalizedBody = request.body.split(EOL).reduce((prev, cur) => prev.concat(cur.trim()), '');
                body = new HARPostData(mimeType, normalizedBody);
            } else {
                body = new HARPostData(mimeType, request.rawBody!);
            }
        }

        // `?ids[]=1` is sent as it is, but the library refuses a bare bracket anywhere but in the host (`[::1]`).
        const url: string = encodeUrl(request.url).replace(/^((?:[a-z][a-z0-9+.-]*:\/\/)?[^/?#]*)(.*)$/is,
            (_: string, host: string, rest: string) => host + rest.replace(/\[/g, '%5B').replace(/\]/g, '%5D'));
        return new HARHttpRequest(request.method, url, headers, cookies, body);
    }

    public dispose() {
        this._webview.dispose();
    }

    /** One request in, one text out. The types of the library also allow `false` (unknown language) and a list (several requests). */
    private static asText(converted: string | false | string[]): string {
        if (typeof converted !== 'string') {
            throw new Error('unexpected result of httpsnippet');
        }
        return converted;
    }

    private static normalizeAuthHeader(authHeader: string) {
        if (authHeader) {
            const start = authHeader.indexOf(' ');
            const scheme = authHeader.substr(0, start);
            if (scheme.toLowerCase() === 'basic') {
                const params = authHeader.substr(start).trim().split(' ');
                if (params.length === 2) {
                    return `Basic ${base64(`${params[0]}:${params[1]}`)}`;
                } else if (params.length === 1 && params[0].includes(':')) {
                    const [user, password] = params[0].split(':');
                    return `Basic ${base64(`${user}:${password}`)}`;
                }
            }
        }

        return authHeader;
    }
}