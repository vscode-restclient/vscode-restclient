import { CancelableRequest, Response } from 'got';
import { EOL } from 'os';
import { Stream } from 'stream';
import type { UnresolvedInFile } from '../core/variables';
import { formatHeaders, getContentType } from '../utils/misc';
import { RequestHeaders } from './base';

export class HttpRequest {
    public isCancelled: boolean;
    /** The `.http` document it came from: where its cookies and history go. */
    public documentUri?: string;
    /** When the whole body is one file, sent as it is: its absolute path. `body` is then the stream that reads it. */
    public bodyFile?: string;
    /** The `<@ file` of the body whose variables did not all resolve. */
    public unresolvedInFiles: UnresolvedInFile[] = [];
    /** The request lines as they were written, variables resolved, before a GraphQL request is wrapped into its JSON. */
    public writtenText?: string;
    private _underlyingRequest: CancelableRequest<Response<Buffer>>;
    public constructor(
        public method: string,
        public url: string,
        public headers: RequestHeaders,
        public body?: string | Stream,
        public rawBody?: string,
        public name?: string) {
            this.method = method.toLocaleUpperCase();
            this.isCancelled = false;
    }

    public get contentType(): string | undefined {
        return getContentType(this.headers);
    }

    public setUnderlyingRequest(request: CancelableRequest<Response<Buffer>>): void {
        this._underlyingRequest = request;
    }

    public cancel(): void {
        if (!this.isCancelled) {
            this._underlyingRequest?.cancel();
            this.isCancelled = true;
        }
    }
}

export class HistoricalHttpRequest {
    public constructor(
        public method: string,
        public url: string,
        public headers: RequestHeaders,
        public body: string | undefined,
        public startTime: number,
        /** As written: entries from before it was kept have none, and are replayed from the parts above. */
        public writtenText?: string) {
    }

    public static convertFromHttpRequest(httpRequest: HttpRequest, startTime: number = Date.now()): HistoricalHttpRequest {
        return new HistoricalHttpRequest(
            httpRequest.method,
            httpRequest.url,
            httpRequest.headers,
            httpRequest.rawBody,
            startTime,
            httpRequest.writtenText
        );
    }

    /**
     * The `.http` text that sends the request again. Entries are read back from
     * the history file as plain objects, so this takes the fields, not the class.
     */
    public static toHttpText(request: Pick<HistoricalHttpRequest, 'method' | 'url' | 'headers' | 'body' | 'writtenText'>): string {
        if (request.writtenText) {
            return request.writtenText;
        }
        let output = `${request.method.toUpperCase()} ${request.url}${EOL}`;
        output += formatHeaders(request.headers);
        if (request.body) {
            output += `${EOL}${request.body}`;
        }
        return output;
    }
}