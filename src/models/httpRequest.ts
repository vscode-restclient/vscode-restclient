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
    /**
     * Set for a GraphQL request, and only for one: the variables as they were
     * written under the query, '' when it has none. The parser takes them out
     * of `rawBody` and takes `X-Request-Type` out of the headers, so this is
     * what lets the history write the request again as GraphQL.
     */
    public graphQlVariables?: string;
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
        /** Only a GraphQL request has it: its variables as written, '' for none. Entries from before it was kept have none either. */
        public graphQlVariables?: string) {
    }

    public static convertFromHttpRequest(httpRequest: HttpRequest, startTime: number = Date.now()): HistoricalHttpRequest {
        return new HistoricalHttpRequest(
            httpRequest.method,
            httpRequest.url,
            httpRequest.headers,
            httpRequest.rawBody,
            startTime,
            httpRequest.graphQlVariables
        );
    }

    /**
     * The `.http` text that sends the request again. Entries are read back from
     * the history file as plain objects, so this takes the fields, not the class.
     *
     * The headers are the ones that were sent, default headers included, and
     * the address is the whole one: the request opens the same from another
     * project, whose default headers are others.
     */
    public static toHttpText(request: Pick<HistoricalHttpRequest, 'method' | 'url' | 'headers' | 'body' | 'graphQlVariables'>): string {
        const isGraphQl = typeof request.graphQlVariables === 'string';
        let output = `${request.method.toUpperCase()} ${request.url}${EOL}`;
        output += formatHeaders(request.headers);
        if (isGraphQl) {
            // The parser took it out of the headers, and without it the query is sent as plain text.
            output += `X-Request-Type: GraphQL\n`;
        }
        if (request.body) {
            output += `${EOL}${request.body}`;
            if (request.graphQlVariables) {
                // The first empty line of the body is what separates the query from its variables.
                output += `${EOL}${EOL}${request.graphQlVariables}`;
            }
        }
        return output;
    }
}