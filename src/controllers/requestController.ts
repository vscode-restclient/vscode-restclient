import { ExtensionContext, l10n, Range, TextDocument, Uri, ViewColumn, window, workspace } from 'vscode';
import { CurlCommandError } from '../core/curl';
import { HostCertificateConflictError } from '../core/hostCertificateMatcher';
import { namedBlock, closeImports } from '../core/imports';
import { isRequest, splitBlocks } from '../core/sequence';
import { unresolvedVariables } from '../core/variables';
import Logger from '../logger';
import { IRestClientSettings, RequestSettings, RestClientSettings } from '../models/configurationSettings';
import { HistoricalHttpRequest, HttpRequest } from '../models/httpRequest';
import { RequestMetadata } from '../models/requestMetadata';
import { RequestParserFactory } from '../models/requestParserFactory';
import { OnReceive, HttpClient } from '../utils/httpClient';
import { isEventStream } from '../core/sse';
import { talk, bodyMessages, DEFAULT_LISTEN_MS } from '../core/websocket';
import { HttpResponse } from '../models/httpResponse';
import { getHeader } from '../utils/misc';
import { checkResponse } from '../utils/assertionReport';
import { rememberDocument } from '../utils/dataLocator';
import { Assertion } from '../core/assertions';
import { Capture, captureFailures } from '../core/captures';
import { CapturedValues, setTargetsOf } from '../utils/capturedValues';
import { checkable } from '../utils/assertionReport';

/** What is done with a response once it is in: the `# @assert` and `# @set` lines. */
interface AfterResponse {
    assertions: Assertion[];
    captures: Capture[];
    /** The document and environment the request was resolved with, kept for a rerun. */
    captureScope: string;
}

const NOTHING_AFTER: AfterResponse = { assertions: [], captures: [], captureScope: '' };
import { RequestState, RequestStatusEntry } from '../utils/requestStatusBarEntry';
import { RequestVariableCache } from "../utils/requestVariableCache";
import { Selector } from '../utils/selector';
import { UserDataManager } from '../utils/userDataManager';
import { VariableProcessor } from '../utils/variableProcessor';
import { getCurrentTextDocument, sendingFrom } from '../utils/workspaceUtility';
import { HttpResponseTextDocumentView } from '../views/httpResponseTextDocumentView';
import { HttpResponseWebview } from '../views/httpResponseWebview';

export class RequestController {
    private _requestStatusEntry: RequestStatusEntry;
    private _httpClient: HttpClient;
    private _webview: HttpResponseWebview;
    private _textDocumentView: HttpResponseTextDocumentView;
    private _lastRequestSettingTuple: [HttpRequest, IRestClientSettings, AfterResponse];
    /** The requests on their way, oldest first: Cancel Request cancels the last one that is still going. */
    private readonly _pendingRequests: HttpRequest[] = [];

    public constructor(context: ExtensionContext) {
        this._requestStatusEntry = new RequestStatusEntry();
        this._httpClient = new HttpClient();
        this._webview = new HttpResponseWebview(context);
        this._webview.onDidCloseAllWebviewPanels(() => this._requestStatusEntry.update({ state: RequestState.Closed }));
        this._textDocumentView = new HttpResponseTextDocumentView();
    }

    public async run(range: Range) {
        const editor = window.activeTextEditor;
        const document = getCurrentTextDocument();
        if (!editor || !document) {
            return;
        }

        const selectedRequest = await Selector.getRequest(editor, range);
        if (!selectedRequest) {
            return;
        }

        const { text, metadatas, assertions, captures, captureScope } = selectedRequest;
        const name = metadatas.get(RequestMetadata.Name);

        const refusal = await this.unresolvedRefusal(text, metadatas, document);
        if (refusal) {
            window.showErrorMessage(refusal);
            return;
        }

        if (metadatas.has(RequestMetadata.Note)) {
            const note = name
                ? l10n.t('Are you sure you want to send the request "{0}"?', name)
                : l10n.t('Are you sure you want to send this request?');
            const yes = l10n.t('Yes');
            const userConfirmed = await window.showWarningMessage(note, yes, l10n.t('No'));
            if (userConfirmed !== yes) {
                return;
            }
        }

        const requestSettings = new RequestSettings(metadatas);
        const settings: IRestClientSettings = new RestClientSettings(requestSettings);

        // parse http request
        let httpRequest: HttpRequest;
        try {
            httpRequest = await RequestParserFactory.createRequestParser(text, settings, selectedRequest.resolvedVariables).parseHttpRequest(name);
        } catch (error) {
            if (!(error instanceof CurlCommandError)) {
                throw error;
            }
            // A cURL command that cannot be sent as curl would send it: nothing goes out, and this says why.
            window.showErrorMessage(RequestController.curlRefusal(error));
            return;
        }

        const inFiles = await this.unresolvedInFilesRefusal(httpRequest, metadatas, document);
        if (inFiles) {
            window.showErrorMessage(inFiles);
            return;
        }

        if (httpRequest.method === 'WEBSOCKET') {
            await this.runWebSocket(httpRequest, settings, document, { assertions, captures, captureScope });
            return;
        }

        await this.runCore(httpRequest, settings, document, { assertions, captures, captureScope });
    }

    private static curlRefusal(error: CurlCommandError): string {
        const [first, second] = error.problem.detail;
        switch (error.problem.kind) {
            case 'unsupported':
                return l10n.t('Not sent: this cURL command asks for what is not supported here ({0}).', first);
            case 'noUrlTaken':
                return l10n.t('Not sent: the cURL command has no URL. {0} takes a value, and took {1}.', first, second);
            default:
                return l10n.t('Not sent: the cURL command has no URL.');
        }
    }

    /**
     * Sends a request from a file by its name (or the first one) and returns
     * the response. This is what the agent tools use: it goes down the same
     * path as «Send Request», so variables, environments, secrets and the
     * panel behave exactly as if a person had done it.
     */
    public async sendFromFile(uri: Uri, requestName?: string): Promise<HttpResponse> {
        const document = await workspace.openTextDocument(uri);
        // The file is the one named, not the one in front: the focus is wherever
        // the agent left it, and with it on a panel the editor in front is that panel.
        return sendingFrom(document, () => this.sendFromDocument(document, requestName));
    }

    private async sendFromDocument(document: TextDocument, requestName?: string): Promise<HttpResponse> {
        const documentText = document.getText();
        const blocks = splitBlocks(documentText).filter(isRequest);
        let block = requestName ? blocks.find(b => b.name === requestName) : blocks[0];
        if (!block && requestName && document.uri.scheme === 'file') {
            // It may live in an imported file, in which case it runs as `run #name`.
            const { imported } = closeImports(document.fileName, documentText);
            if (namedBlock(requestName, documentText, imported)) {
                block = { text: `run #${requestName}`, line: blocks[0]?.line ?? 0 };
            }
        }
        if (!block) {
            throw new Error(requestName ? `there is no request named "${requestName}" in ${document.fileName}` : `there are no requests in ${document.fileName}`);
        }
        const editor = await window.showTextDocument(document, { preview: false, preserveFocus: true });
        const line = new Range(block.line, 0, block.line, 0);
        const selectedRequest = block.text.startsWith('run #')
            ? await Selector.getRequestFromText(editor.document, block.text)
            : await Selector.getRequest(editor, line);
        if (!selectedRequest) {
            throw new Error('the request could not be read');
        }
        const { text, metadatas, assertions, captures, captureScope } = selectedRequest;
        const name = metadatas.get(RequestMetadata.Name);
        const refusal = await this.unresolvedRefusal(text, metadatas, document);
        if (refusal) {
            throw new Error(refusal);
        }
        const settings: IRestClientSettings = new RestClientSettings(new RequestSettings(metadatas));
        const httpRequest = await RequestParserFactory.createRequestParser(text, settings, selectedRequest.resolvedVariables).parseHttpRequest(name);
        const inFiles = await this.unresolvedInFilesRefusal(httpRequest, metadatas, document);
        if (inFiles) {
            throw new Error(inFiles);
        }
        const response = httpRequest.method === 'WEBSOCKET'
            ? await this.runWebSocket(httpRequest, settings, document, { assertions, captures, captureScope })
            : await this.runCore(httpRequest, settings, document, { assertions, captures, captureScope });
        if (!response) {
            throw new Error('the request failed or was cancelled');
        }
        return response;
    }

    /**
     * A `{{variable}}` still in the text when it is about to go is a mistake
     * (a typo, a missing environment), not a value: the request is not sent
     * and the message names it. `# @allow-unresolved` opts out, for a body
     * that is meant to carry `{{…}}`.
     */
    private async unresolvedRefusal(text: string, metadatas: Map<RequestMetadata, string | undefined>, document: TextDocument | undefined): Promise<string | undefined> {
        if (metadatas.has(RequestMetadata.AllowUnresolved)) {
            return undefined;
        }
        const names = unresolvedVariables(text);
        if (names.length === 0) {
            return undefined;
        }
        const setTargets = setTargetsOf(document);
        const reasons = await Promise.all(names.map(async name => `${name} (${await VariableProcessor.explain(name, document)
            ?? (setTargets.has(name) ? l10n.t('taken by a "# @set" line: send that request first, with this environment selected') : l10n.t('not defined'))})`));
        return l10n.t('Not sent, unresolved: {0}. Fix it, or add "# @allow-unresolved" to the request to send the text as it is.', reasons.join('; '));
    }

    /**
     * The same, for a `<@ file` of the body (#140): its variables are put in
     * place when the request is parsed, after the check above, and what was
     * left went out as `{{name}}`.
     */
    private async unresolvedInFilesRefusal(request: HttpRequest, metadatas: Map<RequestMetadata, string | undefined>, document: TextDocument | undefined): Promise<string | undefined> {
        if (request.unresolvedInFiles.length === 0 || metadatas.has(RequestMetadata.AllowUnresolved)) {
            return undefined;
        }
        const setTargets = setTargetsOf(document);
        const files = await Promise.all(request.unresolvedInFiles.map(async ({ file, names }) => {
            const reasons = await Promise.all(names.map(async name => `${name} (${await VariableProcessor.explain(name, document)
                ?? (setTargets.has(name) ? l10n.t('taken by a "# @set" line: send that request first, with this environment selected') : l10n.t('not defined'))})`));
            return l10n.t('in {0}: {1}', file, reasons.join(', '));
        }));
        return l10n.t('Not sent, unresolved {0}. Fix it, write "<" instead of "<@" to send the file as it is, or add "# @allow-unresolved" to the request.', files.join('; '));
    }

    public async rerun() {
        if (!this._lastRequestSettingTuple) {
            return;
        }

        const [request, settings, after] = this._lastRequestSettingTuple;

        // TODO: recover from last request settings
        await this.runCore(request, settings, undefined, after);
    }

    public async cancel() {
        this._pendingRequests[this._pendingRequests.length - 1]?.cancel();

        this._requestStatusEntry.update({ state: RequestState.Cancelled });
    }
    public async clearCookies() {
        try {
            // Those of the project in front, or of the last request sent, as the history does.
            await this._httpClient.clearCookies();
        } catch (error) {
            window.showErrorMessage(l10n.t('Error clearing cookies: {0}', error?.message));
        }
    }

    private async runCore(httpRequest: HttpRequest, settings: IRestClientSettings, document?: TextDocument, after: AfterResponse = NOTHING_AFTER): Promise<HttpResponse | undefined> {
        // Its cookies and its history go where the data of its document lives;
        // a rerun keeps the document of the first run.
        httpRequest.documentUri ??= document?.uri.toString();
        rememberDocument(httpRequest.documentUri);
        // Rerun Last Request sends the same object again: once cancelled, it stayed so,
        // and its response was thrown away (#130).
        httpRequest.isCancelled = false;

        // clear status bar
        this._requestStatusEntry.update({ state: RequestState.Pending });

        // set last request and last pending request
        this._pendingRequests.push(httpRequest);
        this._lastRequestSettingTuple = [httpRequest, settings, after];

        // A text/event-stream is painted as it arrives: the panel opens with
        // the first chunk and grows. When it ends it is rendered whole like any
        // other response, so history and variables are unaffected.
        let streaming = false;
        const onReceive: OnReceive = (chunk, meta) => {
            if (settings.previewResponseInUntitledDocument || !isEventStream(getHeader(meta.headers, 'content-type') as string | undefined)) {
                return;
            }
            // A failure while painting the stream must not bring the request
            // down: it is logged and the full response still arrives at the end.
            try {
                if (!streaming) {
                    streaming = true;
                    this._webview.startStreaming(httpRequest, meta, this.resolvePreviewColumn(settings, document));
                }
                this._webview.appendChunk(httpRequest, chunk.toString('utf8'));
            } catch (e) {
                Logger.error('Streaming panel failed:', e);
                console.error('[rest-client] streaming panel failed:', e);
            }
        };

        // set http request
        try {
            const response = await this._httpClient.send(httpRequest, settings, onReceive);

            // check cancel
            if (httpRequest.isCancelled) {
                if (streaming) {
                    // Cancelled as the last event arrived: the panel says so all the same.
                    this._webview.finishStreaming(httpRequest, l10n.t('cancelled; the events above were received before'), 'cancelled');
                }
                return undefined;
            }

            // The `# @assert` lines of the block, checked here as the runner
            // does, and shown with the response. Nothing blocks on a failure.
            this.afterResponse(response, after);

            this._requestStatusEntry.update({ state: RequestState.Received, response });

            if (httpRequest.name && document) {
                RequestVariableCache.add(document, httpRequest.name, response);
            }

            try {
                const previewColumn = this.resolvePreviewColumn(settings, document);
                if (settings.previewResponseInUntitledDocument) {
                    await this._textDocumentView.render(response, previewColumn);
                } else {
                    await this._webview.render(response, previewColumn, httpRequest);
                }
            } catch (reason) {
                Logger.error('Unable to preview response:', reason);
                console.error('[rest-client] unable to preview response:', reason);
                window.showErrorMessage(reason);
            }

            // persist to history json file
            await UserDataManager.addToRequestHistory(HistoricalHttpRequest.convertFromHttpRequest(httpRequest), httpRequest.documentUri);
            return response;
        } catch (error) {
            // check cancel
            if (httpRequest.isCancelled) {
                if (streaming) {
                    // Cancelling is the normal way to end a stream that never
                    // finishes: what was received stays in the panel.
                    this._webview.finishStreaming(httpRequest, l10n.t('cancelled; the events above were received before'), 'cancelled');
                }
                return;
            }

            if (error instanceof HostCertificateConflictError) {
                error.message = l10n.t('Conflicting entries in {0}: {1}. Case-equivalent keys must have identical cert, key, pfx and passphrase settings.', error.setting, error.keys.map(key => JSON.stringify(key)).join(', '));
            } else if (error.code === 'ETIMEDOUT') {
                error.message = `Request timed out. Double-check your network connection and/or raise the timeout duration (currently set to ${settings.timeoutInMilliseconds}ms) as needed: 'rest-client.timeoutinmilliseconds'. Details: ${error}.`;
            } else if (error.code === 'ECONNREFUSED') {
                error.message = `The connection was rejected. Either the requested service isn’t running on the requested server/port, the proxy settings in vscode are misconfigured, or a firewall is blocking requests. Details: ${error}.`;
            } else if (error.code === 'ENETUNREACH') {
                error.message = `You don't seem to be connected to a network. Details: ${error}`;
            }
            if (streaming) {
                // A stream broken midway: what arrived stays, and the panel says it failed (#130).
                this._webview.finishStreaming(httpRequest, l10n.t('failed: {0}; the events above were received before', error?.message || String(error)), 'failed');
            }
            this._requestStatusEntry.update({ state: RequestState.Error });
            Logger.error('Failed to send request:', error);
            console.error('[rest-client] failed to send request:', error);
            window.showErrorMessage(error.message);
            return undefined;
        } finally {
            // Not only the last: a stream sent before another request could no longer be cancelled once that one ended.
            const index = this._pendingRequests.lastIndexOf(httpRequest);
            if (index >= 0) {
                this._pendingRequests.splice(index, 1);
            }
        }
    }

    /**
     * WEBSOCKET url: opens, sends the messages in the body (separated by ===),
     * listens for `@timeout` ms (3 s by default) and closes. The response is
     * the transcript, with status 101, so the panel, the history and the
     * assertions treat it like any other.
     */
    private async runWebSocket(httpRequest: HttpRequest, settings: IRestClientSettings, document?: TextDocument, after: AfterResponse = NOTHING_AFTER): Promise<HttpResponse | undefined> {
        httpRequest.documentUri ??= document?.uri.toString();
        rememberDocument(httpRequest.documentUri);
        this._requestStatusEntry.update({ state: RequestState.Pending });
        this._lastRequestSettingTuple = [httpRequest, settings, after];
        const t0 = Date.now();
        try {
            const ms = settings.timeoutInMilliseconds > 0 ? settings.timeoutInMilliseconds : DEFAULT_LISTEN_MS;
            const r = await talk(httpRequest.url, httpRequest.headers as Record<string, string>, bodyMessages(httpRequest.rawBody), ms);
            if (r.closedBy === 'error' && r.received.length === 0) {
                throw new Error(r.detail ?? 'WebSocket error');
            }
            const body = Buffer.from(r.transcript, 'utf8');
            const total = Date.now() - t0;
            const response = new HttpResponse(
                101, 'Switching Protocols', '1.1',
                { 'Content-Type': 'text/plain; charset=utf-8', 'X-Closed-By': r.closedBy },
                r.transcript, body.length, 0, body,
                { total } as HttpResponse['timingPhases'],
                httpRequest);
            this.afterResponse(response, after);
            this._requestStatusEntry.update({ state: RequestState.Received, response });
            if (httpRequest.name && document) {
                RequestVariableCache.add(document, httpRequest.name, response);
            }
            const previewColumn = this.resolvePreviewColumn(settings, document);
            if (settings.previewResponseInUntitledDocument) {
                await this._textDocumentView.render(response, previewColumn);
            } else {
                await this._webview.render(response, previewColumn);
            }
            await UserDataManager.addToRequestHistory(HistoricalHttpRequest.convertFromHttpRequest(httpRequest), httpRequest.documentUri);
            return response;
        } catch (error) {
            this._requestStatusEntry.update({ state: RequestState.Error });
            Logger.error('WebSocket failed:', error);
            window.showErrorMessage(error instanceof Error ? error.message : String(error));
            return undefined;
        }
    }

    /**
     * The `# @assert` lines, checked here as the runner does and shown with
     * the response, and the `# @set` lines, which keep what they take for the
     * requests that follow. Nothing blocks on a failure; a `# @set` that took
     * nothing says so, since the next request would go with an old value.
     */
    private afterResponse(response: HttpResponse, after: AfterResponse): void {
        if (after.assertions.length > 0) {
            response.assertions = checkResponse(after.assertions, response);
        }
        if (after.captures.length > 0) {
            response.captures = CapturedValues.take(after.captures, checkable(response), after.captureScope);
            const notTaken = captureFailures(response.captures);
            if (notTaken.length > 0) {
                window.showWarningMessage(l10n.t('Nothing taken, the variable keeps its previous value: {0}', notTaken.join('; ')));
            }
        }
    }

    private resolvePreviewColumn(settings: IRestClientSettings, document?: TextDocument): ViewColumn {
        if (settings.previewColumn !== ViewColumn.Active) {
            return settings.previewColumn;
        }

        const requestEditor = document
            ? window.visibleTextEditors.find(editor => editor.document === document)
            : undefined;
        const editor = requestEditor ?? window.activeTextEditor;

        return editor?.viewColumn ?? ViewColumn.One;
    }

    public dispose() {
        this._requestStatusEntry.dispose();
        this._webview.dispose();
    }
}