import { availableTargets, HTTPSnippet } from 'httpsnippet';
import { Clipboard, env, ExtensionContext, l10n, QuickInputButtons, window } from 'vscode';
import { basicCredential } from '../core/authorization';
import { isHeaderName, writeCurlCommand } from '../core/curlWriter';
import { hasProtocol, withAsciiHost } from '../core/urls';
import Logger from '../logger';
import { IRestClientSettings, RequestSettings, RestClientSettings } from '../models/configurationSettings';
import { HARHeader, HARHttpRequest, HARPostData } from '../models/harHttpRequest';
import { HttpRequest } from '../models/httpRequest';
import { RequestParserFactory } from '../models/requestParserFactory';
import { MimeUtility } from '../utils/mimeUtility';
import { base64, isJSONString } from '../utils/misc';
import { Selector } from '../utils/selector';
import { convertStreamToBuffer } from '../utils/streamUtility';
import { getCurrentTextDocument } from '../utils/workspaceUtility';
import { CodeSnippetWebview } from '../views/codeSnippetWebview';

const encodeUrl = require('encodeurl');

/** What the library takes: it fills in by itself the sizes and the HTTP version that our HAR does not carry. */
type SnippetInput = ConstructorParameters<typeof HTTPSnippet>[0];
type SnippetTarget = Parameters<HTTPSnippet['convert']>[0];

/** A request as it goes on the wire: what every snippet is written from. */
interface WireRequest {
    method: string;
    /** Without the scheme when the request was written without it. */
    url: string;
    headers: [string, string][];
    /** `undefined` when there is none, and when it is not text: `bodyIsBinary` tells them apart. */
    body?: string;
    bodyIsBinary: boolean;
    /** The body is a whole JSON document, said to be one. */
    bodyIsJson: boolean;
    /** When the whole body is one file, sent as it is: its absolute path. */
    bodyFile?: string;
}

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

        const written = await this.reported(async () => CodeSnippetController.onTheWire(
            await RequestParserFactory.createRequestParser(text, settings).parseHttpRequest()));
        if (!written) {
            return;
        }
        // Code in a program needs the scheme: without it `localhost:3000` reads as a scheme of its own.
        const request = hasProtocol(written.url) ? written : { ...written, url: `http://${written.url}` };
        // The list is not shown for a request no language can write.
        const snippet = await this.reported(() => CodeSnippetController.createSnippet(request));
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
                await this.reported(async () => {
                    const result = tk === 'shell' && ck === 'curl'
                        ? CodeSnippetController.asCurl(request, true)
                        : CodeSnippetController.asText(snippet.convert(tk as SnippetTarget, ck, {}));
                    await this._webview.render(result, `${tt}-${ct}`, tk);
                });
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

        await this.reported(async () => {
            const request = await CodeSnippetController.onTheWire(
                await RequestParserFactory.createRequestParser(text, settings).parseHttpRequest());
            // On Windows the command goes in one line, for whoever pastes it in a console that does not join them.
            await this.clipboard.writeText(CodeSnippetController.asCurl(request, process.platform !== 'win32'));
        });
    }

    /** What `work` gives; `undefined` when it fails, once the user has been told. */
    private async reported<T>(work: () => T | Promise<T>): Promise<T | undefined> {
        try {
            return await work();
        } catch (reason) {
            Logger.error('Unable to generate the code snippet:', reason);
            window.showErrorMessage(l10n.t('The code snippet could not be generated: {0}', reason instanceof Error ? reason.message : String(reason)));
            return undefined;
        }
    }

    private static asCurl(request: WireRequest, multiline: boolean): string {
        const { method, url, headers, bodyFile } = request;
        let text = bodyFile === undefined ? CodeSnippetController.bodyText(request) : undefined;
        // What an argument would change on Windows. JSON is told apart so that the command is one that
        // can be pasted back in a .http file: an `ñ` is written `\u00f1`, which is the same document.
        // A JSON document that is a lone string, `"/a"`, looks like a path all the same.
        const pipeBody = process.platform === 'win32' && text !== undefined
            && (request.bodyIsJson ? text.startsWith('"') : /[/\u0080-\uffff]/.test(text));
        if (text !== undefined && request.bodyIsJson && process.platform === 'win32') {
            text = text.replace(/[\u0080-\uffff]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
        }
        const body = bodyFile !== undefined ? { file: bodyFile } : text !== undefined ? { text } : undefined;
        return writeCurlCommand({ method, url, headers, body }, { multiline, pipeBody });
    }

    /** For every other language: the library reads a HAR, and refuses some requests with an exception. */
    private static createSnippet(request: WireRequest): HTTPSnippet {
        const { method, url, headers } = request;
        const contentType = headers.find(([name]) => name.toLowerCase() === 'content-type')?.[1];
        const text = CodeSnippetController.bodyText(request);
        // No list of cookies: they are in their header, and given twice they are written twice.
        const har = new HARHttpRequest(method, url, headers.map(([name, value]) => new HARHeader(name, value)), [],
            text === undefined ? undefined : new HARPostData(contentType ?? 'application/json', text));
        return new HTTPSnippet(har as unknown as SnippetInput);
    }

    private static bodyText(request: WireRequest): string | undefined {
        if (request.bodyIsBinary) {
            throw new Error(l10n.t('the body is not text'));
        }
        return request.body;
    }

    /** What Send Request would send, before the signatures that change each time (Digest, AWS). */
    private static async onTheWire(request: HttpRequest): Promise<WireRequest> {
        const headers: [string, string][] = [];
        for (const name in request.headers) {
            const value = request.headers[name];
            if (value === undefined) {
                continue;
            }
            if (!isHeaderName(name)) {
                throw new Error(l10n.t('"{0}" is not the name of a header', name));
            }
            for (const each of Array.isArray(value) ? value : [value.toString()]) {
                const credential = name.toLowerCase() === 'authorization' ? basicCredential(each) : undefined;
                headers.push([name, credential === undefined ? each : `Basic ${base64(credential)}`]);
            }
        }

        const address = withAsciiHost(encodeUrl(request.url));
        if (address === undefined) {
            throw new Error(l10n.t('"{0}" has no valid host', request.url));
        }
        if (/^[a-z][a-z0-9+.-]*:\//i.test(address) && !/^https?:\/\//i.test(address)) {
            // curl would do it: read a `file:/path`, for one, with one slash or with two. Send Request
            // does not, and WEBSOCKET is not a curl request. `localhost:3000/a` has no slash after the colon.
            throw new Error(l10n.t('"{0}" is not an http or https address', request.url));
        }
        // `?ids[]=1` is sent as it is, but a bracket means something to curl, and the
        // library refuses it, anywhere but around an IPv6 host (`[::1]`).
        const encoded = (part: string | undefined) => (part ?? '').replace(/\[/g, '%5B').replace(/\]/g, '%5D');
        const url = address.replace(/^([a-z][a-z0-9+.-]*:\/\/)?([^/?#]*@)?(\[[^\]/?#]*\])?(.*)$/is,
            (_: string, scheme = '', credentials = '', ipv6 = '', rest = '') => scheme + encoded(credentials) + ipv6 + encoded(rest));

        const wire: WireRequest = { method: request.method, url, headers, bodyIsBinary: false, bodyIsJson: false };
        if (typeof request.body === 'string') {
            wire.bodyIsBinary = request.body.includes('\0');
            wire.body = request.body;
        } else if (request.body) {
            const content = await convertStreamToBuffer(request.body);
            const text = content.toString('utf8');
            if (text.includes('\0') || !Buffer.from(text, 'utf8').equals(content)) {
                wire.bodyIsBinary = true;
            } else {
                wire.body = text;
            }
            wire.bodyFile = request.bodyFile;
        }
        if (wire.body && MimeUtility.isJSON(request.contentType) && isJSONString(wire.body)) {
            wire.bodyIsJson = true;
            // The line breaks of a JSON document are no part of it, and code reads better without them.
            wire.body = wire.body.split(/\r?\n/).map(line => line.trim()).join('');
        }
        wire.body = wire.body || undefined;
        return wire;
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
}
