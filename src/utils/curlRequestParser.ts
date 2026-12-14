import * as fs from 'fs-extra';
import * as path from 'path';
import { CurlCommandError, curlProblem, readCurlCommand } from '../core/curl';
import { RequestHeaders } from '../models/base';
import type { IRestClientSettings } from '../models/configurationSettings';
import { HttpRequest } from '../models/httpRequest';
import { RequestParser } from '../models/requestParser';
import { base64, hasHeader } from './misc';
import { parseRequestHeaders, resolveRequestBodyPath } from './requestParserUtil';

const DefaultContentType: string = 'application/x-www-form-urlencoded';

export class CurlRequestParser implements RequestParser {

    public constructor(private readonly requestRawText: string, private readonly settings: IRestClientSettings) {
    }

    /**
     * The request a cURL command stands for. The command itself is read in
     * `core/curl.ts`, the same for the runner. A command that cannot be sent
     * as curl would send it (no URL, an option that is not supported) throws a
     * `CurlCommandError` instead of sending something else.
     */
    public async parseHttpRequest(name?: string): Promise<HttpRequest> {
        const command = readCurlCommand(this.requestRawText);
        const problem = curlProblem(command);
        if (problem) {
            throw new CurlCommandError(problem);
        }
        const url = command.url!;

        let headers: RequestHeaders = {};
        if (command.headers.length > 0) {
            headers = parseRequestHeaders(command.headers, this.settings.defaultHeaders, url);
        }

        if (command.cookie?.includes('=')) {
            // Without `=` it names a cookie jar file, which is not supported
            headers['Cookie'] = command.cookie;
        }

        // A header written with -H wins over -u, as in curl and in the runner
        if (command.user && !hasHeader(headers, 'authorization')) {
            headers['Authorization'] = `Basic ${base64(command.user)}`;
        }

        // Several pieces of data are joined with `&`, as curl does. One alone may name a file.
        let body: string | fs.ReadStream | undefined;
        let bodyFile: string | undefined;
        if (command.data.length > 0) {
            body = command.data.map(d => d.text).join('&');
            if (command.data.length === 1 && command.data[0].file) {
                bodyFile = await resolveRequestBodyPath(body.substring(1));
                body = bodyFile ? fs.createReadStream(bodyFile) : body.substring(1);
            }
        }

        // Set Content-Type header to application/x-www-form-urlencoded if has body and missing this header
        if (body !== undefined && !hasHeader(headers, 'content-type')) {
            headers['Content-Type'] = DefaultContentType;
        }

        const method = command.method ?? (body !== undefined ? 'POST' : 'GET');

        const request = new HttpRequest(method, url, headers, body, body as string | undefined, name);
        request.bodyFile = bodyFile && path.resolve(bodyFile);
        return request;
    }
}
